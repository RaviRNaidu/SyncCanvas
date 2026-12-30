import { Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { snapshotLabelSchema, type SnapshotCommand } from "@synccanvas/shared";
import type { Auth } from "./auth.js";
import { resolveBoardAccess } from "./board-access.js";
import { boardCommand } from "./board-state.js";
import { requireBoard } from "./boards.js";
import { forbidden, HttpError, parseId, parseInput, parseShareToken } from "./http.js";
import { listSnapshots, snapshotDetail } from "./snapshot-store.js";

const checkpoint = z.strictObject({ label: snapshotLabelSchema });

export function snapshotsRouter(pool: Pool, auth: Auth, secret: string | undefined) {
  const router = Router();

  router.get("/boards/:id/snapshots", async (req, res) => {
    const user = await auth.identity(req);
    const board = requireBoard(await resolveBoardAccess(user?.id ?? null, parseId(req.params.id), parseShareToken(req.query.shareToken), pool), !!user);
    res.json({ snapshots: await listSnapshots(pool, board.id) });
  });

  router.get("/boards/:id/snapshots/:sid", async (req, res) => {
    const user = await auth.identity(req);
    const board = requireBoard(await resolveBoardAccess(user?.id ?? null, parseId(req.params.id), parseShareToken(req.query.shareToken), pool), !!user);
    const detail = await snapshotDetail(pool, board.id, parseId(req.params.sid));
    if (!detail) throw new HttpError(404, "Snapshot not found.");
    res.json(detail);
  });

  async function runCommand(user: Awaited<ReturnType<Auth["requireUser"]>>, command: SnapshotCommand) {
    const board = requireBoard(await resolveBoardAccess(user.id, command.boardId, command.shareToken, pool), true);
    if (board.role === "viewer") throw forbidden();
    return boardCommand(secret, user, { ...command, boardId: board.id });
  }

  router.post("/boards/:id/snapshots", async (req, res) => {
    const user = await auth.requireUser(req);
    const { label } = parseInput(checkpoint, req.body);
    res.status(201).json(await runCommand(user, {
      action: "create", boardId: parseId(req.params.id), shareToken: parseShareToken(req.query.shareToken), label,
    }));
  });

  router.post("/boards/:id/snapshots/:sid/restore", async (req, res) => {
    const user = await auth.requireUser(req);
    res.json(await runCommand(user, {
      action: "restore", boardId: parseId(req.params.id), shareToken: parseShareToken(req.query.shareToken),
      snapshotId: parseId(req.params.sid),
    }));
  });

  return router;
}
