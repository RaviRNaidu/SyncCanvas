import type { Pool } from "pg";
import { summarizeBoardState } from "@synccanvas/shared";
import type { SnapshotGraph, SnapshotMetadata } from "@synccanvas/shared";

type Database = Pick<Pool, "query">;
type Row = Omit<SnapshotMetadata, "createdAt" | "nodeCount" | "edgeCount"> & {
  createdAt: Date; nodeCount: number | null; edgeCount: number | null; state?: Buffer | null;
};
const metadata = `s.id, s.label, s.kind, s.object_count AS "objectCount", s.node_count AS "nodeCount",
  s.edge_count AS "edgeCount", s.created_by AS "createdBy", u.name AS "authorName", s.created_at AS "createdAt"`;

function toMetadata(row: Row, graph?: SnapshotGraph): SnapshotMetadata {
  const { state, nodeCount, edgeCount, createdAt, ...rest } = row;
  const decoded = graph ?? (state && (nodeCount === null || edgeCount === null) ? summarizeBoardState(state) : null);
  return { ...rest, nodeCount: nodeCount ?? decoded?.nodes.length ?? 0, edgeCount: edgeCount ?? decoded?.edges.length ?? 0,
    createdAt: createdAt.toISOString() };
}

export async function listSnapshots(db: Database, boardId: string) {
  const result = await db.query<Row>(`SELECT ${metadata},
    CASE WHEN s.node_count IS NULL OR s.edge_count IS NULL THEN s.state END AS state
    FROM board_snapshots s LEFT JOIN users u ON u.id=s.created_by WHERE s.board_id=$1
    ORDER BY s.created_at DESC, s.id DESC`, [boardId]);
  return result.rows.map((row) => toMetadata(row));
}

export async function findSnapshot(db: Database, boardId: string, snapshotId: string) {
  const result = await db.query<Row & { state: Buffer }>(`SELECT ${metadata}, s.state
    FROM board_snapshots s LEFT JOIN users u ON u.id=s.created_by WHERE s.board_id=$1 AND s.id=$2`, [boardId, snapshotId]);
  return result.rows[0];
}

export async function snapshotDetail(db: Database, boardId: string, snapshotId: string) {
  const row = await findSnapshot(db, boardId, snapshotId);
  if (!row) return null;
  const graph = summarizeBoardState(row.state);
  return { snapshot: toMetadata(row, graph), graph };
}

export async function insertSnapshot(db: Database, input: {
  boardId: string; label: string | null; kind: SnapshotMetadata["kind"]; state: Buffer; createdBy: string | null; graph?: SnapshotGraph;
}) {
  const graph = input.graph ?? summarizeBoardState(input.state);
  const count = graph.nodes.length + graph.edges.length;
  const result = await db.query<Row>(`WITH s AS (
    INSERT INTO board_snapshots (board_id,label,kind,state,object_count,node_count,edge_count,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
  ) SELECT ${metadata} FROM s LEFT JOIN users u ON u.id=s.created_by`, [
    input.boardId, input.label, input.kind, input.state, count, graph.nodes.length, graph.edges.length, input.createdBy,
  ]);
  return toMetadata(result.rows[0]!);
}
