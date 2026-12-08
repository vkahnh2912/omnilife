<?php
declare(strict_types=1);

const FAMILY_EVENTS = ['study.phone_detected','study.permission_phone','study.permission_away','study.left','study.returned',
    'study.camera_lost','study.camera_restored','study.permission_recorded_phone','study.permission_recorded_away'];
const DRIVER_EVENTS = ['driver.warning','driver.camera_lost','driver.camera_restored'];
const PERMISSION_EVENTS = ['study.permission_phone','study.permission_away'];
const EVENT_ROWS = 'SELECT e.*,p.event_id AS photo_id,d.approved,d.decided_at,d.parent_id FROM events e
    LEFT JOIN event_photos p ON p.event_id=e.id AND p.expires_at>? LEFT JOIN study_decisions d ON d.event_id=e.id';

function addEvent(Store $db, string $groupId, string $type, array $detail, int $seen, ?array $device = null,
    ?array $trip = null, ?string $actor = null, ?string $client = null, ?array $photo = null): string
{
    $eventId = id();
    $now = nowMs();
    $db->run('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', $eventId, $groupId, $device['id'] ?? null, $client,
        $trip['id'] ?? null, $trip['vehicle_id'] ?? $device['vehicle_id'] ?? null, $trip['driver_id'] ?? null, $actor,
        $type, json_encode((object) $detail, JSON_THROW_ON_ERROR), $seen, $now);
    if ($photo) $db->run('INSERT INTO event_photos VALUES(?,?,?,?)', $eventId, $photo['mime'], $photo['bytes'], $now + 7 * DAY_MS);
    $role = str_starts_with($type, 'driver.') || ($device && $device['vehicle_id']) ? 'manager' : 'parent';
    $recipients = array_column($db->all('SELECT user_id FROM members WHERE workspace_id=? AND role=?', $groupId, $role), 'user_id');
    if (isset($trip['driver_id'])) $recipients[] = $trip['driver_id'];
    foreach (array_unique($recipients) as $userId) {
        $db->run('INSERT INTO notifications(id,user_id,event_id,created_at) VALUES(?,?,?,?)', id(), $userId, $eventId, $now);
    }
    return $eventId;
}

function eventView(array $row): array
{
    $permission = null;
    if (in_array($row['type'], PERMISSION_EVENTS, true)) {
        $permission = $row['approved'] === null ? ['status' => 'pending'] : [
            'status' => $row['approved'] ? 'approved' : 'denied', 'decidedAt' => $row['decided_at'], 'parentId' => $row['parent_id'],
        ];
    }
    return [
        'id' => $row['id'], 'workspaceId' => $row['workspace_id'], 'type' => $row['type'], 'detail' => json_decode($row['detail']),
        'tripId' => $row['trip_id'], 'vehicleId' => $row['vehicle_id'], 'driverId' => $row['driver_id'],
        'actorId' => $row['actor_id'], 'deviceId' => $row['device_id'], 'observedAt' => $row['observed_at'],
        'createdAt' => $row['created_at'], 'permission' => $permission,
        'photoPath' => $row['photo_id'] ? '/v1/workspaces/' . $row['workspace_id'] . '/events/' . $row['id'] . '/photo' : null,
    ];
}

function groupEvent(Store $db, array $group, array $user, string $eventId): array
{
    $event = $db->row(EVENT_ROWS . ' WHERE e.workspace_id=? AND e.id=?', nowMs(), $group['id'], $eventId);
    if (!$event || ($group['role'] === 'driver' && $event['driver_id'] !== $user['id'])) unavailable();
    return $event;
}

