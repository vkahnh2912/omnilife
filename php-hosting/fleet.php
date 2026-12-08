<?php
declare(strict_types=1);

function fleetVehicle(Store $db, array $group, array $user, string $vehicleId): array
{
    $car = $db->row('SELECT id,plate,name,driver_id AS driverId FROM vehicles WHERE id=? AND workspace_id=?', $vehicleId, $group['id']);
    if (!$car || ($group['role'] === 'driver' && $car['driverId'] !== $user['id'])) {
        fail(404, 'vehicle_not_found', 'Không tìm thấy xe được giao.');
    }
    return $car;
}

function newVehicle(Store $db, string $groupId, array $input): array
{
    $plate = strtoupper(textField($input['plate'] ?? null, 3, 30));
    $name = textField($input['name'] ?? null, 2, 120);
    if ($db->row('SELECT 1 FROM vehicles WHERE workspace_id=? AND plate=?', $groupId, $plate)) {
        fail(409, 'duplicate_plate', 'Biển số đã có trong đội.');
    }
    $vehicle = ['id' => id(), 'plate' => $plate, 'name' => $name, 'driverId' => null];
    $db->run('INSERT INTO vehicles (id,workspace_id,plate,name) VALUES(?,?,?,?)', $vehicle['id'], $groupId, $plate, $name);
    return $vehicle;
}

function fleetTrip(Store $db, array $group, array $user, string $tripId): array
{
    $trip = $db->row('SELECT * FROM trips WHERE workspace_id=? AND id=?', $group['id'], $tripId);
    if (!$trip || ($group['role'] === 'driver' && $trip['driver_id'] !== $user['id'])) {
        fail(404, 'trip_not_found', 'Không tìm thấy chuyến xe.');
    }
    return $trip;
}

function activeVehicleTrip(Store $db, array $device): ?array
{
    return $db->row('SELECT * FROM trips WHERE workspace_id=? AND vehicle_id=? AND ended_at IS NULL', $device['workspace_id'], $device['vehicle_id']);
}

function tripPosition(?array $raw): ?array
{
    if (!$raw) return null;
    return ['lat' => $raw['lat'], 'lon' => $raw['lon'], 'accuracyM' => $raw['accuracy_m'], 'observedAt' => $raw['observed_at'],
        'speedKmh' => $raw['speed_kmh'], 'speedAccuracyKmh' => $raw['speed_accuracy_kmh']];
}

function tripView(Store $db, array $trip): array
{
    $now = nowMs();
    $latest = $db->row('SELECT * FROM locations WHERE trip_id=? AND accepted=1 ORDER BY observed_at DESC LIMIT 1', $trip['id']);
    $stop = $db->row('SELECT * FROM stops WHERE trip_id=? ORDER BY requested_at DESC,rowid DESC LIMIT 1', $trip['id']);
    $fresh = $latest && $now - $latest['observed_at'] <= 30_000;
    $movement = $fresh && $trip['ended_at'] === null && $trip['motion_since'] !== null
        && $trip['latest_at'] - $trip['motion_since'] >= 8_000 ? $trip['motion_hint'] : 'unknown';
    $stopInfo = $stop ? [
        'id' => $stop['id'], 'status' => $stop['status'] === 'resting' && $now >= $stop['rest_until'] ? 'rest_elapsed' : $stop['status'],
        'requestedAt' => $stop['requested_at'], 'requestedBy' => $stop['requested_by'], 'durationMinutes' => $stop['minutes'],
        'confirmedAt' => $stop['confirmed_at'], 'restUntil' => $stop['rest_until'], 'resolvedAt' => $stop['resolved_at'],
        'continuedAt' => $stop['continued_at'], 'deviceAcknowledgedAt' => $stop['device_ack_at'],
        'distanceSinceRequestKm' => round(max(0, ($stop['confirmed_m'] ?? $trip['distance_m']) - $stop['requested_m'])) / 1000,
    ] : null;
    return [
        'id' => $trip['id'], 'vehicleId' => $trip['vehicle_id'], 'driverId' => $trip['driver_id'],
        'startedAt' => $trip['started_at'], 'endedAt' => $trip['ended_at'], 'distanceKm' => round($trip['distance_m']) / 1000,
        'movement' => $movement, 'position' => tripPosition($latest), 'positionFresh' => $fresh, 'stop' => $stopInfo,
    ];
}

