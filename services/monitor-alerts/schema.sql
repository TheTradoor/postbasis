CREATE TABLE IF NOT EXISTS alert_state (
  id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT,
  lease_token TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
  last_tick INTEGER NOT NULL DEFAULT -1, last_poll_at INTEGER,
  source_error TEXT, delivery_pause_until INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO alert_state (id) VALUES (1);
CREATE TABLE IF NOT EXISTS alert_outbox (
  id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0, lease_token TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER, provider_id TEXT, last_error TEXT
);
CREATE INDEX IF NOT EXISTS alert_outbox_due ON alert_outbox(status, retry_at, created_at);
CREATE TABLE IF NOT EXISTS alert_polls (tick INTEGER PRIMARY KEY, completed_at INTEGER NOT NULL, source_ok INTEGER NOT NULL);
