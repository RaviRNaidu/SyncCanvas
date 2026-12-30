import assert from "node:assert/strict";
import { test } from "node:test";
import { CanvasSummarySchema } from "@synccanvas/shared";
import { generateValidated } from "../src/ai/provider.js";
import { normalizeEmbedding } from "../src/search/embeddings.js";
import { runWorkflow } from "../src/ai/workflows.js";
import type { CanvasNode } from "@synccanvas/shared";

const summary = { summary: "Gateway and worker", themes: ["APIs"], decisions: [], openQuestions: ["Add alerts?"] };

test("roadmap retries a card grouped under a non-frame parent and preserves strict validation", async () => {
  const node: CanvasNode = { id: "old", type: "sticky", title: "Work", body: "", parentId: null,
    position: { x: 0, y: 0 }, width: 220, height: 160, style: {}, zIndex: 1, createdBy: "user",
    updatedAt: "2026-01-01T00:00:00Z" };
  const graph = { nodes: [node], edges: [], meta: {} };
  const frame = { ...node, id: "frame", type: "frame" as const };
  const child = { ...node, id: "child", parentId: "old" };
  const clean = ({ createdBy: _creator, updatedAt: _date, ...entry }: CanvasNode) => entry;
  let calls = 0;
  const output = await runWorkflow("sticky-to-roadmap", { graph, nodes: graph.nodes, edges: [], prompt: "" }, false,
    async ({ messages }) => {
      calls++;
      assert.match(messages[0]!.content, /parentId must exactly equal/);
      if (calls === 2) assert.match(messages.at(-1)!.content, /newly added top-level frames/);
      return JSON.stringify({ phases: [{ title: "Phase 1", nodeIds: ["child"] }], patch: {
        addNodes: [clean(frame), clean({ ...child, parentId: calls === 1 ? "old" : "frame" })],
        updateNodes: [], addEdges: [], removeEdges: [],
      } });
    });
  assert.equal(calls, 2);
  assert.equal(output.patch.addNodes[1]!.parentId, output.patch.addNodes[0]!.id);
});

test("structured outputs retry invalid JSON with validation feedback exactly once", async () => {
  let calls = 0;
  const value = await generateValidated({
    action: "summary", schema: CanvasSummarySchema, messages: [{ role: "system", content: "Summarize" }],
    complete: async (request) => {
      calls++;
      assert.equal(request.schema.additionalProperties, false);
      if (calls === 1) return "not JSON";
      assert.match(request.messages.at(-1)!.content, /not valid JSON/);
      return JSON.stringify(summary);
    },
  });
  assert.deepEqual(value, summary);
  assert.equal(calls, 2);
});

test("two invalid Zod outputs surface only a clean 502", async () => {
  let calls = 0;
  await assert.rejects(generateValidated({
    action: "summary", schema: CanvasSummarySchema, messages: [],
    complete: async ({ messages }) => {
      calls++;
      if (calls === 2) assert.match(messages.at(-1)!.content, /themes invalid_type/);
      return JSON.stringify({ ...summary, themes: "private provider output" });
    },
  }), { status: 502, message: "The AI response did not match the required format after a retry." });
  assert.equal(calls, 2);
});

test("768-dimensional embeddings are explicitly L2-normalized", () => {
  const vector = Array.from({ length: 768 }, (_, i) => i === 0 ? 3 : i === 1 ? 4 : 0);
  assert.deepEqual(normalizeEmbedding(vector).slice(0, 2), [0.6, 0.8]);
  assert.equal(Math.hypot(...normalizeEmbedding(vector)), 1);
  assert.throws(() => normalizeEmbedding(Array(768).fill(0)));
  assert.throws(() => normalizeEmbedding([1, 2]));
});

test("task generation requests only strict task fields and builds its own validated patch", async () => {
  const graph = { nodes: [], edges: [], meta: {} };
  const output = await runWorkflow("extract-tasks", { graph, nodes: [], edges: [], prompt: "" }, false,
    async ({ schema, messages }) => {
      assert.deepEqual(Object.keys(schema.properties as object), ["tasks"]);
      assert.equal(schema.additionalProperties, false);
      assert.doesNotMatch(messages[0]!.content, /include all four keys/);
      return JSON.stringify({ tasks: [{ id: "a", title: "Implement", description: "Build it",
        priority: "medium", dependencies: [], acceptanceCriteria: ["Works"] }] });
    });
  assert.equal(output.tasks.length, 1);
  assert.equal(output.patch?.addNodes.length, 1);
});

test("provider error logs include only the status and an allowlisted code", async () => {
  const { groqComplete } = await import("../src/ai/provider.js");
  const oldFetch = globalThis.fetch;
  const oldLog = console.error;
  const previousKey = process.env.GROQ_API_KEY;
  const logs: unknown[] = [];
  try {
    process.env.GROQ_API_KEY = "fixture-key";
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: "rate_limit_exceeded",
      message: "private provider message" } }), { status: 429 });
    console.error = (value) => { logs.push(value); };
    await assert.rejects(groqComplete({ action: "extract-tasks", messages: [], schema: {} }), { status: 502 });
    assert.deepEqual(logs.map((value) => JSON.parse(String(value))), [
      { event: "groq_request_failed", status: 429, code: "rate_limit_exceeded" },
    ]);
  } finally {
    globalThis.fetch = oldFetch;
    console.error = oldLog;
    if (previousKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousKey;
  }
});
