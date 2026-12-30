import type { CanvasGraphPatch } from "./ai.js";
import type { CanvasNode } from "./canvas.js";

export function validateCanvasAdditions(patch: CanvasGraphPatch, existingNodeIds: readonly string[], existingEdgeIds: readonly string[] = []) {
  if (patch.updateNodes.length || patch.removeEdges.length) throw new Error("Use additions only.");
  if (patch.addNodes.length > 100 || patch.addEdges.length > 200) throw new Error("Use at most 100 nodes and 200 edges.");
  const added = new Map(patch.addNodes.map((node) => [node.id, node]));
  const ids = new Set(existingNodeIds);
  const edges = new Set(existingEdgeIds);
  if (added.size !== patch.addNodes.length) throw new Error("New node IDs must be unique.");
  for (const node of patch.addNodes) {
    if (ids.has(node.id)) throw new Error("New node IDs cannot match existing nodes.");
    if (node.parentId !== null && (added.get(node.parentId)?.type !== "frame" || node.type === "frame")) {
      throw new Error("New cards can only be grouped inside newly added top-level frames.");
    }
    ids.add(node.id);
  }
  for (const edge of patch.addEdges) {
    if (edges.has(edge.id)) throw new Error("New edge IDs must be unique.");
    if (!ids.has(edge.source) || !ids.has(edge.target)) throw new Error("Edges must reference existing or new nodes.");
    edges.add(edge.id);
  }
}

const CARD_GAP = 32;
const coordinate = (value: number | undefined) => Number.isFinite(value) ? value! : 0;

export function positionCanvasAdditions(patch: CanvasGraphPatch, current: readonly CanvasNode[]): CanvasGraphPatch {
  const board = new Map(current.map((node) => [node.id, node]));
  let right = -96, top = 0;
  for (const node of current) {
    let x = coordinate(node.position?.x);
    let y = coordinate(node.position?.y);
    let parent = node.parentId;
    const seen = new Set([node.id]);
    while (parent && !seen.has(parent)) {
      const frame = board.get(parent);
      if (!frame) break;
      seen.add(parent);
      x += coordinate(frame.position?.x);
      y += coordinate(frame.position?.y);
      parent = frame.parentId;
    }
    right = Math.max(right, x + (coordinate(node.width) || 220));
    top = Math.min(top, y);
  }

  const nodes = patch.addNodes.map((node) => ({
    ...node, width: Math.max(200, Math.min(node.width, 460)), height: Math.max(130, Math.min(node.height, 340)),
  }));
  const roots = nodes.filter((node) => node.parentId === null);
  for (const frame of roots.filter((node) => node.type === "frame")) {
    const children = nodes.filter((node) => node.parentId === frame.id);
    const columns = Math.min(3, Math.max(1, children.length));
    const width = Math.max(220, ...children.map((node) => node.width));
    const height = Math.max(150, ...children.map((node) => node.height));
    children.forEach((node, i) => {
      node.position = { x: 24 + (i % columns) * (width + CARD_GAP), y: 60 + Math.floor(i / columns) * (height + CARD_GAP) };
    });
    frame.width = Math.max(280, columns * (width + CARD_GAP) + 16);
    frame.height = Math.max(220, Math.ceil(children.length / columns) * (height + CARD_GAP) + 60);
    frame.zIndex = 0;
  }
  const columns = Math.min(4, Math.max(1, roots.length));
  const cellWidth = Math.max(220, ...roots.map((node) => node.width)) + 64;
  const cellHeight = Math.max(150, ...roots.map((node) => node.height)) + 64;
  roots.forEach((node, i) => {
    node.position = { x: right + 96 + (i % columns) * cellWidth, y: top + Math.floor(i / columns) * cellHeight };
  });
  return { ...patch, addNodes: nodes };
}