function chatMessages(Store $db, string $groupId): array
{
    return array_reverse($db->all('SELECT f.id,f.body,f.at,u.name AS senderName,d.label AS deviceName FROM family_messages f
        LEFT JOIN users u ON u.id=f.sender_id LEFT JOIN devices d ON d.id=f.device_id
        WHERE f.workspace_id=? ORDER BY f.at DESC,f.rowid DESC LIMIT 80', $groupId));
}

function groupApi(Store $db, string $private, array $group, array $user, string $method, string $path, string $origin): void
{
    $groupId = $group['id'];
    if ($path === '/members' && $method === 'GET' && $group['role'] !== 'driver') {
        jsonResponse(['members' => $db->all('SELECT u.id,u.name,m.role FROM members m JOIN users u ON u.id=m.user_id
            WHERE m.workspace_id=? ORDER BY u.name', $groupId)]);
    }
    if ($path === '/invitations' && $method === 'POST' && $group['role'] !== 'driver') {
        $role = pick(requestBody()['role'] ?? null, $group['kind'] === 'family' ? ['parent'] : ['manager','driver']);
        $code = secret('omi_', 20);
        $expiresAt = nowMs() + DAY_MS;
        $db->limit('invite-create', 35, 3600, $user['id']);
        $db->run('INSERT INTO invitations VALUES(?,?,?,?)', digest($code), $groupId, $role, $expiresAt);
        jsonResponse(compact('role','code','expiresAt'), 201);
    }
    if (preg_match('~^/members/([a-f0-9-]{36})$~D', $path, $match) && $method === 'DELETE') {
        managerOnly($group);
        $target = $match[1];
        $db->transaction(function () use ($db, $target, $groupId): void {
            if ($db->row('SELECT 1 FROM trips WHERE workspace_id=? AND driver_id=? AND ended_at IS NULL', $groupId, $target)) {
                fail(409, 'active_trip', 'Kết thúc chuyến trước khi gỡ tài xế.');
            }
            $removed = $db->run("DELETE FROM members WHERE workspace_id=? AND user_id=? AND role='driver'", $groupId, $target);
            if (!$removed) unavailable();
            $db->run('UPDATE vehicles SET driver_id=NULL WHERE workspace_id=? AND driver_id=?', $groupId, $target);
        });
        jsonResponse(['ok' => true]);
    }
    if ($path === '/camera-guide' && $method === 'GET') {
        $guide = json_decode(file_get_contents($private . '/camera-guides.json'), true, flags: JSON_THROW_ON_ERROR)[$group['role']];
        foreach ($guide['steps'] as &$step) {
            if (isset($step['command'])) $step['command'] = str_replace('http://127.0.0.1:8787', $origin, $step['command']);
        }
        jsonResponse($guide);
    }
    if ($path === '/chat' && $group['role'] === 'parent') {
        if ($method === 'GET') jsonResponse(['messages' => chatMessages($db, $groupId)]);
        if ($method === 'POST') {
            $db->limit('chat', 75, 300, $user['id']);
            $item = ['id' => id(), 'body' => textField(requestBody()['body'] ?? null, 1, 2_000), 'at' => nowMs(), 'senderName' => $user['name']];
            $db->run('INSERT INTO family_messages VALUES(?,?,?,NULL,?,?)', $item['id'], $groupId, $user['id'], $item['body'], $item['at']);
            jsonResponse($item, 201);
        }
    }
    if ($path === '/events' && $method === 'GET') {
        $query = EVENT_ROWS . ' WHERE e.workspace_id=?';
        $args = [nowMs(), $groupId];
        if ($group['role'] === 'driver') {
            $query .= ' AND e.driver_id=?';
            $args[] = $user['id'];
        }
        jsonResponse(['events' => array_map('eventView', $db->all($query . ' ORDER BY e.created_at DESC,e.rowid DESC LIMIT 100', ...$args))]);
    }
    if (!preg_match('~^/events/([a-f0-9-]{36})(/photo|/decision)?$~D', $path, $match)) return;
    $event = groupEvent($db, $group, $user, $match[1]);
    $action = $match[2] ?? '';
    if ($method === 'GET' && $action === '') jsonResponse(eventView($event));
    if ($method === 'GET' && $action === '/photo') {
        $image = $db->row('SELECT mime,bytes FROM event_photos WHERE event_id=? AND expires_at>?', $event['id'], nowMs());
        if (!$image) unavailable();
        imageResponse($image['mime'], $image['bytes']);
    }
    if ($method === 'POST' && $action === '/decision' && $group['role'] === 'parent') {
        $approved = requestBody()['approved'] ?? null;
        if (!is_bool($approved) || !in_array($event['type'], PERMISSION_EVENTS, true)) fail(400, 'invalid_decision', 'Yêu cầu chưa hợp lệ.');
        $db->transaction(function () use ($db, $approved, $event, $groupId, $user): void {
            if (!$db->run('INSERT OR IGNORE INTO study_decisions VALUES(?,?,?,?)', $event['id'], $user['id'], $approved, nowMs())) {
                fail(409, 'already_decided', 'Yêu cầu đã được xử lý.');
            }
            addEvent($db, $groupId, 'study.permission_decided', ['eventId' => $event['id'], 'approved' => $approved], nowMs(), actor: $user['id']);
        });
        jsonResponse(eventView(groupEvent($db, $group, $user, $event['id'])));
    }
}

function deviceAccount(Store $db): array
{
    $bearer = bearer('omd_');
    $device = $bearer === '' ? null : $db->row('SELECT * FROM devices WHERE secret_hash=? AND revoked_at IS NULL', digest($bearer));
    if (!$device) fail(401, 'invalid_device', 'Thiết bị chưa ghép hoặc đã bị thu hồi.');
    return $device;
}

function isGrantedDevice(Store $db, array $device, array $group, array $user): bool
{
    return $group['role'] !== 'driver' || (bool) $db->row('SELECT 1 FROM vehicles WHERE id=? AND workspace_id=? AND driver_id=?',
        $device['vehicle_id'], $group['id'], $user['id']);
}

function cameraApi(Store $db, array $group, array $user, string $method, string $path): void
{
    $groupId = $group['id'];
    $now = nowMs();
    if ($path === '/devices' && $method === 'GET') {
        $published = [];
        foreach ($db->all('SELECT * FROM devices WHERE workspace_id=? AND revoked_at IS NULL ORDER BY label', $groupId) as $device) {
            if (!isGrantedDevice($db, $device, $group, $user)) continue;
            $filter = $group['role'] === 'driver' ? ' AND e.driver_id=?' : '';
            $args = $group['role'] === 'driver' ? [$user['id']] : [];
            $frame = $db->row("SELECT MAX(e.observed_at) AS last FROM events e JOIN event_photos p ON p.event_id=e.id
                WHERE e.device_id=? AND e.type='device.camera_check' AND p.expires_at>?" . $filter, $device['id'], $now, ...$args);
            $published[] = ['id' => $device['id'], 'label' => $device['label'], 'kind' => $device['kind'], 'vehicleId' => $device['vehicle_id'],
                'paired' => (bool) $device['secret_hash'], 'pairingExpiresAt' => $device['pairing_until'], 'lastSeenAt' => $device['seen_at'],
                'lastFrameAt' => $frame['last'], 'online' => $device['seen_at'] !== null && $now - $device['seen_at'] <= 45_000];
        }
        jsonResponse(['devices' => $published]);
    }
    if (in_array($path, ['/devices', '/devices/claim'], true) && $method === 'POST') {
        $db->limit('device-add', 50, 900, $user['id']);
        $body = requestBody();
        $label = textField($body['label'] ?? null, 2, 160);
        $kind = pick($body['kind'] ?? null, $group['kind'] === 'family' ? ['family_camera']
            : ($group['role'] === 'driver' ? ['driver_camera'] : ['driver_camera','driver_gps','driver_unit']));
        $vehicle = $group['kind'] === 'fleet' ? fleetVehicle($db, $group, $user, textField($body['vehicleId'] ?? null, 36, 36)) : null;
        $vehicleId = $vehicle['id'] ?? null;
        $deviceId = id();
        if ($path === '/devices/claim') {
            $code = digest(textField($body['code'] ?? null, 20, 90));
            $db->transaction(function () use ($db, $code, $now, $deviceId, $groupId, $vehicleId, $label, $kind): void {
                $offer = $db->row('SELECT * FROM camera_offers WHERE claim_hash=? AND expires_at>? AND device_id IS NULL', $code, $now);
                if (!$offer) fail(404, 'offer_expired', 'Mã QR hết hạn hoặc đã dùng.');
                $db->run('INSERT INTO devices(id,workspace_id,vehicle_id,label,kind,secret_hash) VALUES(?,?,?,?,?,?)',
                    $deviceId, $groupId, $vehicleId, $label, $kind, $offer['device_hash']);
                $db->run('UPDATE camera_offers SET device_id=? WHERE claim_hash=?', $deviceId, $code);
            });
            jsonResponse(['id' => $deviceId, 'label' => $label, 'kind' => $kind, 'vehicleId' => $vehicleId], 201);
        }
        $code = secret('omp_', 20);
        $expiresAt = $now + 600_000;
        $deviceId = $db->transaction(function () use ($db, $groupId, $vehicleId, $kind, $label, $deviceId, $code, $expiresAt): string {
            $pending = $db->row('SELECT id FROM devices WHERE workspace_id=? AND vehicle_id IS ? AND kind=? AND label=?
                AND revoked_at IS NULL AND secret_hash IS NULL ORDER BY rowid DESC LIMIT 1', $groupId, $vehicleId, $kind, $label);
            if ($pending) {
                $db->run('UPDATE devices SET pairing_hash=?,pairing_until=? WHERE id=?', digest($code), $expiresAt, $pending['id']);
                return $pending['id'];
            }
            $db->run('INSERT INTO devices(id,workspace_id,vehicle_id,label,kind,pairing_hash,pairing_until) VALUES(?,?,?,?,?,?,?)',
                $deviceId, $groupId, $vehicleId, $label, $kind, digest($code), $expiresAt);
            return $deviceId;
        });
        jsonResponse(['id' => $deviceId, 'label' => $label, 'kind' => $kind, 'vehicleId' => $vehicleId, 'code' => $code, 'expiresAt' => $expiresAt], 201);
    }
    if (!preg_match('~^/devices/([a-f0-9-]{36})(/live|/frame)?$~D', $path, $match)) return;
    $device = $db->row('SELECT * FROM devices WHERE id=? AND workspace_id=? AND revoked_at IS NULL', $match[1], $groupId);
    if (!$device || !isGrantedDevice($db, $device, $group, $user)) unavailable();
    $action = $match[2] ?? '';
    if ($method === 'DELETE' && $action === '') {
        $db->transaction(function () use ($db, $device, $now): void {
            $db->run('UPDATE devices SET revoked_at=?,secret_hash=NULL,pairing_hash=NULL,pairing_until=NULL WHERE id=?', $now, $device['id']);
            $db->run('DELETE FROM php_live_frames WHERE device_id=?', $device['id']);
        });
        jsonResponse(['ok' => true]);
    }
    if ($method === 'GET' && $action === '/live' && $device['secret_hash'] && $device['kind'] !== 'driver_gps') {
        $db->run('INSERT INTO php_live_frames(device_id,demand_until) VALUES(?,?)
            ON CONFLICT(device_id) DO UPDATE SET demand_until=excluded.demand_until', $device['id'], $now + 10_000);
        $row = $db->row('SELECT mime,bytes FROM php_live_frames WHERE device_id=? AND at>=?', $device['id'], $now - 6500);
        if (!$row) {
            http_response_code(204);
            exit;
        }
        imageResponse($row['mime'], $row['bytes']);
    }
    if ($method === 'GET' && $action === '/frame') {
        $query = "SELECT p.mime,p.bytes FROM event_photos p JOIN events e ON e.id=p.event_id WHERE e.device_id=?
            AND e.type='device.camera_check' AND p.expires_at>?";
        $args = [$device['id'], $now];
        if ($group['role'] === 'driver') {
            $query .= ' AND e.driver_id=?';
            $args[] = $user['id'];
        }
        $row = $db->row($query . ' ORDER BY e.created_at DESC LIMIT 1', ...$args);
        if (!$row) unavailable();
        imageResponse($row['mime'], $row['bytes']);
    }
}
