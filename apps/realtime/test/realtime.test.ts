import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import { createPool } from "@synccanvas/api/db";
import { AiActionSchema, ArchitectureExplanationSchema, CanvasSummarySchema, ExtractedTasksSchema, PromptToNodesPatchSchema,
  StickyToRoadmapPatchSchema } from "@synccanvas/shared";
import type { AiRunSummary, SnapshotDetail, SnapshotMetadata } from "@synccanvas/shared";
import { createApp } from "../../api/src/app.js";

async function until(label: string, check: () => boolean | Promise<boolean>) {
  const end = Date.now() + 12000;
  while (Date.now() < end) { if (await check()) return; await delay(40); }
  assert.fail("Timed out waiting for " + label);
}

test("realtime collaboration on two running Compose replicas", async (t) => {
  const db = createPool();
  const http = createApp(db, async () => "PONG", { jwtSecret: process.env.JWT_SECRET, secureCookie: false, dryRun: true }).listen(0, "127.0.0.1");
  const users: string[] = [];
  const clients = new Set<HocuspocusProvider>();
  let workspace: string | undefined;
  function close(client: HocuspocusProvider) {
    client.destroy(); client.document.destroy(); clients.delete(client);
  }
  try {
    await once(http, "listening");
    const address = http.address();
    assert(address && typeof address !== "string");
    async function post(path: string, body: object, status: number, token?: string) {
      const res = await fetch("http://127.0.0.1:" + address.port + "/api/v1" + path, {
        method: "POST", headers: { "Content-Type": "application/json", ...(token ? {Authorization: "Bearer " + token} : {}) },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, status, path);
      return status === 204 ? undefined : res.json();
    }
    async function register(name: string) {
      const result = await post("/auth/register", { name, email: randomUUID() + "@example.test", password: randomUUID() }, 201);
      users.push(result.user.id);
      return result;
    }
    async function get(path: string, token: string, status = 200) {
      const res = await fetch("http://127.0.0.1:" + address.port + "/api/v1" + path, {
        headers: { Authorization: "Bearer " + token },
      });
      assert.equal(res.status, status);
      return res.json();
    }
    const owner = await register("Alex"), editor = await register("Sam"), viewer = await register("Lee");
    workspace = (await post("/workspaces", { name: "Replica integration" }, 201, owner.token)).workspace.id;
    for (const [role,session] of [["editor",editor],["viewer",viewer]] as const)
      await post("/workspaces/" + workspace + "/members", {email:session.user.email, role}, 201, owner.token);
    const board = (await post("/workspaces/" + workspace + "/boards", {title:"Disposable replica test"}, 201, owner.token)).board.id;
    const ticket = (await post("/auth/realtime-token", {}, 200, editor.token)).token;
    function connect(port: number, token: string, denied?: () => void) {
      const client = new HocuspocusProvider({ url: "ws://127.0.0.1:" + port, name: "board:" + board,
        token, document: new Y.Doc(), onAuthenticationFailed: denied ?? (() => {}) });
      clients.add(client);
      return client;
    }
    await t.test("private board rejects an unauthenticated socket", async () => {
      let rejected = false;
      const client = connect(1234, "", () => { rejected = true; });
      await until("private board denial", () => rejected);
      assert.equal(client.isAuthenticated, false);
      close(client);
    });
    const a = connect(1234, owner.token);
    const b = connect(1235, JSON.stringify({ jwt: ticket }));
    const reader = connect(1235, viewer.token);
    await until("all clients synced", () => [a,b,reader].every(c => c.isAuthenticated && c.synced));
    const root = (c: HocuspocusProvider) => c.document.getMap<Y.Map<unknown>>("nodes");
    const body = (c: HocuspocusProvider) => root(c).get("note")?.get("body") as Y.Text | undefined;
    await t.test("viewer receives read-only scope and cannot publish changes", async () => {
      assert.equal(reader.authorizedScope, "readonly");
      reader.document.getMap("meta").set("viewerWrite", true);
      a.document.getMap("meta").set("checkpoint", 1);
      await until("viewer received writer update", () => reader.document.getMap("meta").get("checkpoint") === 1);
      assert.equal(a.document.getMap("meta").has("viewerWrite"), false);
    });
    await t.test("replicas propagate creation, concurrent text edits and transient awareness", async () => {
      a.document.transact(() => {
        const note = new Y.Map(); root(a).set("note", note);
        note.set("type", "sticky"); note.set("id", "note"); note.set("title", new Y.Text("Gateway plan")); note.set("body", new Y.Text("Base"));
        note.set("position", {x:0,y:0}); note.set("parentId", null); note.set("width", 220); note.set("height", 176);
        note.set("style", {}); note.set("meta", new Y.Map()); note.set("zIndex", 1);
        note.set("createdBy", owner.user.id); note.set("updatedAt", new Date().toISOString());
      });
      await until("node on second replica", () => body(b)?.toString() === "Base");
      body(a)!.insert(0, "A-"); body(b)!.insert(4, "-B");
      await until("both concurrent edits", () => [a,b,reader].every(c => body(c)?.toString() === "A-Base-B"));
      a.setAwarenessField("cursor", {x:42,y:72});
      await until("authenticated cursor on second replica", () => {
        const state = b.awareness?.getStates().get(a.document.clientID);
        return state?.user?.name === "Alex" && state?.cursor?.x === 42;
      });
    });
    await t.test("Copilot dry-run validates all five workflows, previews without writes, and audits decisions", async () => {
      const path = "/boards/" + board + "/ai/";
      const search = await get("/boards/" + board + "/search?q=Gateway", viewer.token);
      assert.equal(search.mode, "keyword");
      assert.deepEqual(search.hits.map((node: { id: string }) => node.id), ["note"]);
      const requests = [
        { action: "sticky-to-roadmap", user: editor, input: {}, schema: StickyToRoadmapPatchSchema },
        { action: "explain-architecture", user: viewer, input: { selectedNodeIds: ["note"] }, schema: ArchitectureExplanationSchema },
        { action: "prompt-to-nodes", user: editor, input: { prompt: "Ingress → Service → Queue" }, schema: PromptToNodesPatchSchema },
        { action: "summary", user: viewer, input: {}, schema: CanvasSummarySchema },
        { action: "extract-tasks", user: viewer, input: {}, schema: ExtractedTasksSchema },
      ] as const;
      const runs: string[] = [];
      for (const item of requests) {
        const response = await post(path + item.action, item.input, 200, item.user.token);
        assert(item.schema.safeParse(response.output).success);
        assert.equal(response.mode, "dry-run");
        assert(AiActionSchema.safeParse(response.action).success);
        runs.push(response.runId);
      }
      assert.equal(root(a).size, 1);
      for (const action of ["sticky-to-roadmap", "prompt-to-nodes"]) {
        await post(path + action, { prompt: "Viewer cannot generate a canvas patch" }, 403, viewer.token);
      }
      await post(path + "runs/" + runs[4] + "/mark-applied", {}, 403, viewer.token);
      await post(path + "runs/" + runs[0] + "/discard", {}, 204, editor.token);
      await post(path + "runs/" + runs[0] + "/mark-applied", {}, 409, editor.token);
      const audit = await get(path + "runs", viewer.token);
      assert.equal(audit.runs.length, 5);
      assert(audit.runs.some((run: AiRunSummary) => run.id === runs[0] && run.discarded && !run.applied));
    });
    const history = "/boards/" + board + "/snapshots";
    let checkpoint: SnapshotMetadata;
    await t.test("automatic and named snapshots carry counts and viewer access is read-only", async () => {
      await until("automatic checkpoint after store", async () =>
        Boolean((await db.query("SELECT 1 FROM board_snapshots WHERE board_id=$1 AND kind='auto'", [board])).rowCount));
      const internal = await fetch("http://127.0.0.1:1234/internal/snapshot-command", {
        method: "POST", headers: { Authorization: "Bearer " + owner.token },
      });
      assert.equal(internal.status, 401);
      b.document.transact(() => {
        const recovered = new Y.Map();
        recovered.set("title", new Y.Text("Recover this"));
        root(b).set("recovered", recovered);
        const edge = new Y.Map();
        edge.set("source", "note"); edge.set("target", "recovered"); edge.set("label", new Y.Text("Link"));
        b.document.getMap("edges").set("link", edge);
        b.document.getMap("meta").set("title", "Checkpoint title");
      });
      await until("checkpoint content replicated", () => root(a).has("recovered"));
      ({ snapshot: checkpoint } = await post(history, {label: "First named checkpoint"}, 201, editor.token));
      assert.equal(checkpoint.label, "First named checkpoint");
      assert.equal(checkpoint.kind, "manual");
      assert.equal(checkpoint.authorName, "Sam");
      assert.equal(checkpoint.nodeCount, 2);
      assert.equal(checkpoint.edgeCount, 1);
      assert.equal(checkpoint.objectCount, 3);
      const list = await get(history, viewer.token);
      assert(list.snapshots.some((entry: SnapshotMetadata) => entry.id === checkpoint.id));
      for (const entry of list.snapshots) assert(!("state" in entry));
      const detail: SnapshotDetail = await get(history + "/" + checkpoint.id, viewer.token);
      assert.deepEqual(detail.graph.nodes.map((node) => node.id), ["note", "recovered"]);
      await post(history, { label: "Forbidden" }, 403, viewer.token);
      await post(history + "/" + checkpoint.id + "/restore", {}, 403, viewer.token);
      await get(history + "/" + randomUUID(), owner.token, 404);
    });
    await t.test("restore converges on both connected replicas and creates a pre-restore backup", async () => {
      assert(checkpoint);
      b.document.transact(() => {
        root(b).delete("recovered");
        root(b).set("new-note", new Y.Map([["title", new Y.Text("New note")]]));
        b.document.getMap("edges").delete("link");
        b.document.getMap("meta").set("title", "New title");
        b.document.getMap("meta").set("temporary", true);
        body(b)!.insert(0, "Draft ");
      });
      await until("pre-restore edits on both replicas", () => root(a).has("new-note") && body(a)?.toString() === "Draft A-Base-B");
      const staleUpdate = Y.encodeStateAsUpdate(b.document);
      const survivingText = body(a);
      let updates = 0;
      const countUpdate = () => { updates++; };
      a.document.on("update", countUpdate);
      const { backup, restoredSnapshotId } = await post(history + "/" + checkpoint.id + "/restore", {}, 200, owner.token);
      await until("restored graph both replicas", () => [a,b].every((client) =>
        root(client).size === 2 && root(client).has("recovered") && !root(client).has("new-note") &&
        body(client)?.toString() === "A-Base-B" && client.document.getMap("edges").has("link") &&
        client.document.getMap("meta").get("title") === "Checkpoint title" && !client.document.getMap("meta").has("temporary")));
      a.document.off("update", countUpdate);
      assert.equal(updates, 1);
      assert.equal(body(a), survivingText);
      assert([a,b].every((client) => client.isAuthenticated && client.synced));
      assert.equal(restoredSnapshotId, checkpoint.id);
      assert.equal(backup.kind, "pre_restore");
      assert.equal(backup.label, "Before restore: First named checkpoint");
      const preserved: SnapshotDetail = await get(history + "/" + backup.id, viewer.token);
      assert.deepEqual(preserved.graph.nodes.map((node) => node.id), ["new-note", "note"]);
      assert.equal(preserved.graph.nodes.find((node) => node.id === "note")?.body, "Draft A-Base-B");
      assert.equal(preserved.graph.meta.title, "New title");

      const rejoiningDoc = new Y.Doc();
      Y.applyUpdate(rejoiningDoc, staleUpdate);
      const rejoining = new HocuspocusProvider({ url: "ws://127.0.0.1:1235", name: "board:" + board,
        token: owner.token, document: rejoiningDoc });
      clients.add(rejoining);
      await until("old offline state catches up without reviving deleted items", () => rejoining.synced &&
        root(rejoining).has("recovered") && !root(rejoining).has("new-note") && body(rejoining)?.toString() === "A-Base-B");
      assert.equal(root(a).has("new-note"), false);
      close(rejoining);
    });
    await t.test("automatic checkpoint retention keeps named and pre-restore snapshots", async () => {
      await db.query("UPDATE board_snapshots SET created_at=now()-interval '1 year' WHERE board_id=$1", [board]);
      await db.query(`INSERT INTO board_snapshots (board_id,kind,state,object_count,node_count,edge_count,created_at)
        SELECT s.board_id,'auto',s.state,s.object_count,s.node_count,s.edge_count,s.created_at-n*interval '1 hour'
        FROM board_snapshots s CROSS JOIN generate_series(1,31) n WHERE s.id=$1`, [checkpoint.id]);
      body(a)!.insert(0, "Review ");
      await until("automatic snapshot and pruning", async () => {
        const result = await db.query(`SELECT kind, count(*)::int AS count FROM board_snapshots WHERE board_id=$1 GROUP BY kind`, [board]);
        return result.rows.some((row) => row.kind === "auto" && row.count === 30);
      });
      const result = await db.query("SELECT DISTINCT kind FROM board_snapshots WHERE board_id=$1 ORDER BY kind", [board]);
      assert.deepEqual(result.rows.map((row) => row.kind), ["auto", "manual", "pre_restore"]);
    });
    for (const client of [...clients]) close(client);
    await t.test("Postgres binary state restores both edits and excludes viewer mutation", async () => {
      await until("persisted merged document", async () => {
        const result = await db.query("SELECT state FROM board_yjs_docs WHERE board_id=$1", [board]);
        if (!result.rowCount) return false;
        const doc = new Y.Doc();
        try {
          assert(Buffer.isBuffer(result.rows[0].state));
          Y.applyUpdate(doc, result.rows[0].state);
          assert.equal(doc.getMap("meta").has("viewerWrite"), false);
          return doc.getMap<Y.Map<Y.Text>>("nodes").get("note")?.get("body")?.toString() === "Review A-Base-B";
        } finally { doc.destroy(); }
      });
    });
  } finally {
    for (const client of clients) close(client);
    await new Promise<void>(resolve => http.close(() => resolve()));
    if (workspace) await db.query("DELETE FROM workspaces WHERE id=$1", [workspace]);
    await db.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [users]);
    await db.end();
  }
});
