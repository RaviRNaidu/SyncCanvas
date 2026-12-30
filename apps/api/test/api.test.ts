import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import * as Y from "yjs";
import type { Pool } from "pg";
import { graphRoots } from "@synccanvas/shared";
import type { Account, Board, Workspace, WorkspaceMember } from "@synccanvas/shared";
import { createApp } from "../src/app.js";
import { persistedGraph } from "../src/board-state.js";
import { createPool } from "../src/db/pool.js";
import { indexBoard, scheduleIndex, searchBoard, startIndexer } from "../src/search/board-search.js";

const schema = `api_test_${randomUUID().replaceAll("-", "")}`;
const admin = createPool();
const password = randomBytes(18).toString("hex");
let schemaCreated = false;
let db: Pool | undefined;
let server: Server | undefined;
let base: string;
let redisReady = true;

type Session = { user: Account; token: string; cookie: string };
let owner: Session;
let outsider: Session;
let viewer: Session;
let workspace: Workspace;
let board: Board;

async function request(method: string, path: string, token?: string, body?: object, cookie?: string) {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (cookie) headers.set("Cookie", cookie);
  if (body) headers.set("Content-Type", "application/json");
  return fetch(`${base}${path}`, { method, headers, body: body && JSON.stringify(body) });
}

async function json<T>(response: Response, status: number): Promise<T> {
  assert.equal(response.status, status);
  return response.json() as Promise<T>;
}

async function register(name: string): Promise<Session> {
  const email = `${name}@example.test`;
  const response = await request("POST", "/auth/register", undefined, { name, email, password });
  const { user, token } = await json<{ user: Account; token: string }>(response, 201);
  const cookie = response.headers.get("set-cookie");
  assert(Boolean(cookie?.includes("HttpOnly") && cookie.includes("SameSite=Lax")));
  return { user, token, cookie: cookie!.split(";")[0]! };
}

