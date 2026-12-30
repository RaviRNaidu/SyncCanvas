import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import * as Y from "yjs";
import { graphRoots, type NodeType } from "@synccanvas/shared";
import { setEdge, setNode, waitFor, withBoard } from "./benchmark-fixture.js";

const NODE_COUNT = 1500, EDGE_COUNT = 1200, SAMPLE_COUNT = 40;
const kinds: NodeType[] = ["sticky", "diagram", "doc"];
const docFile = new URL("../docs/benchmarks.md", import.meta.url);
const startMarker = "<!-- benchmark-results:start -->";
const endMarker = "<!-- benchmark-results:end -->";

function percentile(samples: number[], p: number) {
  return [...samples].sort((a,b) => a-b)[Math.ceil(samples.length * p) - 1]!;
}

await withBoard("Stress board · 1,500 nodes", ["Stress board seed", "Stress board reader"], async (fixture) => {
  const writer = fixture.connect(0, 1234);
  await waitFor("writer synced", () => writer.synced);
  const doc = writer.document;
  doc.transact(() => {
    for (let cluster = 0; cluster < 30; cluster++) {
      const frame = "cluster-" + cluster;
      setNode(doc, {
        id: frame, type: "frame", title: "System " + (cluster + 1), body: "",
        position: { x: (cluster % 6) * 2060, y: Math.floor(cluster / 6) * 1680 },
        parentId: null, width: 1950, height: 1580, style: {}, zIndex: 0,
      }, fixture.owner.id);
      for (let index = 0; index < 49; index++) {
        const id = frame + "-" + index;
        setNode(doc, {
          id, type: kinds[index % kinds.length]!, title: "System " + (cluster + 1) + " item " + (index + 1),
          body: "Document the API boundary, ownership, and dependencies for this component.",
          position: { x: 30 + (index % 7) * 270, y: 65 + Math.floor(index / 7) * 208 },
          parentId: frame, width: 220, height: 168, style: {}, zIndex: 1,
        }, fixture.owner.id);
        if (index < 40) setEdge(doc, {
          id: id + "-edge", source: id, target: frame + "-" + (index + 1), sourceHandle: "right", targetHandle: "left", label: "", kind: "flow",
        });
      }
    }
  });
  const encodingStart = performance.now();
  const binary = Y.encodeStateAsUpdate(doc);
  const encodingMs = performance.now() - encodingStart;
  assert.equal(graphRoots(doc).nodes.size, NODE_COUNT);
  assert.equal(graphRoots(doc).edges.size, EDGE_COUNT);
  await fixture.persistence(doc);
  const readerStart = performance.now();
  const reader = fixture.connect(1, 1235);
  await waitFor("initial replica load and sync", () => reader.synced &&
    graphRoots(reader.document).nodes.size === NODE_COUNT && graphRoots(reader.document).edges.size === EDGE_COUNT);
  const syncMs = performance.now() - readerStart;

  const probeId = "cluster-0-0";
  const writerNode = graphRoots(doc).nodes.get(probeId)!;
  const readerNode = graphRoots(reader.document).nodes.get(probeId)!;
  const samples: number[] = [];
  for (let i = 0; i < SAMPLE_COUNT + 5; i++) {
    const title = "Propagation sample " + i;
    const start = performance.now();
    const elapsed = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        readerNode.unobserveDeep(observe);
        reject(new Error("Timed out waiting for mutation propagation"));
      }, 10000);
      function observe() {
        if ((readerNode.get("title") as Y.Text).toString() !== title) return;
        clearTimeout(timer);
        readerNode.unobserveDeep(observe);
        resolve(performance.now() - start);
      }
      readerNode.observeDeep(observe);
      doc.transact(() => {
        const text = writerNode.get("title") as Y.Text;
        text.delete(0, text.length);
        text.insert(0, title);
      });
    });
    if (i >= 5) samples.push(elapsed);
  }
  await fixture.persistence(doc);
  const table = [
    "| Measurement | Result |",
    "| --- | ---: |",
    "| Nodes | " + NODE_COUNT.toLocaleString("en-US") + " |",
    "| Edges | " + EDGE_COUNT.toLocaleString("en-US") + " |",
    "| Encoded Yjs update | " + binary.byteLength.toLocaleString("en-US") + " bytes |",
    "| Yjs encode time | " + encodingMs.toFixed(2) + " ms |",
    "| Initial sync to fresh client on second replica | " + syncMs.toFixed(2) + " ms |",
    "| Cross-replica single-node edit p50 | " + percentile(samples, .5).toFixed(2) + " ms |",
    "| Cross-replica single-node edit p95 | " + percentile(samples, .95).toFixed(2) + " ms |",
  ].join("\n");
  const report = [
    "# SyncCanvas stress benchmark", "",
    "Measured " + new Date().toISOString() + " with Node " + process.version + " on " + process.platform + " " + process.arch +
      " (" + cpus().length + " logical CPUs). Both realtime replicas, PostgreSQL, Redis, and the clients ran on the same machine.", "",
    startMarker, table, endMarker, "",
    "Reproduce with `npm run bench:stress` after starting both Compose replicas and running migrations.", "",
    "Initial sync includes the Hocuspocus handshake and graph delivery to an empty Y.Doc on port 1235. " +
      "Mutation latency runs from the start of a local Yjs edit on port 1234 to observation on port 1235, using " +
      SAMPLE_COUNT + " sequential measured edits after 5 warm-ups. The benchmark measures CRDT and replica transport. " +
      "Use the in-app Latency HUD to measure browser rendering.", "",
  ].join("\n");
  const keep = process.env.STRESS_BOARD_OWNER_EMAIL?.trim();
  if (keep) {
    await fixture.keepFor(keep);
    console.log("Stress board retained at /boards/" + fixture.board.id);
  }
  await mkdir(new URL("../docs/", import.meta.url), { recursive: true });
  await writeFile(docFile, report);
  console.log(table);
  console.log("Wrote docs/benchmarks.md");
});
