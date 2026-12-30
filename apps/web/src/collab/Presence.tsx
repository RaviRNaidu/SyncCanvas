import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useInternalNode, useReactFlow, ViewportPortal } from "@xyflow/react";
import { AwarenessStateSchema, type AwarenessState } from "@synccanvas/shared";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { FlowNode } from "../canvas/runtime.js";

type Peer = AwarenessState & { clientId: number };

function PeerOutline({ id, label }: { id: string; label?: string }) {
  const node = useInternalNode(id);
  if (!node) return null;
  const pos = node.internals.positionAbsolute;
  return <div className="peer-outline" style={{ left: pos.x, top: pos.y, width: node.measured?.width, height: node.measured?.height }}>
    {label && <small>{label} editing…</small>}
  </div>;
}

export function Presence({ provider, container, header, nodes }: {
  provider?: HocuspocusProvider; container: RefObject<HTMLDivElement | null>; header: HTMLElement | null; nodes: FlowNode[];
}) {
  const flow = useReactFlow();
  const [peers, setPeers] = useState<Peer[]>([]);
  const selected = JSON.stringify(nodes.filter((n) => n.selected).map((n) => n.id));
  useEffect(() => { provider?.setAwarenessField("selectedNodeIds", JSON.parse(selected)); }, [provider, selected]);
  useEffect(() => {
    const awareness = provider?.awareness;
    const surface = container.current;
    if (!awareness || !surface) return;
    function refresh() {
      const next: Peer[] = [];
      for (const [id, record] of awareness!.getStates()) {
        if (id === awareness!.clientID) continue;
        const state = AwarenessStateSchema.safeParse(record);
        if (state.success) next.push({ clientId: id, ...state.data });
      }
      setPeers(next);
    }
    let timer: number | undefined;
    let point = { x: 0, y: 0 };
    function move(event: PointerEvent) {
      point = { x: event.clientX, y: event.clientY };
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        awareness!.setLocalStateField("cursor", flow.screenToFlowPosition(point));
      }, 40);
    }
    function leave() {
      clearTimeout(timer); timer = undefined;
      awareness!.setLocalStateField("cursor", null);
    }
    function focus(event: FocusEvent) {
      const el = event.target;
      const editing = el instanceof HTMLElement && el.matches(".node-title:not([readonly]),.node-body:not([readonly])");
      awareness!.setLocalStateField("editingNodeId", editing ? el.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? null : null);
    }
    const blur = () => awareness!.setLocalStateField("editingNodeId", null);
    refresh();
    awareness.on("change", refresh);
    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerleave", leave);
    surface.addEventListener("focusin", focus);
    surface.addEventListener("focusout", blur);
    return () => {
      clearTimeout(timer);
      awareness.off("change", refresh);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerleave", leave);
      surface.removeEventListener("focusin", focus);
      surface.removeEventListener("focusout", blur);
    };
  }, [provider, flow, container]);
  return <>
    {header && createPortal(<div className="peer-stack" aria-label="Other collaborators">{peers.map((p) =>
      <span key={p.clientId} title={p.user.name + " · " + p.user.role} style={{ borderColor: p.user.colour }}>
        {p.user.name.slice(0, 1).toUpperCase()}</span>)}</div>, header)}
    <ViewportPortal>{peers.map((p) => <div key={p.clientId} className="peer-layer" style={{ color: p.user.colour }}>
      {[...new Set([...p.selectedNodeIds, ...(p.editingNodeId ? [p.editingNodeId] : [])])].map((id) =>
        <PeerOutline key={id} id={id} label={id === p.editingNodeId ? p.user.name : undefined}/>)}
      {p.cursor && <div className="peer-cursor" style={{ transform: "translate(" + p.cursor.x + "px," + p.cursor.y + "px)" }}>
        <svg viewBox="0 0 20 24" width="18" height="22" aria-hidden="true"><path d="M1 1 L17 14 L9 15 L5 22Z" fill="currentColor" stroke="white"/></svg>
        <span style={{ backgroundColor: p.user.colour }}>{p.user.name}</span>
      </div>}
    </div>)}</ViewportPortal>
  </>;
}