function numericField(mixed $value, float $min, float $max): float
{
    if ((!is_float($value) && !is_int($value)) || !is_finite($value) || $value < $min || $value > $max) {
        fail(400, 'invalid_position', 'Thông số vị trí chưa hợp lệ.');
    }
    return (float) $value;
}

function metres(float $lat0, float $lon0, float $lat, float $lon): float
{
    $a = sin(deg2rad($lat - $lat0) / 2) ** 2
        + cos(deg2rad($lat0)) * cos(deg2rad($lat)) * sin(deg2rad($lon - $lon0) / 2) ** 2;
    return 12_742_000 * asin(sqrt(max(0, min(1, $a))));
}

function addLocation(Store $db, array $trip, array $body): array
{
    $now = nowMs();
    $at = intField($body['observedAt'] ?? null, max($trip['started_at'], $now - 120_000), $now + 5_000);
    $lat = numericField($body['lat'] ?? null, -90, 90);
    $lon = numericField($body['lon'] ?? null, -180, 180);
    $accuracy = numericField($body['accuracyM'] ?? null, 0, 2_000);
    $speed = isset($body['speedKmh']) ? numericField($body['speedKmh'], 0, 360) : null;
    $speedAccuracy = isset($body['speedAccuracyKmh']) ? numericField($body['speedAccuracyKmh'], 0, 200) : null;
    return $db->transaction(function () use ($db, $trip, $now, $at, $lat, $lon, $accuracy, $speed, $speedAccuracy): array {
        $current = $db->row('SELECT * FROM trips WHERE id=? AND ended_at IS NULL', $trip['id']);
        if (!$current) fail(409, 'trip_inactive', 'Chuyến xe đã kết thúc.');
        if ($current['latest_at'] !== null && $at <= $current['latest_at']) {
            return ['accepted' => false, 'reason' => 'duplicate_or_out_of_order'];
        }
        if ($accuracy > 40) return ['accepted' => false, 'reason' => 'inaccurate'];
        $distance = $current['anchor_at'] === null ? 0 : metres($current['anchor_lat'], $current['anchor_lon'], $lat, $lon);
        $elapsed = $current['anchor_at'] === null ? 0 : ($at - $current['anchor_at']) / 1000;
        if ($elapsed > 0 && $elapsed < 180 && $distance > $elapsed * 85 + 45) return ['accepted' => false, 'reason' => 'implausible'];
        $add = $elapsed > 0 && $elapsed < 180 && $distance >= max(12, ($accuracy + ($current['anchor_accuracy'] ?? 0)) / 2) ? $distance : 0;
        $motion = ($speed !== null && ($speedAccuracy ?? 0) <= 8)
            ? ($speed >= 6 ? 'moving' : ($speed <= 2 ? 'stationary' : 'unknown'))
            : ($add >= 15 ? 'moving' : 'unknown');
        $since = $current['motion_hint'] === $motion && $current['latest_at'] !== null && $at - $current['latest_at'] <= 30_000
            ? ($current['motion_since'] ?? $at) : $at;
        $db->run('INSERT INTO locations VALUES(?,?,?,?,?,?,?,?,1)', $trip['id'], $at, $now, $lat, $lon, $accuracy, $speed, $speedAccuracy);
        $db->run('UPDATE trips SET distance_m=distance_m+?,latest_at=?,motion_hint=?,motion_since=? WHERE id=?',
            $add, $at, $motion, $since, $trip['id']);
        if ($add > 0 || $current['anchor_at'] === null || $elapsed >= 180) {
            $db->run('UPDATE trips SET anchor_lat=?,anchor_lon=?,anchor_accuracy=?,anchor_at=? WHERE id=?',
                $lat, $lon, $accuracy, $at, $trip['id']);
        }
        $updated = $db->row('SELECT * FROM trips WHERE id=?', $trip['id']);
        $stop = $db->row("SELECT * FROM stops WHERE trip_id=? AND status IN ('pending','resting')", $trip['id']);
        if ($stop && $motion === 'moving' && $at - $since >= 8_000) {
            if ($stop['status'] === 'resting' && $now < $stop['rest_until']) {
                $db->run("UPDATE stops SET status='interrupted',resolved_at=? WHERE id=?", $now, $stop['id']);
                fleetEvent($db, $updated, 'driver.rest_interrupted', ['stopId' => $stop['id']]);
            }
            if ($stop['status'] === 'pending' && $stop['continued_at'] === null && $now - $stop['requested_at'] >= 30_000) {
                $db->run('UPDATE stops SET continued_at=? WHERE id=?', $now, $stop['id']);
                fleetEvent($db, $updated, 'driver.continued_after_request', ['stopId' => $stop['id']]);
            }
        }
        return ['accepted' => true, 'trip' => tripView($db, $updated)];
    });
}

