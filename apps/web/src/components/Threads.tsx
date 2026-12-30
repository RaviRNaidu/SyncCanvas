import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MessageSquare, MapPin, X } from "lucide-react";
import { ViewportPortal, useInternalNode, useReactFlow } from "@xyflow/react";
import type { BoardComment, Position } from "@synccanvas/shared";
import { api, ApiError, errorMessage } from "../api.js";

type Anchor = { nodeId: string } | { anchorX: number; anchorY: number };
type Pin = { count: number; open: () => void };

function ThreadPin({ point, count, open }: Pin & { point: Position }) {
  return <button type="button" className="thread-pin nodrag nopan" style={{ left: point.x, top: point.y }}
    title="Open unresolved thread" aria-label={count + " unresolved threads"} onClick={open}>
    <MessageSquare size={13}/>{count}
  </button>;
}

function CardPin({ nodeId, ...pin }: Pin & { nodeId: string }) {
  const node = useInternalNode(nodeId);
  if (!node) return null;
  const position = node.internals.positionAbsolute;
  return <ThreadPin {...pin} point={{ x: position.x + (node.measured?.width ?? 0) - 12, y: position.y - 12 }}/>;
}

export function Threads({ boardId, share, actor, member, canModerate, selected, container, header }: {
  boardId: string; share: string | null; actor: string; member: boolean; canModerate: boolean;
  selected?: string; container: RefObject<HTMLDivElement | null>; header: HTMLElement | null;
}) {
  const path = "/boards/" + boardId + "/comments";
  const listPath = path + (share ? "?shareToken=" + encodeURIComponent(share) : "");
  const flow = useReactFlow();
  const [comments, setComments] = useState<BoardComment[]>([]);
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState<string>();
  const [anchor, setAnchor] = useState<Anchor>();
  const [placing, setPlacing] = useState(false);
  const [reply, setReply] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const fetchList = useCallback(async () => {
    const version = ++sequence.current;
    try {
      const result = await api<{comments: BoardComment[]}>(listPath);
      if (version === sequence.current) { setComments(result.comments); setReadError(""); }
    } catch (failure) {
      if (version !== sequence.current) return;
      if (failure instanceof ApiError && [401,403,404].includes(failure.status)) setComments([]);
      setReadError("Comments unavailable. Reconnecting…");
    }
  }, [listPath]);
  useEffect(() => {
    let active = true;
    let timer: number;
    async function poll() {
      await fetchList();
      if (active) timer = window.setTimeout(poll, 2500);
    }
    void poll();
    return () => { active = false; sequence.current++; window.clearTimeout(timer); };
  }, [fetchList]);
  useEffect(() => {
    const canvas = container.current;
    if (!placing || !canvas) return;
    function pick(e: PointerEvent) {
      if (!(e.target instanceof Element) || !e.target.closest(".react-flow__pane,.react-flow__node")) return;
      e.preventDefault(); e.stopPropagation();
      const nodeId = e.target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      const point = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      setAnchor(nodeId ? { nodeId } : { anchorX: point.x, anchorY: point.y });
      setPlacing(false);
      setOpen(true);
    }
    canvas.addEventListener("pointerdown", pick, true);
    return () => canvas.removeEventListener("pointerdown", pick, true);
  }, [placing, container, flow]);
  useEffect(() => {
    if (open && focus) document.getElementById("thread-" + focus)?.scrollIntoView({ block: "nearest" });
  }, [open, focus]);
  const roots = comments.filter((c) => !c.parentId);
  const pins = new Map<string, { count: number; root: BoardComment }>();
  for (const root of roots) {
    if (root.resolved) continue;
    const key = root.nodeId ?? root.id;
    const prior = pins.get(key);
    if (prior) { prior.count++; continue; }
    pins.set(key, { count: 1, root });
  }
  function reset() { setReply(undefined); setEditing(undefined); setAnchor(undefined); setBody(""); setError(""); }
  async function mutate(action: () => Promise<unknown>, clear: boolean) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); if (clear) reset(); await fetchList(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  const target = anchor ?? (selected ? { nodeId: selected } : undefined);
  function submit() {
    if (!body.trim() || !(editing || reply || target)) return;
    void mutate(() => editing ? api("/comments/" + editing, { method: "PATCH", body: { body } })
      : api(path, { method: "POST", body: { body, ...(reply ? { parentId: reply } : target) } }), true);
  }
  function message(c: BoardComment) {
    return <div className="thread-message" key={c.id}><strong>{c.authorName}</strong><p>{c.body}</p>
      {member && c.authorId === actor && <button onClick={() => { reset(); setEditing(c.id); setBody(c.body); }}>Edit</button>}
    </div>;
  }
  function jump(id: string) {
    setOpen(true); setFocus(id);
    document.getElementById("thread-" + id)?.scrollIntoView({ block: "nearest" });
  }
  return <>
    {header && createPortal(<button className="button secondary" type="button" aria-expanded={open} onClick={() => { setOpen(!open); setPlacing(false); }}>
      <MessageSquare size={15}/> Comments</button>, header)}
    <ViewportPortal>{[...pins].map(([key, { count, root }]) => {
      const props = { count, open: () => jump(root.id) };
      if (root.nodeId) return <CardPin key={key} nodeId={root.nodeId} {...props}/>;
      if (root.anchorX === null || root.anchorY === null) return null;
      return <ThreadPin key={key} point={{ x: root.anchorX, y: root.anchorY }} {...props}/>;
    })}</ViewportPortal>
    {open && <aside className="threads nowheel nodrag nopan" aria-label="Board comments">
      <header><h2>Comments</h2><button aria-label="Close comments" onClick={() => { setOpen(false); setPlacing(false); }}><X size={16}/></button></header>
      {readError && <small role="status">{readError}</small>}
      <div className="thread-list">
        {!roots.length && !readError && <p className="muted">No threads on this board.</p>}
        {roots.map((c) => <article id={"thread-" + c.id} key={c.id} className={focus === c.id ? "thread focused" : "thread"}>
          <small>{c.resolved ? "Resolved" : c.nodeId ? "On card" : "On canvas"}</small>{message(c)}
          {comments.filter((r) => r.parentId === c.id).map(message)}
          {member && <footer><button onClick={() => { reset(); setReply(c.id); }}>Reply</button>
            {(canModerate || c.authorId === actor) && <button disabled={busy} onClick={() => void mutate(() => api("/comments/" + c.id,
              { method: "PATCH", body: { resolved: !c.resolved } }), false)}>{c.resolved ? "Reopen" : "Resolve"}</button>}</footer>}
        </article>)}
      </div>
      {member && <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label htmlFor="thread-draft">{editing ? "Edit comment" : reply ? "Reply to thread" : "Start a thread"}</label>
        {!editing && !reply && <button type="button" aria-pressed={placing} onClick={() => setPlacing(!placing)}>
          <MapPin size={14}/>{placing ? "Click a card or canvas point" : target ? ("nodeId" in target ? "Card selected · Change" : "Point selected · Change") : "Pick a card or canvas point"}</button>}
        <textarea id="thread-draft" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)}/>
        <footer><button disabled={busy || !body.trim() || !(editing || reply || target)}> {editing ? "Save" : "Post"} </button>
          {(editing || reply) && <button type="button" onClick={reset}>Cancel</button>}</footer>
      </form>}
      {error && <small role="alert">{error}</small>}
    </aside>}
  </>;
}
