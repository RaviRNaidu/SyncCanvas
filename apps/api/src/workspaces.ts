import { Router } from "express";
import type { Pool } from "pg";
import {
  CreateWorkspaceInputSchema, InviteMemberInputSchema, UpdateMemberInputSchema,
} from "@synccanvas/shared";
import type { Role, Workspace, WorkspaceMember } from "@synccanvas/shared";
import type { Auth } from "./auth.js";
import { inTransaction } from "./db/transaction.js";
import { HttpError, forbidden, parseId, parseInput } from "./http.js";

type Database = Pick<Pool, "query">;

export async function workspaceRole(db: Database, id: string, userId: string): Promise<Role> {
  const result = await db.query<{ role: Role | null }>(`
    SELECT m.role FROM workspaces w
    LEFT JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $2 WHERE w.id = $1
  `, [id, userId]);
  if (!result.rows[0]) throw new HttpError(404, "Workspace not found.");
  if (!result.rows[0].role) throw forbidden();
  return result.rows[0].role;
}

export async function lockWorkspace(db: Database, id: string) {
  await db.query("SELECT id FROM workspaces WHERE id = $1 FOR UPDATE", [id]);
}

async function requireOwner(db: Database, id: string, userId: string) {
  if (await workspaceRole(db, id, userId) !== "owner") throw forbidden();
}

export function workspacesRouter(pool: Pool, auth: Auth) {
  const router = Router();

  router.get("/workspaces", async (request, response) => {
    const { id } = await auth.requireUser(request);
    const result = await pool.query<Workspace>(`
      SELECT w.id, w.name, w.owner_id AS "ownerId", m.role
      FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
      WHERE m.user_id = $1 ORDER BY w.created_at, w.id
    `, [id]);
    response.json({ workspaces: result.rows });
  });

  router.post("/workspaces", async (request, response) => {
    const { id } = await auth.requireUser(request);
    const { name } = parseInput(CreateWorkspaceInputSchema, request.body);
    const workspace = await inTransaction(pool, async (db) => {
      const result = await db.query<Omit<Workspace, "role">>(`
        INSERT INTO workspaces (name, owner_id) VALUES ($1, $2) RETURNING id, name, owner_id AS "ownerId"
      `, [name, id]);
      const created = result.rows[0]!;
      await db.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')", [created.id, id]);
      return { ...created, role: "owner" };
    });
    response.status(201).json({ workspace });
  });

  router.get("/workspaces/:id/members", async (request, response) => {
    const user = await auth.requireUser(request);
    const id = parseId(request.params.id);
    await requireOwner(pool, id, user.id);
    const result = await pool.query<WorkspaceMember>(`
      SELECT u.id, u.email, u.name, m.role FROM workspace_members m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = $1
      ORDER BY (m.role = 'owner') DESC, m.joined_at, u.id
    `, [id]);
    response.json({ members: result.rows });
  });

  router.post("/workspaces/:id/members", async (request, response) => {
    const user = await auth.requireUser(request);
    const id = parseId(request.params.id);
    const { email, role } = parseInput(InviteMemberInputSchema, request.body);
    const member = await inTransaction(pool, async (db) => {
      await lockWorkspace(db, id);
      await requireOwner(db, id, user.id);
      const account = (await db.query<Omit<WorkspaceMember, "role">>(
        "SELECT id, email, name FROM users WHERE email = $1", [email],
      )).rows[0];
      if (!account) throw new HttpError(404, "No registered user has this email.");
      const inserted = await db.query(`
        INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)
        ON CONFLICT (workspace_id, user_id) DO NOTHING
      `, [id, account.id, role]);
      if (!inserted.rowCount) throw new HttpError(409, "This user is already a workspace member.");
      return { ...account, role };
    });
    response.status(201).json({ member });
  });

  router.patch("/workspaces/:id/members/:userId", async (request, response) => {
    const actor = await auth.requireUser(request);
    const id = parseId(request.params.id);
    const userId = parseId(request.params.userId);
    const { role } = parseInput(UpdateMemberInputSchema, request.body);
    const member = await inTransaction(pool, async (db) => {
      await lockWorkspace(db, id);
      await requireOwner(db, id, actor.id);
      if (await workspaceRole(db, id, userId).catch(memberNotFound) === "owner") {
        throw new HttpError(409, "The workspace owner's role cannot be changed.");
      }
      const result = await db.query<WorkspaceMember>(`
        UPDATE workspace_members AS m SET role = $3 FROM users u
        WHERE m.workspace_id = $1 AND m.user_id = $2 AND u.id = m.user_id
        RETURNING u.id, u.email, u.name, m.role
      `, [id, userId, role]);
      return result.rows[0]!;
    });
    response.json({ member });
  });

  router.delete("/workspaces/:id/members/:userId", async (request, response) => {
    const actor = await auth.requireUser(request);
    const id = parseId(request.params.id);
    const userId = parseId(request.params.userId);
    await inTransaction(pool, async (db) => {
      await lockWorkspace(db, id);
      await requireOwner(db, id, actor.id);
      if (await workspaceRole(db, id, userId).catch(memberNotFound) === "owner") {
        throw new HttpError(409, "The workspace owner cannot be removed.");
      }
      await db.query("DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [id, userId]);
    });
    response.status(204).end();
  });
  return router;
}

function memberNotFound(error: unknown): never {
  if (error instanceof HttpError && error.status === 403) throw new HttpError(404, "Member not found.");
  throw error;
}
