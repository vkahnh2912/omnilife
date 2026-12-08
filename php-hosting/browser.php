<?php
declare(strict_types=1);

function browserAccount(Store $db): ?array
{
    try {
        return account($db, true);
    } catch (WebError $error) {
        if ($error->status !== 401) throw $error;
        return null;
    }
}

function encryptedSetting(Store $db, array $config, string $userId, string $name): ?array
{
    $stored = $db->row('SELECT value FROM php_settings WHERE user_id=? AND name=?', $userId, $name);
    if (!$stored) return null;
    $value = $stored['value'];
    $key = hex2bin($config['setting_key']);
    if (str_starts_with($value, 'gcm:')) {
        if (!function_exists('openssl_decrypt')) fail(503, 'encryption_unavailable', 'Máy chủ chưa hỗ trợ giải mã cấu hình.');
        $blob = base64_decode(substr($value, 4), true);
        if ($blob === false || strlen($blob) <= 28) return null;
        $clear = openssl_decrypt(substr($blob, 28), 'aes-256-gcm', $key, OPENSSL_RAW_DATA,
            substr($blob, 0, 12), substr($blob, 12, 16), $userId . ':' . $name);
    } else {
        if (!function_exists('sodium_crypto_secretbox_open')) fail(503, 'encryption_unavailable', 'Máy chủ chưa hỗ trợ giải mã cấu hình cũ.');
        $blob = base64_decode($value, true);
        if ($blob === false || strlen($blob) <= 24) return null;
        $clear = sodium_crypto_secretbox_open(substr($blob, 24), substr($blob, 0, 24), $key);
    }
    return $clear === false ? null : json_decode($clear, true);
}

function saveSetting(Store $db, array $config, string $userId, string $name, array $value): void
{
    $key = hex2bin($config['setting_key']);
    $json = json_encode($value, JSON_THROW_ON_ERROR);
    if (function_exists('openssl_encrypt') && function_exists('openssl_decrypt')) {
        $nonce = random_bytes(12);
        $tag = '';
        $encrypted = openssl_encrypt($json, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $nonce, $tag, $userId . ':' . $name, 16);
        if ($encrypted === false) fail(503, 'encryption_unavailable', 'Không thể mã hóa cấu hình.');
        $stored = 'gcm:' . base64_encode($nonce . $tag . $encrypted);
    } elseif (function_exists('sodium_crypto_secretbox') && function_exists('sodium_crypto_secretbox_open')) {
        $nonce = random_bytes(24);
        $stored = base64_encode($nonce . sodium_crypto_secretbox($json, $nonce, $key));
    } else {
        fail(503, 'encryption_unavailable', 'Máy chủ chưa bật mã hóa cấu hình.');
    }
    $db->run('INSERT INTO php_settings VALUES(?,?,?) ON CONFLICT(user_id,name) DO UPDATE SET value=excluded.value',
        $userId, $name, $stored);
}

function telegramRequest(string $token, string $method, array $args): array
{
    $curl = curl_init('https://api.telegram.org/bot' . $token . '/' . $method);
    curl_setopt_array($curl, [
        CURLOPT_POST => true, CURLOPT_POSTFIELDS => $args ?: '',
        CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_TIMEOUT => 9,
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
    ]);
    $response = curl_exec($curl);
    $status = curl_getinfo($curl, CURLINFO_HTTP_CODE);
    curl_close($curl);
    $decoded = is_string($response) ? json_decode($response, true) : null;
    return is_array($decoded) ? ['status' => $status] + $decoded : ['ok' => false, 'status' => $status];
}

