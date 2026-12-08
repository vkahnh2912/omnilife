CREATE TABLE IF NOT EXISTS auth_identities (
    provider TEXT NOT NULL CHECK(provider IN ('google','phone')),
    subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY(provider,subject),
    UNIQUE(provider,user_id)
);
CREATE TABLE IF NOT EXISTS auth_send_limits (
    channel TEXT NOT NULL,
    subject TEXT NOT NULL,
    since INTEGER NOT NULL,
    last_sent INTEGER NOT NULL,
    total INTEGER NOT NULL,
    PRIMARY KEY(channel,subject)
);
CREATE TABLE IF NOT EXISTS phone_challenges (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    upstream_id TEXT,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    checking_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS password_resets (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS phone_expiry ON phone_challenges(expires_at);
CREATE INDEX IF NOT EXISTS password_reset_expiry ON password_resets(expires_at);

