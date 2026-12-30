import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool } from "pg";
import { NodeTypeSchema, type CanvasNode, type SearchHit } from "@synccanvas/shared";
import { persistedGraph } from "../board-state.js";
import { inTransaction } from "../db/transaction.js";
import { vectorLiteral, type Embedder } from "./embeddings.js";

export function nodeText(node: CanvasNode) {
  return [node.title, node.body, node.meta?.status, node.meta?.priority, ...(Array.isArray(node.meta?.tags) ? node.meta.tags : [])]
    .filter((value): value is string => typeof value === "string")
    .join("\n").replace(/!?(\[[^\]]*\])\([^)]*\)/g, "$1").replace(/[\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, 6000);
}

function extract(nodes: CanvasNode[]) {
  return nodes.flatMap((node) => {
    if (!NodeTypeSchema.safeParse(node.type).success) return [];
    const text = nodeText(node);
    return text ? [{ id: node.id, type: node.type, text, hash: createHash("sha256").update(text).digest("hex") }] : [];
  });
}

const BATCH_SIZE = 32;
export async function indexBoard(pool: Pool, boardId: string, workspaceId: string, embed: Embedder, leaseId?: string) {
  const graph = await persistedGraph(pool, boardId);
  const objects = extract(graph.nodes);
  const stored = await pool.query<{object_id: string; object_type: string; content_hash: string}>(`
    SELECT object_id,object_type,content_hash FROM board_embeddings WHERE board_id=$1 AND workspace_id=$2`, [boardId, workspaceId]);
  const existing = new Map(stored.rows.map((row) => [row.object_id, row]));
  const changed = objects.filter(({ id, hash }) => existing.get(id)?.content_hash !== hash);
  const present = new Set(objects.map(({ id }) => id));
  // Commit successful batches as they finish so a provider retry only bills the remaining text.
  async function commit(work: (db: Pick<Pool, "query">) => Promise<void>) {
    await inTransaction(pool, async (db) => {
      if (leaseId) {
        const lease = await db.query(`SELECT 1 FROM board_index_jobs WHERE board_id=$1 AND lease_id=$2 FOR UPDATE`, [boardId, leaseId]);
        if (!lease.rowCount) throw new Error("Index job lease expired");
      }
      await work(db);
    });
  }
  const removed = stored.rows.filter(({ object_id }) => !present.has(object_id)).map(({ object_id }) => object_id);
  if (removed.length) await commit(async (db) => {
    await db.query("DELETE FROM board_embeddings WHERE board_id=$1 AND workspace_id=$2 AND object_id=ANY($3::text[])",
      [boardId, workspaceId, removed]);
  });
  for (let offset = 0; offset < changed.length; offset += BATCH_SIZE) {
    const batch = changed.slice(offset, offset + BATCH_SIZE);
    const unique = [...new Map(batch.map((item) => [item.hash, item])).values()];
    const vectors = await embed(unique.map(({ text }) => text), "RETRIEVAL_DOCUMENT");
    if (vectors.length !== unique.length) throw new Error("Embedding count mismatch");
    const serialized = new Map(unique.map(({ hash }, index) => [hash, vectorLiteral(vectors[index]!)]));
    await commit(async (db) => {
      await db.query(`INSERT INTO board_embeddings (workspace_id,board_id,object_id,object_type,content_text,content_hash,embedding)
        SELECT $1,$2,x.id,x.kind,x.text,x.hash,x.vector::vector FROM unnest($3::text[],$4::text[],$5::text[],$6::text[],$7::text[])
          AS x(id,kind,text,hash,vector)
        ON CONFLICT (board_id,object_id) DO UPDATE SET object_type=EXCLUDED.object_type, content_text=EXCLUDED.content_text,
          content_hash=EXCLUDED.content_hash, embedding=EXCLUDED.embedding, updated_at=now()`, [workspaceId, boardId,
        batch.map((item) => item.id), batch.map((item) => item.type), batch.map((item) => item.text),
        batch.map((item) => item.hash), batch.map((item) => serialized.get(item.hash))]);
    });
  }
  const retyped = objects.filter(({ id, hash, type }) => existing.get(id)?.content_hash === hash && existing.get(id)?.object_type !== type);
  if (retyped.length) await commit(async (db) => {
    await db.query(`UPDATE board_embeddings b SET object_type=x.kind FROM unnest($3::text[],$4::text[]) AS x(id,kind)
      WHERE b.board_id=$1 AND b.workspace_id=$2 AND b.object_id=x.id`,
    [boardId, workspaceId, retyped.map((item) => item.id), retyped.map((item) => item.type)]);
  });
}

