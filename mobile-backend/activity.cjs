const { fail, invalid, text, integer, choice, photo } = require('./input.cjs');

const FAMILY_EVENTS = new Set(['study.phone_detected', 'study.permission_phone', 'study.permission_away',
    'study.left', 'study.returned', 'study.camera_lost', 'study.camera_restored', 'study.permission_recorded_phone', 'study.permission_recorded_away']);
const DRIVER_EVENTS = new Set(['driver.warning', 'driver.camera_lost', 'driver.camera_restored']);
const PERMISSIONS = new Set(['study.permission_phone', 'study.permission_away']);
const CAMERA_KINDS = ['family_camera', 'driver_camera', 'driver_unit'];

function activity(store, auth, fleet, clock) {
    const { get, all, run, transaction, event } = store;
    const eventColumns = 'SELECT e.*,p.event_id AS photo_id,d.approved,d.decided_at,d.parent_id ' +
        'FROM events e LEFT JOIN event_photos p ON p.event_id=e.id AND p.expires_at>? ' +
        'LEFT JOIN study_decisions d ON d.event_id=e.id ';

    function eventView(row) {
        return {
            id: row.id, workspaceId: row.workspace_id, type: row.type, detail: JSON.parse(row.detail),
            tripId: row.trip_id, vehicleId: row.vehicle_id, driverId: row.driver_id, actorId: row.actor_id,
            deviceId: row.device_id, observedAt: row.observed_at, createdAt: row.created_at,
            photoPath: row.photo_id ? '/v1/workspaces/' + row.workspace_id + '/events/' + row.id + '/photo' : null,
            permission: PERMISSIONS.has(row.type) ? (row.approved === null ? { status: 'pending' } : {
                status: row.approved ? 'approved' : 'denied', decidedAt: row.decided_at, parentId: row.parent_id,
            }) : null,
        };
    }

    function findEvent(group, user, eventId) {
        const row = get(eventColumns + 'WHERE e.workspace_id=? AND e.id=?', clock(), group.id, eventId);
        if (!row || (group.role === 'driver' && row.driver_id !== user.id)) {
            fail(404, 'event_not_found', 'Chưa tìm thấy sự kiện.');
        }
        return row;
    }

    function cameraEvent(req, body) {
        const device = auth.device(req);
        if (!CAMERA_KINDS.includes(device.kind)) fail(403, 'forbidden', 'Thiết bị này chỉ gửi dữ liệu GPS.');
        const family = device.kind === 'family_camera';
        const type = choice(body.type, 'type', [...(family ? FAMILY_EVENTS : DRIVER_EVENTS)]);
        const clientId = text(body.eventId, 'eventId', 8, 128);
        const now = clock();
        const detail = {};
        if (PERMISSIONS.has(type)) detail.minutes = integer(body.minutes, 'minutes', 1, 15);
        if (type === 'driver.warning') detail.level = choice(body.level ?? 'high', 'level', ['early', 'high']);
        if (type === 'study.phone_detected' && body.seconds !== undefined) {
            detail.seconds = integer(body.seconds, 'seconds', 1, 3600);
        }
        const image = photo(body.photo);
        return transaction(() => {
            const previous = get('SELECT id FROM events WHERE device_id=? AND client_id=?', device.id, clientId);
            if (previous) return { id: previous.id, duplicate: true };
            const at = integer(body.observedAt ?? now, 'observedAt', now - 86_400_000, now + 15_000);
            const trip = family ? null : fleet.activeTrip(device);
            if (!family && (!trip || at < trip.started_at)) {
                fail(409, 'trip_inactive', 'Sự kiện tài xế cần thuộc chuyến đang chạy.');
            }
            const recipients = auth.recipients(device.workspace_id, family ? 'parent' : 'manager');
            if (trip) recipients.push(trip.driver_id);
            const id = event({ workspaceId: device.workspace_id, deviceId: device.id,
                tripId: trip?.id, vehicleId: device.vehicle_id, driverId: trip?.driver_id, clientId,
                type, at, now, detail, image, recipients });
            run('UPDATE devices SET seen_at=? WHERE id=?', now, device.id);
            return { id, duplicate: false };
        });
    }

    function register(routes) {
        const scope = '/workspaces/:workspaceId';
        routes.add('POST', '/device/heartbeat', (ctx) => {
            const d = auth.device(ctx.req);
            const now = clock();
            run('UPDATE devices SET seen_at=? WHERE id=?', now, d.id);
            return { ok: true, serverTime: now };
        });

        routes.add('GET', '/device/status', (ctx) => {
            const d = auth.device(ctx.req);
            const now = clock();
            run('UPDATE devices SET seen_at=? WHERE id=?', now, d.id);
            const trip = d.vehicle_id ? fleet.activeTrip(d) : null;
            return { deviceId: d.id, serverTime: now, trip: trip ? fleet.tripView(trip, now) : null };
        });

        routes.add('POST', '/device/camera-check', async (ctx) => {
            const body = await ctx.body();
            const d = auth.device(ctx.req);
            if (!CAMERA_KINDS.includes(d.kind)) fail(403, 'forbidden', 'Thiết bị này không nhận ảnh camera.');
            const image = photo(body.photo);
            if (!image) invalid('photo');
            const now = clock();
            return transaction(() => {
                const trip = d.vehicle_id ? fleet.activeTrip(d) : null;
                const previous = get('SELECT MAX(created_at) AS created_at FROM events WHERE device_id=? AND type=?',
                    d.id, 'device.camera_check').created_at;
                if (previous !== null && now - previous < 5000) fail(429, 'camera_check_too_soon', 'Chờ 5 giây để kiểm tra lại.');
                run('DELETE FROM event_photos WHERE event_id IN (SELECT id FROM events WHERE device_id=? AND type=?)',
                    d.id, 'device.camera_check');
                const assigned = d.vehicle_id ? get('SELECT driver_id FROM vehicles WHERE id=?', d.vehicle_id) : null;
                const id = event({ workspaceId: d.workspace_id, deviceId: d.id, vehicleId: d.vehicle_id,
                    driverId: trip?.driver_id ?? assigned?.driver_id, tripId: trip?.id,
                    type: 'device.camera_check', at: now, image });
                run('UPDATE devices SET seen_at=? WHERE id=?', now, d.id);
                return ctx.created({ id, receivedAt: now });
            });
        });

        routes.add('POST', '/device/events', async (ctx) => {
            const result = cameraEvent(ctx.req, await ctx.body());
            return result.duplicate ? result : ctx.created(result);
        });

        routes.add('GET', '/device/events/:eventId/decision', (ctx) => {
            const d = auth.device(ctx.req);
            const row = get(eventColumns + 'WHERE e.id=? AND e.device_id=?', clock(), ctx.params.eventId, d.id);
            if (!row || !PERMISSIONS.has(row.type)) fail(404, 'event_not_found', 'Chưa tìm thấy yêu cầu xin phép.');
            const { id, detail, permission } = eventView(row);
            return { id, minutes: detail.minutes, ...permission };
        });

        routes.add('GET', scope + '/events', (ctx) => {
            const { user, group } = auth.access(ctx);
            const max = integer(Number(ctx.url.searchParams.get('limit') ?? 50), 'limit', 1, 100);
            const rows = group.role === 'driver'
                ? all(eventColumns + 'WHERE e.workspace_id=? AND e.driver_id=? ORDER BY e.created_at DESC,e.rowid DESC LIMIT ?',
                    clock(), group.id, user.id, max)
                : all(eventColumns + 'WHERE e.workspace_id=? ORDER BY e.created_at DESC,e.rowid DESC LIMIT ?', clock(), group.id, max);
            return { events: rows.map(eventView) };
        });

        routes.add('GET', scope + '/events/:eventId', (ctx) => {
            const { user, group } = auth.access(ctx);
            return eventView(findEvent(group, user, ctx.params.eventId));
        });

        routes.add('GET', scope + '/events/:eventId/photo', (ctx) => {
            const { user, group } = auth.access(ctx);
            const item = findEvent(group, user, ctx.params.eventId);
            const file = item.photo_id && get('SELECT mime,bytes FROM event_photos WHERE event_id=? AND expires_at>?',
                item.id, clock());
            if (!file) fail(404, 'photo_not_found', 'Ảnh chưa có hoặc đã hết hạn lưu.');
            return ctx.file(file.mime, file.bytes);
        });

        routes.add('POST', scope + '/events/:eventId/decision', async (ctx) => {
            const body = await ctx.body();
            const { user, group } = auth.access(ctx, ['parent']);
            if (typeof body.approved !== 'boolean') invalid('approved');
            return transaction(() => {
                const row = findEvent(group, user, ctx.params.eventId);
                if (!PERMISSIONS.has(row.type)) fail(409, 'not_permission_request', 'Đây chưa phải là yêu cầu xin phép.');
                if (row.approved !== null) {
                    if (Boolean(row.approved) !== body.approved) fail(409, 'already_decided', 'Yêu cầu đã được xử lý.');
                    return eventView(row);
                }
                const now = clock();
                run('INSERT INTO study_decisions VALUES (?,?,?,?)', row.id, user.id, Number(body.approved), now);
                event({ workspaceId: group.id, type: 'study.permission_decided', at: now, actorId: user.id,
                    detail: { requestId: row.id, approved: body.approved }, recipients: auth.recipients(group.id, 'parent') });
                return eventView(findEvent(group, user, row.id));
            });
        });

        routes.add('GET', '/notifications', (ctx) => {
            const { user } = auth.account(ctx.req);
            const limit = integer(Number(ctx.url.searchParams.get('limit') ?? 50), 'limit', 1, 100);
            const rows = all('SELECT n.id,n.event_id AS eventId,e.workspace_id AS workspaceId,e.type,' +
                'n.created_at AS createdAt,n.read_at AS readAt FROM notifications n JOIN events e ON e.id=n.event_id ' +
                'JOIN members m ON m.user_id=n.user_id AND m.workspace_id=e.workspace_id ' +
                'WHERE n.user_id=? ORDER BY n.created_at DESC,n.rowid DESC LIMIT ?', user.id, limit);
            return { notifications: rows };
        });

        routes.add('POST', '/notifications/:notificationId/read', (ctx) => {
            const { user } = auth.account(ctx.req);
            const data = run('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND user_id=? AND EXISTS ' +
                '(SELECT 1 FROM events e JOIN members m ON m.workspace_id=e.workspace_id ' +
                'WHERE e.id=notifications.event_id AND m.user_id=notifications.user_id)',
                clock(), ctx.params.notificationId, user.id);
            if (!data.changes) fail(404, 'notification_not_found', 'Chưa tìm thấy thông báo.');
            return { ok: true };
        });

        routes.add('PUT', '/push-token', async (ctx) => {
            const body = await ctx.body();
            const { user } = auth.account(ctx.req);
            const token = text(body.token, 'token', 30, 4096);
            return transaction(() => {
                const prior = get('SELECT user_id FROM push_tokens WHERE token=?', token);
                if (prior && prior.user_id !== user.id) run('DELETE FROM push_tokens WHERE token=?', token);
                run('INSERT INTO push_tokens VALUES (?,?,?) ON CONFLICT(token) DO UPDATE SET updated_at=excluded.updated_at',
                    token, user.id, clock());
                return { ok: true };
            });
        });

        routes.add('DELETE', '/push-token', async (ctx) => {
            const body = await ctx.body();
            const { user } = auth.account(ctx.req);
            run('DELETE FROM push_tokens WHERE token=? AND user_id=?', text(body.token, 'token', 30, 4096), user.id);
            return { ok: true };
        });
    }

    return { register };
}

module.exports = { activity };

