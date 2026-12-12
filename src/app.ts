import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import connectPgSimple from "connect-pg-simple";
import express from "express";
import session from "express-session";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { z } from "zod";
import { config } from "./config.js";
import { inTransaction, pool } from "./db.js";
import { hashPassword, verifyPassword } from "./security/password.js";
import { requireAuth, requireCsrf, requireRole } from "./middleware/auth.js";

const appDir = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PgSessionStore = connectPgSimple(session);

app.disable("x-powered-by");
app.set("trust proxy", config.NODE_ENV === "production" ? 1 : false);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        "img-src": ["'self'", "https:", "data:"],
        "style-src": ["'self'"],
        "upgrade-insecure-requests": config.NODE_ENV === "production" ? [] : null,
      },
    },
    strictTransportSecurity: config.NODE_ENV === "production" ? undefined : false,
  }),
);
app.use(express.json({ limit: "32kb" }));
app.use(
  session({
    name: "ak_khosa_session",
    store: new PgSessionStore({ pool, createTableIfMissing: false, tableName: "sessions" }),
    secret: config.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: config.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  }),
);
app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }));
app.use(express.static(path.resolve(appDir, "../public"), { index: "index.html", maxAge: config.NODE_ENV === "production" ? "1h" : 0 }));

const registerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128),
  role: z.enum(["buyer", "seller"]),
});
const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});

app.get("/api/health", async (_req, res, next) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch (error) {
    next(error);
  }
});

app.get("/api/csrf", (req, res) => {
  req.session.csrfToken ??= randomBytes(32).toString("hex");
  res.json({ csrfToken: req.session.csrfToken });
});

app.post("/api/auth/register", requireCsrf, async (req, res, next) => {
  try {
    const input = registerSchema.parse(req.body);
    const passwordHash = await hashPassword(input.password);
    const result = await pool.query<{
      id: string;
      email: string;
      role: "buyer" | "seller";
      seller_status: "pending" | null;
    }>(
      `INSERT INTO users (name, email, password_hash, role, seller_status)
       VALUES ($1, $2, $3, $4, CASE WHEN $4 = 'seller' THEN 'pending' ELSE NULL END)
       RETURNING id, email, role, seller_status`,
      [input.name, input.email, passwordHash, input.role],
    );
    const user = result.rows[0]!;
    res.status(201).json({
      id: user.id,
      email: user.email,
      role: user.role,
      sellerStatus: user.seller_status,
      emailVerified: false,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    next(error);
  }
});

app.post("/api/auth/login", requireCsrf, async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const result = await pool.query<{
      id: string;
      email: string;
      password_hash: string;
      role: "buyer" | "seller" | "admin";
      seller_status: "pending" | "approved" | "suspended" | null;
      is_suspended: boolean;
    }>(
      `SELECT id, email, password_hash, role, seller_status, is_suspended
       FROM users WHERE email = $1`,
      [input.email],
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(input.password, user.password_hash)) || user.is_suspended) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    await new Promise<void>((resolve, reject) => {
      req.session.regenerate((error) => (error ? reject(error) : resolve()));
    });
    req.session.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      sellerStatus: user.seller_status,
    };
    req.session.csrfToken = randomBytes(32).toString("hex");
    res.json({ id: user.id, email: user.email, role: user.role, sellerStatus: user.seller_status });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/logout", requireCsrf, requireAuth, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) {
      next(error);
      return;
    }
    res.clearCookie("ak_khosa_session", { httpOnly: true, sameSite: "lax", secure: config.NODE_ENV === "production" });
    res.status(204).end();
  });
});

app.get("/api/auth/me", (req, res) => {
  res.json({ user: req.session.user ?? null });
});

app.get("/api/categories", async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT id, name, slug FROM categories WHERE is_active = TRUE ORDER BY name");
    res.json({ categories: result.rows });
  } catch (error) {
    next(error);
  }
});

app.get("/api/products", async (req, res, next) => {
  try {
    const querySchema = z.object({
      q: z.string().trim().max(120).optional(),
      category: z.string().uuid().optional(),
      minCents: z.coerce.number().int().min(0).max(100_000_000).optional(),
      maxCents: z.coerce.number().int().min(0).max(100_000_000).optional(),
      sort: z.enum(["newest", "price_asc", "price_desc"]).default("newest"),
      limit: z.coerce.number().int().min(1).max(50).default(20),
      offset: z.coerce.number().int().nonnegative().max(100_000).default(0),
    });
    const filters = querySchema.parse(req.query);
    if (filters.minCents !== undefined && filters.maxCents !== undefined && filters.minCents > filters.maxCents) {
      res.status(400).json({ error: "minCents cannot exceed maxCents" });
      return;
    }
    const sortSql = {
      newest: "p.created_at DESC",
      price_asc: "p.price_cents ASC, p.id ASC",
      price_desc: "p.price_cents DESC, p.id ASC",
    }[filters.sort];
    const result = await pool.query(
      `SELECT p.id, p.title, p.description, p.price_cents, p.image_url, p.available_quantity,
              c.id AS category_id, c.name AS category_name, p.created_at
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.status = 'approved' AND p.available_quantity > 0
         AND ($1::text IS NULL OR p.search_document @@ plainto_tsquery('simple', $1))
         AND ($2::uuid IS NULL OR p.category_id = $2)
         AND ($3::integer IS NULL OR p.price_cents >= $3)
         AND ($4::integer IS NULL OR p.price_cents <= $4)
       ORDER BY ${sortSql} LIMIT $5 OFFSET $6`,
      [filters.q ?? null, filters.category ?? null, filters.minCents ?? null, filters.maxCents ?? null, filters.limit, filters.offset],
    );
    res.json({ products: result.rows });
  } catch (error) {
    next(error);
  }
});

