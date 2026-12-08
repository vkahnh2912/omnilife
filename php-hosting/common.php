<?php
declare(strict_types=1);

const DAY_MS = 86_400_000;

final class WebError extends RuntimeException
{
    public function __construct(public int $status, public string $reason, string $message)
    {
        parent::__construct($message);
    }
}

function fail(int $status, string $reason, string $message): never
{
    throw new WebError($status, $reason, $message);
}

function unavailable(): never
{
    fail(404, 'not_found', 'Không tìm thấy nội dung.');
}

function nowMs(): int
{
    return (int) floor(microtime(true) * 1000);
}

function id(): string
{
    $bytes = random_bytes(16);
    $bytes[6] = chr((ord($bytes[6]) & 15) | 64);
    $bytes[8] = chr((ord($bytes[8]) & 63) | 128);
    $h = bin2hex($bytes);
    return substr($h, 0, 8) . '-' . substr($h, 8, 4) . '-' . substr($h, 12, 4) . '-' . substr($h, 16, 4) . '-' . substr($h, 20);
}

function secret(string $prefix, int $bytes = 32): string
{
    return $prefix . rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
}

function digest(string $value): string
{
    return hash('sha256', $value);
}

function textField(mixed $value, int $min, int $max): string
{
    $value = is_string($value) ? trim($value) : '';
    if (strlen($value) < $min || strlen($value) > $max || preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', $value)) {
        fail(400, 'invalid_input', 'Kiểm tra lại thông tin đã nhập.');
    }
    return $value;
}

function mailAddress(mixed $value): string
{
    $email = strtolower(textField($value, 3, 254));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail(400, 'invalid_email', 'Địa chỉ email chưa đúng.');
    return $email;
}

function pick(mixed $value, array $allowed): string
{
    if (!is_string($value) || !in_array($value, $allowed, true)) fail(400, 'invalid_input', 'Lựa chọn chưa hợp lệ.');
    return $value;
}

function intField(mixed $value, int $min, int $max): int
{
    if (!is_int($value) || $value < $min || $value > $max) fail(400, 'invalid_input', 'Số nhập chưa hợp lệ.');
    return $value;
}

function passwordField(mixed $value, bool $creating = false): string
{
    if (!is_string($value) || strlen($value) < ($creating ? 10 : 1) || strlen($value) > 72 || str_contains($value, "\0")) {
        fail(400, 'invalid_password', 'Mật khẩu cần từ 10 đến 72 byte.');
    }
    return $value;
}

function requestBody(): array
{
    if (!preg_match('~^application/json(?:;|$)~i', $_SERVER['CONTENT_TYPE'] ?? '')) {
        fail(415, 'json_required', 'Yêu cầu phải gửi dưới dạng JSON.');
    }
    $raw = file_get_contents('php://input', false, null, 0, 1_500_001);
    if ($raw === false || strlen($raw) > 1_500_000) fail(413, 'too_large', 'Dữ liệu gửi quá lớn.');
    $body = json_decode($raw, true);
    if (!is_array($body) || !str_starts_with(ltrim($raw), '{')) fail(400, 'invalid_json', 'Dữ liệu gửi chưa hợp lệ.');
    return $body;
}

