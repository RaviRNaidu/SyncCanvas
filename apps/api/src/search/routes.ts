import { Router } from "express";
import { z } from "zod";
import type { Pool } from "pg";
import type { Auth } from "../auth.js";
import { resolveBoardAccess } from "../board-access.js";
import { liveGraph, persistedGraph } from "../board-state.js";
import { requireBoard } from "../boards.js";
import { forbidden, parseId, parseInput, parseShareToken } from "../http.js";
import { scheduleIndex, searchBoard } from "./board-search.js";
import type { Embedder } from "./embeddings.js";

const querySchema = z.strictObject({
  q: z.string().trim().min(1).max(300),
  limit: z.coerce.number().int().min(1).max(30).default(10),
});

export function searchRouter(pool: Pool, auth: Auth, secret: string | undefined, embed?: Embedder) {
  const router = Router();
  router.get("/boards/:id/search", async (req, res) => {
    const user = await auth.identity(req);
    const share = parseShareToken(req.query.shareToken);
    const board = requireBoard(await resolveBoardAccess(user?.id ?? null, parseId(req.params.id), share, pool), !!user);
    const { q, limit } = parseInput(querySchema, { q: req.query.q, limit: req.query.limit });
    const graph = user ? await liveGraph(pool, secret, user, board.id, share) : await persistedGraph(pool, board.id);
    res.json(await searchBoard(pool, board, graph.nodes, q, limit, embed));
  });

  router.post("/boards/:id/search/reindex", async (req, res) => {
    const user = await auth.requireUser(req);
    const board = requireBoard(await resolveBoardAccess(user.id, parseId(req.params.id), parseShareToken(req.query.shareToken), pool), true);
    if (board.role === "viewer") throw forbidden();
    if (!embed) { res.json({ queued: false, mode: "keyword" }); return; }
    await scheduleIndex(pool, board.id);
    res.status(202).json({ queued: true, mode: "semantic" });
  });
  return router;
}
