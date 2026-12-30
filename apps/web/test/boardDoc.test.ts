import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import { positionCanvasAdditions, validateCanvasAdditions } from "@synccanvas/shared";
import { applyGraphPatch, createBoardDoc } from "../src/collab/boardDoc.js";
import { newNode } from "../src/canvas/model.js";

const memory = () => createBoardDoc("test", { persist: false });
const position = { x: 10, y: 20 };

test("concurrent nested text edits converge and local undo preserves the other user's insert", () => {
  const a = memory();
  const b = memory();
  try {
    const node = newNode("sticky", position, "alice");
    applyGraphPatch(a.ydoc, { addNodes: [node] }, "seed");
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc));
    applyGraphPatch(a.ydoc, { updateNodes: [{ id: node.id, body: "Alice" }] }, a.LOCAL_ORIGIN);
    applyGraphPatch(b.ydoc, { updateNodes: [{ id: node.id, body: "Bob" }] }, b.LOCAL_ORIGIN);
    Y.applyUpdate(a.ydoc, Y.encodeStateAsUpdate(b.ydoc), "remote");
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), "remote");
    const text = a.nodes.get(node.id)!.get("body");
    assert(text instanceof Y.Text);
    assert.match(text.toString(), /Alice/);
    assert.match(text.toString(), /Bob/);
    assert.deepEqual(a.nodes.toJSON(), b.nodes.toJSON());
    a.undoManager.undo();
    assert.equal(text.toString(), "Bob");
    assert.equal(a.nodes.size, 1);
  } finally { a.destroy(); b.destroy(); }
});

test("a graph patch adds nodes and an edge in one undoable transaction", () => {
  const d = memory();
  try {
    const frame = newNode("frame", position, "alex");
    const child = { ...newNode("doc", position, "alex"), parentId: frame.id };
    const edge = { id: "edge", source: frame.id, target: child.id, sourceHandle: null, targetHandle: null, label: "Next", kind: "roadmap" as const };
    let updates = 0;
    d.ydoc.on("update", () => updates++);
    applyGraphPatch(d.ydoc, { addNodes: [frame, child], addEdges: [edge] }, d.LOCAL_ORIGIN);
    assert.equal(updates, 1);
    d.undoManager.undo();
    assert.equal(d.nodes.size + d.edges.size, 0);
    d.undoManager.redo();
    assert.equal(d.nodes.size, 2);
    assert.equal(d.edges.size, 1);
    applyGraphPatch(d.ydoc, { removeNodes: [frame.id] }, d.LOCAL_ORIGIN);
    assert.equal(d.nodes.size + d.edges.size, 0);
  } finally { d.destroy(); }
});

test("applying a laid-out AI proposal once leaves a concurrent collaborator edit intact on undo", () => {
  const a = memory(), b = memory();
  try {
    const existing = newNode("sticky", position, "alex");
    const proposal = {
      addNodes: [newNode("diagram", position, "alex"), newNode("doc", position, "alex")],
      updateNodes: [], addEdges: [], removeEdges: [],
    };
    applyGraphPatch(a.ydoc, { addNodes: [existing] }, "seed");
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), "remote");
    validateCanvasAdditions(proposal, [existing.id]);
    const laidOut = positionCanvasAdditions(proposal, [existing]);
    assert(laidOut.addNodes.every((node) => node.position.x > position.x + existing.width));
    a.undoManager.stopCapturing();
    applyGraphPatch(a.ydoc, laidOut, a.LOCAL_ORIGIN);
    a.undoManager.stopCapturing();
    applyGraphPatch(b.ydoc, { updateNodes: [{ id: existing.id, body: "Peer edit" }] }, b.LOCAL_ORIGIN);
    Y.applyUpdate(a.ydoc, Y.encodeStateAsUpdate(b.ydoc), "remote");
    assert.equal(a.nodes.size, 3);
    a.undoManager.undo();
    assert.equal(a.nodes.size, 1);
    assert.equal((a.nodes.get(existing.id)?.get("body") as Y.Text).toString(), "Peer edit");
  } finally { a.destroy(); b.destroy(); }
});

test("binary round trip restores nested shared types, metadata and handles", () => {
  const a = memory();
  const b = memory();
  try {
    const n = newNode("diagram", position, "bob");
    const target = newNode("sticky", position, "bob");
    applyGraphPatch(a.ydoc, {
      addNodes: [{ ...n, meta: { tags: ["API"] } }, target],
      addEdges: [{ id: "one", source: n.id, target: target.id, sourceHandle: "right", targetHandle: "left", kind: "dependency", label: "calls" }],
    }, a.LOCAL_ORIGIN);
    a.meta.set("title", "Architecture");
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), "restore");
    assert.deepEqual(b.ydoc.toJSON(), a.ydoc.toJSON());
    for (const field of ["title", "body"]) assert(b.nodes.get(n.id)?.get(field) instanceof Y.Text);
    assert(b.nodes.get(n.id)?.get("meta") instanceof Y.Map);
    assert(b.edges.get("one")?.get("label") instanceof Y.Text);
    assert.equal(b.undoManager.canUndo(), false);
  } finally { a.destroy(); b.destroy(); }
});
