import pg from "pg";
import type { PoolConfig } from "pg";
import { readPort } from "../env.js";
export { inTransaction } from "./transaction.js";

export function createPool(options: PoolConfig = {}): pg.Pool {
  return new pg.Pool({
    host: process.env.POSTGRES_HOST ?? "127.0.0.1",
    port: readPort("POSTGRES_PORT", 5432),
    database: process.env.POSTGRES_DB ?? "synccanvas",
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    connectionTimeoutMillis: 2_000,
    ...options,
  });
}

export const postgres = createPool({ statement_timeout: 1_500, query_timeout: 2_000 });
