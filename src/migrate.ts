import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "./config.js";

const direction = process.argv[2];
if (direction !== "up" && direction !== "down") {
  throw new Error("Usage: node dist/migrate.js up|down");
}

const client = new pg.Client({
  connectionString: config.DATABASE_URL,
  ssl: config.NODE_ENV === "production" ? { rejectUnauthorized: true } : undefined,
});
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationPath = path.join(root, "migrations", `001_initial_schema.${direction}.sql`);

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query(await readFile(migrationPath, "utf8"));
  await client.query("COMMIT");
  console.log(`Migration ${direction} completed`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
