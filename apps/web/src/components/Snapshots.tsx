import { useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { History, Save } from "lucide-react";
import { diffSnapshotGraphs } from "@synccanvas/shared";
import type { SnapshotDetail, SnapshotGraph, SnapshotMetadata } from "@synccanvas/shared";
import { api, errorMessage, useResource } from "../api.js";
import { Modal, Notice } from "../ui.js";
import type { FlowEdge, FlowNode } from "../canvas/runtime.js";
import "./snapshots.css";

const labels = { manual: "Manual", auto: "Automatic", pre_restore: "Before restore" };
const nameOf = (snapshot: SnapshotMetadata) => snapshot.label ?? (snapshot.kind === "auto" ? "Automatic checkpoint" : labels[snapshot.kind]);
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const delta = (value: number) => value > 0 ? "+" + value : value < 0 ? "−" + Math.abs(value) : "0";
type Graph = Pick<SnapshotGraph, "nodes" | "edges">;
type ChangeSummary = ReturnType<typeof diffSnapshotGraphs>;
type ChangelogSlot = (changes: ChangeSummary) => ReactNode;

type Inputs = {
  boardId: string; share: string | null; header: HTMLElement | null; writable: boolean; synced: boolean;
  nodes: FlowNode[]; edges: FlowEdge[]; renderChangelog?: ChangelogSlot;
};

export function Snapshots({ header, boardId, share, writable, synced, nodes, edges, renderChangelog }: Inputs) {
  const [open, setOpen] = useState(false);
  if (!header) return null;
  return createPortal(<>
    <button className="button secondary" type="button" onClick={() => setOpen(true)}>
      <History size={17} aria-hidden="true"/> History
    </button>
    {open && <SnapshotDrawer boardId={boardId} share={share} writable={writable} synced={synced} nodes={nodes} edges={edges}
      renderChangelog={renderChangelog} close={() => setOpen(false)}/>}
  </>, header);
}

function SnapshotDrawer({ boardId, share, writable, synced, nodes, edges, close, renderChangelog }: Omit<Inputs, "header"> & { close: () => void }) {
  const path = "/boards/" + boardId + "/snapshots";
  const query = share ? "?shareToken=" + encodeURIComponent(share) : "";
  const list = useResource<{ snapshots: SnapshotMetadata[] }>(path + query);
  const snapshots = list.data?.snapshots ?? [];
  const [inspect, setInspect] = useState<SnapshotMetadata>();
  const [restore, setRestore] = useState<SnapshotMetadata>();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const current = useMemo<Graph>(() => ({
    nodes: nodes.map((node) => node.data.record), edges: edges.flatMap((edge) => edge.data ? [edge.data.record] : []),
  }), [nodes, edges]);
  const canWrite = writable && synced && !busy;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || !label.trim()) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await api(path + query, { method: "POST", body: { label: label.trim() } });
      setLabel(""); setMessage("Checkpoint saved.");
      list.reload();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function confirmRestore() {
    if (!canWrite || !restore) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await api(path + "/" + restore.id + "/restore" + query, { method: "POST" });
      setMessage("Snapshot restored. The backup is in the timeline.");
      setRestore(undefined);
    } catch (failure) { setError(errorMessage(failure)); }
    finally {
      list.reload();
      setBusy(false);
    }
  }

  return <>
    <Modal title="Version history" close={close} className="snapshots-drawer">
      {writable && <form className="checkpoint-form field" onSubmit={save}>
        <label htmlFor="checkpoint-label">Checkpoint name</label>
        <div><input id="checkpoint-label" value={label} maxLength={120} placeholder="e.g. Before architecture review"
          onChange={(event) => setLabel(event.target.value)} required/>
          <button className="button primary" disabled={!canWrite || !label.trim()}><Save size={15} aria-hidden="true"/> Save checkpoint</button></div>
      </form>}
      {writable && !synced && <p className="muted">Connect and sync the board to save or restore checkpoints.</p>}
      {!restore && <Notice>{error}</Notice>}
      {message && <p role="status" className="snapshot-feedback">{message}</p>}
      {list.loading && <p role="status" className="muted">Loading history…</p>}
      <Notice>{list.error ? errorMessage(list.error) : ""}</Notice>
      {list.data && !snapshots.length && <p className="muted">No snapshots yet.</p>}
      <ol className="snapshot-timeline">{snapshots.map((snapshot) => <li key={snapshot.id}>
        <div className="snapshot-row-title"><h3>{nameOf(snapshot)}</h3><span className={"snapshot-kind " + snapshot.kind}>{labels[snapshot.kind]}</span></div>
        <p className="muted"><time dateTime={snapshot.createdAt}>{dateFormat.format(new Date(snapshot.createdAt))}</time> · {snapshot.authorName ?? (snapshot.kind === "auto" ? "SyncCanvas" : "Unknown author")}</p>
        <div className="snapshot-counts">
          <span>{snapshot.objectCount} objects · {snapshot.nodeCount} nodes · {snapshot.edgeCount} edges</span>
          <span className="snapshot-delta" title="Change in total counts if restored against this board">
            {delta(snapshot.nodeCount - current.nodes.length)} nodes / {delta(snapshot.edgeCount - current.edges.length)} edges
          </span>
        </div>
        <div className="button-group">
          <button className="button secondary" onClick={() => setInspect(snapshot)}>Inspect</button>
          <button className="button secondary" disabled={!canWrite} onClick={() => { setError(""); setRestore(snapshot); }}>Restore</button>
        </div>
      </li>)}</ol>
    </Modal>
    {inspect && <Inspect key={inspect.id} snapshot={inspect} snapshots={snapshots} path={path} query={query}
      current={current} close={() => setInspect(undefined)} renderChangelog={renderChangelog}/>}
    {restore && <Modal title="Restore snapshot" close={() => { if (!busy) setRestore(undefined); }}>
      <p>Restore <strong>{nameOf(restore)}</strong> for everyone on this board? SyncCanvas will save a backup of the current board first.</p>
      <Notice>{error}</Notice>
      <div className="dialog-actions">
        <button className="button secondary" disabled={busy} onClick={() => setRestore(undefined)}>Cancel</button>
        <button className="button primary" disabled={!canWrite} onClick={() => void confirmRestore()}>
          {busy ? "Restoring…" : "Restore board"}
        </button>
      </div>
    </Modal>}
  </>;
}

