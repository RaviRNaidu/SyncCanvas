import * as Y from "yjs";
import { MarkerType } from "@xyflow/react";
import { useLayoutEffect, useState } from "react";
import type { CanvasNode, CanvasEdge } from "@synccanvas/shared";
import type { BoardDoc } from "../collab/boardDoc.js";
import type { FlowNode, FlowEdge } from "./runtime.js";

// Keep the object identity of every unaffected React Flow element.
function observe<T extends { id: string }>(root: Y.Map<Y.Map<unknown>>,
  project: (map: Y.Map<unknown>, old?: T) => T,
  set: React.Dispatch<React.SetStateAction<T[]>>, order?: (items: T[]) => T[]) {
  const initial = Array.from(root.values(), (value) => project(value));
  set(order ? order(initial) : initial);
  const onChange: Parameters<typeof root.observeDeep>[0] = (events) => {
    const ids = new Set<string>();
    let topology = false;
    for (const event of events) {
      if (event.target === root) {
        for (const id of event.changes.keys.keys()) ids.add(id);
        topology = true;
      } else {
        ids.add(String(event.path[0]));
        if (event.changes.keys.has("parentId")) topology = true;
      }
    }
    const changed = new Map(Array.from(ids, (id) => [id, root.get(id)] as const));
    set((old) => {
      const next: T[] = [];
      const remaining = new Map(changed);
      for (const item of old) {
        if (!remaining.has(item.id)) next.push(item);
        else {
          const entry = remaining.get(item.id);
          if (entry && entry.doc && root.get(item.id) === entry) next.push(project(entry, item));
          remaining.delete(item.id);
        }
      }
      for (const [id, entry] of remaining) if (entry && root.get(id) === entry) next.push(project(entry));
      return topology && order ? order(next) : next;
    });
  };
  root.observeDeep(onChange);
  return () => root.unobserveDeep(onChange);
}

function parentsFirst(nodes: FlowNode[]) {
  const lookup = new Map(nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const result: FlowNode[] = [];
  function visit(node: FlowNode) {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const parent = node.parentId && lookup.get(node.parentId);
    if (parent) visit(parent);
    result.push(node);
  }
  nodes.forEach(visit);
  return result;
}

export function useProjection(doc: BoardDoc) {
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [edges, setEdges] = useState<FlowEdge[]>([]);
  useLayoutEffect(() => {
    const offNodes = observe<FlowNode>(doc.nodes, (map, old) => {
      const record = map.toJSON() as CanvasNode;
      return { ...old, id: record.id, type: record.type, parentId: record.parentId ?? undefined,
        position: record.position, data: { record }, zIndex: record.zIndex,
        width: undefined, height: undefined, style: { width: record.width, height: record.height } };
    }, setNodes, parentsFirst);
    const offEdges = observe<FlowEdge>(doc.edges, (map, old) => {
      const record = map.toJSON() as CanvasEdge;
      return { ...old, ...record, type: "connector", data: { record }, markerEnd: { type: MarkerType.ArrowClosed } };
    }, setEdges);
    return () => { offNodes(); offEdges(); };
  }, [doc]);
  return { nodes, edges, setNodes, setEdges };
}
