const { DatabaseSync } = require('node:sqlite');
const { mkdirSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { DAY } = require('./input.cjs');

function openStore(file) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    const versionQuery = db.prepare('PRAGMA user_version');
    let version = versionQuery.get().user_version;
    if (version > 7) {
        db.close();
        throw new Error('Phiên bản dữ liệu OmniLife mới hơn phiên bản backend này.');
    }
    if (version < 7) {
        db.exec('BEGIN IMMEDIATE');
        try {
            version = versionQuery.get().user_version;
            if (version > 7) throw new Error('Phiên bản dữ liệu OmniLife mới hơn phiên bản backend này.');
            if (!version) db.exec(readFileSync(join(__dirname, 'schema.sql'), 'utf8'));
            if (version < 2) db.exec(readFileSync(join(__dirname, 'schema-v2.sql'), 'utf8'));
            if (version < 3) db.exec(readFileSync(join(__dirname, 'schema-v3.sql'), 'utf8'));
            if (version < 4) db.exec(readFileSync(join(__dirname, 'schema-v4.sql'), 'utf8'));
            if (version < 5) db.exec(readFileSync(join(__dirname, 'schema-v5.sql'), 'utf8'));
            if (version < 6) db.exec('CREATE INDEX IF NOT EXISTS events_by_observation ON events(observed_at);');
            if (version < 7) db.exec(readFileSync(join(__dirname, 'schema-v7.sql'), 'utf8') + '\nPRAGMA user_version=7;');
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            db.close();
            throw error;
        }
    }

    const statements = new Map();
    function statement(sql) {
        if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
        return statements.get(sql);
    }
    const get = (sql, ...values) => statement(sql).get(...values);
    const all = (sql, ...values) => statement(sql).all(...values);
    const run = (sql, ...values) => statement(sql).run(...values);
    function transaction(work) {
        db.exec('BEGIN IMMEDIATE');
        try {
            const result = work();
            db.exec('COMMIT');
            return result;
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }

    function event({ workspaceId, type, at, now = at, detail = {}, deviceId = null, clientId = null,
        tripId = null, vehicleId = null, driverId = null, actorId = null, image = null, recipients = [] }) {
        const id = randomUUID();
        run('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', id, workspaceId, deviceId, clientId,
            tripId, vehicleId, driverId, actorId, type, JSON.stringify(detail), at, now);
        if (image) run('INSERT INTO event_photos VALUES (?,?,?,?)', id, image.mime, image.bytes, now + 7 * DAY);
        for (const userId of new Set(recipients)) {
            const notification = randomUUID();
            run('INSERT INTO notifications (id,user_id,event_id,created_at) VALUES (?,?,?,?)',
                notification, userId, id, now);
            run('INSERT INTO push_outbox (notification_id,token,due_at) SELECT ?,token,? FROM push_tokens WHERE user_id=?',
                notification, now, userId);
        }
        return id;
    }

    return { get, all, run, transaction, event, close: () => db.close() };
}

module.exports = { openStore };

