ALTER TABLE ai_runs ADD COLUMN IF NOT EXISTS discarded_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS ai_runs_board_timeline_idx ON ai_runs (board_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS board_index_jobs (
  board_id UUID PRIMARY KEY REFERENCES boards (id) ON DELETE CASCADE,
  generation BIGINT NOT NULL DEFAULT 1,
  run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_until TIMESTAMPTZ,
  lease_id UUID
);

CREATE OR REPLACE FUNCTION queue_board_index() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.state IS NOT DISTINCT FROM OLD.state THEN RETURN NEW; END IF;
  END IF;
  INSERT INTO board_index_jobs (board_id, run_after)
  VALUES (NEW.board_id, now() + interval '2 seconds')
  ON CONFLICT (board_id) DO UPDATE SET generation = board_index_jobs.generation + 1,
    run_after = EXCLUDED.run_after;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS queue_board_index_after_save ON board_yjs_docs;
CREATE TRIGGER queue_board_index_after_save AFTER INSERT OR UPDATE OF state ON board_yjs_docs
  FOR EACH ROW EXECUTE FUNCTION queue_board_index();

INSERT INTO board_index_jobs (board_id) SELECT board_id FROM board_yjs_docs ON CONFLICT DO NOTHING;
