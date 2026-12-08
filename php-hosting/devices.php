<?php
declare(strict_types=1);

function deviceTokenFromOffer(string $poll): string
{
    return 'omd_' . rtrim(strtr(base64_encode(hash('sha256', 'OmniLife-camera-v1:' . $poll, true)), '+/', '-_'), '=');
}

function deviceApi(Store $db, string $method, string $path): void
{
    $now = nowMs();
    if ($path === '/v1/devices/pair' && $method === 'POST') {
        $db->limit('pairing', 36, 900);
        $hash = digest(textField(requestBody()['code'] ?? null, 20, 80));
        $token = secret('omd_');
        $device = $db->transaction(function () use ($db, $hash, $token, $now): array {
            $device = $db->row('SELECT * FROM devices WHERE pairing_hash=? AND pairing_until>? AND revoked_at IS NULL', $hash, $now);
            if (!$device) fail(404, 'invalid_pairing', 'Mã ghép đã hết hạn hoặc đã dùng.');
            $db->run('UPDATE devices SET secret_hash=?,pairing_hash=NULL,pairing_until=NULL,seen_at=? WHERE id=?', digest($token), $now, $device['id']);
            return $device;
        });
        jsonResponse(['deviceId' => $device['id'], 'workspaceId' => $device['workspace_id'], 'vehicleId' => $device['vehicle_id'],
            'kind' => $device['kind'], 'token' => $token]);
    }
    if ($path === '/v1/device/offers' && $method === 'POST') {
        $db->limit('device-offer', 40, 900);
        $code = secret('omq_', 20);
        $poll = secret('omw_');
        $expiresAt = $now + 600_000;
        $db->run('DELETE FROM camera_offers WHERE expires_at<=?', $now);
        $db->run('INSERT INTO camera_offers(claim_hash,poll_hash,device_hash,expires_at) VALUES(?,?,?,?)',
            digest($code), digest($poll), digest(deviceTokenFromOffer($poll)), $expiresAt);
        jsonResponse(compact('code', 'poll', 'expiresAt'));
    }
    if ($path === '/v1/device/offers/status' && $method === 'POST') {
        $poll = textField(requestBody()['proof'] ?? null, 32, 90);
        $row = $db->row('SELECT o.device_id,d.kind,d.workspace_id,d.vehicle_id,d.revoked_at FROM camera_offers o LEFT JOIN devices d
            ON d.id=o.device_id WHERE o.poll_hash=? AND o.expires_at>?', digest($poll), $now);
        if (!$row || $row['revoked_at']) fail(404, 'offer_expired', 'Mã camera đã hết hạn.');
        jsonResponse(['claimed' => (bool) $row['device_id'], 'deviceId' => $row['device_id'], 'kind' => $row['kind'],
            'workspaceId' => $row['workspace_id'], 'vehicleId' => $row['vehicle_id']]);
    }
    if (!str_starts_with($path, '/v1/device/')) return;
    $device = deviceAccount($db);
    $deviceId = $device['id'];
    $family = $device['kind'] === 'family_camera';
    if ($method === 'POST' && $path === '/v1/device/heartbeat') {
        $db->run('UPDATE devices SET seen_at=? WHERE id=?', $now, $deviceId);
        jsonResponse(['ok' => true, 'serverTime' => $now]);
    }
    if ($method === 'GET' && $path === '/v1/device/status') {
        $trip = $family ? null : activeVehicleTrip($db, $device);
        jsonResponse(['deviceId' => $deviceId, 'serverTime' => $now, 'trip' => $trip ? tripView($db, $trip) : null]);
    }
    if ($method === 'GET' && $path === '/v1/device/chat' && $family) {
        jsonResponse(['messages' => chatMessages($db, $device['workspace_id'])]);
    }
    if ($method === 'GET' && $path === '/v1/device/live-demand') {
        jsonResponse(['watching' => ($db->row('SELECT demand_until FROM php_live_frames WHERE device_id=?', $deviceId)['demand_until'] ?? 0) > $now]);
    }
    if ($method === 'POST' && $path === '/v1/device/live-frame' && $device['kind'] !== 'driver_gps') {
        $frame = decodePhoto(requestBody()['photo'] ?? null);
        if (!$frame) fail(400, 'invalid_photo', 'Cần một khung hình camera.');
        $accepted = $db->run('UPDATE php_live_frames SET mime=?,bytes=?,at=? WHERE device_id=? AND demand_until>? AND (at IS NULL OR at<=?)',
            $frame['mime'], $frame['bytes'], $now, $deviceId, $now, $now - 650) === 1;
        if ($accepted) $db->run('UPDATE devices SET seen_at=? WHERE id=?', $now, $deviceId);
        $watching = ($db->row('SELECT demand_until FROM php_live_frames WHERE device_id=?', $deviceId)['demand_until'] ?? 0) > $now;
        jsonResponse(compact('watching', 'accepted'));
    }
    if ($method === 'POST' && $path === '/v1/device/location' && in_array($device['kind'], ['driver_gps', 'driver_unit'], true)) {
        $trip = activeVehicleTrip($db, $device);
        if (!$trip) fail(409, 'trip_inactive', 'Cần chuyến đang hoạt động.');
        $result = addLocation($db, $trip, requestBody());
        $db->run('UPDATE devices SET seen_at=? WHERE id=?', $now, $deviceId);
        jsonResponse($result);
    }
    if ($method === 'POST' && preg_match('~^/v1/device/stops/([a-f0-9-]{36})/ack$~D', $path, $match) && !$family) {
        $trip = activeVehicleTrip($db, $device);
        if (!$trip || !$db->run('UPDATE stops SET device_ack_at=COALESCE(device_ack_at,?) WHERE trip_id=? AND id=?', $now, $trip['id'], $match[1])) unavailable();
        jsonResponse(tripView($db, $trip)['stop']);
    }
    if ($method === 'GET' && $family && preg_match('~^/v1/device/events/([a-f0-9-]{36})/decision$~D', $path, $match)) {
        $row = $db->row(EVENT_ROWS . ' WHERE e.id=? AND e.device_id=?', $now, $match[1], $deviceId);
        if (!$row || !in_array($row['type'], PERMISSION_EVENTS, true)) unavailable();
        $view = eventView($row);
        jsonResponse(['id' => $row['id'], 'minutes' => $view['detail']->minutes ?? null] + $view['permission']);
    }
    if ($method === 'POST' && in_array($path, ['/v1/device/events', '/v1/device/camera-check'], true) && $device['kind'] !== 'driver_gps') {
        $db->limit('camera-events', 180, 300, $deviceId);
        $body = requestBody();
        $check = $path === '/v1/device/camera-check';
        $type = $check ? 'device.camera_check' : pick($body['type'] ?? null, $family ? FAMILY_EVENTS : DRIVER_EVENTS);
        $image = decodePhoto($body['photo'] ?? null);
        if ($check && !$image) fail(400, 'invalid_photo', 'Thiết bị chưa gửi ảnh kiểm tra.');
        $client = $check && !isset($body['eventId']) ? id() : textField($body['eventId'] ?? null, 8, 128);
        $at = intField($body['observedAt'] ?? $now, $now - DAY_MS, $now + 15_000);
        $detail = [];
        if (in_array($type, PERMISSION_EVENTS, true)) $detail['minutes'] = intField($body['minutes'] ?? null, 1, 15);
        if ($type === 'driver.warning') $detail['level'] = pick($body['level'] ?? 'high', ['early', 'high']);
        if ($type === 'study.phone_detected' && isset($body['seconds'])) $detail['seconds'] = intField($body['seconds'], 1, 3600);
        $result = $db->transaction(function () use ($db, $device, $deviceId, $family, $type, $detail, $at, $client, $image, $check, $now): array {
            $stillValid = $db->row('SELECT 1 FROM devices WHERE id=? AND revoked_at IS NULL AND secret_hash=?', $deviceId, $device['secret_hash']);
            if (!$stillValid) fail(401, 'invalid_device', 'Thiết bị đã bị thu hồi.');
            $prior = $db->row('SELECT id FROM events WHERE device_id=? AND client_id=?', $deviceId, $client);
            if ($prior) return ['id' => $prior['id'], 'duplicate' => true];
            $trip = $family ? null : activeVehicleTrip($db, $device);
            if (!$family && !$check && (!$trip || $at < $trip['started_at'])) fail(409, 'trip_inactive', 'Sự kiện cần thuộc chuyến đang theo dõi.');
            $event = addEvent($db, $device['workspace_id'], $type, $detail, $at, device: $device, trip: $trip, client: $client, photo: $image);
            $db->run('UPDATE devices SET seen_at=? WHERE id=?', $now, $deviceId);
            return ['id' => $event, 'duplicate' => false];
        });
        jsonResponse($result, $result['duplicate'] ? 200 : 201);
    }
}

function notificationApi(Store $db, string $method, string $path): void
{
    if ($path === '/v1/notifications' && $method === 'GET') {
        $user = account($db);
        $items = $db->all('SELECT n.id,n.event_id AS eventId,e.type,e.workspace_id AS workspaceId,n.created_at AS createdAt,n.read_at AS readAt
            FROM notifications n JOIN events e ON e.id=n.event_id JOIN members m ON m.workspace_id=e.workspace_id AND m.user_id=n.user_id
            WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT 100', $user['id']);
        jsonResponse(['notifications' => $items]);
    }
    if ($method === 'POST' && preg_match('~^/v1/notifications/([a-f0-9-]{36})/read$~D', $path, $match)) {
        $user = account($db);
        if (!$db->run('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE user_id=? AND id=?', nowMs(), $user['id'], $match[1])) unavailable();
        jsonResponse(['ok' => true]);
    }
}
