import { SignJWT } from "jose";
import type { Pool } from "pg";
import { summarizeBoardState, type SnapshotCommand, type SnapshotGraph } from "@synccanvas/shared";
import { HttpError, forbidden } from "./http.js";
import { ISSUER, SNAPSHOT_AUDIENCE } from "./session.js";

type Session = { id: string; sessionId: string };

export async function boardCommand<T>(secret: string | undefined, user: Session, command: SnapshotCommand): Promise<T> {
  const key = new TextEncoder().encode(secret ?? "");
  if (key.length < 32) throw new HttpError(503, "The realtime board service is unavailable.");
  const ticket = await new SignJWT({ command }).setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER).setAudience(SNAPSHOT_AUDIENCE).setSubject(user.id).setJti(user.sessionId)
    .setIssuedAt().setExpirationTime("30s").sign(key);
  let response: Response;
  try {
    const endpoint = new URL("/internal/snapshot-command", process.env.REALTIME_INTERNAL_URL ?? "http://127.0.0.1:1234");
    response = await fetch(endpoint, { method: "POST", headers: { authorization: "Bearer " + ticket },
      redirect: "error", signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new HttpError(503, "The realtime board service did not respond.");
  }
  if (response.status === 403 || response.status === 401) throw forbidden();
  if (response.status === 404) throw new HttpError(404, "Board or snapshot not found.");
  if (response.status === 409) throw new HttpError(409, "The board changed or another history operation is in progress. Check history and try again.");
  if (!response.ok) throw new HttpError(503, "The realtime board service is unavailable.");
  try { return await response.json() as T; }
  catch { throw new HttpError(503, "The realtime board service returned an invalid response."); }
}

export async function persistedGraph(db: Pick<Pool, "query">, boardId: string): Promise<SnapshotGraph> {
  const result = await db.query<{ state: Buffer }>("SELECT state FROM board_yjs_docs WHERE board_id=$1", [boardId]);
  const row = result.rows[0];
  return row ? summarizeBoardState(row.state) : { nodes: [], edges: [], meta: {} };
}

export async function liveGraph(db: Pool, secret: string | undefined, user: Session, boardId: string, shareToken?: string) {
  try {
    const result = await boardCommand<{ graph: SnapshotGraph }>(secret, user, { action: "read", boardId, shareToken });
    return result.graph;
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 503) throw error;
    return persistedGraph(db, boardId);
  }
}