function httpsCookie(string $name, string $value, int $expires, string $path): void
{
    setcookie($name, $value, [
        'expires' => $expires,
        'path' => $path,
        'secure' => PHP_SAPI !== 'cli-server',
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
}

function bearer(string $prefix): string
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    return preg_match('/^Bearer (' . $prefix . '[a-zA-Z0-9_-]{43})$/D', $header, $parts) ? $parts[1] : '';
}

function jsonResponse(array $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=UTF-8');
    if ($_SERVER['REQUEST_METHOD'] !== 'HEAD') echo json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function imageResponse(string $mime, string $bytes): never
{
    header('Content-Type: ' . $mime);
    header('Content-Length: ' . strlen($bytes));
    echo $bytes;
    exit;
}

function decodePhoto(mixed $value): ?array
{
    if ($value === null || $value === '') return null;
    if (!is_string($value)) fail(400, 'invalid_photo', 'Ảnh gửi chưa đúng định dạng.');
    $declaredMime = null;
    if (preg_match('~^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$~D', $value, $match)) {
        $declaredMime = $match[1];
        $b64 = $match[2];
    } elseif (preg_match('~^[A-Za-z0-9+/=]+$~D', $value)) {
        $b64 = $value;
    } else {
        fail(400, 'invalid_photo', 'Ảnh gửi chưa đúng định dạng.');
    }
    $bytes = base64_decode($b64, true);
    $shape = $bytes === false ? false : @getimagesizefromstring($bytes);
    $mime = is_array($shape) ? ($shape['mime'] ?? '') : '';
    if ($bytes === false || strlen($bytes) > 850_000 || !$shape
        || !in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true)
        || ($declaredMime !== null && $mime !== $declaredMime)
        || $shape[0] > 2600 || $shape[1] > 2600) {
        fail(400, 'invalid_photo', 'Ảnh gửi chưa hợp lệ hoặc quá lớn.');
    }
    return ['mime' => $mime, 'bytes' => $bytes];
}

final class Store
{
    private PDO $pdo;

    public function __construct(string $directory)
    {
        umask(0077);
        $this->pdo = new PDO('sqlite:' . $directory . '/omnilife.sqlite', null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_STRINGIFY_FETCHES => false,
        ]);
        $this->pdo->exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
        if ((int) $this->pdo->query('PRAGMA user_version')->fetchColumn() !== 1001) {
            $this->transaction(function () use ($directory): void {
                $version = (int) $this->pdo->query('PRAGMA user_version')->fetchColumn();
                if ($version === 1001) return;
                if ($version !== 0) throw new RuntimeException('Unexpected database schema');
                $schema = file_get_contents($directory . '/schema.sql');
                if ($schema === false) throw new RuntimeException('Missing database schema');
                $this->pdo->exec($schema . "\nPRAGMA user_version=1001;");
            });
        }
    }

    private function query(string $sql, array $bindings): PDOStatement
    {
        $statement = $this->pdo->prepare($sql);
        foreach ($bindings as $index => $value) {
            $type = match (true) {
                is_int($value) => PDO::PARAM_INT,
                is_bool($value) => PDO::PARAM_BOOL,
                is_null($value) => PDO::PARAM_NULL,
                default => PDO::PARAM_STR,
            };
            $statement->bindValue($index + 1, $value, $type);
        }
        $statement->execute();
        return $statement;
    }

    public function row(string $sql, mixed ...$values): ?array
    {
        return $this->query($sql, $values)->fetch() ?: null;
    }

    public function all(string $sql, mixed ...$values): array
    {
        return $this->query($sql, $values)->fetchAll();
    }

    public function run(string $sql, mixed ...$values): int
    {
        return $this->query($sql, $values)->rowCount();
    }

    public function transaction(callable $work): mixed
    {
        $this->pdo->exec('BEGIN IMMEDIATE');
        try {
            $result = $work();
            $this->pdo->exec('COMMIT');
            return $result;
        } catch (Throwable $error) {
            $this->pdo->exec('ROLLBACK');
            throw $error;
        }
    }

    public function limit(string $scope, int $max, int $window = 900, ?string $subject = null): void
    {
        $bucket = digest($scope . ':' . ($subject ?? ($_SERVER['REMOTE_ADDR'] ?? 'local')));
        $time = time();
        $used = $this->transaction(function () use ($bucket, $time, $window): int {
            $this->run(
                'INSERT INTO php_rate_limits(bucket,until,used) VALUES(?,?,1)
                ON CONFLICT(bucket) DO UPDATE SET used=CASE WHEN until<=? THEN 1 ELSE used+1 END,
                until=CASE WHEN until<=? THEN excluded.until ELSE until END',
                $bucket, $time + $window, $time, $time
            );
            return (int) $this->row('SELECT used FROM php_rate_limits WHERE bucket=?', $bucket)['used'];
        });
        if ($used > $max) fail(429, 'rate_limited', 'Có quá nhiều yêu cầu. Vui lòng chờ rồi thử lại.');
        if (random_int(1, 120) === 1) $this->run('DELETE FROM php_rate_limits WHERE until<=?', $time);
    }
}
