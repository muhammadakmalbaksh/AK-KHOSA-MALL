import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const databaseUrl = process.env.TEST_DATABASE_URL;
const integration = describe.skipIf(!databaseUrl);

integration("PostgreSQL-backed marketplace API", () => {
  let app: (typeof import("./app.js"))["app"];
  let pool: (typeof import("./db.js"))["pool"];
  let hashPassword: (typeof import("./security/password.js"))["hashPassword"];
  let request: typeof import("supertest");
  let categoryId: string;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!url.pathname.endsWith("_test")) {
      throw new Error("TEST_DATABASE_URL must point to a dedicated database whose name ends with _test");
    }
    process.env.DATABASE_URL = databaseUrl!;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "integration-test-secret-string-long-enough";
    process.env.PUBLIC_BASE_URL = "http://localhost:3000";

    [{ app }, { pool }, { hashPassword }, { default: request }] = await Promise.all([
      import("./app.js"),
      import("./db.js"),
      import("./security/password.js"),
      import("supertest"),
    ]);

    await pool.query(await readFile(path.resolve(process.cwd(), "migrations/001_initial_schema.up.sql"), "utf8"));
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE sessions, users, categories CASCADE");
    await pool.query(
      "INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'admin')",
      ["Test Admin", "admin@example.com", await hashPassword("test-admin-password-12")],
    );
    const category = await pool.query(
      "INSERT INTO categories (name, slug) VALUES ('Test Category', 'test-category') RETURNING id",
    );
    categoryId = category.rows[0].id as string;
  });

  afterAll(async () => {
    await pool?.end();
  });

  async function getCsrf(agent: ReturnType<typeof request.agent>): Promise<string> {
    const response = await agent.get("/api/csrf").expect(200);
    return response.body.csrfToken as string;
  }

  async function login(agent: ReturnType<typeof request.agent>, email: string, password: string): Promise<void> {
    await agent.get("/api/csrf").expect(200);
    await agent
      .post("/api/auth/login")
      .set("x-csrf-token", await getCsrf(agent))
      .send({ email, password })
      .expect(200);
  }

  it("registers and logs in buyers, and does not allow public admin registration", async () => {
    const agent = request.agent(app);
    await agent.get("/api/csrf").expect(200);
    const token = await getCsrf(agent);
    await agent
      .post("/api/auth/register")
      .set("x-csrf-token", token)
      .send({ name: "Buyer", email: "buyer@example.com", password: "buyer-password-12", role: "buyer" })
      .expect(201);
    await agent
      .post("/api/auth/register")
      .set("x-csrf-token", token)
      .send({ name: "Admin", email: "new-admin@example.com", password: "buyer-password-12", role: "admin" })
      .expect(400);

    await login(agent, "buyer@example.com", "buyer-password-12");
    await agent.get("/api/auth/me").expect(200).expect(({ body }) => {
      expect(body.user.role).toBe("buyer");
    });
  });

  it("approves sellers, accepts moderated products, and persists buyer cart items", async () => {
    const seller = request.agent(app);
    await seller.get("/api/csrf").expect(200);
    await seller
      .post("/api/auth/register")
      .set("x-csrf-token", await getCsrf(seller))
      .send({ name: "Seller", email: "seller@example.com", password: "seller-password-12", role: "seller" })
      .expect(201);

    const admin = request.agent(app);
    await login(admin, "admin@example.com", "test-admin-password-12");
    const sellerRow = await pool.query("SELECT id FROM users WHERE email = 'seller@example.com'");
    const sellerId = sellerRow.rows[0].id as string;
    await admin
      .patch(`/api/admin/sellers/${sellerId}/status`)
      .set("x-csrf-token", await getCsrf(admin))
      .send({ status: "approved" })
      .expect(200);

    await login(seller, "seller@example.com", "seller-password-12");
    const created = await seller
      .post("/api/seller/products")
      .set("x-csrf-token", await getCsrf(seller))
      .send({
        categoryId,
        title: "Test product",
        description: "A test product description",
        priceCents: 2_500,
        availableQuantity: 4,
      })
      .expect(201);
    const productId = created.body.product.id as string;
    await admin
      .patch(`/api/admin/products/${productId}/status`)
      .set("x-csrf-token", await getCsrf(admin))
      .send({ status: "approved" })
      .expect(200);

    const buyer = request.agent(app);
    await buyer.get("/api/csrf").expect(200);
    await buyer
      .post("/api/auth/register")
      .set("x-csrf-token", await getCsrf(buyer))
      .send({ name: "Buyer", email: "buyer@example.com", password: "buyer-password-12", role: "buyer" })
      .expect(201);
    await login(buyer, "buyer@example.com", "buyer-password-12");
    await buyer
      .put(`/api/cart/${productId}`)
      .set("x-csrf-token", await getCsrf(buyer))
      .send({ quantity: 2 })
      .expect(200);
    const cart = await buyer.get("/api/cart").expect(200);
    expect(cart.body.items).toMatchObject([{ product_id: productId, quantity: 2, price_cents: 2_500 }]);
  });

  it("denies buyer admin access and refuses checkout without an authorized payment provider", async () => {
    const buyer = request.agent(app);
    await buyer.get("/api/csrf").expect(200);
    await buyer
      .post("/api/auth/register")
      .set("x-csrf-token", await getCsrf(buyer))
      .send({ name: "Buyer", email: "buyer@example.com", password: "buyer-password-12", role: "buyer" })
      .expect(201);
    await login(buyer, "buyer@example.com", "buyer-password-12");

    await buyer
      .patch(`/api/admin/sellers/${categoryId}/status`)
      .set("x-csrf-token", await getCsrf(buyer))
      .send({ status: "approved" })
      .expect(403);
    const checkout = await buyer
      .post("/api/checkout")
      .set("x-csrf-token", await getCsrf(buyer))
      .send({})
      .expect(503);
    expect(checkout.body.code).toBe("PAYMENTS_NOT_CONFIGURED");
    const orders = await pool.query("SELECT count(*)::int AS count FROM orders");
    expect(orders.rows[0].count).toBe(0);
  });
});
