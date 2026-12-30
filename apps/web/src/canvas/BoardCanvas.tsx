import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { decodeStateVector, encodeStateVector } from "yjs";
import { useRealtime } from "../collab/useRealtime.js";
import { Presence } from "../collab/Presence.js";
import { Threads } from "../components/Threads.js";
import { Snapshots } from "../components/Snapshots.js";
import { BoardIntelligence } from "../components/BoardIntelligence.js";
import { Background, ConnectionMode, Controls, MiniMap, Panel, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import type { NodeChangeset, OnNodeDrag } from "@xyflow/react";
import type { NodeType } from "@synccanvas/shared";
import { applyGraphPatch, createBoardDoc } from "../collab/boardDoc.js";
import type { BoardDoc, GraphPatch } from "../collab/boardDoc.js";
import { CanvasTools, Latency } from "../components/CanvasTools.js";
import { duplicate, newNode } from "./model.js";
import { edgeTypes, nodeTypes } from "./primitives.js";
import { useProjection } from "./projection.js";
import { CanvasContext } from "./runtime.js";
import type { FlowNode, FlowEdge } from "./runtime.js";
import "@xyflow/react/style.css";
import "./canvas.css";
import "./collaboration.css";

type Props = { boardId: string; title: string; writable: boolean; actor: string; member: boolean; header: HTMLElement | null; share: string | null };
export function BoardCanvas(props: Props) {
  const [doc, setDoc] = useState<BoardDoc>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let session: BoardDoc;
    try {
      session = createBoardDoc(props.boardId);
    } catch {
      setFailed(true);
      return;
    }
    const error = () => { if (active) setFailed(true); };
    session.persistence?._db.catch(error);
    session.ready.then(() => { if (active) setDoc(session); }, error);
    return () => { active = false; session.destroy(); };
  }, [props.boardId, props.actor]);
  if (failed || !doc) return <p role="status">{failed ? "Local storage unavailable." : "Opening local canvas…"}</p>;
  return <ReactFlowProvider><Scene doc={doc} {...props}/></ReactFlowProvider>;
}

