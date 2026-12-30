import { z } from "zod";
import type { CanvasEdge, CanvasNode } from "./canvas.js";

export interface SnapshotMetadata {
  id: string;
  label: string | null;
  kind: "manual" | "auto" | "pre_restore";
  objectCount: number;
  nodeCount: number;
  edgeCount: number;
  createdBy: string | null;
  authorName: string | null;
  createdAt: string;
}

export interface SnapshotGraph {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  meta: Record<string, unknown>;
}

export interface SnapshotDetail { snapshot: SnapshotMetadata; graph: SnapshotGraph }

export const snapshotLabelSchema = z.string().trim().min(1).max(120);
export const snapshotCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("read"), boardId: z.uuid(), shareToken: z.string().min(1).max(256).optional() }),
  z.strictObject({ action: z.literal("create"), boardId: z.uuid(), label: snapshotLabelSchema, shareToken: z.string().min(1).max(256).optional() }),
  z.strictObject({ action: z.literal("restore"), boardId: z.uuid(), snapshotId: z.uuid(), shareToken: z.string().min(1).max(256).optional() }),
]);

export type SnapshotCommand = z.infer<typeof snapshotCommandSchema>;

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : entry);
}

function diffObjects<T extends { id: string }>(from: T[], to: T[], signature: (value: T) => string) {
  const before = new Map(from.map((item) => [item.id, item]));
  const after = new Set(to.map((item) => item.id));
  const added: T[] = [], modified: { before: T; after: T }[] = [];
  for (const item of to) {
    const old = before.get(item.id);
    if (!old) added.push(item);
    else if (signature(old) !== signature(item)) modified.push({ before: old, after: item });
  }
  return { added, removed: from.filter((item) => !after.has(item.id)), modified };
}

export function diffSnapshotGraphs(from: Pick<SnapshotGraph, "nodes" | "edges">, to: Pick<SnapshotGraph, "nodes" | "edges">) {
  return {
    nodes: diffObjects(from.nodes, to.nodes, ({ updatedAt: _timestamp, ...node }) => canonicalJson(node)),
    edges: diffObjects(from.edges, to.edges, canonicalJson),
  };
}
