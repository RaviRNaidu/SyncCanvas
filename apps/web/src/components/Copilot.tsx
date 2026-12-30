import { useState, type FormEvent } from "react";
import { ArrowUpRight, Clipboard, Sparkles } from "lucide-react";
import type { AiAction, AiResult, AiRunSummary, CanvasGraphPatch } from "@synccanvas/shared";
import { api, errorMessage, useResource } from "../api.js";
import { Modal, Notice } from "../ui.js";

const actions: { id: AiAction; label: string; edits?: boolean }[] = [
  { id: "sticky-to-roadmap", label: "Sticky Notes → Roadmap", edits: true },
  { id: "explain-architecture", label: "Explain Architecture" },
  { id: "prompt-to-nodes", label: "Prompt → Nodes", edits: true },
  { id: "summary", label: "Summarize Board" },
  { id: "extract-tasks", label: "Extract Tasks" },
];

function asMarkdown(result: AiResult): string {
  const bulletList = (items: string[]) => items.map((item) => "- " + item).join("\n");
  switch (result.action) {
    case "explain-architecture": {
      const { overview, components, flow, risks, bottlenecks, recommendations } = result.output;
      return ["## Architecture", overview, "### Components", bulletList(components.map((item) => item.nodeId + " · " + item.description)),
        "### Data flow", bulletList(flow), "### Risks", bulletList(risks), "### Bottlenecks", bulletList(bottlenecks),
        "### Recommendations", bulletList(recommendations ?? [])].join("\n\n");
    }
    case "summary": {
      const { summary, themes, decisions, openQuestions } = result.output;
      return ["## Canvas summary", summary, "### Themes", bulletList(themes), "### Decisions", bulletList(decisions), "### Open questions",
        bulletList(openQuestions)].join("\n\n");
    }
    case "extract-tasks": {
      const byId = new Map(result.output.tasks.map((task) => [task.id, task.title]));
      return result.output.tasks.map((task) => [
        "### " + task.title + " (" + task.priority + ")", task.description,
        task.dependencies.length ? "Dependencies\n" + bulletList(task.dependencies.map((id) => byId.get(id) ?? id)) : "",
        "Acceptance criteria\n" + bulletList(task.acceptanceCriteria),
      ].filter(Boolean).join("\n\n")).join("\n\n");
    }
    default: return bulletList(result.output.patch.addNodes.map((node) => node.title));
  }
}

function ListSection({ title, items }: { title: string; items: string[] }) {
  return <section><h3>{title}</h3>{items.length ? <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    : <p className="muted">None identified.</p>}</section>;
}

function Readout({ result, jump }: { result: AiResult; jump: (id: string) => void }) {
  switch (result.action) {
    case "explain-architecture": {
      const { overview, components, flow, risks, bottlenecks, recommendations } = result.output;
      return <>
        <p>{overview}</p>
        <section><h3>Components</h3>{components.map((item, index) => <p key={item.nodeId + index}>
          <button className="node-chip" onClick={() => jump(item.nodeId)}>{item.nodeId}<ArrowUpRight size={12}/></button> {item.description}
        </p>)}</section>
        <ListSection title="Data flow" items={flow}/><ListSection title="Risks" items={risks}/>
        <ListSection title="Bottlenecks" items={bottlenecks}/><ListSection title="Recommendations" items={recommendations ?? []}/>
      </>;
    }
    case "summary":
      return <><p>{result.output.summary}</p><ListSection title="Themes" items={result.output.themes}/>
        <ListSection title="Decisions" items={result.output.decisions}/><ListSection title="Open questions" items={result.output.openQuestions}/></>;
    case "extract-tasks": {
      const names = new Map(result.output.tasks.map((task) => [task.id, task.title]));
      return <>{!result.output.tasks.length && <p>No tasks found.</p>}{result.output.tasks.map((task) =>
        <section className="ai-task" key={task.id}><h3>{task.title} <small>{task.priority}</small></h3>
          <p>{task.description}</p>
          {task.dependencies.length > 0 && <p className="muted">Depends on {task.dependencies.map((id) => names.get(id) ?? id).join(", ")}</p>}
          <ListSection title="Acceptance criteria" items={task.acceptanceCriteria}/>
        </section>)}</>;
    }
    case "sticky-to-roadmap":
      return <ListSection title="Roadmap phases" items={result.output.phases.map(({ title }) => title)}/>;
    default: return null;
  }
}

