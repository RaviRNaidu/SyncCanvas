import express from "express";
import type { Pool } from "pg";
import { HEALTH_PATH } from "@synccanvas/shared";
import type { HealthResponse, ServiceStatus } from "@synccanvas/shared";
import { createAuth } from "./auth.js";
import { boardsRouter } from "./boards.js";
import { commentsRouter } from "./comments.js";
import { snapshotsRouter } from "./snapshots.js";
import { aiRouter } from "./ai/routes.js";
import type { Complete } from "./ai/provider.js";
import { searchRouter } from "./search/routes.js";
import { configuredEmbeddings, type Embedder } from "./search/embeddings.js";
import { handleError } from "./http.js";
import { workspacesRouter } from "./workspaces.js";

async function checkService(probe: () => Promise<boolean>): Promise<ServiceStatus> {
  try {
    return (await probe()) ? "up" : "down";
  } catch {
    return "down";
  }
}

export function createApp(pool: Pool, pingRedis: () => Promise<string>, options: {
  jwtSecret: string | undefined;
  secureCookie: boolean;
  dryRun?: boolean;
  complete?: Complete;
  embed?: Embedder;
}) {
  const app = express();
  app.disable("x-powered-by");
  app.get(HEALTH_PATH, async (_request, response) => {
    const [postgresStatus, redisStatus] = await Promise.all([
      checkService(async () => (await pool.query("SELECT 1 AS ok")).rows[0]?.ok === 1),
      checkService(async () => (await pingRedis()) === "PONG"),
    ]);
    const ready = postgresStatus === "up" && redisStatus === "up";
    const body: HealthResponse = {
      status: ready ? "ready" : "unavailable",
      checks: { postgres: postgresStatus, redis: redisStatus },
    };
    response.set("Cache-Control", "no-store").status(ready ? 200 : 503).json(body);
  });

  const api = express.Router();
  api.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  api.use(express.json({ limit: "16kb" }));
  const auth = createAuth(pool, options.jwtSecret, options.secureCookie);
  api.use("/auth", auth.router);
  api.use(workspacesRouter(pool, auth), boardsRouter(pool, auth), commentsRouter(pool, auth), snapshotsRouter(pool, auth, options.jwtSecret));
  const embed = options.embed ?? configuredEmbeddings();
  api.use(searchRouter(pool, auth, options.jwtSecret, embed), aiRouter(pool, auth, {
    secret: options.jwtSecret, embed, dryRun: options.dryRun ?? process.env.AI_DRY_RUN !== "false", complete: options.complete,
  }));
  api.use((_request, response) => response.status(404).json({ error: { message: "Endpoint not found." } }));
  app.use("/api/v1", api);
  app.use(handleError);
  return app;
}
