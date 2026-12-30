import type { CanvasNode, CanvasEdge, NodeType, Position } from "@synccanvas/shared";
import type { GraphPatch, BoardDoc } from "../collab/boardDoc.js";

const sizes = { sticky: [220, 176], diagram: [210, 136], doc: [290, 240], frame: [520, 340] } as const;
const names = { sticky: "Sticky note", diagram: "Service", doc: "Document", frame: "Frame" };

export function newNode(type: NodeType, position: Position, actor: string): CanvasNode {
  const [width, height] = sizes[type];
  return {
    id: crypto.randomUUID(), type, title: names[type], body: "", parentId: null, position,
    width, height, zIndex: type === "frame" ? 0 : 1,
    style: type === "sticky" ? { colour: "#f6dd91" } : {},
    meta: {}, createdBy: actor, updatedAt: new Date().toISOString(),
  };
}

export function duplicate(doc: BoardDoc, selection: string[], selectedEdges: string[], actor: string): GraphPatch {
  const copies = new Map(selection.map((id) => [id, crypto.randomUUID()]));
  const nodes = Array.from(doc.nodes.values(), (entry) => entry.toJSON() as CanvasNode);
  for (const id of copies.keys()) {
    for (const child of nodes) if (child.parentId === id && !copies.has(child.id)) copies.set(child.id, crypto.randomUUID());
  }
  const addNodes = nodes.filter((node) => copies.has(node.id)).map((node) => {
    const parentCopy = node.parentId ? copies.get(node.parentId) : undefined;
    return { ...node, id: copies.get(node.id)!, parentId: parentCopy ?? node.parentId,
      position: parentCopy ? node.position : { x: node.position.x + 32, y: node.position.y + 32 },
      createdBy: actor, updatedAt: new Date().toISOString() };
  });
  const addEdges = Array.from(doc.edges.values(), (entry) => entry.toJSON() as CanvasEdge)
    .filter((edge) => selectedEdges.includes(edge.id) || (copies.has(edge.source) && copies.has(edge.target)))
    .map((edge) => ({ ...edge, id: crypto.randomUUID(), source: copies.get(edge.source) ?? edge.source, target: copies.get(edge.target) ?? edge.target }));
  return { addNodes, addEdges };
}
