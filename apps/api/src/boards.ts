import { randomBytes } from "node:crypto";
import { Router } from "express";
import type { Pool } from "pg";
import { CreateBoardInputSchema, UpdateBoardInputSchema } from "@synccanvas/shared";
import type { Role } from "@synccanvas/shared";
import type { Auth } from "./auth.js";
import { BOARD_COLUMNS, displayBoard, resolveBoardAccess } from "./board-access.js";
import type { BoardAccess, BoardRecord } from "./board-access.js";
import { inTransaction } from "./db/transaction.js";
import { HttpError, forbidden, parseId, parseInput, parseShareToken } from "./http.js";
import { lockWorkspace, workspaceRole } from "./workspaces.js";

export function requireBoard(result: BoardAccess, authenticated: boolean) {
  if (result.status === "allowed") return result.board;
  if (result.status === "missing") throw new HttpError(404, "Board not found.");
  if (!authenticated) throw new HttpError(401, "Sign in or open a valid share link.");
  throw forbidden();
}

export const lockBoardWorkspace = `
  SELECT w.id FROM workspaces w JOIN boards b ON b.workspace_id = w.id WHERE b.id = $1 FOR UPDATE OF w
`;

export function boardsRouter(pool: Pool, auth: Auth) {
  const router = Router();

  router.get("/workspaces/:id/boards", async (request, response) => {
    const user = await auth.requireUser(request);
    const id = parseId(request.params.id);
    await workspaceRole(pool, id, user.id);
    const result = await pool.query<BoardRecord & { role: Role }>(`
      SELECT ${BOARD_COLUMNS}, m.role FROM boards b
      JOIN workspace_members m ON m.workspace_id = b.workspace_id AND m.user_id = $2
      WHERE b.workspace_id = $1 ORDER BY b.updated_at DESC, b.id
    `, [id, user.id]);
    response.json({ boards: result.rows.map((row) => displayBoard(row, row.role)) });
  });

  router.post("/workspaces/:id/boards", async (request, response) => {
    const user = await auth.requireUser(request);
    const id = parseId(request.params.id);
    const { title } = parseInput(CreateBoardInputSchema, request.body);
    const board = await inTransaction(pool, async (db) => {
      await lockWorkspace(db, id);
      const role = await workspaceRole(db, id, user.id);
      if (role === "viewer") throw forbidden();
      const result = await db.query<BoardRecord>(`
        INSERT INTO boards AS b (workspace_id, title, created_by) VALUES ($1, $2, $3)
        RETURNING ${BOARD_COLUMNS}
      `, [id, title, user.id]);
      return displayBoard(result.rows[0]!, role);
    });
    response.status(201).json({ board });
  });

  router.get("/boards/:id", async (request, response) => {
    const user = await auth.identity(request);
    const result = await resolveBoardAccess(user?.id ?? null, parseId(request.params.id), parseShareToken(request.query.shareToken), pool);
    response.set("Referrer-Policy", "no-referrer").json({ board: requireBoard(result, user !== null) });
  });

  router.patch("/boards/:id", async (request, response) => {
    const user = await auth.identity(request);
    const id = parseId(request.params.id);
    const token = parseShareToken(request.query.shareToken);
    const { title, shareRole } = parseInput(UpdateBoardInputSchema, request.body);
    const board = await inTransaction(pool, async (db) => {
      await db.query(lockBoardWorkspace, [id]);
      const result = await resolveBoardAccess(user?.id ?? null, id, token, db);
      const current = requireBoard(result, user !== null);
      if (current.role === "viewer" || (shareRole !== undefined && current.access !== "member")) throw forbidden();

      const changesLink = shareRole !== undefined
        && (shareRole !== current.shareRole || Boolean(shareRole) !== Boolean(current.shareToken));
      const nextRole = shareRole === undefined ? current.shareRole : shareRole;
      const nextToken = changesLink && nextRole ? randomBytes(32).toString("base64url") : null;
      const updated = await db.query<BoardRecord>(`
        UPDATE boards AS b SET title = COALESCE($2, title),
          share_role = CASE WHEN $3 THEN $4 ELSE share_role END,
          share_token = CASE WHEN $3 THEN $5 ELSE share_token END, updated_at = now()
        WHERE b.id = $1 RETURNING ${BOARD_COLUMNS}
      `, [id, title ?? null, changesLink, nextRole, nextToken]);
      return displayBoard(updated.rows[0]!, current.role, current.access);
    });
    response.json({ board });
  });

  router.delete("/boards/:id", async (request, response) => {
    const user = await auth.requireUser(request);
    const id = parseId(request.params.id);
    await inTransaction(pool, async (db) => {
      await db.query(lockBoardWorkspace, [id]);
      const board = requireBoard(await resolveBoardAccess(user.id, id, undefined, db), true);
      if (board.role !== "owner") throw forbidden();
      await db.query("DELETE FROM boards WHERE id = $1", [id]);
    });
    response.status(204).end();
  });

  return router;
}
