import * as Y from "yjs";
import { YJS_ROOT_KEYS } from "./canvas.js";
import type { CanvasEdge, CanvasNode } from "./canvas.js";
import { canonicalJson } from "./snapshots.js";
import type { SnapshotGraph } from "./snapshots.js";

type Entry = Y.Map<unknown>;

export function graphRoots(doc: Y.Doc) {
  return {
    nodes: doc.getMap<Entry>(YJS_ROOT_KEYS.nodes),
    edges: doc.getMap<Entry>(YJS_ROOT_KEYS.edges),
    meta: doc.getMap<unknown>(YJS_ROOT_KEYS.meta),
  };
}

function orderedEntries<T>(root: Y.Map<Entry>): T[] {
  return [...root.keys()].sort().map((id) => ({ ...root.get(id)!.toJSON(), id }) as T);
}

export function summarizeBoard(doc: Y.Doc): SnapshotGraph {
  const { nodes, edges, meta } = graphRoots(doc);
  return { nodes: orderedEntries<CanvasNode>(nodes), edges: orderedEntries<CanvasEdge>(edges), meta: meta.toJSON() };
}

export function decodeBoardState(state: Uint8Array) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    return doc;
  } catch (error) {
    doc.destroy();
    throw error;
  }
}

export function summarizeBoardState(state: Uint8Array) {
  const doc = decodeBoardState(state);
  try { return summarizeBoard(doc); }
  finally { doc.destroy(); }
}

export function editBoardText(text: Y.Text, value: string) {
  const previous = text.toString();
  let start = 0;
  while (start < previous.length && previous[start] === value[start]) start++;
  // Preserve complete surrogate pairs and retain unchanged character identities.
  const lowSurrogate = (input: string, at: number) => {
    const code = input.charCodeAt(at);
    return code >= 0xdc00 && code <= 0xdfff;
  };
  if (start > 0 && (lowSurrogate(previous, start) || lowSurrogate(value, start))) start--;
  let end = previous.length;
  let nextEnd = value.length;
  while (end > start && nextEnd > start && previous[end - 1] === value[nextEnd - 1]) {
    end--;
    nextEnd--;
  }
  if (lowSurrogate(previous, end)) { end++; nextEnd++; }
  if (end > start) text.delete(start, end - start);
  if (nextEnd > start) text.insert(start, value.slice(start, nextEnd));
}

function reconcileMap<T>(live: Y.Map<T>, target: Y.Map<T>) {
  for (const key of live.keys()) if (!target.has(key)) live.delete(key);
  target.forEach((desired, key) => {
    const current = live.get(key);
    if (desired instanceof Y.Map && current instanceof Y.Map) {
      reconcileMap(current, desired);
    } else if (desired instanceof Y.Text && current instanceof Y.Text) {
      editBoardText(current, desired.toString());
    } else if (desired instanceof Y.AbstractType) {
      live.set(key, desired.clone() as T);
    } else if (current instanceof Y.AbstractType || !live.has(key) || canonicalJson(current) !== canonicalJson(desired)) {
      live.set(key, structuredClone(desired));
    }
  });
}

// Run inside the caller's live transaction. Clones integrate into the current
// history with fresh identities, including entries deleted since the checkpoint.
export function reconcileBoard(live: Y.Doc, target: Y.Doc) {
  const current = graphRoots(live);
  const desired = graphRoots(target);
  reconcileMap(current.nodes, desired.nodes);
  reconcileMap(current.edges, desired.edges);
  reconcileMap(current.meta, desired.meta);
}
