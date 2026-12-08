CREATE TABLE IF NOT EXISTS terms_acceptance (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('parent','manager','driver')),
    version INTEGER NOT NULL,
    accepted_at INTEGER NOT NULL,
    PRIMARY KEY(user_id,role,version)
);
CREATE TABLE IF NOT EXISTS driver_activations (
    token_hash TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    UNIQUE(workspace_id,email)
);
CREATE TABLE IF NOT EXISTS camera_offers (
    claim_hash TEXT PRIMARY KEY,
    poll_hash TEXT NOT NULL UNIQUE,
    device_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    device_id TEXT REFERENCES devices(id)
);
CREATE TABLE IF NOT EXISTS family_messages (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    sender_id TEXT REFERENCES users(id),
    device_id TEXT REFERENCES devices(id),
    body TEXT NOT NULL,
    at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS family_message_feed ON family_messages(workspace_id,at);

