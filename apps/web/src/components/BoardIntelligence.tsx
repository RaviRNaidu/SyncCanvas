import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Search, Sparkles, Crosshair } from "lucide-react";
import { useInternalNode, useReactFlow, ViewportPortal } from "@xyflow/react";
import { positionCanvasAdditions, summarizeBoard, validateCanvasAdditions, type BoardSearchResult } from "@synccanvas/shared";
import { api, errorMessage } from "../api.js";
import { Modal, Notice } from "../ui.js";
import { useCanvas, type FlowEdge, type FlowNode } from "../canvas/runtime.js";
import { Copilot } from "./Copilot.js";
import "./intelligence.css";

function FocusPulse({ id }: { id: string }) {
  const node = useInternalNode(id);
  if (!node) return null;
  const { x, y } = node.internals.positionAbsolute;
  return <ViewportPortal><div className="canvas-focus-pulse" aria-hidden="true"
    style={{ left: x, top: y, width: node.measured?.width, height: node.measured?.height }}/></ViewportPortal>;
}

export function BoardIntelligence({ boardId, share, header, signedIn, synced }: {
  boardId: string; share: string | null; header: HTMLElement | null; signedIn: boolean; synced: boolean;
}) {
  const flow = useReactFlow<FlowNode, FlowEdge>();
  const { doc, edit, writable } = useCanvas();
  const [search, setSearch] = useState(false);
  const [copilot, setCopilot] = useState(false);
  const [pulse, setPulse] = useState<{ id: string; key: number }>();
  const pulseTimer = useRef<number | undefined>(undefined);
  const path = "/boards/" + boardId;
  const query = share ? "?shareToken=" + encodeURIComponent(share) : "";
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !event.repeat) {
        if (document.querySelector("dialog[open]:not(.search-palette)")) return;
        event.preventDefault();
        setSearch((open) => !open);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => () => window.clearTimeout(pulseTimer.current), []);

  function focus(id: string) {
    if (!flow.getNode(id)) return false;
    setSearch(false); setCopilot(false);
    void flow.fitView({ nodes: [{ id }], duration: 450, padding: 0.35, maxZoom: 1.5 });
    clearTimeout(pulseTimer.current);
    setPulse({ id, key: performance.now() });
    pulseTimer.current = window.setTimeout(() => setPulse(undefined), 1650);
    return true;
  }

  return <>
    {header && createPortal(<>
      <button className="button secondary" aria-keyshortcuts="Control+k Meta+k" onClick={() => setSearch(true)}>
        <Search size={16} aria-hidden="true"/> Search
      </button>
      {signedIn && <button className="button secondary" onClick={() => setCopilot(true)}><Sparkles size={16} aria-hidden="true"/> Copilot</button>}
      {search && <SearchPalette path={path} share={share} writable={signedIn && writable} focus={focus} close={() => setSearch(false)}/>}
      {signedIn && <Copilot path={path} query={query} open={copilot} close={() => setCopilot(false)} focus={focus}
        writable={writable} synced={synced}
        selectedIds={() => flow.getNodes().filter((node) => node.selected).map((node) => node.id)}
        apply={(patch) => {
          if (!writable || !synced) throw new Error("Wait for the board to sync before applying a preview.");
          const graph = summarizeBoard(doc.ydoc);
          validateCanvasAdditions(patch, graph.nodes.map(({ id }) => id), graph.edges.map(({ id }) => id));
          edit(positionCanvasAdditions(patch, graph.nodes));
        }}/>}
    </>, header)}
    {pulse && <FocusPulse key={pulse.key} id={pulse.id}/>}
  </>;
}

function SearchPalette({ path, share, writable, focus, close }: {
  path: string; share: string | null; writable: boolean; focus: (id: string) => boolean; close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<BoardSearchResult>();
  const [error, setError] = useState("");
  const [indexMessage, setIndexMessage] = useState("");
  const [indexBusy, setIndexBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const input = query.trim();
    if (!input) return;
    const abort = new AbortController();
    const search = new URLSearchParams({ q: input, limit: "10" });
    if (share) search.set("shareToken", share);
    const timer = window.setTimeout(() => {
      void api<BoardSearchResult>(path + "/search?" + search, { signal: abort.signal }).then((next) => {
        if (!abort.signal.aborted) { setResult(next); setLoading(false); }
      }, (failure: unknown) => {
        if (!abort.signal.aborted) { setError(errorMessage(failure)); setLoading(false); }
      });
    }, 350);
    return () => { abort.abort(); clearTimeout(timer); };
  }, [query, path, share]);

  function select(id: string) {
    if (!focus(id)) setError("This result is not in the local canvas yet. Sync and search again.");
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (result?.hits[0]) select(result.hits[0].id);
  }
  async function reindex() {
    setIndexBusy(true);
    try {
      const { queued } = await api<{ queued: boolean }>(path + "/search/reindex" +
        (share ? "?shareToken=" + encodeURIComponent(share) : ""), { method: "POST" });
      setIndexMessage(queued ? "Index refresh queued." : "Keyword search is enabled. Semantic indexing is disabled.");
    } catch (failure) { setIndexMessage(errorMessage(failure)); }
    finally { setIndexBusy(false); }
  }

  return <Modal title="Search board" close={close} className="search-palette">
    <form className="field" onSubmit={submit}>
      <label htmlFor="board-search">Find canvas objects</label>
      <input id="board-search" ref={inputRef} autoFocus type="search" value={query} maxLength={300} placeholder="Search this board"
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next); setResult(undefined); setError(""); setLoading(Boolean(next.trim()));
        }}/>
    </form>
    {loading && <p role="status" className="muted">Searching…</p>}
    <Notice>{error}</Notice>
    {result && <div className="search-results">
      <p className="muted">{result.mode === "semantic" ? "Semantic matches" : "Keyword matches"}</p>
      {result.hits.length === 0 && <p>No matching canvas objects.</p>}
      <ul>{result.hits.map((hit) => <li key={hit.id}>
        <button type="button" onClick={() => select(hit.id)}>
          <span><strong>{hit.title}</strong><small>{hit.type}</small></span>
          <span className="muted">{hit.excerpt}</span><Crosshair size={15} aria-hidden="true"/>
        </button>
      </li>)}</ul>
    </div>}
    {writable && <button className="button secondary index-button" disabled={indexBusy} onClick={() => void reindex()}>Refresh search index</button>}
    {indexMessage && <p className="muted" role="status">{indexMessage}</p>}
  </Modal>;
}
