<?php
declare(strict_types=1);

final class StoreHttpError extends RuntimeException
{
    public int $status;
    public string $errorCode;

    public function __construct(int $status, string $errorCode)
    {
        parent::__construct($errorCode);
        $this->status = $status;
        $this->errorCode = $errorCode;
    }
}

final class StoreUpstreamError extends RuntimeException
{
}

function store_e(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function store_send_json(int $status, array $payload): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    $encoded = json_encode(
        $payload,
        JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
    );
    if ($encoded === false) {
        $encoded = '{"error":"internal_error"}';
    }
    header('Content-Length: ' . strlen($encoded));
    echo $encoded;
    exit;
}

function store_send_html(int $status, string $html): void
{
    http_response_code($status);
    header('Content-Type: text/html; charset=UTF-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header('Content-Length: ' . strlen($html));
    echo $html;
    exit;
}

function store_content_type_is_json(): bool
{
    $contentType = $_SERVER['CONTENT_TYPE'] ?? '';
    if (!is_string($contentType)) {
        return false;
    }
    return preg_match('/^application\/json(?:\s*;\s*charset=[A-Za-z0-9._-]+)?\s*$/i', trim($contentType)) === 1;
}

function store_read_raw_body(int $maxBytes): string
{
    $declared = $_SERVER['CONTENT_LENGTH'] ?? null;
    if (is_string($declared) && ctype_digit($declared) && (int) $declared > $maxBytes) {
        throw new StoreHttpError(413, 'payload_too_large');
    }
    $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
    if ($raw === false) {
        return '';
    }
    if (strlen($raw) > $maxBytes) {
        throw new StoreHttpError(413, 'payload_too_large');
    }
    return $raw;
}

/**
 * Read a JSON object body and return its associative array. Strict helper for
 * the cart endpoint; proxy bodies are forwarded raw.
 */
function store_read_json_body(int $maxBytes): array
{
    $raw = store_read_raw_body($maxBytes);
    if (trim($raw) === '') {
        throw new StoreHttpError(400, 'invalid_json');
    }
    try {
        $decoded = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new StoreHttpError(400, 'invalid_json');
    }
    if (!is_array($decoded)) {
        throw new StoreHttpError(400, 'invalid_request');
    }
    foreach (array_keys($decoded) as $key) {
        if (!is_string($key)) {
            throw new StoreHttpError(400, 'invalid_request');
        }
    }
    return $decoded;
}

function store_service_url(array $config, string $path): string
{
    return rtrim($config['serviceUrl'], '/') . $path;
}

/**
 * Perform a server-to-service request with cURL. No browser headers, cookies
 * or browser-supplied authorization headers are forwarded. A bearer token is
 * attached only when the caller explicitly supplies a server-side token (the
 * order confirmation endpoint); the anonymous proxy always passes null.
 *
 * @return array{status:int, contentType:string, body:string}
 */
function store_service_request(
    array $config,
    string $method,
    string $path,
    ?string $body,
    ?string $contentType,
    int $maxResponseBytes,
    int $timeoutSeconds,
    ?string $bearerToken = null
): array {
    if (!function_exists('curl_init')) {
        throw new StoreUpstreamError('curl_unavailable');
    }
    $ch = curl_init(store_service_url($config, $path));
    if ($ch === false) {
        throw new StoreUpstreamError('curl_init_failed');
    }

    $headers = ['Accept: application/json', 'Expect:'];
    if ($bearerToken !== null) {
        $headers[] = 'Authorization: Bearer ' . $bearerToken;
    }
    if ($contentType !== null) {
        $headers[] = 'Content-Type: ' . $contentType;
    } elseif ($body !== null) {
        // Never let cURL turn an unsupported upload into form-urlencoded JSON.
        $headers[] = 'Content-Type: application/octet-stream';
    }
    $responseBody = '';
    $tooLarge = false;
    $responseContentType = '';

    $options = [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => $timeoutSeconds,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (
            &$responseBody,
            &$tooLarge,
            $maxResponseBytes
        ): int {
            if (strlen($responseBody) + strlen($chunk) > $maxResponseBytes) {
                $tooLarge = true;
                return 0;
            }
            $responseBody .= $chunk;
            return strlen($chunk);
        },
        CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$responseContentType): int {
            $length = strlen($line);
            $parts = explode(':', $line, 2);
            if (count($parts) === 2 && strtolower(trim($parts[0])) === 'content-type') {
                $candidate = trim($parts[1]);
                if (strlen($candidate) <= 200 && preg_match('/[\x00-\x1F\x7F]/', $candidate) !== 1) {
                    $responseContentType = $candidate;
                }
            }
            return $length;
        },
    ];
    if ($body !== null) {
        $options[CURLOPT_POSTFIELDS] = $body;
    }
    if (defined('CURLOPT_PROTOCOLS') && defined('CURLPROTO_HTTP') && defined('CURLPROTO_HTTPS')) {
        $options[CURLOPT_PROTOCOLS] = CURLPROTO_HTTP | CURLPROTO_HTTPS;
    }
    curl_setopt_array($ch, $options);

    curl_exec($ch);
    $failed = curl_errno($ch) !== 0;
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);

    if ($tooLarge) {
        throw new StoreUpstreamError('response_too_large');
    }
    if ($failed || $status <= 0) {
        throw new StoreUpstreamError('upstream_failed');
    }
    return [
        'status' => $status,
        'contentType' => $responseContentType !== '' ? $responseContentType : 'application/json; charset=utf-8',
        'body' => $responseBody,
    ];
}

