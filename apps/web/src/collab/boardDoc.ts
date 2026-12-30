import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { editBoardText, graphRoots } from "@synccanvas/shared";
import type { CanvasNode, CanvasEdge, CanvasGraphPatch } from "@synccanvas/shared";

type Entry = Y.Map<unknown>;
export { graphRoots };

export type GraphPatch = Partial<Omit<CanvasGraphPatch, "addNodes">> & {
  addNodes?: Array<CanvasGraphPatch["addNodes"][number] & Partial<Pick<CanvasNode, "createdBy" | "updatedAt">>>;
  updateEdges?: Array<Partial<CanvasEdge> & { id: string }>;
  removeNodes?: string[];
};

function writeFields(entry: Entry, fields: object) {
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (key === "title" || key === "body" || key === "label") {
      const existing = entry.get(key);
      if (existing instanceof Y.Text) editBoardText(existing, value);
      else entry.set(key, new Y.Text(value));
    } else if (key === "meta") {
      const existing = entry.get(key);
      const meta: Entry = existing instanceof Y.Map ? existing : new Y.Map<unknown>();
      if (!existing) entry.set(key, meta);
      for (const [field, item] of Object.entries(value)) meta.set(field, item);
    } else if (entry.get(key) !== value) {
      entry.set(key, value);
    }
  }
}

export function applyGraphPatch(doc: Y.Doc, patch: GraphPatch, origin: unknown, actor = "local") {
  const { nodes, edges } = graphRoots(doc);
  const now = new Date().toISOString();
  doc.transact(() => {
    for (const node of patch.addNodes ?? []) {
      if (nodes.has(node.id)) continue;
      const entry = new Y.Map();
      nodes.set(node.id, entry);
      writeFields(entry, { createdBy: actor, updatedAt: now, ...node, meta: node.meta ?? {} });
    }
    for (const { id, ...changes } of patch.updateNodes ?? []) {
      const entry = nodes.get(id);
      if (entry) writeFields(entry, { ...changes, updatedAt: now });
    }
    for (const edge of patch.addEdges ?? []) {
      if (edges.has(edge.id) || !nodes.has(edge.source) || !nodes.has(edge.target)) continue;
      const entry = new Y.Map();
      edges.set(edge.id, entry);
      writeFields(entry, edge);
    }
    for (const { id, ...changes } of patch.updateEdges ?? []) {
      const entry = edges.get(id);
      if (entry) writeFields(entry, changes);
    }
    const removed = new Set(patch.removeNodes);
    if (removed.size) {
      const children = new Map<string, string[]>();
      nodes.forEach((node, id) => {
        const parent = node.get("parentId");
        if (typeof parent === "string") {
          const siblings = children.get(parent) ?? [];
          siblings.push(id);
          children.set(parent, siblings);
        }
      });
      for (const id of removed) for (const child of children.get(id) ?? []) removed.add(child);
      for (const id of removed) nodes.delete(id);
      edges.forEach((edge, id) => {
        if (removed.has(String(edge.get("source"))) || removed.has(String(edge.get("target")))) edges.delete(id);
      });
    }
    for (const id of patch.removeEdges ?? []) edges.delete(id);
  }, origin);
}

export function createBoardDoc(boardId: string, options: { persist?: boolean } = {}) {
  const ydoc = new Y.Doc({ guid: "board:" + boardId });
  const roots = graphRoots(ydoc);
  const LOCAL_ORIGIN = Symbol("local board edit");
  const undoManager = new Y.UndoManager([roots.nodes, roots.edges], { trackedOrigins: new Set([LOCAL_ORIGIN]) });
  const persistence = options.persist === false ? null : new IndexeddbPersistence("synccanvas:board:" + boardId, ydoc);
  const ready = persistence ? persistence.whenSynced.then(() => undefined) : Promise.resolve();
  return {
    ydoc, ...roots, LOCAL_ORIGIN, undoManager, persistence, ready,
    get indexeddbSynced() { return persistence?.synced ?? false; },
    destroy() { undoManager.destroy(); ydoc.destroy(); },
  };
}

export type BoardDoc = ReturnType<typeof createBoardDoc>;
