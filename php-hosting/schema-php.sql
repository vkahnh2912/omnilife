CREATE TABLE php_rate_limits (bucket TEXT PRIMARY KEY, until INTEGER NOT NULL, used INTEGER NOT NULL);
CREATE TABLE php_settings (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(user_id,name));
CREATE TABLE php_rests (token_hash TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE php_live_frames (device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE, demand_until INTEGER NOT NULL, mime TEXT, bytes BLOB, at INTEGER);
CREATE TABLE php_notice_ids (id TEXT PRIMARY KEY, status TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX events_web_dedup ON events(workspace_id,actor_id,client_id);
