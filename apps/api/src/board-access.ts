import type { Pool } from "pg";
import { z } from "zod";
import type { Board, CollaboratorRole, Role } from "@synccanvas/shared";
import { postgres } from "./db/pool.js";

export interface BoardRecord {
  id: string;
  workspaceId: string;
  title: string;
  updatedAt: Date;
  shareRole: CollaboratorRole | null;
  shareToken: string | null;
}

export const BOARD_COLUMNS = `b.id, b.workspace_id AS "workspaceId", b.title,
  b.updated_at AS "updatedAt", b.share_role AS "shareRole", b.share_token AS "shareToken"`;

export function displayBoard(row: BoardRecord, role: Role, access: Board["access"] = "member"): Board {
  const canManageLink = access === "member" && role !== "viewer";
  return {
    id: row.id, workspaceId: row.workspaceId, title: row.title, updatedAt: row.updatedAt.toISOString(),
    role, access,
    shareRole: canManageLink || access === "share" ? row.shareRole : null,
    shareToken: canManageLink ? row.shareToken : null,
  };
}

export type BoardAccess = { status: "missing" } | { status: "denied" } | { status: "allowed"; board: Board };
const uuid = z.uuid();

export async function resolveBoardAccess(
  userId: string | null,
  boardId: string,
  shareToken?: string,
  db: Pick<Pool, "query"> = postgres,
): Promise<BoardAccess> {
  if (!uuid.safeParse(boardId).success) return { status: "missing" };
  if (userId !== null && !uuid.safeParse(userId).success) return { status: "denied" };

  const result = await db.query<BoardRecord & { memberRole: Role | null; validLink: boolean }>(`
    SELECT ${BOARD_COLUMNS}, m.role AS "memberRole",
      COALESCE(b.share_token = $3 AND b.share_role IS NOT NULL, false) AS "validLink"
    FROM boards b
    LEFT JOIN workspace_members m ON m.workspace_id = b.workspace_id AND m.user_id = $1
    WHERE b.id = $2
  `, [userId, boardId, shareToken ?? null]);
  const row = result.rows[0];
  if (!row) return { status: "missing" };
  if (row.memberRole) return { status: "allowed", board: displayBoard(row, row.memberRole) };
  if (row.validLink && row.shareRole) {
    return { status: "allowed", board: displayBoard(row, userId ? row.shareRole : "viewer", "share") };
  }
  return { status: "denied" };
}
