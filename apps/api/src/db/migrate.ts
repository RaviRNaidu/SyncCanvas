import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { createPool } from "./pool.js";

const migrationDirectory = new URL("../../src/db/", import.meta.url);

async function migrate(pool: Pool): Promise<void> {
  const migrations = (await readdir(migrationDirectory))
    .filter((name) => /^\d{3}_.+\.sql$/.test(name))
    .sort();
  if (migrations.length === 0) {
    throw new Error("No migration files found");
  }

  const applied: string[] = [];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(53431, 1)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const result = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    const completed = new Set(result.rows.map((row) => row.name));
    for (const name of migrations) {
      if (completed.has(name)) continue;

      const sql = await readFile(new URL(name, migrationDirectory), "utf8");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      applied.push(name);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  console.info(applied.length ? `Applied: ${applied.join(", ")}` : "No pending migrations.");
}

try {
  const pool = createPool();
  try {
    await migrate(pool);
  } finally {
    await pool.end();
  }
} catch (error) {
  const code = error instanceof Error && "code" in error && typeof error.code === "string"
    && /^[A-Z0-9_]+$/.test(error.code) ? ` (${error.code})` : "";
  console.error(`Database migration failed${code}.`);
  process.exitCode = 1;
}
