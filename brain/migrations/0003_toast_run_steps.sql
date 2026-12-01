ALTER TABLE toast_runs RENAME COLUMN stage TO status;

UPDATE toast_runs SET status = 'toasted' WHERE status = 'done';
UPDATE toast_runs SET status = 'running' WHERE status NOT IN ('requested', 'toasted', 'denied', 'cancelled');

CREATE TABLE toast_run_steps (
  request_id TEXT NOT NULL,
  step TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (request_id, step)
);