export function Copilot({ path, query, open, close, focus, synced, writable, selectedIds, apply }: {
  path: string; query: string; open: boolean; close: () => void; focus: (id: string) => boolean;
  synced: boolean; writable: boolean; selectedIds: () => string[]; apply: (patch: CanvasGraphPatch) => void;
}) {
  const [action, setAction] = useState<AiAction>("explain-architecture");
  const [prompt, setPrompt] = useState("");
  const [selected, setSelected] = useState(false);
  const [result, setResult] = useState<AiResult>();
  const [status, setStatus] = useState<"pending" | "applied" | "discarded">("pending");
  const [audited, setAudited] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [showRuns, setShowRuns] = useState(false);
  const audit = useResource<{ runs: AiRunSummary[] }>(open && showRuns ? path + "/ai/runs" + query : null);
  if (!open) return null;
  const editWorkflow = actions.find((item) => item.id === action)?.edits;
  const patch = result && "patch" in result.output ? result.output.patch : undefined;
  const resultNames = new Map(patch?.addNodes.map((node) => [node.id, node.title]));
  const hasChanges = Boolean(patch && (patch.addNodes.length || patch.addEdges.length));
  const nextActionLabel = actions.find((item) => item.id === action)?.label;

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!synced || busy || (editWorkflow && !writable)) return;
    if (result && hasChanges && status === "pending" && writable) {
      setError("Apply or discard the current preview before starting another.");
      return;
    }
    const ids = selected ? selectedIds() : undefined;
    if (selected && !ids?.length) { setError("Select a canvas object before running this workflow."); return; }
    if (ids && ids.length > 80) { setError("Select at most 80 objects."); return; }
    setBusy(true); setError(""); setFeedback("");
    try {
      const data = await api<AiResult>(path + "/ai/" + action + query, {
        method: "POST", body: { prompt: prompt.trim(), selectedNodeIds: ids },
      });
      setResult(data); setStatus("pending"); setAudited(true); audit.reload();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  function jump(id: string) {
    if (!focus(id)) setError("This canvas object is no longer on the board.");
  }

  async function record(decision: "applied" | "discarded") {
    if (!result) return;
    const suffix = decision === "applied" ? "mark-applied" : "discard";
    await api(path + "/ai/runs/" + result.runId + "/" + suffix + query, { method: "POST" });
    setAudited(true);
    audit.reload();
  }

  async function decide(decision: "applied" | "discarded", retry = false) {
    if (!writable || !patch || busy) return;
    setBusy(true); setError(""); setFeedback("");
    if (!retry) {
      try {
        if (decision === "applied") apply(patch);
        setStatus(decision);
        setAudited(false);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message + " Generate a fresh preview." : "The preview could not be applied.");
        setBusy(false);
        return;
      }
    }
    try {
      await record(decision);
      setFeedback(decision === "applied" ? "Applied to the canvas. Undo reverts the whole batch." : "Preview discarded.");
    } catch { setError("The decision could not be recorded. Retry the audit update."); }
    finally { setBusy(false); }
  }

  async function copy() {
    if (!result) return;
    try { await navigator.clipboard.writeText(asMarkdown(result)); setFeedback("Markdown copied."); }
    catch { setError("Clipboard access is unavailable."); }
  }

  return <Modal title="Canvas Copilot" className="copilot-drawer" close={close}>
    <div className="copilot-workflows" aria-label="AI workflows">
      {actions.map((item) => <button key={item.id} type="button" className="button secondary"
        aria-pressed={action === item.id} disabled={busy || Boolean(item.edits && !writable)} onClick={() => setAction(item.id)}>{item.label}</button>)}
    </div>
    <form className="copilot-form" onSubmit={(event) => void generate(event)}>
      <label htmlFor="copilot-prompt">{action === "prompt-to-nodes" ? "Describe what to build" : "Focus or context (optional)"}</label>
      <textarea id="copilot-prompt" value={prompt} maxLength={3000} onChange={(event) => setPrompt(event.target.value)}
        required={action === "prompt-to-nodes"}/>
      <label className="copilot-selection"><input type="checkbox" checked={selected} onChange={(event) => setSelected(event.target.checked)}/> Selected nodes only</label>
      <button className="button primary" disabled={busy || !synced || Boolean(editWorkflow && !writable)}>
        <Sparkles size={15} aria-hidden="true"/> {busy ? "Working…" : nextActionLabel}
      </button>
      {!synced && <p className="muted">Connect and sync the board to run a workflow.</p>}
    </form>
    <Notice>{error}</Notice>
    {feedback && <p role="status" className="snapshot-feedback">{feedback}</p>}
    {result && <div className="copilot-result">
      <header><strong>{actions.find((item) => item.id === result.action)?.label}</strong>
        <span className="muted">{result.mode === "dry-run" ? "Dry run" : "Groq"}</span></header>
      <Readout result={result} jump={jump}/>
      {result.referencedNodeIds.length > 0 && <details><summary>Referenced nodes</summary><div className="node-chips">
        {result.referencedNodeIds.map((id) => <button className="node-chip" key={id} onClick={() => jump(id)}>{id}<ArrowUpRight size={12}/></button>)}
      </div></details>}
      {hasChanges && status === "pending" && patch && <section className="ai-preview">
        <h3>Preview · +{patch.addNodes.length} nodes / +{patch.addEdges.length} edges</h3>
        <ListSection title="Cards" items={patch.addNodes.map((node) => node.title)}/>
        <ListSection title="Connections" items={patch.addEdges.map((item) =>
          (resultNames.get(item.source) ?? item.source) + " → " + (resultNames.get(item.target) ?? item.target) + " (" + item.kind + ")")}/>
        <div className="button-group">
          <button className="button primary" disabled={!writable || !synced || busy} onClick={() => void decide("applied")}>Apply to Canvas</button>
          <button className="button secondary" disabled={!writable || busy} onClick={() => void decide("discarded")}>Discard</button>
        </div>
      </section>}
      {!audited && status !== "pending" && <button className="button secondary" disabled={busy}
        onClick={() => void decide(status, true)}>Retry audit update</button>}
      <button className="button secondary" onClick={() => void copy()}><Clipboard size={15} aria-hidden="true"/> Copy Markdown</button>
    </div>}
    <details className="ai-history" open={showRuns} onToggle={(event) => setShowRuns(event.currentTarget.open)}>
      <summary>Recent AI runs</summary>
      {audit.loading && <p role="status">Loading runs…</p>}
      <Notice>{audit.error ? errorMessage(audit.error) : ""}</Notice>
      {audit.data?.runs.length === 0 && <p>No runs yet.</p>}
      <ul>{audit.data?.runs.map((run) => <li key={run.id}>{actions.find((item) => item.id === run.action)?.label} · {
        run.failed ? "Failed" : run.applied ? "Applied" : run.discarded ? "Discarded" : "Generated"} · {run.latencyMs} ms</li>)}</ul>
    </details>
  </Modal>;
}
