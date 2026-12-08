const { randomUUID } = require('node:crypto');
const { fail, integer, number, text } = require('./input.cjs');
const { vehicleFields, insertVehicle } = require('./vehicle-records.cjs');

const FRESH = 30_000;
const CONSISTENT = 8_000;
const FOLLOW_UP = 30_000;
const GPS_KINDS = ['driver_gps', 'driver_unit'];

function metresBetween(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
        Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
}

function movement(trip, now) {
    if (trip.latest_at === null || now - trip.latest_at > FRESH || trip.motion_since === null ||
        trip.latest_at - trip.motion_since < CONSISTENT) return 'unknown';
    return trip.motion_hint;
}

function stopView(stop, trip, now) {
    if (!stop) return null;
    const untilDistance = stop.confirmed_m ?? trip.distance_m;
    const status = stop.status === 'resting' && now >= stop.rest_until ? 'rest_elapsed' : stop.status;
    return {
        id: stop.id, status, requestedAt: stop.requested_at, requestedBy: stop.requested_by,
        durationMinutes: stop.minutes, confirmedAt: stop.confirmed_at, restUntil: stop.rest_until,
        resolvedAt: stop.resolved_at, continuedAt: stop.continued_at, deviceAcknowledgedAt: stop.device_ack_at,
        distanceSinceRequestKm: Math.round(Math.max(0, untilDistance - stop.requested_m)) / 1000,
    };
}