function store_parse_proxy_route(string $path, array $config): array
{
    $prefix = '/api/engraving/';
    if (!str_starts_with($path, $prefix)) {
        throw new StoreHttpError(404, 'not_found');
    }
    $rest = substr($path, strlen($prefix));
    if ($rest === '') {
        throw new StoreHttpError(404, 'not_found');
    }
    $rawSegments = explode('/', $rest);
    foreach ($rawSegments as $segment) {
        if ($segment === '') {
            throw new StoreHttpError(404, 'not_found');
        }
    }
    $count = count($rawSegments);
    if ($count < 5 || $count > 8) {
        throw new StoreHttpError(404, 'not_found');
    }
    if (
        $rawSegments[0] !== 'shops'
        || $rawSegments[2] !== 'variants'
        || $rawSegments[4] !== 'shopper-sessions'
    ) {
        throw new StoreHttpError(404, 'not_found');
    }
    if ($count >= 7 && $rawSegments[6] !== 'submissions') {
        throw new StoreHttpError(404, 'not_found');
    }

    $decode = static function (string $raw): string {
        $decoded = rawurldecode($raw);
        if (
            $decoded === ''
            || str_contains($decoded, '/')
            || str_contains($decoded, "\0")
            || preg_match('/[\x00-\x1F\x7F]/', $decoded) === 1
        ) {
            throw new StoreHttpError(400, 'bad_request');
        }
        return $decoded;
    };
    $shopId = $decode($rawSegments[1]);
    $variantId = $decode($rawSegments[3]);
    if (!store_is_identifier($shopId) || !store_is_identifier($variantId)) {
        throw new StoreHttpError(400, 'bad_request');
    }
    // The proxy exposes only the storefront's configured shop/variant scope.
    // Foreign scopes are indistinguishable from unknown routes and never reach
    // the upstream service.
    if ($shopId !== $config['shopId'] || $variantId !== $config['variantId']) {
        throw new StoreHttpError(404, 'not_found');
    }

    if ($count === 5) {
        $method = 'POST';
        $sessionId = null;
        $submissionId = null;
    } elseif ($count === 6) {
        $method = 'GET';
        $sessionId = $decode($rawSegments[5]);
        $submissionId = null;
    } elseif ($count === 7) {
        $method = 'POST';
        $sessionId = $decode($rawSegments[5]);
        $submissionId = null;
    } else {
        $method = 'GET';
        $sessionId = $decode($rawSegments[5]);
        $submissionId = $decode($rawSegments[7]);
    }
    if ($sessionId !== null) {
        if (!store_is_uuid($sessionId)) {
            throw new StoreHttpError(400, 'bad_request');
        }
        $sessionId = strtolower($sessionId);
    }
    if ($submissionId !== null) {
        if (!store_is_uuid($submissionId)) {
            throw new StoreHttpError(400, 'bad_request');
        }
        $submissionId = strtolower($submissionId);
    }
    $upstream = '/shops/' . rawurlencode($shopId) . '/variants/' . rawurlencode($variantId) . '/shopper-sessions';
    if ($sessionId !== null) {
        $upstream .= '/' . rawurlencode($sessionId);
    }
    if ($count >= 7) {
        $upstream .= '/submissions';
    }
    if ($submissionId !== null) {
        $upstream .= '/' . rawurlencode($submissionId);
    }
    return ['method' => $method, 'upstream' => $upstream];
}