function Scene({ doc, writable: allowed, actor, boardId, share, header, member, title }: Props & { doc: BoardDoc }) {
  const connection = useRealtime(doc.ydoc, boardId, actor, share);
  const writable = allowed && !connection.readonly && connection.status !== "denied";
  const previousTitle = useRef(title);
  const checkedInitialState = useRef(false);
  useEffect(() => {
    if (!writable) return;
    const renamed = previousTitle.current !== title;
    previousTitle.current = title;
    // A joining client must not overwrite restored metadata with its defaults.
    const firstSync = !checkedInitialState.current && connection.status === "synced";
    if (firstSync) checkedInitialState.current = true;
    const newDocument = firstSync && decodeStateVector(encodeStateVector(doc.ydoc)).size === 0;
    if (!renamed && !newDocument) return;
    doc.ydoc.transact(() => {
      if (newDocument) doc.meta.set("schemaVersion", 1);
      if (doc.meta.get("title") !== title) doc.meta.set("title", title);
    }, "board metadata");
  }, [doc, writable, title, connection.status]);
  const status = connection.status === "denied" ? "Access denied" : connection.status === "offline" ?
    (writable ? "Offline • Editing locally" : "Offline • Read-only") : connection.status === "syncing" ? "Syncing…" :
    writable ? "Online • Synced" : "Read-only";
  const flow = useReactFlow<FlowNode, FlowEdge>();
  const { nodes, edges, setNodes, setEdges } = useProjection(doc);
  const [snap, setSnap] = useState(false);
  const [latency] = useState(() => new Latency());
  const container = useRef<HTMLDivElement>(null);
  const actionTime = useRef<number | undefined>(undefined);
  const stagger = useRef(0);
  const measure = useCallback((action: () => void) => {
    latency.measure(doc, action, actionTime.current);
  }, [doc, latency]);
  const edit = useCallback((patch: GraphPatch, continuous = false) => {
    if (!writable) return;
    if (!continuous) doc.undoManager.stopCapturing();
    measure(() => applyGraphPatch(doc.ydoc, patch, doc.LOCAL_ORIGIN, actor));
    if (!continuous) doc.undoManager.stopCapturing();
  }, [doc, writable, actor, measure]);
  const runtime = useMemo(() => ({ doc, writable, edit }), [doc, writable, edit]);
  function add(type: NodeType) {
    const box = container.current!.getBoundingClientRect();
    const offset = ((stagger.current++ % 5) - 2) * 32;
    const position = flow.screenToFlowPosition({ x: box.left + box.width / 2 + offset, y: box.top + box.height / 2 + offset });
    const node = newNode(type, position, actor);
    node.position = { x: position.x - node.width / 2, y: position.y - node.height / 2 };
    edit({ addNodes: [node] });
  }

  const selection = () => ({
    nodes: flow.getNodes().filter((n) => n.selected).map((n) => n.id),
    edges: flow.getEdges().filter((e) => e.selected).map((e) => e.id),
  });
  function selectedAction(copy: boolean) {
    const ids = selection();
    edit(copy ? duplicate(doc, ids.nodes, ids.edges, actor) : { removeNodes: ids.nodes, removeEdges: ids.edges });
  }
  function history(redo: boolean) {
    if (writable) measure(() => redo ? doc.undoManager.redo() : doc.undoManager.undo());
  }
  function changed(changes: NodeChangeset<FlowNode>) {
    // React Flow owns transient selection, measurement and drag flags.
    setNodes((old) => changes.applyTo(old));
    if (!writable) return;
    const updates: NonNullable<GraphPatch["updateNodes"]> = [];
    for (const change of changes) {
      if (change.type === "position" && change.position) updates.push({ id: change.id, position: change.position });
      if (change.type === "dimensions" && change.setAttributes && change.dimensions) updates.push({ id: change.id, ...change.dimensions });
      if (change.type === "replace" && (change.item.parentId ?? null) !== doc.nodes.get(change.id)?.get("parentId")) {
        updates.push({ id: change.id, parentId: change.item.parentId ?? null, position: change.item.position });
      }
    }
    if (updates.length) edit({ updateNodes: updates }, true);
  }
  const regroup: OnNodeDrag<FlowNode> = (_event, primary, dragged) => {
    if (!writable) return;
    const moving = dragged.length ? dragged : [primary];
    const moved = new Set(moving.map((node) => node.id));
    for (const node of moving) {
      if (node.type === "frame" || (node.parentId && moved.has(node.parentId))) continue;
      const item = flow.getInternalNode(node.id);
      if (!item) continue;
      const x = item.internals.positionAbsolute.x + (item.measured?.width ?? 0) / 2;
      const y = item.internals.positionAbsolute.y + (item.measured?.height ?? 0) / 2;
      const frame = flow.getNodes().findLast((other) => {
        if (other.type !== "frame") return false;
        const group = flow.getInternalNode(other.id);
        if (!group) return false;
        const p = group.internals.positionAbsolute;
        return x >= p.x && x <= p.x + (group.measured?.width ?? 0) && y >= p.y && y <= p.y + (group.measured?.height ?? 0);
      });
      if (node.parentId !== frame?.id) flow.changeParent(node.id, frame?.id ?? null);
    }
  };
  function recordStart(time: number) {
    actionTime.current = time;
    window.setTimeout(() => { if (actionTime.current === time) actionTime.current = undefined; }, 0);
  }
  return <CanvasContext.Provider value={runtime}>
    <Snapshots boardId={boardId} share={share} header={header} writable={writable} synced={connection.status === "synced"} nodes={nodes} edges={edges}/>
    {header && createPortal(<>
      <span className={"connection-pill " + connection.status} role="status">{status}</span>
      {import.meta.env.DEV && <button className="offline-switch" aria-pressed={connection.paused} onClick={connection.toggle}>
        {connection.paused ? "Reconnect" : "Simulate Offline"}</button>}
    </>, header)}
    <div className="board-canvas" aria-label="Board canvas" ref={container} tabIndex={0}
      onPointerDownCapture={(e) => {
        if (!e.currentTarget.contains(e.target as Node)) return;
        if (!(e.target as Element).closest("input,textarea,button,select,a")) container.current?.focus({ preventScroll: true });
      }}
      onClickCapture={(e) => recordStart(e.timeStamp)} onInputCapture={(e) => recordStart(e.timeStamp)}
      onPointerMoveCapture={(e) => recordStart(e.timeStamp)}
      onKeyDownCapture={(e) => {
        if ((e.target as HTMLElement).closest(".threads,dialog")) return;
        recordStart(e.timeStamp);
        const mod = e.ctrlKey || e.metaKey;
        const typing = (e.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]");
        if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); history(e.shiftKey); }
        else if (!typing && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); selectedAction(false); }
        else if (!typing && mod && e.key.toLowerCase() === "d") { e.preventDefault(); selectedAction(true); }
      }}>
      <ReactFlow<FlowNode, FlowEdge> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        onNodesChange={changed} onEdgesChange={(changes) => setEdges((old) => changes.applyTo(old))}
        onNodeDragStart={() => doc.undoManager.stopCapturing()} onNodeDragStop={regroup}
        onConnect={(connection) => edit({ addEdges: [{ ...connection, id: crypto.randomUUID(), label: "", kind: "flow" }] })}
        connectionMode={ConnectionMode.Loose} nodesDraggable={writable} nodesConnectable={writable}
        edgesReconnectable={false} disableKeyboardA11y={!writable} deleteKeyCode={null} snapToGrid={snap}
        snapGrid={[16, 16]} forceColorMode="dark" minZoom={0.12} maxZoom={3} fitView>
        <Background gap={16}/><MiniMap pannable zoomable/><Controls showInteractive={false}/>
        <BoardIntelligence boardId={boardId} share={share} header={header} signedIn={actor !== "guest"} synced={connection.status === "synced"}/>
        <Presence provider={connection.provider} nodes={nodes} container={container} header={header}/>
        <Threads boardId={boardId} share={share} actor={actor} header={header} member={member} canModerate={writable}
          container={container} selected={nodes.find((node) => node.selected)?.id}/>
        <Panel position="top-left"><CanvasTools doc={doc} writable={writable} add={add} history={history}
          selected={nodes.some((n) => n.selected) || edges.some((e) => e.selected)}
          duplicate={() => selectedAction(true)} remove={() => selectedAction(false)}
          snap={snap} toggleSnap={() => setSnap(!snap)} fit={() => void flow.fitView({ padding: .2 })} latency={latency}/></Panel>
      </ReactFlow>
    </div>
  </CanvasContext.Provider>;
}
