CREATE TABLE toast_runs (
  request_id TEXT PRIMARY KEY,
  stage TEXT NOT NULL,
  message TEXT,
  requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX toast_runs_by_requested_at ON toast_runs (requested_at DESC);