function store_handle_proxy_request(array $config, string $method, string $path): void
{
    $route = store_parse_proxy_route($path, $config);
    if ($method !== $route['method']) {
        header('Allow: ' . $route['method']);
        throw new StoreHttpError(405, 'method_not_allowed');
    }

    $body = null;
    $contentType = null;
    if ($method === 'POST') {
        $body = store_read_raw_body(STORE_MAX_PROXY_REQUEST_BYTES);
        if (store_content_type_is_json()) {
            $contentType = 'application/json';
        }
    }

    try {
        $upstream = store_service_request(
            $config,
            $method,
            $route['upstream'],
            $body,
            $contentType,
            STORE_MAX_PROXY_RESPONSE_BYTES,
            20
        );
    } catch (StoreUpstreamError $error) {
        store_send_json(502, ['error' => 'service_unavailable']);
        return;
    }

    http_response_code($upstream['status']);
    header('Content-Type: ' . $upstream['contentType']);
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . strlen($upstream['body']));
    echo $upstream['body'];
    exit;
}

function store_serve_embed_file(array $config): void
{
    $dist = realpath($config['embedDistDir']);
    if ($dist === false || !is_dir($dist)) {
        store_send_html(
            503,
            store_error_page('The storefront embed has not been built yet. Run pnpm build, then reload this page.')
        );
    }
    $file = realpath($dist . DIRECTORY_SEPARATOR . 'embed.html');
    if ($file === false || !str_starts_with($file, rtrim($dist, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR) || !is_file($file)) {
        store_send_html(
            503,
            store_error_page('The storefront embed build is missing embed.html. Run pnpm build, then reload this page.')
        );
    }
    $contents = file_get_contents($file);
    if ($contents === false) {
        store_send_html(503, store_error_page('The storefront embed could not be read.'));
    }
    header('Content-Type: text/html; charset=UTF-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . strlen($contents));
    echo $contents;
    exit;
}

function store_serve_asset(array $config, string $path): void
{
    $name = substr($path, strlen('/assets/'));
    if (
        preg_match('/^[A-Za-z0-9][A-Za-z0-9._-]*$/', $name) !== 1
        || str_contains($name, '..')
    ) {
        throw new StoreHttpError(404, 'not_found');
    }
    $dist = realpath($config['embedDistDir']);
    if ($dist === false) {
        throw new StoreHttpError(404, 'not_found');
    }
    $assetsDir = realpath($dist . DIRECTORY_SEPARATOR . 'assets');
    if ($assetsDir === false || !is_dir($assetsDir)) {
        throw new StoreHttpError(404, 'not_found');
    }
    $file = realpath($assetsDir . DIRECTORY_SEPARATOR . $name);
    if (
        $file === false
        || !str_starts_with($file, rtrim($assetsDir, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR)
        || !is_file($file)
    ) {
        throw new StoreHttpError(404, 'not_found');
    }
    $extension = strtolower(pathinfo($file, PATHINFO_EXTENSION));
    $types = [
        'js' => 'text/javascript; charset=utf-8',
        'mjs' => 'text/javascript; charset=utf-8',
        'css' => 'text/css; charset=utf-8',
        'woff' => 'font/woff',
        'woff2' => 'font/woff2',
        'ttf' => 'font/ttf',
        'otf' => 'font/otf',
        'svg' => 'image/svg+xml',
        'png' => 'image/png',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'webp' => 'image/webp',
        'json' => 'application/json; charset=utf-8',
        'wasm' => 'application/wasm',
    ];
    header('Content-Type: ' . ($types[$extension] ?? 'application/octet-stream'));
    header('Cache-Control: public, max-age=31536000, immutable');
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . (string) filesize($file));
    readfile($file);
    exit;
}

function store_serve_public_file(string $name): void
{
    $file = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'public' . DIRECTORY_SEPARATOR . $name;
    if (!is_file($file)) {
        throw new StoreHttpError(404, 'not_found');
    }
    $contents = file_get_contents($file);
    if ($contents === false) {
        throw new StoreHttpError(500, 'internal_error');
    }
    $isCss = substr($name, -4) === '.css';
    header('Content-Type: ' . ($isCss ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'));
    header('Cache-Control: no-cache');
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . strlen($contents));
    echo $contents;
    exit;
}
