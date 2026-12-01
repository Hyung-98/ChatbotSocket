import { execSync } from "node:child_process";
import { Client } from "pg";
import { E2E_DATABASE_URL } from "../../playwright.config";

/**
 * Prepares the E2E database without destroying anything: creates it if missing, then
 * applies migrations. Tests don't need an empty database (each one signs in as a new
 * guest). As a guard against pointing this at real data, the name must end in _e2e/_test.
 */
export default async function globalSetup() {
  const url = new URL(E2E_DATABASE_URL);
  const dbName = url.pathname.replace(/^\//, "");
  if (!/^[A-Za-z0-9_]+_(e2e|test)$/.test(dbName)) {
    throw new Error(`Refusing to use "${dbName}": E2E_DATABASE_URL must name a throwaway *_e2e or *_test database.`);
  }

  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (!rowCount) await client.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await client.end();
  }

  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL, DATABASE_URL_UNPOOLED: "" },
  });
}
