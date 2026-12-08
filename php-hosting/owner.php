<?php
declare(strict_types=1);

const ADMIN_USERS = 'SELECT u.id,u.name,u.email,u.created_at AS createdAt,u.mode,
    a.role,NULL AS phone,0 AS googleLinked,
    (SELECT COUNT(*) FROM members m WHERE m.user_id=u.id) AS groups
    FROM users u LEFT JOIN account_roles a ON a.user_id=u.id';

const ADMIN_GROUPS = 'SELECT w.id,w.name,w.kind,u.name AS owner,w.created_at AS createdAt,
    (SELECT COUNT(*) FROM members m WHERE m.workspace_id=w.id) AS members,
    (SELECT COUNT(*) FROM vehicles v WHERE v.workspace_id=w.id) AS vehicles,
    (SELECT COUNT(*) FROM devices d WHERE d.workspace_id=w.id AND d.revoked_at IS NULL) AS devices,
    (SELECT COUNT(*) FROM devices d WHERE d.workspace_id=w.id AND d.revoked_at IS NULL AND d.secret_hash IS NOT NULL AND d.seen_at>=?) AS online
    FROM workspaces w JOIN users u ON u.id=w.owner_id';

function castIntFields(array $row, array $fields): array
{
    foreach ($fields as $field) {
        if (array_key_exists($field, $row) && $row[$field] !== null) {
            $row[$field] = (int) $row[$field];
        }
    }
    return $row;
}

function adminPage(int $count): array
{
    $page = max(1, min(1_000_000, (int) ($_GET['page'] ?? 1)));
    $pages = max(1, (int) ceil($count / 20));
    $page = min($page, $pages);
    return [$page, $pages, ($page - 1) * 20];
}

function adminCounts(Store $db, int $days): array
{
    intField($days, 1, 30);
    if (!in_array($days, [7, 14, 30], true)) fail(400, 'invalid_days', 'Chọn khoảng 7, 14 hoặc 30 ngày.');
    $now = nowMs();
    $offset = 7 * 3_600_000;
    $start = intdiv($now + $offset, DAY_MS) * DAY_MS - $offset - ($days - 1) * DAY_MS;
    $cols = "COUNT(CASE WHEN type='study.phone_detected' THEN 1 END) AS phones,
        COUNT(CASE WHEN type='study.left' THEN 1 END) AS away,
        COUNT(CASE WHEN type='study.returned' THEN 1 END) AS returned,
        COUNT(CASE WHEN type IN ('study.permission_phone','study.permission_away') THEN 1 END) AS requests,
        COUNT(CASE WHEN type='study.permission_decided' AND json_extract(detail,'$.approved')=1 THEN 1 END) AS approved,
        COUNT(CASE WHEN type='study.permission_decided' AND json_extract(detail,'$.approved')=0 THEN 1 END) AS declined,
        COUNT(CASE WHEN type='driver.warning' AND json_extract(detail,'$.level')='early' THEN 1 END) AS early,
        COUNT(CASE WHEN type='driver.warning' AND json_extract(detail,'$.level')='high' THEN 1 END) AS high,
        COUNT(CASE WHEN type='driver.rest_started' THEN 1 END) AS rests,
        COUNT(CASE WHEN type='driver.rest_interrupted' THEN 1 END) AS interrupted,
        COUNT(CASE WHEN type='driver.continued_after_request' THEN 1 END) AS continued";
    $range = ' FROM events WHERE observed_at>=? AND observed_at<?';
    $current = $db->row('SELECT ' . $cols . $range, $start, $now + 1);
    $previous = $db->row('SELECT ' . $cols . $range, $start - $days * DAY_MS, $now + 1 - $days * DAY_MS);
    $rows = $db->all('SELECT CAST((observed_at-?)/86400000 AS INTEGER) AS idx,' . $cols . $range . ' GROUP BY idx', $start, $start, $now + 1);
    $indexed = array_column($rows, null, 'idx');
    $empty = array_fill_keys(array_keys($current), 0);
    $daily = [];
    for ($day = 0; $day < $days; $day++) {
        $count = $indexed[$day] ?? $empty;
        unset($count['idx']);
        $daily[] = ['date' => gmdate('Y-m-d', intdiv($start + $day * DAY_MS + $offset, 1000))] + $count;
    }
    return compact('days', 'current', 'previous', 'daily');
}

