import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import type { Account, Board, CanvasEdge, CanvasNode, Workspace } from "@synccanvas/shared";
import { canonicalJson, graphRoots, summarizeBoard } from "@synccanvas/shared";
import { createApp } from "../apps/api/src/app.js";
import { createPool } from "../apps/api/src/db/pool.js";
import { inTransaction } from "../apps/api/src/db/transaction.js";
import { persistedGraph } from "../apps/api/src/board-state.js";

type Session = { token: string; user: Account };
export const ports = [1234, 1235, 1235] as const;
export const hashGraph = (graph: ReturnType<typeof summarizeBoard>) => createHash("sha256").update(canonicalJson(graph)).digest("hex");

export async function waitFor(label: string, predicate: () => boolean | Promise<boolean>, timeout = 20000) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    if (await predicate()) return;
    await delay(8);
  }
  throw new Error("Timed out waiting for " + label);
}

export function setNode(doc: Y.Doc, node: Omit<CanvasNode, "createdBy" | "updatedAt">, actor: string) {
  const map = new Y.Map<unknown>();
  graphRoots(doc).nodes.set(node.id, map);
  const { title, body, meta, ...fields } = node;
  for (const [key, value] of Object.entries(fields)) map.set(key, value);
  map.set("title", new Y.Text(title));
  map.set("body", new Y.Text(body));
  map.set("meta", new Y.Map(Object.entries(meta ?? {})));
  map.set("createdBy", actor);
  map.set("updatedAt", "2026-01-01T00:00:00Z");
  return map;
}

export function setEdge(doc: Y.Doc, edge: CanvasEdge) {
  const map = new Y.Map<unknown>();
  graphRoots(doc).edges.set(edge.id, map);
  for (const [key, value] of Object.entries(edge)) map.set(key, key === "label" ? new Y.Text(edge.label) : value);
}

export type Fixture = {
  connect(index: number, port?: number): HocuspocusProvider;
  board: Board; owner: Account;
  persistence(doc: Y.Doc): Promise<void>;
  keepFor(email: string): Promise<void>;
};

export async function withBoard(title: string, names: string[], run: (fixture: Fixture) => Promise<void>) {
  const db = createPool();
  const http = createApp(db, async () => "PONG", { jwtSecret: process.env.JWT_SECRET, secureCookie: false, dryRun: true }).listen(0, "127.0.0.1");
  const sessions: Session[] = [];
  const providers: HocuspocusProvider[] = [];
  let workspace: Workspace | undefined;
  let retained = false;
  try {
    await once(http, "listening");
    const address = http.address();
    assert(address && typeof address !== "string");
    const port = address.port;
    async function post<T>(path: string, body: object, status: number, token?: string): Promise<T> {
      const response = await fetch("http://127.0.0.1:" + port + "/api/v1" + path, {
        method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, status, path + " failed");
      return response.json() as Promise<T>;
    }
    for (const name of names) sessions.push(await post<Session>("/auth/register", {
      name, email: randomUUID() + "@example.test", password: randomUUID(),
    }, 201));
    const owner = sessions[0]!;
    ({ workspace } = await post<{workspace: Workspace}>("/workspaces", { name: title }, 201, owner.token));
    for (const guest of sessions.slice(1)) await post("/workspaces/" + workspace.id + "/members", {
      email: guest.user.email, role: "editor",
    }, 201, owner.token);
    const { board } = await post<{ board: Board }>("/workspaces/" + workspace.id + "/boards", { title }, 201, owner.token);
    await run({
      board, owner: owner.user,
      connect(index, port = ports[index % ports.length]) {
        const session = sessions[index]!;
        const provider = new HocuspocusProvider({
          url: "ws://127.0.0.1:" + port, name: "board:" + board.id, token: session.token, document: new Y.Doc(),
          onAuthenticationFailed: () => { console.error("Benchmark fixture authentication failed."); },
        });
        providers.push(provider);
        return provider;
      },
      async persistence(doc) {
        const expected = hashGraph(summarizeBoard(doc));
        await waitFor("Postgres state", async () => hashGraph(await persistedGraph(db, board.id)) === expected);
      },
      async keepFor(email) {
        const target = await db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [email.trim().toLowerCase()]);
        const user = target.rows[0]?.id;
        if (!user) throw new Error("STRESS_BOARD_OWNER_EMAIL must identify an existing workspace account.");
        await inTransaction(db, async (client) => {
          await client.query("UPDATE workspaces SET owner_id=$2 WHERE id=$1", [workspace!.id, user]);
          await client.query("UPDATE boards SET created_by=$2 WHERE id=$1", [board.id, user]);
          await client.query("INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'owner')", [workspace!.id, user]);
        });
        retained = true;
      },
    });
  } finally {
    for (const provider of providers) {
      provider.destroy();
      provider.document.destroy();
    }
    await new Promise<void>((resolve) => http.close(() => resolve()));
    try {
      if (workspace && !retained) await db.query("DELETE FROM workspaces WHERE id=$1", [workspace.id]);
      await db.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [sessions.map(({ user }) => user.id)]);
    } finally { await db.end(); }
  }
}
