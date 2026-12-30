import { Redis } from "ioredis";
import { createApp } from "./app.js";
import { postgres } from "./db/pool.js";
import { readPort } from "./env.js";
import { startIndexer } from "./search/board-search.js";
import { configuredEmbeddings } from "./search/embeddings.js";

const host = process.env.API_HOST ?? "127.0.0.1";
const port = readPort("API_PORT", 4000);
postgres.on("error", () => console.warn("An idle PostgreSQL connection failed."));

const redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
  connectTimeout: 2_000,
  commandTimeout: 2_000,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 0,
});
// Readiness reports Redis failures without logging connection details.
redis.on("error", () => {});

const app = createApp(postgres, () => redis.ping(), {
  jwtSecret: process.env.JWT_SECRET,
  secureCookie: process.env.NODE_ENV === "production",
});
const stopIndexer = startIndexer(postgres, configuredEmbeddings());

const server = app.listen(port, host, () => console.info("SyncCanvas API listening."));
server.on("error", () => {
  stopIndexer();
  console.error("SyncCanvas API could not listen.");
  process.exitCode = 1;
  void postgres.end();
  redis.disconnect();
});

function shutdown() {
  stopIndexer();
  server.close(() => {
    void postgres.end();
    redis.disconnect();
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
