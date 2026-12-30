import { createContext, useContext } from "react";
import type { Node, Edge } from "@xyflow/react";
import type { CanvasNode, CanvasEdge } from "@synccanvas/shared";
import type { BoardDoc, GraphPatch } from "../collab/boardDoc.js";

export type FlowNode = Node<{ record: CanvasNode }>;
export type FlowEdge = Edge<{ record: CanvasEdge }>;
export type Runtime = {
  doc: BoardDoc;
  writable: boolean;
  edit: (patch: GraphPatch, continuous?: boolean) => void;
};
export const CanvasContext = createContext<Runtime | null>(null);
export function useCanvas() {
  const value = useContext(CanvasContext);
  if (!value) throw new Error("Missing canvas context");
  return value;
}
