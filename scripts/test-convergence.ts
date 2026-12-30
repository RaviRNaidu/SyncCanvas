import assert from "node:assert/strict";
import * as Y from "yjs";
import { graphRoots, summarizeBoard } from "@synccanvas/shared";
import { hashGraph, setEdge, setNode, waitFor, withBoard } from "./benchmark-fixture.js";

const results: { Phase: string; Result: string; "Time (ms)": string; "Graph SHA-256"?: string }[] = [];
async function phase(name: string, run: () => Promise<string>) {
  const start = performance.now();
  try {
    const hash = await run();
    results.push({ Phase: name, Result: "PASS", "Time (ms)": (performance.now() - start).toFixed(1), "Graph SHA-256": hash });
  } catch (error) {
    results.push({ Phase: name, Result: "FAIL", "Time (ms)": (performance.now() - start).toFixed(1) });
    throw error;
  }
}

try {
  await withBoard("Convergence verification", ["Client A", "Client B", "Client C"], async (fixture) => {
    const providers = [fixture.connect(0), fixture.connect(1), fixture.connect(2)];
    const [a,b,c] = providers as [typeof providers[number],typeof providers[number],typeof providers[number]];
    const docs = providers.map((client) => client.document);
    const hashes = () => docs.map((doc) => hashGraph(summarizeBoard(doc)));
    const roots = (doc: Y.Doc) => graphRoots(doc);
    const note = (doc: Y.Doc) => roots(doc).nodes.get("shared")!;
    const body = (doc: Y.Doc) => note(doc).get("body") as Y.Text;
    const titles = (doc: Y.Doc) => note(doc).get("title") as Y.Text;
    const add = (doc: Y.Doc, id: string, content: string) => setNode(doc, {
      id, type: "sticky", title: id, body: content, position: { x: 0, y: 0 },
      parentId: null, width: 220, height: 170, style: {}, zIndex: 1,
    }, fixture.owner.id);
    await waitFor("3 initial syncs", () => providers.every((client) => client.synced && client.isAuthenticated));
    a.document.transact(() => {
      add(a.document, "shared", "Base ");
      add(a.document, "other", "Stable");
      setEdge(a.document, { id: "obsolete", source: "shared", target: "other", sourceHandle: "right", targetHandle: "left", label: "", kind: "flow" });
    });
    await waitFor("fixture on all peers", () => docs.every((doc) => roots(doc).edges.has("obsolete")));
    await phase("A · concurrent same-card edits", async () => {
      docs.forEach((doc, index) => doc.transact(() => {
        titles(doc).insert(titles(doc).length, " title-" + index);
        body(doc).insert(body(doc).length, " body-" + index);
        note(doc).set("position", { x: 100 + index, y: 200 + index });
        note(doc).set("style", { colour: ["#f6dd91", "#b7cef8", "#a7e5cf"][index] });
      }));
      await waitFor("all title and text inserts and identical hashes", () => {
        const hasAll = docs.every((doc) => [0,1,2].every((i) =>
          titles(doc).toString().includes("title-" + i) && body(doc).toString().includes("body-" + i)));
        return hasAll && new Set(hashes()).size === 1;
      });
      const { x, y } = note(a.document).get("position") as { x: number; y: number };
      assert([100,101,102].includes(x) && y === x + 100);
      return hashes()[0]!;
    });
    await phase("B · offline edits and rejoin", async () => {
      c.disconnect();
      await waitFor("Client C disconnected", () => !c.isAuthenticated && !c.synced);
      a.document.transact(() => {
        add(a.document, "online-A", "A's new card");
        roots(a.document).edges.delete("obsolete");
        body(a.document).insert(0, "[online A] ");
      });
      b.document.transact(() => {
        add(b.document, "online-B", "B's new card");
        body(b.document).insert(0, "[online B] ");
      });
      c.document.transact(() => {
        body(c.document).insert(body(c.document).length, " [offline C]");
        note(c.document).set("position", { x: 400, y: 600 });
        add(c.document, "offline-C1", "C's first offline card");
        add(c.document, "offline-C2", "C's second offline card");
      });
      await waitFor("A and B see online updates", () => [a,b].every(({ document }) =>
        roots(document).nodes.has("online-A") && roots(document).nodes.has("online-B") && !roots(document).edges.has("obsolete")));
      assert(!roots(a.document).nodes.has("offline-C1"));
      assert(!roots(c.document).nodes.has("online-A"));
      await c.connect();
      const ids = ["offline-C1", "offline-C2", "online-A", "online-B", "other", "shared"];
      await waitFor("merged offline branch on all replicas", () => c.synced && docs.every((doc) => {
        const text = body(doc).toString();
        return ["online A", "online B", "offline C", "body-0", "body-1", "body-2"].every((marker) => text.includes(marker)) &&
          roots(doc).nodes.size === ids.length && ids.every((id) => roots(doc).nodes.has(id)) && roots(doc).edges.size === 0;
      }) && new Set(hashes()).size === 1);
      assert.deepEqual(note(a.document).get("position"), { x: 400, y: 600 });
      for (const mark of ["online A", "online B", "offline C"]) assert.equal(body(a.document).toString().split(mark).length, 2);
      await fixture.persistence(a.document);
      return hashes()[0]!;
    });
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : "Convergence verification failed.");
  process.exitCode = 1;
} finally {
  console.table(results);
}
