const { fail, integer } = require('./input.cjs');

const pageSize = 20;
const rows = `SELECT w.id,w.name,w.kind,u.name AS owner,w.created_at AS createdAt,
    (SELECT COUNT(*) FROM members m WHERE m.workspace_id=w.id) AS members,
    (SELECT COUNT(*) FROM vehicles v WHERE v.workspace_id=w.id) AS vehicles,
    (SELECT COUNT(*) FROM devices d WHERE d.workspace_id=w.id AND d.revoked_at IS NULL) AS devices,
    (SELECT COUNT(*) FROM devices d WHERE d.workspace_id=w.id AND d.revoked_at IS NULL
        AND d.secret_hash IS NOT NULL AND d.seen_at>=?) AS online
    FROM workspaces w JOIN users u ON u.id=w.owner_id`;

function workspaceList(store, params, now) {
    const kind = params.get('kind') || '';
    if (kind && !['family', 'fleet'].includes(kind)) fail(400, 'invalid_kind', 'Loại nhóm chưa hợp lệ.');
    const query = (params.get('q') || '').trim().slice(0, 100);
    const requested = integer(Number(params.get('page') ?? 1), 'page', 1, 1_000_000);
    const where = " WHERE (?='' OR w.kind=?) AND (instr(lower(w.name),lower(?))>0 OR instr(lower(u.name),lower(?))>0)";
    const bindings = [kind, kind, query, query];
    const total = store.get('SELECT COUNT(*) AS n FROM workspaces w JOIN users u ON u.id=w.owner_id' + where, ...bindings).n;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requested, pages);
    const summary = store.get(`SELECT
        (SELECT COUNT(*) FROM workspaces WHERE kind='family') AS families,
        (SELECT COUNT(*) FROM workspaces WHERE kind='fleet') AS fleets,
        (SELECT COUNT(*) FROM vehicles) AS vehicles,
        (SELECT COUNT(*) FROM devices WHERE revoked_at IS NULL AND secret_hash IS NOT NULL AND seen_at>=?) AS online`, now - 45_000);
    const groups = store.all(rows + where + ' ORDER BY w.created_at DESC,w.id DESC LIMIT ? OFFSET ?',
        now - 45_000, ...bindings, pageSize, (page - 1) * pageSize);
    return { groups, page, pages, total, summary };
}

function workspaceDetail(store, id, now) {
    const group = store.get(rows + ' WHERE w.id=?', now - 45_000, id);
    if (!group) fail(404, 'workspace_not_found', 'Không tìm thấy nhóm.');
    const members = store.all('SELECT u.name,m.role FROM members m JOIN users u ON u.id=m.user_id ' +
        'WHERE m.workspace_id=? ORDER BY m.role,u.name LIMIT 100', id);
    const vehicles = store.all(`SELECT v.plate,v.name,u.name AS driver,
        EXISTS(SELECT 1 FROM trips t WHERE t.vehicle_id=v.id AND t.ended_at IS NULL) AS active
        FROM vehicles v LEFT JOIN users u ON u.id=v.driver_id WHERE v.workspace_id=? ORDER BY v.plate LIMIT 100`, id);
    const devices = store.all(`SELECT d.label,d.kind,d.seen_at AS lastSeenAt,v.plate,
        CASE WHEN d.secret_hash IS NULL THEN 'waiting' WHEN d.seen_at>=? THEN 'online' ELSE 'offline' END AS status
        FROM devices d LEFT JOIN vehicles v ON v.id=d.vehicle_id WHERE d.workspace_id=? AND d.revoked_at IS NULL
        ORDER BY d.label LIMIT 100`, now - 45_000, id);
    return { group, members, vehicles, devices,
        truncated: group.members > members.length || group.vehicles > vehicles.length || group.devices > devices.length };
}

module.exports = { workspaceList, workspaceDetail };
