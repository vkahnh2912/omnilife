<?php
declare(strict_types=1);

$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
$root = $_SERVER['DOCUMENT_ROOT'];
if (preg_match('~^/dashboard/(bo-me|tai-xe|chu-doi-xe)/?$~D', $path)) {
    header('Content-Type: text/html; charset=UTF-8');
    readfile($root . '/dashboard/index.html');
    return true;
}
if ($path === '/admin' || $path === '/dashboard') {
    header('Location: ' . $path . '/', true, 302);
    return true;
}
if (preg_match('~^/(?:v1/|api/|admin/api/|privacy/?$)~D', $path)) {
    require $root . '/omnilife.php';
    return true;
}
return false;
