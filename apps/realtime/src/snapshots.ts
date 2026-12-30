import * as Y from "yjs";
import type { onRequestPayload } from "@hocuspocus/server";
import { resolveBoardAccess } from "@synccanvas/api/board-access";
import { createPool, inTransaction, postgres } from "@synccanvas/api/db";
import { SNAPSHOT_AUDIENCE, verifySessionClaims } from "@synccanvas/api/session";
import { findSnapshot, insertSnapshot } from "@synccanvas/api/snapshot-store";
import { BOARD_DOCUMENT_PREFIX, canonicalJson, decodeBoardState, reconcileBoard, snapshotCommandSchema,
  summarizeBoard, summarizeBoardState } from "@synccanvas/shared";
import type { Context } from "./server.js";

const MAX_AUTO_SNAPSHOTS = 30;
const SNAPSHOT_LOCK = 53432;
// A command holds its advisory lock while Hocuspocus may need the main pool.
const commandPool = createPool({ max: 4, statement_timeout: 1500, query_timeout: 2000 });
export const closeSnapshotCommands = () => commandPool.end();

export async function pruneAutoSnapshots(db: Pick<typeof postgres, "query">, boardId: string) {
  await db.query(`DELETE FROM board_snapshots WHERE id IN (
    SELECT id FROM board_snapshots WHERE board_id=$1 AND kind='auto'
    ORDER BY created_at DESC,id DESC OFFSET $2
  )`, [boardId, MAX_AUTO_SNAPSHOTS]);
}

export async function saveAutoSnapshot(boardId: string, intervalMs: number) {
  await inTransaction(postgres, async (db) => {
    const lock = await db.query("SELECT pg_try_advisory_xact_lock($1,hashtext($2)) AS locked", [SNAPSHOT_LOCK, boardId]);
    if (!lock.rows[0]?.locked) return;
    const result = await db.query<{ state: Buffer; previous: Buffer | null; recent: boolean | null }>(`
      SELECT saved.state, CASE WHEN NOT previous.recent THEN previous.state END AS previous, previous.recent
      FROM board_yjs_docs saved LEFT JOIN LATERAL (
        SELECT state, extract(epoch FROM (now()-created_at))*1000 < $2::numeric AS recent
        FROM board_snapshots WHERE board_id=saved.board_id ORDER BY created_at DESC,id DESC LIMIT 1
      ) previous ON true WHERE saved.board_id=$1
    `, [boardId, intervalMs]);
    const latest = result.rows[0];
    if (!latest || latest.recent || latest.previous?.equals(latest.state)) return;
    const graph = summarizeBoardState(latest.state);
    if (latest.previous) {
      if (canonicalJson(graph) === canonicalJson(summarizeBoardState(latest.previous))) return;
    } else if (graph.nodes.length + graph.edges.length === 0 && !Object.keys(graph.meta).length) {
      return;
    }
    await insertSnapshot(db, { boardId, state: latest.state, graph, kind: "auto", label: null, createdBy: null });
    await pruneAutoSnapshots(db, boardId);
  });
}

async function snapshotCommand({ request, instance }: onRequestPayload, key: Uint8Array) {
  if (request.method !== "POST") return { status: 405 };
  const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")?.[1];
  if (!token) return { status: 401 };
  const session = await verifySessionClaims(postgres, key, token, SNAPSHOT_AUDIENCE);
  if (!session) return { status: 401 };
  const parsed = snapshotCommandSchema.safeParse(session.claims.command);
  if (!parsed.success) return { status: 400 };
  const command = parsed.data;
  const { account } = session;
  const access = await resolveBoardAccess(account.id, command.boardId, command.shareToken, postgres);
  if (access.status === "missing") return { status: 404 };
  if (access.status !== "allowed") return { status: 403 };
  const { id: boardId, role } = access.board;
  const context: Context = { boardId, role, userId: account.id, userName: account.name, userColour: account.colour ?? "#8ad9c7" };
  if (command.action === "read") {
    const name = BOARD_DOCUMENT_PREFIX + boardId;
    const loaded = instance.documents.get(name);
    if (loaded) return { status: 200, body: { graph: summarizeBoard(loaded) } };
    const direct = await instance.openDirectConnection(name, context);
    try { return { status: 200, body: { graph: summarizeBoard(direct.document!) } }; }
    finally { await direct.disconnect({ unloadImmediately: false }); }
  }
  if (role === "viewer") return { status: 403 };
  const db = await commandPool.connect();
  let locked = false;
  let releaseError: Error | undefined;
  try {
    const lock = await db.query("SELECT pg_try_advisory_lock($1,hashtext($2)) AS locked", [SNAPSHOT_LOCK, boardId]);
    locked = !!lock.rows[0]?.locked;
    if (!locked) return { status: 409 };
    const saved = command.action === "restore" ? await findSnapshot(db, boardId, command.snapshotId) : null;
    if (command.action === "restore" && !saved) return { status: 404 };
    const target = saved && decodeBoardState(saved.state);
    const direct = await instance.openDirectConnection(BOARD_DOCUMENT_PREFIX + boardId, context)
      .catch((error: unknown) => { target?.destroy(); throw error; });
    try {
      const live = direct.document!;
      const state = Buffer.from(Y.encodeStateAsUpdate(live));
      const graph = summarizeBoard(live);
      if (command.action === "create") {
        const snapshot = await insertSnapshot(db, { boardId, label: command.label, kind: "manual", state, graph, createdBy: account.id });
        return { status: 201, body: { snapshot } };
      }
      // This insert is committed before Yjs is touched. The live state is checked
      // again inside the transaction so edits arriving during the insert are safe.
      const backup = await insertSnapshot(db, { boardId, label: "Before restore: " + (saved!.label ?? saved!.kind),
        kind: "pre_restore", state, graph, createdBy: account.id });
      let applied = false;
      await direct.transact((doc) => {
        if (!state.equals(Y.encodeStateAsUpdate(doc))) return;
        reconcileBoard(doc, target!);
        applied = true;
      });
      return applied ? { status: 200, body: { restoredSnapshotId: command.snapshotId, backup } } : { status: 409 };
    } finally {
      target?.destroy();
      await direct.disconnect();
    }
  } catch (error) {
    releaseError = new Error("Snapshot command failed");
    throw error;
  } finally {
    if (locked) {
      try { await db.query("SELECT pg_advisory_unlock($1,hashtext($2))", [SNAPSHOT_LOCK, boardId]); }
      catch { releaseError = new Error("Snapshot lock release failed"); }
    }
    db.release(releaseError);
  }
}

export async function handleSnapshotRequest(payload: onRequestPayload, key: Uint8Array) {
  if (payload.request.url !== "/internal/snapshot-command") return;
  const { response } = payload;
  try {
    const { status, body } = await snapshotCommand(payload, key);
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body ?? {}));
  } catch {
    console.error(JSON.stringify({ event: "snapshot_command_failed" }));
    response.writeHead(503, { "Cache-Control": "no-store" }).end();
  }
  // Stop Hocuspocus's default HTTP response after handling this route.
  throw null;
}