function fleetEvent(Store $db, array $trip, string $type, array $detail = [], ?string $actor = null): string
{
    return addEvent($db, $trip['workspace_id'], $type, $detail, nowMs(), trip: $trip, actor: $actor);
}

function fleetMap(Store $db, string $groupId): array
{
    $cars = $db->all('SELECT v.id,v.plate,v.name,v.driver_id AS driverId,u.name AS driverName
        FROM vehicles v LEFT JOIN users u ON u.id=v.driver_id WHERE v.workspace_id=? ORDER BY v.plate', $groupId);
    $now = nowMs();
    foreach ($cars as &$car) {
        $trip = $db->row('SELECT * FROM trips WHERE vehicle_id=? ORDER BY ended_at IS NOT NULL,started_at DESC LIMIT 1', $car['id']);
        $car['trip'] = $trip ? tripView($db, $trip) : null;
        $car['active'] = $trip && $trip['ended_at'] === null;
        $car['lastPosition'] = $car['trip']['position'] ?? null;
        $car['alert'] = $car['active'] ? $db->row("SELECT id AS eventId,observed_at AS observedAt FROM events
            WHERE trip_id=? AND type='driver.warning' AND json_extract(detail,'$.level')='high' AND observed_at>=?
            ORDER BY observed_at DESC LIMIT 1", $trip['id'], max($now - 600_000, $car['trip']['stop']['confirmedAt'] ?? $trip['started_at'])) : null;
        $car['cameraLastSeenAt'] = $db->row("SELECT MAX(seen_at) AS last FROM devices WHERE vehicle_id=? AND revoked_at IS NULL
            AND kind IN ('driver_camera','driver_unit')", $car['id'])['last'];
    }
    unset($car);
    return ['serverTime' => $now, 'vehicles' => $cars];
}

function managerOnly(array $group): void
{
    if ($group['role'] !== 'manager') fail(403, 'forbidden', 'Chỉ chủ đội xe được thực hiện thao tác này.');
}

function fleetApi(Store $db, array $group, array $user, string $method, string $path): void
{
    if ($group['kind'] !== 'fleet') return;
    $groupId = $group['id'];
    $now = nowMs();
    if (in_array($path, ['/map', '/map/live'], true) && $method === 'GET') {
        managerOnly($group);
        jsonResponse(fleetMap($db, $groupId));
    }
    if ($path === '/vehicles' && $method === 'GET') {
        $sql = 'SELECT v.id,v.plate,v.name,v.driver_id AS driverId,u.name AS driverName FROM vehicles v
            LEFT JOIN users u ON u.id=v.driver_id WHERE v.workspace_id=?';
        $args = [$groupId];
        if ($group['role'] === 'driver') {
            $sql .= ' AND v.driver_id=?';
            $args[] = $user['id'];
        }
        jsonResponse(['vehicles' => $db->all($sql . ' ORDER BY v.plate', ...$args)]);
    }
    if ($path === '/vehicles' && $method === 'POST') {
        managerOnly($group);
        $input = requestBody();
        jsonResponse($db->transaction(fn () => newVehicle($db, $groupId, $input)), 201);
    }
    if ($path === '/driver-accounts' && $method === 'GET') {
        managerOnly($group);
        jsonResponse(['pending' => $db->all('SELECT name,email,vehicle_id AS vehicleId,expires_at AS expiresAt
            FROM driver_activations WHERE workspace_id=? AND expires_at>? ORDER BY expires_at DESC', $groupId, $now)]);
    }
    if (in_array($path, ['/driver-accounts', '/driver-accounts/revoke'], true) && $method === 'POST') {
        managerOnly($group);
        $body = requestBody();
        $email = mailAddress($body['email'] ?? null);
        if ($path === '/driver-accounts/revoke') {
            $db->run('DELETE FROM driver_activations WHERE workspace_id=? AND email=?', $groupId, $email);
            jsonResponse(['ok' => true]);
        }
        $name = textField($body['name'] ?? null, 2, 160);
        if (isset($body['vehicle'], $body['vehicleId'])) fail(400, 'choose_vehicle', 'Chọn xe có sẵn hoặc tạo xe mới.');
        $code = secret('omfa_', 24);
        $expiresAt = $now + DAY_MS;
        $vehicle = $db->transaction(function () use ($db, $group, $groupId, $user, $body, $email, $name, $code, $expiresAt, $now): ?array {
            if ($db->row('SELECT 1 FROM users WHERE email=?', $email)) fail(409, 'account_exists', 'Email này đã có tài khoản.');
            $previous = $db->row('SELECT vehicle_id FROM driver_activations WHERE workspace_id=? AND email=? AND expires_at>?', $groupId, $email, $now);
            $vehicleId = $body['vehicleId'] ?? $previous['vehicle_id'] ?? null;
            if (isset($body['vehicle']) && !is_array($body['vehicle'])) fail(400, 'invalid_vehicle', 'Dữ liệu xe chưa hợp lệ.');
            if (isset($body['vehicle'])) {
                $previousVehicle = $previous && $previous['vehicle_id'] ? fleetVehicle($db, $group, $user, $previous['vehicle_id']) : null;
                $vehicle = $previousVehicle && strtoupper(trim((string) ($body['vehicle']['plate'] ?? ''))) === $previousVehicle['plate']
                    ? $previousVehicle : newVehicle($db, $groupId, $body['vehicle']);
            } else {
                $vehicle = $vehicleId === null ? null : fleetVehicle($db, $group, $user, textField($vehicleId, 36, 36));
            }
            if ($vehicle && $vehicle['driverId']) fail(409, 'vehicle_assigned', 'Xe đã được phân công.');
            $db->run('DELETE FROM driver_activations WHERE expires_at<=? OR (workspace_id=? AND email=?)', $now, $groupId, $email);
            if ($vehicle && $db->row('SELECT 1 FROM driver_activations WHERE vehicle_id=?', $vehicle['id'])) {
                fail(409, 'vehicle_reserved', 'Xe đang chờ tài xế khác kích hoạt.');
            }
            $db->run('INSERT INTO driver_activations (token_hash,workspace_id,name,email,expires_at,vehicle_id) VALUES(?,?,?,?,?,?)',
                digest($code), $groupId, $name, $email, $expiresAt, $vehicle['id'] ?? null);
            return $vehicle;
        });
        jsonResponse(compact('email', 'code', 'expiresAt', 'vehicle'), 201);
    }
    if (preg_match('~^/vehicles/([a-f0-9-]{36})/driver$~D', $path, $match) && $method === 'PUT') {
        managerOnly($group);
        $car = fleetVehicle($db, $group, $user, $match[1]);
        $driver = requestBody()['driverId'] ?? null;
        if ($driver !== null) $driver = textField($driver, 36, 36);
        $db->transaction(function () use ($db, $groupId, $car, $driver): void {
            if ($db->row('SELECT 1 FROM trips WHERE vehicle_id=? AND ended_at IS NULL', $car['id'])) fail(409, 'active_trip', 'Kết thúc chuyến trước khi đổi tài xế.');
            if ($driver !== null && !$db->row("SELECT 1 FROM members WHERE workspace_id=? AND user_id=? AND role='driver'", $groupId, $driver)) {
                fail(404, 'driver_not_found', 'Tài xế chưa tham gia đội.');
            }
            if ($driver !== null && $db->row('SELECT 1 FROM driver_activations WHERE vehicle_id=? AND expires_at>?', $car['id'], nowMs())) {
                fail(409, 'vehicle_reserved', 'Xe đang chờ tài xế kích hoạt.');
            }
            $db->run('UPDATE vehicles SET driver_id=? WHERE id=?', $driver, $car['id']);
        });
        jsonResponse(['id' => $car['id'], 'driverId' => $driver]);
    }
    if ($path === '/trips' && $method === 'GET') {
        $query = 'SELECT * FROM trips WHERE workspace_id=?';
        $args = [$groupId];
        if ($group['role'] === 'driver') {
            $query .= ' AND driver_id=?';
            $args[] = $user['id'];
        }
        $rows = $db->all($query . ' ORDER BY started_at DESC LIMIT 100', ...$args);
        jsonResponse(['trips' => array_map(fn ($row) => tripView($db, $row), $rows)]);
    }
    if ($path === '/trips' && $method === 'POST') {
        if ($group['role'] !== 'driver') fail(403, 'forbidden', 'Chỉ tài xế được mở chuyến.');
        $body = requestBody();
        $car = fleetVehicle($db, $group, $user, textField($body['vehicleId'] ?? null, 36, 36));
        $trip = $db->transaction(function () use ($db, $car, $user, $groupId, $now): array {
            if ($db->row('SELECT 1 FROM trips WHERE (vehicle_id=? OR driver_id=?) AND ended_at IS NULL', $car['id'], $user['id'])) {
                fail(409, 'active_trip', 'Xe hoặc tài xế đang có chuyến mở.');
            }
            $tripId = id();
            $db->run('INSERT INTO trips(id,workspace_id,vehicle_id,driver_id,started_at) VALUES(?,?,?,?,?)',
                $tripId, $groupId, $car['id'], $user['id'], $now);
            $trip = $db->row('SELECT * FROM trips WHERE id=?', $tripId);
            fleetEvent($db, $trip, 'driver.trip_started', actor: $user['id']);
            return tripView($db, $trip);
        });
        jsonResponse($trip, 201);
    }
    if (!preg_match('~^/trips/([a-f0-9-]{36})(/.*)?$~D', $path, $match)) return;
    $trip = fleetTrip($db, $group, $user, $match[1]);
    $action = $match[2] ?? '';
    if ($method === 'GET' && $action === '') jsonResponse(tripView($db, $trip));
    if ($method === 'GET' && $action === '/route') {
        $after = max(0, (int) ($_GET['after'] ?? 0));
        $rows = $db->all('SELECT * FROM locations WHERE trip_id=? AND observed_at>? AND accepted=1 ORDER BY observed_at LIMIT 501', $trip['id'], $after);
        $shown = array_slice($rows, 0, 500);
        jsonResponse(['positions' => array_map('tripPosition', $shown), 'nextAfter' => count($rows) > 500 ? end($shown)['observed_at'] : null]);
    }
    if ($method !== 'POST') return;
    if ($action === '/stop') {
        managerOnly($group);
        $minutes = intField(requestBody()['minutes'] ?? null, 1, 120);
        $newStop = $db->transaction(function () use ($db, $trip, $user, $minutes, $now): string {
            $current = $db->row('SELECT * FROM trips WHERE id=? AND ended_at IS NULL', $trip['id']);
            if (!$current) fail(409, 'trip_inactive', 'Chuyến xe đã kết thúc.');
            if ($db->row("SELECT 1 FROM stops WHERE trip_id=? AND status IN ('pending','resting')", $trip['id'])) {
                fail(409, 'stop_pending', 'Chuyến đang có một yêu cầu dừng.');
            }
            $stopId = id();
            $db->run("INSERT INTO stops(id,trip_id,requested_by,requested_at,requested_m,minutes,status) VALUES(?,?,?,?,?,?,'pending')",
                $stopId, $trip['id'], $user['id'], $now, $current['distance_m'], $minutes);
            fleetEvent($db, $current, 'driver.stop_requested', ['stopId' => $stopId, 'minutes' => $minutes], $user['id']);
            return $stopId;
        });
        jsonResponse(tripView($db, $trip)['stop'] + ['id' => $newStop], 201);
    }
    if ($group['role'] !== 'driver') fail(403, 'forbidden', 'Thao tác này dành cho tài xế của chuyến.');
    if ($action === '/location') jsonResponse(addLocation($db, $trip, requestBody()));
    if ($action === '/end') {
        $db->transaction(function () use ($db, $trip, $user, $now): void {
            if ($db->run('UPDATE trips SET ended_at=? WHERE id=? AND ended_at IS NULL', $now, $trip['id']) !== 1) return;
            $db->run("UPDATE stops SET status='closed',resolved_at=? WHERE trip_id=? AND status IN ('pending','resting')", $now, $trip['id']);
            fleetEvent($db, $trip, 'driver.trip_ended', actor: $user['id']);
        });
        jsonResponse(tripView($db, $db->row('SELECT * FROM trips WHERE id=?', $trip['id'])));
    }
    if (preg_match('~^/stop/([a-f0-9-]{36})/(confirm|resume)$~D', $action, $stopMatch)) {
        $db->transaction(function () use ($db, $trip, $user, $stopMatch, $now): void {
            $stop = $db->row('SELECT s.*,t.ended_at,t.distance_m FROM stops s JOIN trips t ON t.id=s.trip_id
                WHERE s.trip_id=? AND s.id=?', $trip['id'], $stopMatch[1]);
            if (!$stop || $stop['ended_at'] !== null) unavailable();
            if ($stopMatch[2] === 'confirm' && $stop['status'] === 'pending') {
                $view = tripView($db, $trip);
                if ($view['movement'] === 'moving') fail(409, 'moving', 'Chỉ xác nhận khi đã đỗ an toàn.');
                $db->run("UPDATE stops SET status='resting',confirmed_at=?,confirmed_m=?,rest_until=? WHERE id=?",
                    $now, $stop['distance_m'], $now + $stop['minutes'] * 60_000, $stop['id']);
                fleetEvent($db, $trip, 'driver.rest_started', ['stopId' => $stop['id']], $user['id']);
            } elseif ($stopMatch[2] === 'resume' && in_array($stop['status'], ['pending', 'resting'], true)) {
                $status = $stop['status'] === 'pending' ? 'resumed_unconfirmed' : ($now < $stop['rest_until'] ? 'interrupted' : 'resumed');
                $db->run('UPDATE stops SET status=?,resolved_at=? WHERE id=?', $status, $now, $stop['id']);
                fleetEvent($db, $trip, $status === 'interrupted' ? 'driver.rest_interrupted' : 'driver.rest_resumed', ['stopId' => $stop['id']], $user['id']);
            } else {
                fail(409, 'invalid_stop', 'Trạng thái yêu cầu dừng đã thay đổi.');
            }
        });
        jsonResponse(tripView($db, $db->row('SELECT * FROM trips WHERE id=?', $trip['id'])));
    }
}
