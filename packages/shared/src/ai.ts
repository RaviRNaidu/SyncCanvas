import { z } from "zod";
import { CanvasEdgeSchema, CanvasNodeSchema, ObjectIdSchema, TaskPrioritySchema } from "./canvas.js";

// The patch application layer supplies authorship and timestamps.
const AddedNodeSchema = CanvasNodeSchema.omit({ createdBy: true, updatedAt: true });
const UpdatedNodeSchema = AddedNodeSchema
  .omit({ id: true, type: true })
  .partial()
  .extend({ id: ObjectIdSchema });

export const CanvasGraphPatchSchema = z.strictObject({
  addNodes: z.array(AddedNodeSchema),
  updateNodes: z.array(UpdatedNodeSchema),
  addEdges: z.array(CanvasEdgeSchema),
  removeEdges: z.array(ObjectIdSchema),
});

export const StickyToRoadmapPatchSchema = z.strictObject({
  phases: z.array(z.strictObject({
    title: z.string().min(1),
    nodeIds: z.array(ObjectIdSchema),
  })),
  patch: CanvasGraphPatchSchema,
});

export const ArchitectureExplanationSchema = z.strictObject({
  overview: z.string(),
  components: z.array(z.strictObject({
    nodeId: ObjectIdSchema,
    description: z.string(),
  })),
  flow: z.array(z.string()),
  risks: z.array(z.string()),
  bottlenecks: z.array(z.string()),
  recommendations: z.array(z.string()).optional(),
});

export const PromptToNodesPatchSchema = z.strictObject({ patch: CanvasGraphPatchSchema });

export const CanvasSummarySchema = z.strictObject({
  summary: z.string(),
  themes: z.array(z.string()),
  decisions: z.array(z.string()),
  openQuestions: z.array(z.string()),
});

export const ExtractedTasksSchema = z.strictObject({
  tasks: z.array(z.strictObject({
    id: ObjectIdSchema,
    title: z.string().min(1),
    description: z.string(),
    priority: TaskPrioritySchema,
    dependencies: z.array(ObjectIdSchema),
    acceptanceCriteria: z.array(z.string()),
  })),
  patch: CanvasGraphPatchSchema.optional(),
});

export type CanvasGraphPatch = z.infer<typeof CanvasGraphPatchSchema>;
export type StickyToRoadmapPatch = z.infer<typeof StickyToRoadmapPatchSchema>;
export type ArchitectureExplanation = z.infer<typeof ArchitectureExplanationSchema>;
export type PromptToNodesPatch = z.infer<typeof PromptToNodesPatchSchema>;
export type CanvasSummary = z.infer<typeof CanvasSummarySchema>;
export type ExtractedTasks = z.infer<typeof ExtractedTasksSchema>;

export const AiActionSchema = z.enum(["sticky-to-roadmap", "explain-architecture", "prompt-to-nodes", "summary", "extract-tasks"]);
export type AiAction = z.infer<typeof AiActionSchema>;
export type AiOutputs = {
  "sticky-to-roadmap": StickyToRoadmapPatch;
  "explain-architecture": ArchitectureExplanation;
  "prompt-to-nodes": PromptToNodesPatch;
  summary: CanvasSummary;
  "extract-tasks": ExtractedTasks;
};
export type AiResult = { [A in AiAction]: { action: A; output: AiOutputs[A] } }[AiAction] & {
  runId: string; mode: "dry-run" | "groq"; referencedNodeIds: string[];
};
export interface AiRunSummary {
  id: string;
  action: AiAction;
  applied: boolean;
  discarded: boolean;
  failed: boolean;
  inputObjectCount: number;
  latencyMs: number;
  createdAt: string;
}