function fleet(store, auth, clock) {
    const { get, all, run, transaction, event } = store;

    function vehicleBy(group, id) {
        const vehicle = get('SELECT * FROM vehicles WHERE id=? AND workspace_id=?', id, group.id);
        if (!vehicle) fail(404, 'vehicle_not_found', 'Chưa tìm thấy xe trong đội.');
        return vehicle;
    }

    function tripBy(group, user, id) {
        const trip = get('SELECT * FROM trips WHERE id=? AND workspace_id=?', id, group.id);
        if (!trip || (group.role === 'driver' && trip.driver_id !== user.id)) {
            fail(404, 'trip_not_found', 'Chưa tìm thấy chuyến.');
        }
        return trip;
    }

    function driverTrip(ctx) {
        const scope = auth.access(ctx, ['driver']);
        return { ...scope, trip: tripBy(scope.group, scope.user, ctx.params.tripId) };
    }

    function activeTrip(device) {
        return get('SELECT * FROM trips WHERE workspace_id=? AND vehicle_id=? AND ended_at IS NULL',
            device.workspace_id, device.vehicle_id);
    }

    function requireOpen(trip) {
        if (!trip || trip.ended_at !== null) fail(409, 'trip_inactive', 'Cần một chuyến đang chạy.');
    }

    function recentStop(tripId) {
        return get('SELECT * FROM stops WHERE trip_id=? ORDER BY requested_at DESC,rowid DESC LIMIT 1', tripId);
    }

    function fleetEvent(trip, type, now, detail, actorId = null, includeDriver = true) {
        const recipients = auth.recipients(trip.workspace_id, 'manager');
        if (includeDriver) recipients.push(trip.driver_id);
        return event({ workspaceId: trip.workspace_id, tripId: trip.id, vehicleId: trip.vehicle_id,
            driverId: trip.driver_id, type, at: now, actorId, detail, recipients });
    }

    function position(raw) {
        return raw ? {
            lat: raw.lat, lon: raw.lon, accuracyM: raw.accuracy_m, observedAt: raw.observed_at,
            speedKmh: raw.speed_kmh, speedAccuracyKmh: raw.speed_accuracy_kmh,
        } : null;
    }

    function tripView(trip, now) {
        const latest = get('SELECT * FROM locations WHERE trip_id=? AND accepted=1 ORDER BY observed_at DESC LIMIT 1', trip.id);
        return {
            id: trip.id, vehicleId: trip.vehicle_id, driverId: trip.driver_id, startedAt: trip.started_at,
            endedAt: trip.ended_at, distanceKm: Math.round(trip.distance_m) / 1000,
            movement: trip.ended_at === null ? movement(trip, now) : 'unknown',
            position: position(latest), positionFresh: trip.latest_at !== null && now - trip.latest_at <= FRESH,
            stop: stopView(recentStop(trip.id), trip, now),
        };
    }

    function fleetMap(workspaceId) {
        const now = clock();
        const vehicles = all('SELECT v.id,v.plate,v.name,v.driver_id,u.name AS driver_name FROM vehicles v ' +
            'LEFT JOIN users u ON v.driver_id=u.id WHERE v.workspace_id=? ORDER BY v.plate', workspaceId);
        return { serverTime: now, vehicles: vehicles.map((car) => {
            const active = get('SELECT * FROM trips WHERE vehicle_id=? AND ended_at IS NULL', car.id);
            const latest = active || get('SELECT * FROM trips WHERE vehicle_id=? ORDER BY started_at DESC LIMIT 1', car.id);
            const trip = latest ? tripView(latest, now) : null;
            const warning = active && get('SELECT id,observed_at FROM events WHERE trip_id=? AND type=? ' +
                'AND json_extract(detail,\'$.level\')=\'high\' AND created_at>? AND observed_at>=? ORDER BY observed_at DESC LIMIT 1',
                active.id, 'driver.warning', now - 10 * 60 * 1000, trip.stop?.confirmedAt ?? active.started_at);
            const camera = get("SELECT MAX(seen_at) AS last_seen FROM devices WHERE vehicle_id=? " +
                "AND revoked_at IS NULL AND kind IN ('driver_camera','driver_unit')", car.id);
            return {
                id: car.id, plate: car.plate, name: car.name, driverId: car.driver_id, driverName: car.driver_name,
                active: Boolean(active), trip, lastPosition: trip?.position ?? null,
                alert: warning ? { eventId: warning.id, observedAt: warning.observed_at } : null,
                cameraLastSeenAt: camera.last_seen,
            };
        }) };
    }

    function processLocation(trip, source, body) {
        requireOpen(trip);
        const now = clock();
        const at = integer(body.observedAt, 'observedAt', Math.max(trip.started_at, now - 120_000), now + 5_000);
        const lat = number(body.lat, 'lat', -90, 90);
        const lon = number(body.lon, 'lon', -180, 180);
        const accuracy = number(body.accuracyM, 'accuracyM', 0, 10000);
        const speed = body.speedKmh == null ? null : number(body.speedKmh, 'speedKmh', 0, 350);
        const speedAccuracy = body.speedAccuracyKmh == null ? null
            : number(body.speedAccuracyKmh, 'speedAccuracyKmh', 0, 350);
        if (trip.gps_source && trip.gps_source !== source) fail(409, 'gps_source_conflict', 'Chuyến đang lấy GPS từ nguồn khác.');
        const prior = get('SELECT MAX(observed_at) AS at FROM locations WHERE trip_id=?', trip.id).at;
        if (prior !== null && at <= prior) return { accepted: false, reason: 'duplicate_or_out_of_order' };

        let distance = 0;
        let anchorReset = trip.anchor_at === null;
        const gap = anchorReset ? 0 : (at - trip.anchor_at) / 1000;
        const step = anchorReset ? 0 : metresBetween(trip.anchor_lat, trip.anchor_lon, lat, lon);
        const plausible = anchorReset || step <= 85 * gap + Math.max(20, (accuracy + trip.anchor_accuracy) * 2);
        const accepted = accuracy <= 35 && plausible;
        const usableSpeed = speed !== null && (speedAccuracy === null || speedAccuracy <= 10);
        const speedError = speedAccuracy ?? 0;
        let hint = 'unknown';
        if (accepted && usableSpeed) {
            if (speed - speedError >= 7) hint = 'moving';
            else if (speed + speedError <= 3) hint = 'stationary';
        }
        if (accepted && hint === 'stationary' && step > Math.max(12, 1.5 * (accuracy + (trip.anchor_accuracy ?? 0)))) {
            hint = 'unknown';
        }
        if (accepted && !anchorReset && gap <= FRESH / 1000) {
            const stepFloor = Math.max(4, Math.min(30, (accuracy + trip.anchor_accuracy) * 0.65));
            if (hint !== 'stationary' && step >= stepFloor) distance = step;
        }
        anchorReset = accepted && (anchorReset || gap > FRESH / 1000 || distance > 0 || hint === 'stationary');
        const since = hint !== 'unknown' && hint === trip.motion_hint && trip.latest_at !== null &&
            at - trip.latest_at <= FRESH ? (trip.motion_since ?? at) : at;
        run('INSERT INTO locations VALUES (?,?,?,?,?,?,?,?,?)', trip.id, at, now, lat, lon, accuracy,
            speed, speedAccuracy, Number(accepted));
        run('UPDATE trips SET gps_source=COALESCE(gps_source,?),distance_m=distance_m+?,motion_hint=?,motion_since=?,' +
            'latest_at=?,anchor_lat=?,anchor_lon=?,anchor_at=?,anchor_accuracy=? WHERE id=?',
            accepted ? source : null, distance, hint, hint === 'unknown' ? null : since,
            accepted ? at : trip.latest_at, anchorReset ? lat : trip.anchor_lat, anchorReset ? lon : trip.anchor_lon,
            anchorReset ? at : trip.anchor_at, anchorReset ? accuracy : trip.anchor_accuracy, trip.id);
        const updated = get('SELECT * FROM trips WHERE id=?', trip.id);
        const stop = recentStop(trip.id);
        if (stop && movement(updated, now) === 'moving' && at >= stop.requested_at) {
            const distanceM = Math.round(Math.max(0, updated.distance_m - stop.requested_m));
            if (stop.status === 'pending' && stop.continued_at === null && at - stop.requested_at >= FOLLOW_UP) {
                run('UPDATE stops SET continued_at=? WHERE id=?', now, stop.id);
                fleetEvent(updated, 'driver.continued_after_request', now, { stopId: stop.id, distanceM, speedKmh: speed }, null, false);
            } else if (stop.status === 'resting' && at >= stop.confirmed_at) {
                const early = at < stop.rest_until;
                const next = early ? 'interrupted' : 'resumed_unconfirmed';
                run('UPDATE stops SET status=?,resolved_at=? WHERE id=?', next, now, stop.id);
                const type = early ? 'driver.rest_interrupted' : 'driver.moved_after_rest';
                fleetEvent(updated, type, now, { stopId: stop.id, distanceM, speedKmh: speed });
            }
        }
        return { accepted, trip: tripView(updated, now) };
    }

    function register(routes) {
        const scope = '/workspaces/:workspaceId';
        const tripPath = scope + '/trips/:tripId';

        routes.add('GET', scope + '/vehicles', (ctx) => {
            const { group, user } = auth.access(ctx, ['manager', 'driver']);
            const vehicles = group.role === 'driver' ? all('SELECT id,plate,name,driver_id AS driverId FROM vehicles ' +
                'WHERE workspace_id=? AND driver_id=? ORDER BY plate', group.id, user.id)
                : all('SELECT id,plate,name,driver_id AS driverId FROM vehicles WHERE workspace_id=? ORDER BY plate', group.id);
            return { vehicles };
        });

        routes.add('POST', scope + '/vehicles', async (ctx) => {
            const body = await ctx.body();
            const { group } = auth.access(ctx, ['manager']);
            const input = vehicleFields(body);
            return transaction(() => ctx.created(insertVehicle(store, group.id, input)));
        });

        routes.add('PUT', scope + '/vehicles/:vehicleId/driver', async (ctx) => {
            const body = await ctx.body();
            const { group } = auth.access(ctx, ['manager']);
            const car = vehicleBy(group, ctx.params.vehicleId);
            const driverId = body.driverId === null ? null : text(body.driverId, 'driverId');
            if (driverId && auth.member(driverId, group.id)?.role !== 'driver') {
                fail(404, 'driver_not_found', 'Tài xế chưa tham gia đội.');
            }
            return transaction(() => {
                if (driverId && get('SELECT 1 FROM driver_activations WHERE vehicle_id=? AND expires_at>?', car.id, clock())) {
                    fail(409, 'vehicle_reserved', 'Xe đang chờ tài xế kích hoạt tài khoản.');
                }
                if (car.driver_id !== driverId && get('SELECT id FROM trips WHERE vehicle_id=? AND ended_at IS NULL', car.id)) {
                    fail(409, 'active_trip', 'Kết thúc chuyến trước khi đổi tài xế.');
                }
                run('UPDATE vehicles SET driver_id=? WHERE id=?', driverId, car.id);
                return { id: car.id, driverId };
            });
        });

        routes.add('POST', scope + '/trips', async (ctx) => {
            const body = await ctx.body();
            const { group, user } = auth.access(ctx, ['driver']);
            const car = vehicleBy(group, text(body.vehicleId, 'vehicleId'));
            if (car.driver_id !== user.id) fail(403, 'vehicle_assignment_required', 'Xe chưa được phân công cho bạn.');
            return transaction(() => {
                const own = get('SELECT * FROM trips WHERE driver_id=? AND ended_at IS NULL', user.id);
                if (own?.vehicle_id === car.id) return tripView(own, clock());
                if (own || get('SELECT id FROM trips WHERE vehicle_id=? AND ended_at IS NULL', car.id)) {
                    fail(409, 'active_trip', 'Xe hoặc tài xế đang có chuyến mở.');
                }
                const id = randomUUID();
                const now = clock();
                run('INSERT INTO trips (id,workspace_id,vehicle_id,driver_id,started_at) VALUES (?,?,?,?,?)',
                    id, group.id, car.id, user.id, now);
                const trip = get('SELECT * FROM trips WHERE id=?', id);
                fleetEvent(trip, 'driver.trip_started', now, {}, user.id, false);
                return ctx.created(tripView(trip, now));
            });
        });

        routes.add('GET', scope + '/trips', (ctx) => {
            const { group, user } = auth.access(ctx, ['driver', 'manager']);
            const items = group.role === 'driver'
                ? all('SELECT * FROM trips WHERE workspace_id=? AND driver_id=? ORDER BY started_at DESC LIMIT 50', group.id, user.id)
                : all('SELECT * FROM trips WHERE workspace_id=? ORDER BY started_at DESC LIMIT 50', group.id);
            const now = clock();
            return { trips: items.map((trip) => tripView(trip, now)) };
        });

        routes.add('GET', tripPath, (ctx) => {
            const { group, user } = auth.access(ctx, ['driver', 'manager']);
            return tripView(tripBy(group, user, ctx.params.tripId), clock());
        });

        routes.add('POST', tripPath + '/location', async (ctx) => {
            const body = await ctx.body();
            const { user, trip } = driverTrip(ctx);
            return transaction(() => processLocation(trip, 'user:' + user.id, body));
        });

        routes.add('POST', '/device/location', async (ctx) => {
            const body = await ctx.body();
            const d = auth.device(ctx.req);
            if (!GPS_KINDS.includes(d.kind)) fail(403, 'forbidden', 'Thiết bị này không có quyền gửi GPS.');
            return transaction(() => {
                const result = processLocation(activeTrip(d), 'device:' + d.id, body);
                run('UPDATE devices SET seen_at=? WHERE id=?', clock(), d.id);
                return result;
            });
        });

        routes.add('GET', tripPath + '/route', (ctx) => {
            const { group, user } = auth.access(ctx, ['manager', 'driver']);
            const trip = tripBy(group, user, ctx.params.tripId);
            const from = ctx.url.searchParams.get('after');
            const after = from === null ? -1 : integer(Number(from), 'after', 0, clock() + FRESH);
            const rows = all('SELECT * FROM locations WHERE trip_id=? AND accepted=1 AND observed_at>? ' +
                'ORDER BY observed_at LIMIT 1001', trip.id, after);
            const hasMore = rows.length > 1000;
            if (hasMore) rows.pop();
            return { positions: rows.map(position), nextAfter: hasMore ? rows.at(-1).observed_at : null };
        });

        routes.add('GET', scope + '/map', (ctx) => {
            const { group } = auth.access(ctx, ['manager']);
            return fleetMap(group.id);
        });

        routes.add('GET', scope + '/map/live', (ctx) => {
            const { group } = auth.access(ctx, ['manager']);
            return ctx.stream(() => {
                try {
                    auth.access(ctx, ['manager']);
                    return fleetMap(group.id);
                } catch (error) {
                    if (error.status === 401 || error.status === 403) return null;
                    throw error;
                }
            }, group.id);
        });

        routes.add('POST', tripPath + '/stop', async (ctx) => {
            const body = await ctx.body();
            const { group, user } = auth.access(ctx, ['manager']);
            const trip = tripBy(group, user, ctx.params.tripId);
            const minutes = integer(body.minutes ?? 20, 'minutes', 1, 120);
            return transaction(() => {
                requireOpen(trip);
                const now = clock();
                const previous = recentStop(trip.id);
                if (previous && ['pending', 'resting'].includes(previous.status)) return stopView(previous, trip, now);
                const id = randomUUID();
                run('INSERT INTO stops (id,trip_id,requested_by,requested_at,requested_m,minutes,status) VALUES (?,?,?,?,?,?,?)',
                    id, trip.id, user.id, now, trip.distance_m, minutes, 'pending');
                fleetEvent(trip, 'driver.stop_requested', now, { stopId: id, minutes }, user.id);
                return ctx.created(stopView(recentStop(trip.id), trip, now));
            });
        });

        routes.add('POST', '/device/stops/:stopId/ack', (ctx) => {
            const d = auth.device(ctx.req);
            if (!['driver_camera', 'driver_unit'].includes(d.kind)) fail(403, 'forbidden', 'Thiết bị không nhận yêu cầu dừng.');
            return transaction(() => {
                const trip = activeTrip(d);
                requireOpen(trip);
                const stop = recentStop(trip.id);
                if (!stop || stop.id !== ctx.params.stopId) fail(404, 'stop_not_found', 'Chưa tìm thấy yêu cầu dừng.');
                if (stop.status !== 'pending' && stop.device_ack_at === null) fail(409, 'stop_not_pending', 'Yêu cầu đã kết thúc.');
                const now = clock();
                run('UPDATE stops SET device_ack_at=COALESCE(device_ack_at,?) WHERE id=?', now, stop.id);
                return stopView(recentStop(trip.id), trip, now);
            });
        });

        routes.add('POST', tripPath + '/stop/:stopId/confirm', (ctx) => {
            const { user, trip } = driverTrip(ctx);
            return transaction(() => {
                requireOpen(trip);
                const stop = recentStop(trip.id);
                if (!stop || stop.id !== ctx.params.stopId) fail(404, 'stop_not_found', 'Chưa tìm thấy yêu cầu dừng.');
                const now = clock();
                if (stop.status === 'resting') return stopView(stop, trip, now);
                if (stop.status !== 'pending') fail(409, 'stop_not_pending', 'Yêu cầu đã kết thúc.');
                if (movement(trip, now) !== 'stationary' || trip.latest_at < stop.requested_at) {
                    fail(409, 'stationary_gps_required', 'Cần tín hiệu GPS cho biết xe đang đứng yên.');
                }
                const restUntil = now + stop.minutes * 60_000;
                run('UPDATE stops SET status=?,confirmed_at=?,confirmed_m=?,rest_until=? WHERE id=?', 'resting', now, trip.distance_m, restUntil, stop.id);
                fleetEvent(trip, 'driver.rest_started', now, { stopId: stop.id, restUntil }, user.id);
                return stopView(recentStop(trip.id), trip, now);
            });
        });

        routes.add('POST', tripPath + '/stop/:stopId/resume', (ctx) => {
            const { user, trip } = driverTrip(ctx);
            return transaction(() => {
                requireOpen(trip);
                const stop = recentStop(trip.id);
                const now = clock();
                if (!stop || stop.id !== ctx.params.stopId) fail(404, 'stop_not_found', 'Chưa tìm thấy lượt nghỉ.');
                if (stop.status === 'resumed') return stopView(stop, trip, now);
                if (!['resting', 'interrupted', 'resumed_unconfirmed'].includes(stop.status)) fail(409, 'rest_inactive', 'Chưa có lượt nghỉ để kết thúc.');
                if (movement(trip, now) !== 'stationary') fail(409, 'stationary_gps_required', 'Xác nhận khi xe đứng yên và có GPS.');
                run('UPDATE stops SET status=?,resolved_at=? WHERE id=?', 'resumed', now, stop.id);
                fleetEvent(trip, 'driver.rest_resumed', now, { stopId: stop.id, early: now < stop.rest_until }, user.id);
                return stopView(recentStop(trip.id), trip, now);
            });
        });

        routes.add('POST', tripPath + '/end', (ctx) => {
            const { user, trip } = driverTrip(ctx);
            return transaction(() => {
                const now = clock();
                if (trip.ended_at !== null) return tripView(trip, now);
                if (movement(trip, now) === 'moving') fail(409, 'vehicle_moving', 'Kết thúc chuyến khi xe đã dừng.');
                run("UPDATE stops SET status='closed',resolved_at=? WHERE trip_id=? AND status IN ('pending','resting')", now, trip.id);
                run('UPDATE trips SET ended_at=? WHERE id=?', now, trip.id);
                fleetEvent(trip, 'driver.trip_ended', now, { distanceKm: Math.round(trip.distance_m) / 1000,
                    movementAtEnd: movement(trip, now) }, user.id, false);
                return tripView({ ...trip, ended_at: now }, now);
            });
        });
    }

    return { register, activeTrip, tripView };
}

module.exports = { fleet };
