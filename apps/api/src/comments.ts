import { Router } from "express";
import { z } from "zod";
import type { Pool } from "pg";
import type { Auth } from "./auth.js";
import { resolveBoardAccess } from "./board-access.js";
import { lockBoardWorkspace, requireBoard } from "./boards.js";
import { inTransaction } from "./db/transaction.js";
import { forbidden, HttpError, parseId, parseInput, parseShareToken } from "./http.js";

const body = z.string().trim().min(1).max(4000);
const create = z.union([
  z.strictObject({ body, nodeId: z.string().min(1).max(256) }),
  z.strictObject({ body, anchorX: z.number(), anchorY: z.number() }),
  z.strictObject({ body, parentId: z.uuid() }),
]);
const update = z.strictObject({ body: body.optional(), resolved: z.boolean().optional() })
  .refine((value) => value.body !== undefined || value.resolved !== undefined);
const columns = `c.id, c.board_id AS "boardId", c.node_id AS "nodeId", c.anchor_x AS "anchorX",
  c.anchor_y AS "anchorY", c.parent_id AS "parentId", c.author_id AS "authorId", u.name AS "authorName",
  c.body, c.resolved, c.created_at AS "createdAt"`;

export function commentsRouter(pool: Pool, auth: Auth) {
  const router = Router();
  router.get("/boards/:id/comments", async (req, res) => {
    const user = await auth.identity(req);
    const id = parseId(req.params.id);
    requireBoard(await resolveBoardAccess(user?.id ?? null, id, parseShareToken(req.query.shareToken), pool), !!user);
    const result = await pool.query(`SELECT ${columns} FROM comments c JOIN users u ON u.id=c.author_id
      WHERE c.board_id=$1 ORDER BY c.created_at,c.id`, [id]);
    res.json({ comments: result.rows });
  });

  router.post("/boards/:id/comments", async (req, res) => {
    const user = await auth.requireUser(req);
    const id = parseId(req.params.id);
    const input = parseInput(create, req.body);
    const comment = await inTransaction(pool, async (db) => {
      await db.query(lockBoardWorkspace, [id]);
      requireBoard(await resolveBoardAccess(user.id, id, undefined, db), true);
      if ("parentId" in input) {
        const parent = await db.query("SELECT id FROM comments WHERE board_id=$1 AND id=$2 AND parent_id IS NULL", [id, input.parentId]);
        if (!parent.rowCount) throw new HttpError(404, "Thread not found.");
      }
      const result = await db.query(`WITH created AS (INSERT INTO comments
        (board_id,author_id,body,node_id,anchor_x,anchor_y,parent_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *)
        SELECT ${columns} FROM created c JOIN users u ON u.id=c.author_id`, [id, user.id, input.body,
        "nodeId" in input ? input.nodeId : null, "anchorX" in input ? input.anchorX : null,
        "anchorY" in input ? input.anchorY : null, "parentId" in input ? input.parentId : null]);
      return result.rows[0];
    });
    res.status(201).json({ comment });
  });

  router.patch("/comments/:cid", async (req, res) => {
    const user = await auth.requireUser(req);
    const cid = parseId(req.params.cid);
    const input = parseInput(update, req.body);
    const comment = await inTransaction(pool, async (db) => {
      const existing = (await db.query("SELECT board_id,author_id,parent_id FROM comments WHERE id=$1", [cid])).rows[0];
      if (!existing) throw new HttpError(404, "Comment not found.");
      await db.query(lockBoardWorkspace, [existing.board_id]);
      const board = requireBoard(await resolveBoardAccess(user.id, existing.board_id, undefined, db), true);
      const own = user.id === existing.author_id;
      if ((!own && input.body !== undefined) || (!own && board.role === "viewer")) throw forbidden();
      if (input.resolved !== undefined && existing.parent_id) throw new HttpError(400, "Resolve the thread instead of a reply.");
      const result = await db.query(`WITH changed AS (UPDATE comments SET body=COALESCE($2,body),
        resolved=COALESCE($3,resolved) WHERE id=$1 RETURNING *) SELECT ${columns} FROM changed c
        JOIN users u ON u.id=c.author_id`, [cid, input.body, input.resolved]);
      return result.rows[0];
    });
    res.json({ comment });
  });
  return router;
}
