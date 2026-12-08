<?php
declare(strict_types=1);

$private = getenv('OMNILIFE_PHP_PRIVATE') ?: dirname(__DIR__) . '/omnilife-private';
require_once $private . '/common.php';
require_once $private . '/accounts.php';
require_once $private . '/owner.php';
require_once $private . '/monitoring.php';
require_once $private . '/fleet.php';
require_once $private . '/devices.php';
require_once $private . '/browser.php';

ini_set('display_errors', '0');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('X-Frame-Options: DENY');
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$mobileOwner = str_starts_with($path, '/v1/system-admin/');
$isAdmin = $mobileOwner || str_starts_with($path, '/admin/');
try {
    $config = require $private . '/config.php';
    $origin = PHP_SAPI === 'cli-server' ? ('http://' . ($_SERVER['HTTP_HOST'] ?? '127.0.0.1')) : $config['origin'];
    if (!in_array($method, ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'], true)) fail(405, 'method_not_allowed', 'Phương thức không hợp lệ.');
    if (!in_array($method, ['GET', 'HEAD'], true)) {
        if ((isset($_SERVER['HTTP_ORIGIN']) && $_SERVER['HTTP_ORIGIN'] !== $origin)
            || (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && !in_array($_SERVER['HTTP_SEC_FETCH_SITE'], ['same-origin', 'none'], true))) {
            fail(403, 'cross_origin', 'Yêu cầu cần được gửi từ chính trang OmniLife.');
        }
    }
    if (($path === '/privacy' || $path === '/privacy/') && in_array($method, ['GET', 'HEAD'], true)) {
        header('Content-Type: text/html; charset=UTF-8');
        if ($method !== 'HEAD') {
            echo str_replace('__OMNILIFE_SUPPORT__', htmlspecialchars($config['support'], ENT_QUOTES, 'UTF-8'),
                file_get_contents($private . '/privacy.html'));
        }
        exit;
    }
    $db = new Store($private);
    if ($path === '/v1/health' && in_array($method, ['GET','HEAD'], true)) {
        jsonResponse(['ok' => true, 'apiVersion' => 1, 'backend' => 'php']);
    }
    if (random_int(1, 160) === 1) {
        $now = nowMs();
        $db->run('DELETE FROM php_live_frames WHERE demand_until<=?', $now - 10_000);
        $db->run('DELETE FROM event_photos WHERE expires_at<=?', $now);
        $db->run('DELETE FROM php_rests WHERE expires_at<=?', $now);
        $db->run('DELETE FROM php_notice_ids WHERE at<=?', $now - DAY_MS);
        $db->run('DELETE FROM sessions WHERE expires_at<=?', $now);
    }
    if ($mobileOwner && (isset($_SERVER['HTTP_ORIGIN']) || isset($_SERVER['HTTP_SEC_FETCH_SITE']))) {
        fail(403, 'native_client_required', 'Dùng trang /admin để đăng nhập quản trị trên trình duyệt.');
    }
    if ($isAdmin) {
        $ownerPath = $mobileOwner ? '/admin/api/' . substr($path, strlen('/v1/system-admin/')) : $path;
        ownerApi($db, $config, $method, $ownerPath, $mobileOwner);
    }
    if (str_starts_with($path, '/api/')) browserApi($db, $config, $method, $path);
    accountsApi($db, $method, $path);
    deviceApi($db, $method, $path);
    notificationApi($db, $method, $path);
    if (preg_match('~^/v1/workspaces/([a-f0-9-]{36})(/.*)$~D', $path, $match)) {
        $user = account($db);
        $group = groupAccess($db, $user, $match[1]);
        groupApi($db, $private, $group, $user, $method, $match[2], $origin);
        cameraApi($db, $group, $user, $method, $match[2]);
        fleetApi($db, $group, $user, $method, $match[2]);
    }
    if (preg_match('~^/v1/(?:auth/(?:google|phone/[^/]+|password/[^/]+)|push-token)$~D', $path)) {
        fail(503, 'provider_unavailable', 'Dịch vụ đăng nhập hoặc thông báo này chưa được cấu hình.');
    }
    unavailable();
} catch (WebError $error) {
    $message = $error->getMessage();
    jsonResponse($isAdmin ? ['message' => $message] : ['error' => ['code' => $error->reason, 'message' => $message]],
        $error->status);
} catch (Throwable $error) {
    error_log('OmniLife PHP: ' . get_class($error) . ' ' . $error->getFile() . ':' . $error->getLine() . ' ' . $error->getCode());
    $message = 'Chưa xử lý được yêu cầu. Vui lòng thử lại.';
    jsonResponse($isAdmin ? ['message' => $message] : ['error' => ['code' => 'server_error', 'message' => $message]], 500);
}