function ownerApi(Store $db, array $config, string $method, string $path, bool $mobile = false): never
{
    $credential = $mobile ? bearer('omn_') : ($_COOKIE['omnilife_owner'] ?? '');
    $prefix = $mobile ? 'omn_' : 'oma_';
    $hash = is_string($credential) && preg_match('/^' . $prefix . '[A-Za-z0-9_-]{43}$/D', $credential) ? digest($credential) : '';
    $now = nowMs();
    if ($path === '/admin/api/login' && $method === 'POST') {
        $db->limit('owner-login-ip', 9);
        $db->limit('owner-login-global', 45, 900, 'site');
        $body = requestBody();
        $name = is_string($body['username'] ?? null) ? strtolower(trim($body['username'])) : '';
        $password = passwordField($body['password'] ?? null);
        $expected = $config['owner']['username'] ?? 'admin';
        if (!password_verify($password, $config['owner']['hash']) || !hash_equals($expected, $name)) {
            fail(401, 'invalid_admin', 'Tên đăng nhập hoặc mật khẩu chưa đúng.');
        }
        $token = secret($prefix);
        $expires = $now + 8 * 3_600_000;
        $db->transaction(function () use ($db, $expected, $config, $token, $expires, $hash, $now): void {
            $previous = $db->row('SELECT password_hash FROM system_admins WHERE username=?', $expected);
            if ($previous && !hash_equals($previous['password_hash'], $config['owner']['hash'])) {
                $db->run('DELETE FROM system_admin_sessions WHERE username=?', $expected);
            }
            $db->run('INSERT INTO system_admins VALUES(?,?) ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash',
                $expected, $config['owner']['hash']);
            $db->run('DELETE FROM system_admin_sessions WHERE expires_at<=? OR token_hash=?', $now, $hash);
            $db->run('INSERT INTO system_admin_sessions VALUES(?,?,?)', digest($token), $expected, $expires);
        });
        if ($mobile) jsonResponse(['username' => $expected, 'token' => $token, 'expiresAt' => $expires]);
        httpsCookie('omnilife_owner', $token, intdiv($expires, 1000), '/admin');
        jsonResponse(['username' => $expected]);
    }
    $session = $db->row('SELECT s.username FROM system_admin_sessions s JOIN system_admins a ON a.username=s.username
        WHERE s.token_hash=? AND s.expires_at>? AND a.password_hash=? AND a.username=?',
        $hash, $now, $config['owner']['hash'], $config['owner']['username']);
    if (!$session) fail(401, 'admin_required', 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập.');
    if ($path === '/admin/api/logout' && $method === 'POST') {
        $db->run('DELETE FROM system_admin_sessions WHERE token_hash=?', $hash);
        if (!$mobile) httpsCookie('omnilife_owner', '', time() - 3600, '/admin');
        jsonResponse(['ok' => true]);
    }
    if ($path === '/admin/api/session' && $method === 'GET') jsonResponse($session);
    if ($path === '/admin/api/analytics' && $method === 'GET') jsonResponse(adminCounts($db, (int) ($_GET['days'] ?? 7)));
    if ($path === '/admin/api/accounts' && $method === 'GET') {
        $q = substr(trim((string) ($_GET['q'] ?? '')), 0, 150);
        $role = pick($_GET['role'] ?? '', ['', 'parent', 'manager', 'driver']);
        $group = pick($_GET['group'] ?? '', ['', 'ready', 'pending']);
        $where = " WHERE (?='' OR role=?) AND (instr(lower(name),lower(?))>0 OR instr(lower(email),lower(?))>0)";
        if ($group !== '') $where .= $group === 'ready' ? ' AND groups>0' : ' AND groups=0';
        $base = ' FROM (' . ADMIN_USERS . ')';
        $args = [$role, $role, $q, $q];
        $total = (int) $db->row('SELECT COUNT(*) AS n' . $base . $where, ...$args)['n'];
        [$page, $pages, $offset] = adminPage($total);
        $accounts = array_map(
            fn(array $r): array => castIntFields($r, ['createdAt', 'googleLinked', 'groups']),
            $db->all('SELECT *' . $base . $where . ' ORDER BY createdAt DESC,id DESC LIMIT 20 OFFSET ?', ...[...$args, $offset])
        );
        $summary = castIntFields($db->row('SELECT COUNT(*) AS total,COUNT(CASE WHEN groups>0 THEN 1 END) AS inGroup,
            COUNT(CASE WHEN createdAt>=? THEN 1 END) AS recent' . $base, $now - 7 * DAY_MS), ['total', 'inGroup', 'recent']);
        $summary['waiting'] = (int) $db->row('SELECT COUNT(*) AS n FROM driver_activations WHERE expires_at>?', $now)['n'];
        jsonResponse(compact('accounts', 'total', 'page', 'pages', 'summary') + ['pageSize' => 20]);
    }
    if ($path === '/admin/api/workspaces' && $method === 'GET') {
        $kind = pick($_GET['kind'] ?? '', ['', 'family', 'fleet']);
        $q = substr(trim((string) ($_GET['q'] ?? '')), 0, 150);
        $where = " WHERE (?='' OR w.kind=?) AND (instr(lower(w.name),lower(?))>0 OR instr(lower(u.name),lower(?))>0)";
        $bindings = [$kind, $kind, $q, $q];
        $total = (int) $db->row('SELECT COUNT(*) AS n FROM workspaces w JOIN users u ON u.id=w.owner_id' . $where, ...$bindings)['n'];
        [$page, $pages, $offset] = adminPage($total);
        $groups = array_map(
            fn(array $r): array => castIntFields($r, ['createdAt', 'members', 'vehicles', 'devices', 'online']),
            $db->all(ADMIN_GROUPS . $where . ' ORDER BY w.created_at DESC,w.id DESC LIMIT 20 OFFSET ?', ...[$now - 45_000, ...$bindings, $offset])
        );
        $summary = castIntFields($db->row("SELECT (SELECT COUNT(*) FROM workspaces WHERE kind='family') AS families,
            (SELECT COUNT(*) FROM workspaces WHERE kind='fleet') AS fleets,
            (SELECT COUNT(*) FROM vehicles) AS vehicles,
            (SELECT COUNT(*) FROM devices WHERE revoked_at IS NULL AND secret_hash IS NOT NULL AND seen_at>=?) AS online", $now - 45_000), ['families', 'fleets', 'vehicles', 'online']);
        jsonResponse(compact('groups', 'total', 'page', 'pages', 'summary'));
    }
    if (preg_match('~^/admin/api/workspaces/([a-f0-9-]{36})$~D', $path, $match) && $method === 'GET') {
        $groupId = $match[1];
        $group = $db->row(ADMIN_GROUPS . ' WHERE w.id=?', $now - 45_000, $groupId);
        if (!$group) unavailable();
        $group = castIntFields($group, ['createdAt', 'members', 'vehicles', 'devices', 'online']);
        $members = $db->all('SELECT u.name,m.role FROM members m JOIN users u ON u.id=m.user_id
            WHERE m.workspace_id=? ORDER BY m.role,u.name LIMIT 100', $groupId);
        $vehicles = $db->all('SELECT v.plate,v.name,u.name AS driver,
            EXISTS(SELECT 1 FROM trips t WHERE t.vehicle_id=v.id AND t.ended_at IS NULL) AS active
            FROM vehicles v LEFT JOIN users u ON u.id=v.driver_id WHERE v.workspace_id=? ORDER BY v.plate LIMIT 100', $groupId);
        $devices = $db->all("SELECT d.label,d.kind,d.seen_at AS lastSeenAt,v.plate,
            CASE WHEN d.secret_hash IS NULL THEN 'waiting' WHEN d.seen_at>=? THEN 'online' ELSE 'offline' END AS status
            FROM devices d LEFT JOIN vehicles v ON v.id=d.vehicle_id WHERE d.workspace_id=? AND d.revoked_at IS NULL
            ORDER BY d.label LIMIT 100", $now - 45_000, $groupId);
        $truncated = $group['members'] > count($members) || $group['vehicles'] > count($vehicles) || $group['devices'] > count($devices);
        jsonResponse(compact('group', 'members', 'vehicles', 'devices', 'truncated'));
    }
    if (preg_match('~^/admin/api/accounts/([a-f0-9-]{36})(/revoke-sessions)?$~D', $path, $match)) {
        $uid = $match[1];
        $user = $db->row('SELECT * FROM (' . ADMIN_USERS . ') WHERE id=?', $uid);
        if (!$user) unavailable();
        $user = castIntFields($user, ['createdAt', 'googleLinked', 'groups']);
        if (($match[2] ?? '') === '/revoke-sessions' && $method === 'POST') {
            $revoked = $db->transaction(function () use ($db, $uid): int {
                $db->run('DELETE FROM push_tokens WHERE user_id=?', $uid);
                return $db->run('DELETE FROM sessions WHERE user_id=?', $uid);
            });
            jsonResponse(['revoked' => $revoked]);
        }
        if (!isset($match[2]) && $method === 'GET') {
            $groups = $db->all('SELECT w.name,w.kind,m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id
                WHERE m.user_id=? ORDER BY w.name', $uid);
            jsonResponse(compact('user', 'groups'));
        }
    }
    unavailable();
}
