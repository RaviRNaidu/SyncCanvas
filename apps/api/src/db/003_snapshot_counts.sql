ALTER TABLE board_snapshots
  ADD COLUMN IF NOT EXISTS node_count INTEGER CHECK (node_count >= 0),
  ADD COLUMN IF NOT EXISTS edge_count INTEGER CHECK (edge_count >= 0);

CREATE INDEX IF NOT EXISTS board_snapshots_timeline_idx
  ON board_snapshots (board_id, created_at DESC, id DESC);
