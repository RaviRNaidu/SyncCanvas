import { Router } from "express";
import { z } from "zod";
import type { Pool } from "pg";
import { AiActionSchema } from "@synccanvas/shared";
import type { Auth } from "../auth.js";
import { resolveBoardAccess } from "../board-access.js";
import { liveGraph } from "../board-state.js";
import { requireBoard } from "../boards.js";
import { forbidden, HttpError, parseId, parseInput, parseShareToken } from "../http.js";
import { searchBoard } from "../search/board-search.js";
import type { Embedder } from "../search/embeddings.js";
import type { Complete } from "./provider.js";
import { applyActions, editActions, runWorkflow, selectContext } from "./workflows.js";

const inputSchema = z.strictObject({
  prompt: z.string().trim().max(3000).optional(),
  selectedNodeIds: z.array(z.string().min(1).max(256)).min(1).max(80).optional(),
});

export function aiRouter(pool: Pool, auth: Auth, options: { secret?: string; embed?: Embedder; dryRun: boolean; complete?: Complete }) {
  const router = Router();

  router.post("/boards/:id/ai/:action", async (req, res) => {
    const user = await auth.requireUser(req);
    const action = parseInput(AiActionSchema, req.params.action);
    const shareToken = parseShareToken(req.query.shareToken);
    const board = requireBoard(await resolveBoardAccess(user.id, parseId(req.params.id), shareToken, pool), true);
    if (editActions.has(action) && board.role === "viewer") throw forbidden();
    const input = parseInput(inputSchema, req.body ?? {});
    const prompt = input.prompt ?? "";
    if (action === "prompt-to-nodes" && !prompt) throw new HttpError(400, "Describe what to add to the canvas.");
    const started = performance.now();
    let count = 0;
    const audit = async (output: object) => {
      const result = await pool.query<{ id: string }>(`INSERT INTO ai_runs
        (board_id,user_id,action_type,prompt,input_object_count,output_json,latency_ms)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [board.id, user.id, action, prompt || null, count, output, Math.round(performance.now() - started)]);
      return result.rows[0]!.id;
    };

    let result;
    try {
      const graph = await liveGraph(pool, options.secret, user, board.id, shareToken);
      let ranked: string[] = [];
      if (action === "summary" && !input.selectedNodeIds && graph.nodes.length > 12) {
        const retrieval = await searchBoard(pool, board, graph.nodes, prompt || board.title + " decisions themes open questions",
          16, options.embed).catch(() => searchBoard(pool, board, graph.nodes, prompt || board.title, 16));
        ranked = retrieval.hits.map((hit) => hit.id);
      }
      const context = selectContext(graph, action, input.selectedNodeIds, ranked);
      count = context.nodes.length + context.edges.length;
      const output = await runWorkflow(action, { ...context, graph, prompt }, options.dryRun, options.complete);
      result = { output, referencedNodeIds: context.nodes.map((node) => node.id).slice(0, 16) };
    } catch (error) {
      await audit({ error: error instanceof HttpError ? error.message : "The workflow failed." });
      throw error;
    }
    const runId = await audit(result.output);
    res.json({ ...result, action, mode: options.dryRun ? "dry-run" : "groq", runId });
  });

  router.get("/boards/:id/ai/runs", async (req, res) => {
    const user = await auth.requireUser(req);
    const board = requireBoard(await resolveBoardAccess(user.id, parseId(req.params.id), parseShareToken(req.query.shareToken), pool), true);
    const result = await pool.query(`SELECT id,action_type AS action,applied,discarded_at IS NOT NULL AS discarded,
      (output_json ? 'error') AS failed, input_object_count AS "inputObjectCount",latency_ms AS "latencyMs",created_at AS "createdAt"
      FROM ai_runs WHERE board_id=$1 ORDER BY created_at DESC,id DESC LIMIT 30`, [board.id]);
    res.json({ runs: result.rows });
  });

  router.post("/boards/:id/ai/runs/:runId/:decision", async (req, res) => {
    const user = await auth.requireUser(req);
    const board = requireBoard(await resolveBoardAccess(user.id, parseId(req.params.id), parseShareToken(req.query.shareToken), pool), true);
    if (board.role === "viewer") throw forbidden();
    const decision = parseInput(z.enum(["mark-applied", "discard"]), req.params.decision);
    const runId = parseId(req.params.runId);
    const own = await pool.query<{ action_type: string }>("SELECT action_type FROM ai_runs WHERE id=$1 AND board_id=$2 AND user_id=$3",
      [runId, board.id, user.id]);
    const action = AiActionSchema.safeParse(own.rows[0]?.action_type);
    if (!action.success) throw new HttpError(404, "AI run not found.");
    if (!applyActions.has(action.data)) throw new HttpError(409, "This run is for inspection only.");
    const applied = decision === "mark-applied";
    const result = await pool.query(`UPDATE ai_runs SET applied=$4,
      discarded_at=CASE WHEN $4 THEN NULL ELSE COALESCE(discarded_at,now()) END
      WHERE id=$1 AND board_id=$2 AND user_id=$3 AND output_json ? 'patch'
        AND (CASE WHEN $4 THEN discarded_at IS NULL ELSE NOT applied END)`, [runId, board.id, user.id, applied]);
    if (!result.rowCount) throw new HttpError(409, "This AI preview is no longer pending.");
    res.status(204).end();
  });

  return router;
}
