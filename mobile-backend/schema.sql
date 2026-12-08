CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('family','driver')),
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK (kind IN ('family','fleet')),
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    role TEXT NOT NULL CHECK(role IN ('parent','manager','driver')),
    PRIMARY KEY(workspace_id,user_id)
);
CREATE INDEX IF NOT EXISTS membership_user ON members(user_id);
CREATE TABLE IF NOT EXISTS invitations (
    token_hash TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vehicles (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    plate TEXT NOT NULL,
    name TEXT NOT NULL,
    driver_id TEXT REFERENCES users(id),
    UNIQUE(workspace_id,plate)
);
CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    vehicle_id TEXT REFERENCES vehicles(id),
    label TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('family_camera','driver_camera','driver_gps','driver_unit')),
    pairing_hash TEXT UNIQUE,
    pairing_until INTEGER,
    secret_hash TEXT UNIQUE,
    seen_at INTEGER,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS device_scope ON devices(workspace_id,vehicle_id);
CREATE TABLE IF NOT EXISTS trips (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
    driver_id TEXT NOT NULL REFERENCES users(id),
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    gps_source TEXT,
    distance_m REAL NOT NULL DEFAULT 0,
    motion_hint TEXT NOT NULL DEFAULT 'unknown',
    motion_since INTEGER,
    latest_at INTEGER,
    anchor_lat REAL,
    anchor_lon REAL,
    anchor_at INTEGER,
    anchor_accuracy REAL
);
CREATE UNIQUE INDEX IF NOT EXISTS active_vehicle_trip ON trips(vehicle_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS active_driver_trip ON trips(driver_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS trip_workspace ON trips(workspace_id,started_at);
CREATE TABLE IF NOT EXISTS locations (
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    observed_at INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    accuracy_m REAL NOT NULL,
    speed_kmh REAL,
    speed_accuracy_kmh REAL,
    accepted INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(trip_id,observed_at)
);
CREATE TABLE IF NOT EXISTS stops (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips(id),
    requested_by TEXT NOT NULL REFERENCES users(id),
    requested_at INTEGER NOT NULL,
    requested_m REAL NOT NULL,
    minutes INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','resting','resumed','resumed_unconfirmed','interrupted','closed')),
    confirmed_at INTEGER,
    confirmed_m REAL,
    device_ack_at INTEGER,
    rest_until INTEGER,
    resolved_at INTEGER,
    continued_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS active_stop ON stops(trip_id) WHERE status IN ('pending','resting');
CREATE INDEX IF NOT EXISTS stop_by_trip ON stops(trip_id,requested_at);

CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    device_id TEXT REFERENCES devices(id),
    client_id TEXT,
    trip_id TEXT REFERENCES trips(id),
    vehicle_id TEXT REFERENCES vehicles(id),
    driver_id TEXT REFERENCES users(id),
    actor_id TEXT REFERENCES users(id),
    type TEXT NOT NULL,
    detail TEXT NOT NULL,
    observed_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(device_id,client_id)
);
CREATE INDEX IF NOT EXISTS event_feed ON events(workspace_id,created_at);
CREATE INDEX IF NOT EXISTS events_vehicle ON events(vehicle_id,created_at);
CREATE TABLE IF NOT EXISTS event_photos (
    event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    bytes BLOB NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS photo_expiry ON event_photos(expires_at);
CREATE TABLE IF NOT EXISTS study_decisions (
    event_id TEXT PRIMARY KEY REFERENCES events(id),
    parent_id TEXT NOT NULL REFERENCES users(id),
    approved INTEGER NOT NULL CHECK(approved IN (0,1)),
    decided_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    event_id TEXT NOT NULL REFERENCES events(id),
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    UNIQUE(user_id,event_id)
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id,created_at);
CREATE TABLE IF NOT EXISTS push_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS push_token_owner ON push_tokens(user_id);
CREATE TABLE IF NOT EXISTS push_outbox (
    notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    token TEXT NOT NULL REFERENCES push_tokens(token) ON DELETE CASCADE,
    due_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(notification_id,token)
);
CREATE INDEX IF NOT EXISTS push_due ON push_outbox(due_at);