function telegramSendPhoto(string $token, string $chatId, string $caption, array $image): array
{
    $ext = $image['mime'] === 'image/jpeg' ? 'jpg' : substr($image['mime'], 6);
    $boundary = '----OmniLifeTG' . bin2hex(random_bytes(12));
    $body = "--{$boundary}\r\n"
        . "Content-Disposition: form-data; name=\"chat_id\"\r\n\r\n{$chatId}\r\n"
        . "--{$boundary}\r\n"
        . "Content-Disposition: form-data; name=\"caption\"\r\n\r\n{$caption}\r\n"
        . "--{$boundary}\r\n"
        . "Content-Disposition: form-data; name=\"photo\"; filename=\"omnilife.{$ext}\"\r\n"
        . "Content-Type: {$image['mime']}\r\n\r\n"
        . $image['bytes'] . "\r\n"
        . "--{$boundary}--\r\n";
    $curl = curl_init('https://api.telegram.org/bot' . $token . '/sendPhoto');
    curl_setopt_array($curl, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $body,
        CURLOPT_HTTPHEADER => ['Content-Type: multipart/form-data; boundary=' . $boundary],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 6,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
    ]);
    $response = curl_exec($curl);
    $status = curl_getinfo($curl, CURLINFO_HTTP_CODE);
    curl_close($curl);
    $decoded = is_string($response) ? json_decode($response, true) : null;
    return is_array($decoded) ? ['status' => $status] + $decoded : ['ok' => false, 'status' => $status];
}

function driverRest(Store $db, string $method): never
{
    $token = $_COOKIE['omnilife_rest'] ?? '';
    $known = is_string($token) && preg_match('/^omr_[a-zA-Z0-9_-]{43}$/D', $token);
    $key = $known ? digest($token) : '';
    if ($method === 'GET') {
        $found = $key ? $db->row('SELECT value FROM php_rests WHERE token_hash=? AND expires_at>?', $key, nowMs()) : null;
        jsonResponse(['ok' => true, 'rest' => $found ? json_decode($found['value'], true) : null]);
    }
    $body = requestBody();
    $action = pick($body['action'] ?? null, ['save', 'finish', 'clear']);
    $restId = textField($body['id'] ?? null, 32, 32);
    if (!preg_match('/^[a-f0-9]{32}$/D', $restId)) fail(400, 'invalid_rest', 'Mã phiên nghỉ chưa hợp lệ.');
    if (!$known) {
        if ($action !== 'save') jsonResponse(['ok' => false, 'rest' => null], 409);
        $db->limit('new-rest-session', 20, 600);
        $token = secret('omr_');
        $key = digest($token);
        httpsCookie('omnilife_rest', $token, time() + 7 * 86400, '/api/driver/rest');
    }
    $now = nowMs();
    $result = $db->transaction(function () use ($db, $body, $action, $restId, $key, $now): array {
        $row = $db->row('SELECT value FROM php_rests WHERE token_hash=? AND expires_at>?', $key, $now);
        $current = $row ? json_decode($row['value'], true) : null;
        if ($action === 'save') {
            if (isset($current['id']) && $current['id'] === $restId) return ['ok' => true, 'rest' => $current];
            if (($current['id'] ?? null) !== ($body['previousId'] ?? null)) return ['ok' => false, 'rest' => $current];
            $minutes = intField($body['minutes'] ?? null, 1, 120);
            $until = intField($body['until'] ?? null, $now - 10_000, $now + $minutes * 60_000 + 10_000);
            $next = ['id' => $restId, 'minutes' => $minutes, 'until' => $until, 'finished' => false];
        } else {
            if (($current['id'] ?? null) !== $restId) return ['ok' => false, 'rest' => $current];
            if ($action === 'clear') {
                $db->run('DELETE FROM php_rests WHERE token_hash=?', $key);
                return ['ok' => true, 'rest' => null];
            }
            $next = $current;
            $next['finished'] = true;
        }
        $db->run('INSERT INTO php_rests VALUES(?,?,?) ON CONFLICT(token_hash) DO UPDATE SET value=excluded.value,expires_at=excluded.expires_at',
            $key, json_encode($next, JSON_THROW_ON_ERROR), $now + 7 * DAY_MS);
        return ['ok' => true, 'rest' => $next];
    });
    jsonResponse($result, $result['ok'] ? 200 : 409);
}