before(async () => {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  schemaCreated = true;
  db = createPool({ options: `-c search_path=${schema},public` });
  for (const name of ["001_init.sql", "002_auth_sessions.sql", "003_snapshot_counts.sql", "004_board_intelligence.sql"]) {
    await db.query(await readFile(new URL(`../src/db/${name}`, import.meta.url), "utf8"));
  }
  const app = createApp(db, async () => redisReady ? "PONG" : "unavailable", {
    jwtSecret: randomBytes(32).toString("hex"), secureCookie: false,
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}/api/v1`;
  [owner, outsider, viewer] = await Promise.all([register("owner"), register("outsider"), register("viewer")]);
  ({ workspace } = await json<{ workspace: Workspace }>(await request(
    "POST", "/workspaces", owner.token, { name: "Engineering" },
  ), 201));
  ({ board } = await json<{ board: Board }>(await request(
    "POST", `/workspaces/${workspace.id}/boards`, owner.token, { title: "Architecture" },
  ), 201));
  await json(await request("POST", `/workspaces/${workspace.id}/members`, owner.token, {
    email: viewer.user.email, role: "viewer",
  }), 201);
});

after(async () => {
  try {
    if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
    await db?.end();
    if (schemaCreated) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
  } finally {
    await admin.end();
  }
});

test("registration creates an account, login accepts canonical email, and both transports authenticate", async () => {
  const { user } = await json<{ user: Account }>(await request("GET", "/auth/me", undefined, undefined, owner.cookie), 200);
  assert.deepEqual(Object.keys(user).sort(), ["email", "id", "name"]);
  const login = await json<{ user: Account; token: string }>(await request("POST", "/auth/login", undefined, {
    email: owner.user.email.toUpperCase(), password,
  }), 200);
  assert.equal(login.user.id, user.id);
  assert.equal((await request("GET", "/auth/me", login.token)).status, 200);
  assert.equal((await request("POST", "/auth/login", undefined, { email: user.email, password: randomUUID() })).status, 401);
  assert.equal((await request("POST", "/auth/register", undefined, { name: "Duplicate", email: user.email, password })).status, 409);
});

test("logout clears the cookie and revokes bearer access for the same session", async () => {
  const temporary = await register("logout");
  const response = await request("POST", "/auth/logout", undefined, undefined, temporary.cookie);
  assert.equal(response.status, 204);
  assert(Boolean(response.headers.get("set-cookie")?.includes("synccanvas_session=;")));
  assert.equal((await request("GET", "/auth/me", temporary.token)).status, 401);
  assert.equal((await request("GET", "/auth/me", undefined, undefined, temporary.cookie)).status, 401);
});

test("workspace creation makes the creator an owner and isolates a private board", async () => {
  assert.equal(workspace.ownerId, owner.user.id);
  assert.equal(workspace.role, "owner");
  assert.deepEqual(await json(await request("GET", "/workspaces", outsider.token), 200), { workspaces: [] });
  assert.equal((await request("GET", `/workspaces/${workspace.id}/boards`, outsider.token)).status, 403);
  assert.equal((await request("GET", `/boards/${board.id}`, outsider.token)).status, 403);
});

test("members can comment on anchors and reply while authors retain control of comment text", async () => {
  const path = "/boards/" + board.id + "/comments";
  assert.equal((await request("GET", path, outsider.token)).status, 403);
  assert.equal((await request("POST", path, viewer.token, { body: "Point", anchorX: 4 })).status, 400);
  const { comment } = await json<{ comment: { id: string } }>(await request("POST", path, viewer.token,
    { body: "Review this", nodeId: "sticky-1" }), 201);
  const cid = "/comments/" + comment.id;
  assert.equal((await request("POST", path, owner.token, { body: "On it", parentId: comment.id })).status, 201);
  assert.equal((await request("PATCH", cid, outsider.token, { resolved: true })).status, 403);
  assert.equal((await request("PATCH", cid, owner.token, { body: "Overwrite" })).status, 403);
  assert.equal((await request("PATCH", cid, viewer.token, { body: "Updated" })).status, 200);
  assert.equal((await request("PATCH", cid, owner.token, { resolved: true })).status, 200);
  assert.equal((await request("PATCH", cid, viewer.token, { resolved: false })).status, 200);
  assert.equal((await request("POST", path, owner.token, { body: "Canvas point", anchorX: 0, anchorY: -2 })).status, 201);
  const list = await json<{ comments: unknown[] }>(await request("GET", path, viewer.token), 200);
  assert.equal(list.comments.length, 3);
});

test("indexing uses content-hash deduplication, prunes removals, and scopes vector results", async () => {
  const doc = new Y.Doc();
  const { nodes } = graphRoots(doc);
  const note = new Y.Map<unknown>();
  const deletable = new Y.Map<unknown>();
  nodes.set("node-a", note); nodes.set("node-b", deletable);
  note.set("type", "sticky"); note.set("title", new Y.Text("Architecture gateway")); note.set("body", new Y.Text("Redis replicas"));
  deletable.set("type", "doc"); deletable.set("title", new Y.Text("Retired feature"));
  const saved = () => db!.query(`INSERT INTO board_yjs_docs (board_id,state) VALUES ($1,$2)
    ON CONFLICT (board_id) DO UPDATE SET state=EXCLUDED.state`, [board.id, Buffer.from(Y.encodeStateAsUpdate(doc))]);
  const other = (await json<{ board: Board }>(await request("POST", `/workspaces/${workspace.id}/boards`,
    owner.token, { title: "other search scope" }), 201)).board;
  const embedCalls: { texts: string[]; task: string }[] = [];
  const embed = async (texts: string[], task: string) => {
    embedCalls.push({ texts, task });
    return texts.map((text) => Array.from({ length: 768 }, (_, i) => i === (text.includes("Retired") ? 1 : 0) ? 7 : 0));
  };
  try {
    await saved();
    const initial = await db!.query("SELECT generation FROM board_index_jobs WHERE board_id=$1", [board.id]);
    await indexBoard(db!, board.id, workspace.id, embed);
    assert.equal(embedCalls[0]?.task, "RETRIEVAL_DOCUMENT");
    assert.equal(embedCalls[0]?.texts.length, 2);
    await indexBoard(db!, board.id, workspace.id, embed);
    assert.equal(embedCalls.length, 1);
    await saved();
    const unchanged = await db!.query("SELECT generation FROM board_index_jobs WHERE board_id=$1", [board.id]);
    assert.equal(unchanged.rows[0].generation, initial.rows[0].generation);
    note.set("body", new Y.Text("New architecture"));
    nodes.delete("node-b");
    await saved();
    await indexBoard(db!, board.id, workspace.id, embed);
    assert.equal(embedCalls[1]?.texts.length, 1);
    const vectors = await db!.query("SELECT object_id,vector_norm(embedding) AS norm,content_hash FROM board_embeddings WHERE board_id=$1", [board.id]);
    assert.deepEqual(vectors.rows.map(({ object_id, norm }) => [object_id, norm]), [["node-a", 1]]);
    assert.match(vectors.rows[0].content_hash, /^[a-f0-9]{64}$/);
    await db!.query(`INSERT INTO board_embeddings (workspace_id,board_id,object_id,object_type,content_text,content_hash,embedding)
      SELECT workspace_id,$2,'outside','sticky','Outside',content_hash,embedding FROM board_embeddings WHERE board_id=$1`, [board.id, other.id]);
    const graph = await persistedGraph(db!, board.id);
    const result = await searchBoard(db!, board, [...graph.nodes, { ...graph.nodes[0]!, id: "outside" }], "gateway", 10, embed);
    assert.equal(result.mode, "semantic");
    assert.deepEqual(result.hits.map((hit) => hit.id), ["node-a"]);
    assert.equal(embedCalls.at(-1)?.task, "RETRIEVAL_QUERY");
    assert.equal((await request("GET", "/boards/" + board.id + "/search?q=gateway", outsider.token)).status, 403);
    assert.equal((await request("POST", "/boards/" + board.id + "/search/reindex", viewer.token)).status, 403);
    const callsBeforeRefresh = embedCalls.length;
    await scheduleIndex(db!, board.id);
    const stop = startIndexer(db!, embed);
    try {
      const deadline = Date.now() + 4000;
      let jobPending = true;
      while (jobPending && Date.now() < deadline) {
        jobPending = Boolean((await db!.query("SELECT 1 FROM board_index_jobs WHERE board_id=$1", [board.id])).rowCount);
        if (jobPending) await delay(25);
      }
      assert.equal(jobPending, false);
      assert.equal(embedCalls.length, callsBeforeRefresh);
    } finally { stop(); }
  } finally {
    doc.destroy();
  }
});

test("workspace viewers can read boards but cannot rename, delete, or create them", async () => {
  const payload = await json<{ board: Board }>(await request("GET", `/boards/${board.id}`, viewer.token), 200);
  assert.equal(payload.board.role, "viewer");
  assert.equal((await request("PATCH", `/boards/${board.id}`, viewer.token, { title: "Viewer rename" })).status, 403);
  assert.equal((await request("DELETE", `/boards/${board.id}`, viewer.token)).status, 403);
  assert.equal((await request("POST", `/workspaces/${workspace.id}/boards`, viewer.token, { title: "Viewer creation" })).status, 403);
});

test("a viewer link permits guest and outsider reads, with editing blocked for each", async () => {
  const shared = await json<{ board: Board }>(await request("PATCH", `/boards/${board.id}`, owner.token, { shareRole: "viewer" }), 200);
  assert(Boolean(shared.board.shareToken));
  const path = `/boards/${board.id}?shareToken=${shared.board.shareToken}`;
  for (const token of [undefined, outsider.token]) {
    const result = await json<{ board: Board }>(await request("GET", path, token), 200);
    assert.equal(result.board.role, "viewer");
    assert.equal(result.board.access, "share");
    assert.equal(result.board.shareToken, null);
    assert.equal((await request("PATCH", path, token, { title: "Link rename" })).status, 403);
    const comments = `/boards/${board.id}/comments?shareToken=${shared.board.shareToken}`;
    assert.equal((await request("GET", comments, token)).status, 200);
    assert.equal((await request("POST", comments, token, { nodeId: "sticky-1", body: "Share access" })).status, token ? 403 : 401);
  }
});

test("an editor link grants signed-in editors board edits and membership takes precedence", async () => {
  const before = await json<{ board: Board }>(await request("GET", `/boards/${board.id}`, owner.token), 200);
  const shared = await json<{ board: Board }>(await request("PATCH", `/boards/${board.id}`, owner.token, { shareRole: "editor" }), 200);
  assert(Boolean(shared.board.shareToken && shared.board.shareToken !== before.board.shareToken));
  assert.equal((await request("GET", `/boards/${board.id}?shareToken=${before.board.shareToken}`, outsider.token)).status, 403);
  const path = `/boards/${board.id}?shareToken=${shared.board.shareToken}`;
  const guest = await json<{ board: Board }>(await request("GET", path), 200);
  assert.equal(guest.board.role, "viewer");
  assert.equal((await request("PATCH", path, viewer.token, { title: "Member downgrade" })).status, 403);
  const changed = await json<{ board: Board }>(await request("PATCH", path, outsider.token, { title: "Edited through link" }), 200);
  assert.equal(changed.board.title, "Edited through link");
  assert.equal(changed.board.role, "editor");
  assert.equal(changed.board.shareToken, null);
  assert.equal((await request("PATCH", path, outsider.token, { shareRole: "viewer" })).status, 403);
  assert.equal((await request("DELETE", path, outsider.token)).status, 403);
  await json(await request("PATCH", `/boards/${board.id}`, owner.token, { shareRole: null }), 200);
  assert.equal((await request("GET", path, outsider.token)).status, 403);
});

test("only the workspace owner can invite, change, or remove members", async () => {
  const path = `/workspaces/${workspace.id}/members`;
  assert.equal((await request("POST", path, viewer.token, { email: outsider.user.email, role: "viewer" })).status, 403);
  assert.equal((await request("POST", path, owner.token, { email: outsider.user.email, role: "owner" })).status, 400);
  assert.equal((await request("PATCH", `${path}/${owner.user.id}`, owner.token, { role: "viewer" })).status, 409);
  assert.equal((await request("DELETE", `${path}/${owner.user.id}`, owner.token)).status, 409);
  assert.equal((await request("POST", path, owner.token, { email: "unregistered@example.test", role: "viewer" })).status, 404);
  assert.equal((await request("POST", path, owner.token, { email: viewer.user.email, role: "viewer" })).status, 409);
  const { members } = await json<{ members: WorkspaceMember[] }>(await request("GET", path, owner.token), 200);
  assert.deepEqual(members.map(({ role }) => role), ["owner", "viewer"]);
  const target = `${path}/${viewer.user.id}`;
  await json(await request("PATCH", target, owner.token, { role: "editor" }), 200);
  assert.equal((await request("PATCH", target, viewer.token, { role: "viewer" })).status, 403);
  const editorBoard = await json<{ board: Board }>(await request("POST", `/workspaces/${workspace.id}/boards`, viewer.token, { title: "Editor board" }), 201);
  assert.equal(editorBoard.board.role, "editor");
  const editorPath = `/boards/${editorBoard.board.id}`;
  assert.equal((await request("PATCH", editorPath, viewer.token, { shareRole: "viewer" })).status, 200);
  assert.equal((await request("DELETE", editorPath, viewer.token)).status, 403);
  assert.equal((await request("DELETE", editorPath, owner.token)).status, 204);
  assert.equal((await request("GET", editorPath, owner.token)).status, 404);
  assert.equal((await request("DELETE", target, owner.token)).status, 204);
  assert.equal((await request("GET", `/boards/${board.id}`, viewer.token)).status, 403);
});

test("readiness and JSON error contracts remain available", async () => {
  assert.deepEqual(await json(await request("GET", "/health"), 200), {
    status: "ready", checks: { postgres: "up", redis: "up" },
  });
  redisReady = false;
  try {
    assert.deepEqual(await json(await request("GET", "/health"), 503), {
      status: "unavailable", checks: { postgres: "up", redis: "down" },
    });
  } finally {
    redisReady = true;
  }
  assert.equal((await request("GET", "/boards/invalid", owner.token)).status, 400);
  const error = await json<{ error: { message: string; fields: Record<string, string[]> } }>(
    await request("POST", "/auth/register", undefined, { name: "", email: "invalid", password: "short" }), 400,
  );
  assert.deepEqual(Object.keys(error.error.fields).sort(), ["email", "name", "password"]);
});