export async function scheduleIndex(pool: Pool, boardId: string) {
  await pool.query(`INSERT INTO board_index_jobs (board_id) VALUES ($1)
    ON CONFLICT (board_id) DO UPDATE SET generation=board_index_jobs.generation+1,run_after=now()`, [boardId]);
}

async function takeJob(pool: Pool, embed: Embedder) {
  const { rows: [job] } = await pool.query<{board_id: string; workspace_id: string; generation: string; lease_id: string}>(`
    WITH next AS (
      SELECT j.board_id,b.workspace_id FROM board_index_jobs j JOIN boards b ON b.id=j.board_id
      WHERE j.run_after<=now() AND (j.lease_until IS NULL OR j.lease_until<=now())
      ORDER BY j.run_after LIMIT 1 FOR UPDATE OF j SKIP LOCKED
    ) UPDATE board_index_jobs j SET lease_until=now()+interval '20 minutes',lease_id=gen_random_uuid()
      FROM next WHERE j.board_id=next.board_id RETURNING j.board_id, next.workspace_id, j.generation, j.lease_id`);
  if (!job) return;
  try {
    await indexBoard(pool, job.board_id, job.workspace_id, embed, job.lease_id);
  } catch {
    await pool.query(`UPDATE board_index_jobs SET run_after=now()+interval '60 seconds',lease_until=NULL,lease_id=NULL
      WHERE board_id=$1 AND lease_id=$2`, [job.board_id, job.lease_id]);
    return;
  }
  await inTransaction(pool, async (db) => {
    const removed = await db.query("DELETE FROM board_index_jobs WHERE board_id=$1 AND generation=$2 AND lease_id=$3",
      [job.board_id, job.generation, job.lease_id]);
    if (!removed.rowCount) await db.query("UPDATE board_index_jobs SET lease_until=NULL,lease_id=NULL WHERE board_id=$1 AND lease_id=$2",
      [job.board_id, job.lease_id]);
  });
}

export function startIndexer(pool: Pool, embed?: Embedder) {
  const stop = new AbortController();
  if (!embed) return () => {};
  const run = async () => {
    while (!stop.signal.aborted) {
      await takeJob(pool, embed).catch(() => {});
      await delay(1200, undefined, { signal: stop.signal }).catch(() => {});
    }
  };
  void run();
  return () => stop.abort();
}

type Scope = { id: string; workspaceId: string };

export function keywordSearch(nodes: CanvasNode[], query: string, limit: number): SearchHit[] {
  const terms = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))];
  return nodes.flatMap((node) => {
    const title = typeof node.title === "string" ? node.title : node.id;
    const text = nodeText(node);
    const lower = text.toLowerCase();
    const score = terms.reduce((sum, word) => sum + (lower.includes(word) ? 1 : 0) + (title.toLowerCase().includes(word) ? 2 : 0), 0);
    return score > 0 ? [{ id: node.id, type: node.type, title, excerpt: text.slice(0, 220), score }] : [];
  }).sort((a,b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit);
}

export async function searchBoard(pool: Pool, board: Scope, nodes: CanvasNode[], query: string, limit: number, embed?: Embedder) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (embed && nodes.length) {
    const indexed = await pool.query("SELECT 1 FROM board_embeddings WHERE board_id=$1 AND workspace_id=$2 LIMIT 1", [board.id, board.workspaceId]);
    if (indexed.rowCount) {
      const [vector] = await embed([query], "RETRIEVAL_QUERY");
      const literal = vectorLiteral(vector ?? []);
      const rows = await inTransaction(pool, async (db) => {
        await db.query("SET LOCAL hnsw.iterative_scan = 'strict_order'");
        const result = await db.query<{object_id: string; distance: number}>(`
          SELECT object_id, embedding <=> $3::vector AS distance FROM board_embeddings
          WHERE board_id=$1 AND workspace_id=$2 ORDER BY embedding <=> $3::vector LIMIT $4`, [board.id, board.workspaceId, literal, limit]);
        return result.rows;
      });
      const hits: SearchHit[] = rows.flatMap(({ object_id, distance }) => {
        const node = byId.get(object_id);
        return node ? [{ id: node.id, type: node.type, title: node.title || node.id, excerpt: nodeText(node).slice(0, 220), score: 1 - distance }] : [];
      });
      if (hits.length) return { mode: "semantic" as const, hits };
    }
  }
  return { mode: "keyword" as const, hits: keywordSearch(nodes, query, limit) };
}
