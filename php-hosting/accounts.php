<?php
declare(strict_types=1);

function userView(Store $db, array $user): array
{
    return [
        'id' => $user['id'],
        'name' => $user['name'],
        'email' => $user['email'],
        'mode' => $user['mode'],
        'role' => $db->row('SELECT role FROM account_roles WHERE user_id=?', $user['id'])['role'] ?? null,
        'phone' => null,
        'googleLinked' => false,
    ];
}

function userGroups(Store $db, string $userId): array
{
    return $db->all('SELECT w.id,w.name,w.kind,m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id
        WHERE m.user_id=? ORDER BY w.created_at,w.id', $userId);
}

function signedIn(Store $db, array $user): array
{
    $token = secret('omu_');
    $expires = nowMs() + 30 * DAY_MS;
    $db->run('INSERT INTO sessions VALUES(?,?,?)', digest($token), $user['id'], $expires);
    httpsCookie('omnilife_web', $token, intdiv($expires, 1000), '/');
    return ['token' => $token, 'expiresAt' => $expires, 'user' => userView($db, $user), 'workspaces' => userGroups($db, $user['id'])];
}

function account(Store $db, bool $cookie = false): array
{
    $token = $cookie ? (string) ($_COOKIE['omnilife_web'] ?? '') : bearer('omu_');
    if (!preg_match('/^omu_[A-Za-z0-9_-]{43}$/D', $token)) fail(401, 'unauthorized', 'Vui lòng đăng nhập OmniLife.');
    $hash = digest($token);
    $user = $db->row('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?', $hash, nowMs());
    if (!$user) fail(401, 'unauthorized', 'Phiên đăng nhập đã hết hạn.');
    $user['session_hash'] = $hash;
    return $user;
}

function groupAccess(Store $db, array $user, string $groupId, array $allowed = ['parent', 'manager', 'driver']): array
{
    $group = $db->row('SELECT w.*,m.role FROM workspaces w JOIN members m ON m.workspace_id=w.id
        WHERE w.id=? AND m.user_id=?', $groupId, $user['id']);
    if (!$group || !in_array($group['role'], $allowed, true)) fail(403, 'forbidden', 'Bạn chưa có quyền trong nhóm này.');
    return $group;
}

function makeUser(Store $db, string $name, string $email, string $hash, string $role): array
{
    if ($db->row('SELECT 1 FROM users WHERE email=?', $email)) fail(409, 'account_exists', 'Email này đã được đăng ký.');
    $user = ['id' => id(), 'name' => $name, 'email' => $email, 'mode' => $role === 'parent' ? 'family' : 'driver'];
    $db->run('INSERT INTO users VALUES(?,?,?,?,?,?)', $user['id'], $email, $name, $hash, $user['mode'], nowMs());
    $db->run('INSERT INTO account_roles VALUES(?,?)', $user['id'], $role);
    return $user;
}

function accountsApi(Store $db, string $method, string $path): void
{
    if ($method === 'GET' && $path === '/v1/auth/config') {
        jsonResponse(['googleClientId' => null, 'phone' => false, 'emailReset' => false]);
    }
    if ($method === 'POST' && in_array($path, ['/v1/auth/register', '/v1/auth/login', '/v1/auth/activate-driver'], true)) {
        $db->limit('login-ip', 25);
        $body = requestBody();
        $email = mailAddress($body['email'] ?? null);
        $db->limit('login-email', 12, 900, $email);
        $password = passwordField($body['password'] ?? null, $path !== '/v1/auth/login');
        if ($path === '/v1/auth/login') {
            $user = $db->row('SELECT * FROM users WHERE email=?', $email);
            $dummy = '$2y$10$3euKCO/o8boTXdl9YqXj/.nxpVv4QqrA2uWVOGTUModrYiUhWhFTu';
            $verified = password_verify($password, $user['password'] ?? $dummy);
            if (!$user || !$verified) fail(401, 'invalid_credentials', 'Email hoặc mật khẩu chưa đúng.');
            jsonResponse(signedIn($db, $user));
        }
        $hash = password_hash($password, PASSWORD_DEFAULT);
        if ($path === '/v1/auth/register') {
            $name = textField($body['name'] ?? null, 2, 160);
            $role = pick($body['role'] ?? (($body['mode'] ?? '') === 'family' ? 'parent' : 'manager'), ['parent', 'manager']);
            $user = $db->transaction(function () use ($db, $name, $email, $hash, $role): array {
                if ($db->row('SELECT 1 FROM driver_activations WHERE email=? AND expires_at>?', $email, nowMs())) {
                    fail(409, 'activation_required', 'Tài khoản tài xế cần mã do chủ đội xe cấp.');
                }
                return makeUser($db, $name, $email, $hash, $role);
            });
            jsonResponse(signedIn($db, $user), 201);
        }
        $code = textField($body['code'] ?? null, 20, 80);
        $user = $db->transaction(function () use ($db, $email, $code, $hash): array {
            $invite = $db->row('SELECT * FROM driver_activations WHERE token_hash=? AND email=? AND expires_at>?', digest($code), $email, nowMs());
            if (!$invite) fail(404, 'invalid_activation', 'Mã kích hoạt hoặc email không hợp lệ.');
            $user = makeUser($db, $invite['name'], $email, $hash, 'driver');
            $db->run("INSERT INTO members VALUES(?,?,'driver')", $invite['workspace_id'], $user['id']);
            if ($invite['vehicle_id'] !== null) {
                $changed = $db->run('UPDATE vehicles SET driver_id=? WHERE id=? AND workspace_id=? AND driver_id IS NULL',
                    $user['id'], $invite['vehicle_id'], $invite['workspace_id']);
                if ($changed !== 1) fail(409, 'vehicle_taken', 'Xe đã được phân công. Hãy liên hệ chủ đội.');
            }
            $db->run('DELETE FROM driver_activations WHERE token_hash=?', $invite['token_hash']);
            return $user;
        });
        $assigned = $db->row('SELECT id,plate FROM vehicles WHERE driver_id=? ORDER BY rowid LIMIT 1', $user['id']);
        jsonResponse(signedIn($db, $user) + ['assignedVehicle' => $assigned], 201);
    }
    if ($path === '/v1/me' && $method === 'GET') {
        $user = account($db);
        jsonResponse(['user' => userView($db, $user), 'workspaces' => userGroups($db, $user['id'])]);
    }
    if ($path === '/v1/auth/logout' && $method === 'POST') {
        $user = account($db);
        $db->run('DELETE FROM sessions WHERE token_hash=?', $user['session_hash']);
        httpsCookie('omnilife_web', '', time() - 3600, '/');
        jsonResponse(['ok' => true]);
    }
    if ($path === '/v1/workspaces' && $method === 'POST') {
        $user = account($db);
        $body = requestBody();
        $kind = pick($body['kind'] ?? null, ['family', 'fleet']);
        $role = $kind === 'family' ? 'parent' : 'manager';
        if (userView($db, $user)['role'] !== $role) fail(403, 'role_mismatch', 'Vai trò chưa có quyền tạo nhóm này.');
        $db->limit('group-create', 12, 3600, $user['id']);
        $name = textField($body['name'] ?? null, 2, 160);
        $groupId = id();
        $db->transaction(function () use ($db, $user, $kind, $name, $role, $groupId): void {
            $db->run('INSERT INTO workspaces VALUES(?,?,?,?,?)', $groupId, $user['id'], $kind, $name, nowMs());
            $db->run('INSERT INTO members VALUES(?,?,?)', $groupId, $user['id'], $role);
        });
        jsonResponse(['id' => $groupId, 'kind' => $kind, 'name' => $name, 'role' => $role], 201);
    }
    if ($path === '/v1/invitations/accept' && $method === 'POST') {
        $user = account($db);
        $code = digest(textField(requestBody()['code'] ?? null, 20, 80));
        $db->limit('accept-invite', 20, 300, $user['id']);
        $group = $db->transaction(function () use ($db, $user, $code): array {
            $row = $db->row('SELECT i.*,w.name,w.kind FROM invitations i JOIN workspaces w ON w.id=i.workspace_id
                WHERE i.token_hash=? AND i.expires_at>?', $code, nowMs());
            if (!$row) fail(404, 'invalid_invitation', 'Mã mời đã hết hạn hoặc đã được dùng.');
            if (userView($db, $user)['role'] !== $row['role']) fail(403, 'role_mismatch', 'Mã mời thuộc vai trò khác.');
            if ($db->row('SELECT 1 FROM members WHERE user_id=? AND workspace_id=?', $user['id'], $row['workspace_id'])) {
                fail(409, 'already_member', 'Tài khoản đã có trong nhóm.');
            }
            $db->run('INSERT INTO members VALUES(?,?,?)', $row['workspace_id'], $user['id'], $row['role']);
            $db->run('DELETE FROM invitations WHERE token_hash=?', $code);
            return ['id' => $row['workspace_id'], 'name' => $row['name'], 'kind' => $row['kind'], 'role' => $row['role']];
        });
        jsonResponse($group);
    }
    if (in_array($path, ['/v1/terms', '/v1/terms/accept'], true)) {
        $user = account($db);
        if ($path === '/v1/terms' && $method === 'GET') {
            jsonResponse(['version' => 1, 'sections' => [
                ['title' => 'Camera và người được theo dõi', 'body' => 'Thông báo trước cho người trong vùng ghi hình và giới hạn phạm vi camera.'],
                ['title' => 'Ảnh và vị trí', 'body' => 'Chỉ thành viên được cấp quyền mới mở ảnh sự kiện. Chia sẻ vị trí trong chuyến khi tài xế bật định vị.'],
                ['title' => 'Cảnh báo và xử lý', 'body' => 'Xem lại sự kiện trước khi kết luận. Tài xế dừng hẳn ở nơi an toàn rồi mới xác nhận.'],
            ], 'accepted' => $db->all('SELECT role,accepted_at AS acceptedAt FROM terms_acceptance WHERE user_id=? AND version=1', $user['id'])]);
        }
        if ($path === '/v1/terms/accept' && $method === 'POST') {
            $body = requestBody();
            $role = pick($body['role'] ?? null, ['parent', 'manager', 'driver']);
            intField($body['version'] ?? null, 1, 1);
            if (!$db->row('SELECT 1 FROM members WHERE user_id=? AND role=?', $user['id'], $role)) {
                fail(403, 'forbidden', 'Bạn chưa có quyền trong vai trò này.');
            }
            $db->run('INSERT OR IGNORE INTO terms_acceptance VALUES(?,?,1,?)', $user['id'], $role, nowMs());
            jsonResponse(['ok' => true, 'version' => 1]);
        }
    }
}
