import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ArchitectureExplanationSchema,
  AwarenessStateSchema,
  CanvasGraphPatchSchema,
  CanvasSummarySchema,
  diffSnapshotGraphs,
  ExtractedTasksSchema,
  PromptToNodesPatchSchema,
  StickyToRoadmapPatchSchema,
} from "../src/index.js";
import type { CanvasEdge, CanvasNode } from "../src/index.js";

const patch = {
  addNodes: [{
    id: "node-1",
    type: "sticky",
    title: "Launch plan",
    body: "Confirm the release schedule",
    position: { x: 100, y: 200 },
    parentId: null,
    width: 240,
    height: 160,
    style: { colour: "#fef08a" },
    zIndex: 1,
  }],
  updateNodes: [{ id: "node-2", title: "Release" }],
  addEdges: [{
    id: "edge-1",
    source: "node-1",
    target: "node-2",
    sourceHandle: null,
    targetHandle: null,
    label: "Next",
    kind: "roadmap",
  }],
  removeEdges: ["edge-old"],
};

test("history diff reports added, removed, and modified content with stable field ordering", () => {
  const node: CanvasNode = {
    id: "old", type: "sticky", title: "Old", body: "", position: { x: 0, y: 0 }, parentId: null,
    width: 240, height: 160, style: { colour: "#eee", border: "#fff" }, zIndex: 1,
    createdBy: "actor", updatedAt: "2026-01-01T00:00:00Z",
  };
  const edge: CanvasEdge = {
    id: "edge", kind: "flow", source: "old", target: "changed",
    sourceHandle: null, targetHandle: null, label: "",
  };
  const baseline = {
    nodes: [node, { ...node, id: "changed", title: "Before" }, { ...node, id: "unchanged" }],
    edges: [edge],
  };
  const target = {
    nodes: [{ ...node, id: "new", title: "New" }, { ...node, id: "changed", title: "After" },
      { ...node, id: "unchanged", updatedAt: "2026-02-01T00:00:00Z", style: { border: "#fff", colour: "#eee" } }],
    edges: [{ ...edge, label: "Renamed" }],
  };
  const result = diffSnapshotGraphs(baseline, target);
  assert.deepEqual(result.nodes.added.map((item) => item.title), ["New"]);
  assert.deepEqual(result.nodes.removed.map((item) => item.title), ["Old"]);
  assert.deepEqual(result.nodes.modified.map(({ before, after }) => [before.title, after.title]), [["Before", "After"]]);
  assert.equal(result.edges.modified[0]?.after.label, "Renamed");
});

const examples = [
  ["roadmap", StickyToRoadmapPatchSchema, { phases: [{ title: "Launch", nodeIds: ["node-1"] }], patch }],
  ["architecture", ArchitectureExplanationSchema, {
    overview: "An API owns board metadata.",
    components: [{ nodeId: "node-1", description: "REST API" }],
    flow: ["The client requests a board."],
    risks: [],
    bottlenecks: [],
  }],
  ["prompt to nodes", PromptToNodesPatchSchema, { patch }],
  ["summary", CanvasSummarySchema, {
    summary: "The board covers the launch.",
    themes: ["Release planning"],
    decisions: [],
    openQuestions: ["When should the rollout begin?"],
  }],
  ["tasks", ExtractedTasksSchema, {
    tasks: [{
      id: "task-1",
      title: "Schedule the release",
      description: "Confirm dates with each team.",
      priority: "high",
      dependencies: [],
      acceptanceCriteria: ["Publish a release date."],
    }],
  }],
] as const;

for (const [name, schema, data] of examples) {
  test(`${name} validates its response and rejects unknown keys`, () => {
    assert.deepEqual(schema.parse(data), data);
    assert.equal(schema.safeParse({ ...data, unexpected: true }).success, false);
  });
}

test("graph changes reject unknown node fields, invalid kinds, and missing identifiers", () => {
  assert.deepEqual(CanvasGraphPatchSchema.parse(patch), patch);
  assert.equal(CanvasGraphPatchSchema.safeParse({
    ...patch,
    addNodes: [{ ...patch.addNodes[0], style: { unsupported: true } }],
  }).success, false);
  assert.equal(CanvasGraphPatchSchema.safeParse({
    ...patch,
    addEdges: [{ ...patch.addEdges[0], kind: "invalid" }],
  }).success, false);
  assert.equal(CanvasGraphPatchSchema.safeParse({
    ...patch,
    updateNodes: [{ title: "No object ID" }],
  }).success, false);
});

test("awareness accepts an idle viewer and validates roles and coordinates", () => {
  const awareness = {
    user: { id: "user-1", name: "Alex", colour: "#c4b5fd", role: "viewer" },
    cursor: null,
    selectedNodeIds: [],
    editingNodeId: null,
  };
  assert.deepEqual(AwarenessStateSchema.parse(awareness), awareness);
  assert.equal(AwarenessStateSchema.safeParse({
    ...awareness,
    user: { ...awareness.user, role: "guest" },
  }).success, false);
  assert.equal(AwarenessStateSchema.safeParse({
    ...awareness,
    cursor: { x: Infinity, y: 0 },
  }).success, false);
});
