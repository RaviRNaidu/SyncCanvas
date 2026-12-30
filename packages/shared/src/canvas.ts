import { z } from "zod";

export const ROLES = ["owner", "editor", "viewer"] as const;
export const NODE_TYPES = ["sticky", "diagram", "doc", "frame"] as const;
export const EDGE_KINDS = ["flow", "dependency", "roadmap"] as const;

export const BOARD_DOCUMENT_PREFIX = "board:";
export const YJS_ROOT_KEYS = { nodes: "nodes", edges: "edges", meta: "meta" } as const;
export const YJS_NODE_FIELDS = {
  id: "id",
  type: "type",
  title: "title",
  body: "body",
  position: "position",
  parentId: "parentId",
  width: "width",
  height: "height",
  style: "style",
  zIndex: "zIndex",
  meta: "meta",
  createdBy: "createdBy",
  updatedAt: "updatedAt",
} as const;
export const YJS_EDGE_FIELDS = {
  id: "id",
  source: "source",
  target: "target",
  sourceHandle: "sourceHandle",
  targetHandle: "targetHandle",
  label: "label",
  kind: "kind",
} as const;
export const YJS_META_FIELDS = { title: "title", schemaVersion: "schemaVersion" } as const;

export const RoleSchema = z.enum(ROLES);
export const NodeTypeSchema = z.enum(NODE_TYPES);
export const EdgeKindSchema = z.enum(EDGE_KINDS);
export const ObjectIdSchema = z.string().min(1);
export const PositionSchema = z.strictObject({ x: z.number(), y: z.number() });
export const TaskPrioritySchema = z.enum(["low", "medium", "high"]);

export const CanvasNodeSchema = z.strictObject({
  id: ObjectIdSchema,
  type: NodeTypeSchema,
  title: z.string(),
  body: z.string(),
  position: PositionSchema,
  parentId: ObjectIdSchema.nullable(),
  width: z.number().positive(),
  height: z.number().positive(),
  style: z.strictObject({
    colour: z.string().optional(),
    shape: z.string().optional(),
    border: z.string().optional(),
  }),
  zIndex: z.int(),
  meta: z.strictObject({
    status: z.string().optional(),
    priority: TaskPrioritySchema.optional(),
    tags: z.array(z.string()).optional(),
  }).optional(),
  createdBy: ObjectIdSchema,
  updatedAt: z.iso.datetime({ offset: true }),
});

export const CanvasEdgeSchema = z.strictObject({
  id: ObjectIdSchema,
  source: ObjectIdSchema,
  target: ObjectIdSchema,
  sourceHandle: ObjectIdSchema.nullable(),
  targetHandle: ObjectIdSchema.nullable(),
  label: z.string(),
  kind: EdgeKindSchema,
});

export const AwarenessStateSchema = z.strictObject({
  user: z.strictObject({
    id: ObjectIdSchema,
    name: z.string().min(1),
    colour: z.string().min(1),
    role: RoleSchema,
  }),
  cursor: PositionSchema.nullable(),
  selectedNodeIds: z.array(ObjectIdSchema),
  editingNodeId: ObjectIdSchema.nullable(),
});

export type Role = z.infer<typeof RoleSchema>;
export type NodeType = z.infer<typeof NodeTypeSchema>;
export type EdgeKind = z.infer<typeof EdgeKindSchema>;
export type Position = z.infer<typeof PositionSchema>;
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;
export type CanvasNode = z.infer<typeof CanvasNodeSchema>;
export type CanvasEdge = z.infer<typeof CanvasEdgeSchema>;
export type AwarenessState = z.infer<typeof AwarenessStateSchema>;