function relayGroup(Store $db, ?array $user, string $lane): ?array
{
    if (!$user) return null;
    if ($lane === 'driver') {
        $trip = $db->row('SELECT t.* FROM trips t JOIN members m ON m.workspace_id=t.workspace_id AND m.user_id=t.driver_id
            WHERE t.driver_id=? AND t.ended_at IS NULL AND m.role=?', $user['id'], 'driver');
        return $trip ? ['id' => $trip['workspace_id'], 'trip' => $trip] : null;
    }
    $groups = $db->all("SELECT workspace_id AS id FROM members WHERE user_id=? AND role='parent' LIMIT 2", $user['id']);
    return count($groups) === 1 ? $groups[0] : null;
}

function relayBrowser(Store $db, ?array $user, string $lane, string $method, bool $status): never
{
    $group = relayGroup($db, $user, $lane);
    if ($status && $method === 'GET') jsonResponse(['configured' => $group !== null]);
    if (!$group || $method !== 'POST') jsonResponse(['accepted' => false], 404);
    $body = requestBody();
    $types = $lane === 'study' ? [
        'phone' => 'study.phone_detected','away' => 'study.left','permission_left' => 'study.left',
        'permission_return' => 'study.returned','permission_phone' => 'study.permission_recorded_phone',
        'permission_away' => 'study.permission_recorded_away',
    ] : ['warning' => 'driver.warning','camera_lost' => 'driver.camera_lost','camera_restored' => 'driver.camera_restored'];
    $kind = pick($body['type'] ?? null, array_keys($types));
    $client = textField($body['id'] ?? null, 32, 32);
    if (!preg_match('/^[a-f0-9]{32}$/D', $client)) fail(400, 'invalid_event', 'Mã sự kiện chưa hợp lệ.');
    $now = nowMs();
    $at = intField($body['at'] ?? null, $now - 300_000, $now + 15_000);
    $db->limit('monitor-relay', 150, 300, $user['id']);
    $photo = decodePhoto($body['photo'] ?? null);
    $db->transaction(function () use ($db, $user, $group, $types, $kind, $client, $at, $photo, $lane): void {
        $prior = $db->row('SELECT 1 FROM events WHERE workspace_id=? AND actor_id=? AND client_id=?', $group['id'], $user['id'], $client);
        if (!$prior) addEvent($db, $group['id'], $types[$kind], $lane === 'driver' && $kind === 'warning' ? ['level' => 'high'] : [],
            $at, trip: $group['trip'] ?? null, actor: $user['id'], client: $client, photo: $photo);
    });
    jsonResponse(['accepted' => true]);
}

function defaultTelegram(array $config, string $lane): ?array
{
    $entry = $config['default_telegram'][$lane] ?? null;
    if (!is_array($entry)) return null;
    $token = is_string($entry['token'] ?? null) ? trim($entry['token']) : '';
    $chat = is_string($entry['chat'] ?? null) ? trim($entry['chat']) : '';
    if (!preg_match('/^\d{5,16}:[A-Za-z0-9_-]{25,85}$/D', $token) || !preg_match('/^-?[1-9]\d{0,15}$/D', $chat)) {
        return null;
    }
    return ['token' => $token, 'chat' => $chat];
}

function telegramApi(Store $db, array $config, ?array $user, string $lane, string $action, string $method): never
{
    $role = $user ? userView($db, $user)['role'] : null;
    $canPair = $user !== null;
    $key = 'telegram_' . $lane;
    $stored = $canPair ? encryptedSetting($db, $config, $user['id'], $key) : null;
    if ($stored === null) {
        $stored = defaultTelegram($config, $lane);
    }
    if ($action === 'status' && $method === 'GET') jsonResponse(['configured' => $stored !== null]);
    if ($method !== 'POST') jsonResponse(['accepted' => false, 'reason' => 'not_configured'], 405);
    $messages = $lane === 'study' ? [
        'phone' => 'Camera ghi nhận điện thoại trong vùng học.',
        'away' => 'Camera ghi nhận chỗ học đang trống.',
        'permission_phone' => 'Con xin dùng điện thoại để tra bài.',
        'permission_away' => 'Con xin rời chỗ học.',
        'permission_left' => 'Con đã rời chỗ học.',
        'permission_return' => 'Con đã quay lại chỗ học.',
        'test' => 'Tin thử từ Góc học OmniLife.',
    ] : [
        'started' => 'Bắt đầu phiên theo dõi tài xế.',
        'warning' => 'Camera ghi nhận dấu hiệu buồn ngủ mức cao. Hãy dừng xe ở nơi an toàn.',
        'camera_lost' => 'Camera đang mất hình hoặc chưa thấy rõ hai mắt.',
        'camera_restored' => 'Camera đã tiếp tục theo dõi.',
        'rest_started' => 'Tài xế đã xác nhận dừng xe để nghỉ.',
        'rest_extended' => 'Tài xế đã chọn nghỉ thêm.',
        'rest_finished' => 'Giờ nghỉ đã hết.',
        'resumed' => 'Tài xế đã bật lại chế độ theo dõi.',
        'test' => 'Tin thử từ Góc tài xế OmniLife.',
    ];
    $body = requestBody();
    if (in_array($action, ['bot', 'pair'], true)) {
        if (!$canPair) jsonResponse(['accepted' => false, 'reason' => 'not_configured'], 401);
        $db->limit('telegram-pair', 14, 300, $user['id']);
        $token = $body['token'] ?? '';
        if (!is_string($token) || !preg_match('/^\d{5,16}:[A-Za-z0-9_-]{25,85}$/D', $token)) {
            jsonResponse(['reason' => 'invalid_token_format'], 400);
        }
        $other = encryptedSetting($db, $config, $user['id'], 'telegram_' . ($lane === 'study' ? 'driver' : 'study'));
        if ($other && explode(':', $other['token'])[0] === explode(':', $token)[0]) jsonResponse(['reason' => 'shared_bot'], 409);
        if ($action === 'bot') {
            $answer = telegramRequest($token, 'getMe', []);
            $username = $answer['result']['username'] ?? '';
            if ($answer['ok'] && ($answer['result']['is_bot'] ?? false) && preg_match('/^[A-Za-z0-9_]{5,32}$/D', $username)) {
                jsonResponse(['username' => $username]);
            }
            jsonResponse(['reason' => in_array($answer['status'], [401, 404], true) ? 'invalid_token' : 'unavailable'], 502);
        }
        $code = $body['code'] ?? '';
        if (!is_string($code) || !preg_match('/^[a-f0-9]{10}$/D', $code)) jsonResponse(['reason' => 'invalid_pair_code'], 400);
        $answer = telegramRequest($token, 'getUpdates', ['limit' => 100, 'timeout' => 0, 'allowed_updates' => '["message"]']);
        if (!$answer['ok']) {
            $reason = match ($answer['status']) {401 => 'invalid_token', 409 => 'bot_in_use', 429 => 'cooldown', default => 'unavailable'};
            jsonResponse(['paired' => false, 'reason' => $reason], 502);
        }
        foreach ($answer['result'] ?? [] as $update) {
            $msg = $update['message'] ?? [];
            if (($msg['chat']['type'] ?? null) !== 'private' || ($msg['text'] ?? '') !== '/start ' . $code
                || ($msg['date'] ?? 0) < time() - 600 || !is_int($msg['chat']['id'] ?? null) || $msg['chat']['id'] <= 0) continue;
            saveSetting($db, $config, $user['id'], $key, ['token' => $token, 'chat' => (string) $msg['chat']['id']]);
            jsonResponse(['paired' => true]);
        }
        jsonResponse(['paired' => false, 'reason' => 'code_not_found'], 404);
    }
    if ($action !== 'event' || !$stored) jsonResponse(['accepted' => false, 'reason' => 'not_configured'], 503);
    $type = pick($body['type'] ?? null, array_keys($messages));
    $eventId = textField($body['id'] ?? null, 32, 32);
    if (!preg_match('/^[a-f0-9]{32}$/D', $eventId)) fail(400, 'invalid_event', 'Mã thông báo chưa hợp lệ.');
    $now = nowMs();
    $at = intField($body['at'] ?? null, $now - 300_000, $now + 15_000);
    $image = decodePhoto($body['photo'] ?? null);
    $actorId = $user ? $user['id'] : ('anon:' . digest((string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0')));
    $db->limit('telegram-send', 28, 300, $actorId);
    $sendKey = digest($actorId . ':' . $lane . ':' . $eventId);
    if (!$db->run('INSERT OR IGNORE INTO php_notice_ids VALUES(?,?,?)', $sendKey, 'pending', $now)) {
        $state = $db->row('SELECT status FROM php_notice_ids WHERE id=?', $sendKey)['status'];
        jsonResponse(['accepted' => $state === 'sent' || $state === 'photo', 'photo' => $state === 'photo'], $state === 'pending' ? 409 : 200);
    }
    $stamp = (new DateTimeImmutable('@' . intdiv($at, 1000)))->setTimezone(new DateTimeZone('Asia/Ho_Chi_Minh'))->format('H:i:s d/m/Y');
    $notice = $messages[$type];
    if (isset($body['minutes']) && is_int($body['minutes']) && $body['minutes'] > 0 && $body['minutes'] <= 120) $notice .= ' Thời lượng ' . $body['minutes'] . ' phút.';
    if (in_array($type, ['permission_phone', 'permission_away'], true) && isset($body['seconds']) && is_int($body['seconds'])
        && $body['seconds'] > 0 && $body['seconds'] <= 900) $notice .= ' Thời lượng ' . $body['seconds'] . ' giây.';
    $caption = ($lane === 'study' ? 'Góc học' : 'Góc tài xế') . ' · ' . $stamp . "\n" . $notice;
    $sentPhoto = false;
    if ($image) {
        $reply = telegramSendPhoto($stored['token'], $stored['chat'], $caption, $image);
        $sentPhoto = !empty($reply['ok']);
        if (!$sentPhoto) {
            $reply = telegramRequest($stored['token'], 'sendMessage', ['chat_id' => $stored['chat'], 'text' => $caption]);
        }
    } else {
        $reply = telegramRequest($stored['token'], 'sendMessage', ['chat_id' => $stored['chat'], 'text' => $caption]);
    }
    $accepted = !empty($reply['ok']);
    $db->run('UPDATE php_notice_ids SET status=? WHERE id=?', $accepted ? ($sentPhoto ? 'photo' : 'sent') : 'failed', $sendKey);
    jsonResponse(['accepted' => $accepted, 'photo' => $accepted && $sentPhoto,
        'reason' => $accepted ? null : ($reply['status'] === 429 ? 'cooldown' : 'unavailable')], $accepted ? 200 : 502);
}

function browserApi(Store $db, array $config, string $method, string $path): never
{
    if ($path === '/api/driver/rest' && in_array($method, ['GET','POST'], true)) driverRest($db, $method);
    if ($path === '/api/study/zalo-status' && $method === 'GET') jsonResponse(['configured' => false]);
    if ($path === '/api/study/zalo-event' && $method === 'POST') jsonResponse(['accepted' => false, 'reason' => 'not_configured'], 503);
    $user = browserAccount($db);
    if (preg_match('~^/api/mobile-sync/(study|driver)(/status)?$~D', $path, $match)) {
        relayBrowser($db, $user, $match[1], $method, isset($match[2]));
    }
    if (preg_match('~^/api/(study|driver)/telegram-(status|bot|pair|event)$~D', $path, $match)) {
        telegramApi($db, $config, $user, $match[1], $match[2], $method);
    }
    if ($path === '/api/ai-status' && $method === 'GET') {
        jsonResponse(['configured' => false, 'hasKey' => false, 'source' => 'local']);
    }
    if (in_array($path, ['/api/ai-generate','/api/ai-save-key'], true) && $method === 'POST') {
        jsonResponse(['ok' => false, 'reason' => 'no_api_key', 'message' => 'Bản PHP dùng chế độ dựng mô hình cục bộ.']);
    }
    unavailable();
}
