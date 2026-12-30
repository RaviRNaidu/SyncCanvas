import { useEffect, useState } from "react";
import { Copy, Frame, Grid2X2, Maximize, Redo2, Square, StickyNote, Trash2, Undo2, FileText } from "lucide-react";
import type { NodeType } from "@synccanvas/shared";
import type { BoardDoc } from "../collab/boardDoc.js";

export class Latency {
  samples: Array<{ commit: number; frame: number }> = [];
  measure(doc: BoardDoc, action: () => void, start = performance.now()) {
    let commit: number | undefined;
    const updated = () => { commit = performance.now() - start; };
    doc.ydoc.on("update", updated);
    try { action(); } finally { doc.ydoc.off("update", updated); }
    if (commit !== undefined) {
      const elapsed = commit;
      requestAnimationFrame(() => {
        this.samples.push({ commit: elapsed, frame: performance.now() - start });
        if (this.samples.length > 256) this.samples.shift();
      });
    }
  }
}

function LatencyHud({ latency }: { latency: Latency }) {
  const [open, setOpen] = useState(false);
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => refresh((n) => n + 1), 300);
    return () => clearInterval(timer);
  }, [open]);
  const sorted = latency.samples.map((s) => s.frame).sort((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1]?.toFixed(1) ?? "—";
  return <div className="latency">
    <button onClick={() => setOpen(!open)} aria-expanded={open}>Latency</button>
    {open && <output>Action → frame · {sorted.length} samples<br/>p50 {percentile(.5)} ms · p95 {percentile(.95)} ms<br/>
      Last Y.Doc update {latency.samples.at(-1)?.commit.toFixed(1) ?? "—"} ms</output>}
  </div>;
}

function SaveStatus({ doc }: { doc: BoardDoc }) {
  const [status, setStatus] = useState("Local Saved");
  useEffect(() => {
    let version = 0;
    let mounted = true;
    let storageFailed = false;
    const failed = () => {
      storageFailed = true;
      version++;
      if (mounted) setStatus("Storage unavailable");
    };
    const updated = () => {
      if (storageFailed) return;
      const current = ++version;
      setStatus("Saving…");
      try {
        const transaction = doc.persistence!.db!.transaction("updates", "readonly");
        transaction.objectStore("updates").getKey(0);
        transaction.oncomplete = () => { if (mounted && version === current) setStatus("Local Saved"); };
        transaction.onabort = failed;
      } catch { failed(); }
    };
    const database = doc.persistence?.db;
    database?.addEventListener("error", failed);
    doc.ydoc.on("update", updated);
    return () => { mounted = false; doc.ydoc.off("update", updated); database?.removeEventListener("error", failed); };
  }, [doc]);
  return <span className="save-status">{status}</span>;
}

export function CanvasTools({ doc, writable, add, history, selected, duplicate, remove, snap, toggleSnap, fit, latency }: {
  doc: BoardDoc; writable: boolean; add: (type: NodeType) => void; history: (redo: boolean) => void;
  selected: boolean; duplicate: () => void; remove: () => void; snap: boolean; toggleSnap: () => void;
  fit: () => void; latency: Latency;
}) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh((n) => n + 1);
    const manager = doc.undoManager;
    manager.on("stack-item-added", update);
    manager.on("stack-item-popped", update);
    return () => { manager.off("stack-item-added", update); manager.off("stack-item-popped", update); };
  }, [doc]);
  return <div className="canvas-tools" role="toolbar" aria-label="Canvas tools">
    {([["sticky", StickyNote], ["diagram", Square], ["doc", FileText], ["frame", Frame]] as const).map(([type, Icon]) =>
      <button key={type} onClick={() => add(type)} disabled={!writable} aria-label={"Add " + type}><Icon size={15}/>{type}</button>)}
    <button title="Undo" aria-label="Undo" disabled={!writable || !doc.undoManager.canUndo()} onClick={() => history(false)}><Undo2/></button>
    <button title="Redo" aria-label="Redo" disabled={!writable || !doc.undoManager.canRedo()} onClick={() => history(true)}><Redo2/></button>
    <button title="Duplicate selection" aria-label="Duplicate selection" disabled={!writable || !selected} onClick={duplicate}><Copy/></button>
    <button title="Delete selection" aria-label="Delete selection" disabled={!writable || !selected} onClick={remove}><Trash2/></button>
    <button title="Snap to grid" aria-label="Snap to grid" aria-pressed={snap} onClick={toggleSnap}><Grid2X2/></button>
    <button title="Fit view" aria-label="Fit view" onClick={fit}><Maximize/></button>
    <SaveStatus doc={doc}/><LatencyHud latency={latency}/>
  </div>;
}