function Inspect({ snapshot, snapshots, path, query, current, close, renderChangelog }: {
  snapshot: SnapshotMetadata; snapshots: SnapshotMetadata[]; path: string; query: string;
  current: Graph; close: () => void; renderChangelog?: ChangelogSlot;
}) {
  const [baseline, setBaseline] = useState("");
  const target = useResource<SnapshotDetail>(path + "/" + snapshot.id + query);
  const comparison = useResource<SnapshotDetail>(baseline ? path + "/" + baseline + query : null);
  const source = baseline ? comparison.data?.graph : current;
  const changes = useMemo(() => source && target.data ? diffSnapshotGraphs(source, target.data.graph) : null, [source, target.data]);
  const error = target.error ?? comparison.error;
  return <Modal title={"Inspect " + nameOf(snapshot)} close={close}>
    <label className="snapshot-baseline">Compare with
      <select value={baseline} onChange={(event) => setBaseline(event.target.value)}>
        <option value="">Current board</option>
        {snapshots.filter((item) => item.id !== snapshot.id).map((item) =>
          <option key={item.id} value={item.id}>{nameOf(item)} · {dateFormat.format(new Date(item.createdAt))}</option>)}
      </select>
    </label>
    <Notice>{error ? errorMessage(error) : ""}</Notice>
    {(target.loading || comparison.loading) && <p role="status">Comparing snapshots…</p>}
    {changes && <div className="snapshot-diff">
      <p>{changes.edges.added.length} edges added · {changes.edges.removed.length} removed · {changes.edges.modified.length} modified</p>
      {([
        ["Added nodes", changes.nodes.added.map((node) => node.title || node.id)],
        ["Removed nodes", changes.nodes.removed.map((node) => node.title || node.id)],
        ["Modified nodes", changes.nodes.modified.map(({ before, after }) => before.title && before.title !== after.title
          ? before.title + " → " + (after.title || after.id) : after.title || after.id)],
      ] as const).map(([title, items]) => <section key={title}>
        <h3>{title} <span>{items.length}</span></h3>
        {items.length > 0 && <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>}
      </section>)}
      {renderChangelog?.(changes)}
    </div>}
  </Modal>;
}