app.get("/api/products/:id", async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const result = await pool.query(
      `SELECT p.id, p.title, p.description, p.price_cents, p.image_url, p.available_quantity,
              c.id AS category_id, c.name AS category_name, p.created_at
       FROM products p JOIN categories c ON c.id = p.category_id
       WHERE p.id = $1 AND p.status = 'approved'`,
      [id],
    );
    if (!result.rows[0]) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.json({ product: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.get("/api/cart", requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT ci.product_id, ci.quantity, p.title, p.price_cents, p.image_url, p.available_quantity
       FROM cart_items ci JOIN products p ON p.id = ci.product_id
       WHERE ci.user_id = $1 AND p.status = 'approved' ORDER BY p.title`,
      [req.session.user!.id],
    );
    res.json({ items: result.rows });
  } catch (error) {
    next(error);
  }
});

app.put("/api/cart/:productId", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    const productId = z.string().uuid().parse(req.params.productId);
    const { quantity } = z.object({ quantity: z.number().int().min(0).max(100) }).parse(req.body);
    if (quantity === 0) {
      await pool.query("DELETE FROM cart_items WHERE user_id = $1 AND product_id = $2", [req.session.user!.id, productId]);
      res.status(204).end();
      return;
    }
    const result = await pool.query(
      `INSERT INTO cart_items (user_id, product_id, quantity)
       SELECT $1, p.id, $3 FROM products p
       WHERE p.id = $2 AND p.status = 'approved' AND p.available_quantity >= $3
       ON CONFLICT (user_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity
       RETURNING product_id, quantity`,
      [req.session.user!.id, productId, quantity],
    );
    if (!result.rows[0]) {
      res.status(409).json({ error: "Product is unavailable or stock is insufficient" });
      return;
    }
    res.json({ item: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.get("/api/payments/methods", (_req, res) => {
  res.json({
    enabled: false,
    methods: [],
    message: "Payments are unavailable until a provider is configured and authorized.",
  });
});

app.post("/api/checkout", requireAuth, requireRole("buyer"), requireCsrf, (_req, res) => {
  res.status(503).json({
    error: "Checkout is unavailable because no payment provider has been configured.",
    code: "PAYMENTS_NOT_CONFIGURED",
  });
});

app.post("/api/seller/products", requireAuth, requireRole("seller"), requireCsrf, async (req, res, next) => {
  try {
    const input = z.object({
      categoryId: z.string().uuid(),
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().min(1).max(10_000),
      priceCents: z.number().int().positive().max(100_000_000),
      imageUrl: z.string().url().refine((value) => new URL(value).protocol === "https:").optional(),
      availableQuantity: z.number().int().min(0).max(1_000_000),
    }).parse(req.body);
    const product = await inTransaction(async (client) => {
      const created = await client.query(
        `INSERT INTO products (seller_id, category_id, title, description, price_cents, image_url, available_quantity)
         SELECT $1, c.id, $3, $4, $5, $6, $7
         FROM categories c WHERE c.id = $2 AND c.is_active = TRUE
         RETURNING id, title, status`,
        [
          req.session.user!.id,
          input.categoryId,
          input.title,
          input.description,
          input.priceCents,
          input.imageUrl ?? null,
          input.availableQuantity,
        ],
      );
      if (!created.rows[0]) return null;
      await client.query(
        "INSERT INTO audit_logs (actor_id, action, subject_type, subject_id) VALUES ($1, 'product.created', 'product', $2)",
        [req.session.user!.id, created.rows[0].id],
      );
      return created.rows[0];
    });
    if (!product) {
      res.status(400).json({ error: "Category is unavailable" });
      return;
    }
    res.status(201).json({ product });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/admin/sellers/:id/status", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const sellerId = z.string().uuid().parse(req.params.id);
    const { status } = z.object({ status: z.enum(["approved", "suspended"]) }).parse(req.body);
    const seller = await inTransaction(async (client) => {
      const updated = await client.query(
        "UPDATE users SET seller_status = $2, updated_at = now() WHERE id = $1 AND role = 'seller' RETURNING id, seller_status",
        [sellerId, status],
      );
      if (!updated.rows[0]) return null;
      await client.query(
        "INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata) VALUES ($1, $2, 'seller', $3, $4)",
        [req.session.user!.id, `seller.${status}`, sellerId, JSON.stringify({ status })],
      );
      return updated.rows[0];
    });
    if (!seller) {
      res.status(404).json({ error: "Seller not found" });
      return;
    }
    res.json({ seller });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/admin/products/:id/status", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const productId = z.string().uuid().parse(req.params.id);
    const { status } = z.object({ status: z.enum(["approved", "rejected", "suspended"]) }).parse(req.body);
    const product = await inTransaction(async (client) => {
      const updated = await client.query(
        "UPDATE products SET status = $2, updated_at = now() WHERE id = $1 RETURNING id, status",
        [productId, status],
      );
      if (!updated.rows[0]) return null;
      await client.query(
        "INSERT INTO audit_logs (actor_id, action, subject_type, subject_id, metadata) VALUES ($1, $2, 'product', $3, $4)",
        [req.session.user!.id, `product.${status}`, productId, JSON.stringify({ status })],
      );
      return updated.rows[0];
    });
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.json({ product });
  } catch (error) {
    next(error);
  }
});

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: "Invalid request", details: error.issues.map(({ path, message }) => ({ path, message })) });
    return;
  }
  if (typeof error === "object" && error !== null && "status" in error && error.status === 400) {
    res.status(400).json({ error: "Malformed request" });
    return;
  }
  console.error("Unhandled request error", error);
  res.status(500).json({ error: "Internal server error" });
});

export { app };

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}
