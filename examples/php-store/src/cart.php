<?php
declare(strict_types=1);

function store_session_start(): void
{
    if (session_status() === PHP_SESSION_ACTIVE || headers_sent()) {
        return;
    }
    $https = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'secure' => $https,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    @session_start();
}

/**
 * Explicitly write and close the active PHP session, checking both the write
 * result and resulting session state. Returns false if the session is not
 * active or storage did not confirm the close.
 */
function store_session_persist_and_close(): bool
{
    if (session_status() !== PHP_SESSION_ACTIVE) {
        return false;
    }
    if (!@session_write_close()) {
        if (session_status() === PHP_SESSION_ACTIVE) {
            @session_abort();
        }
        return false;
    }
    if (session_status() !== PHP_SESSION_NONE) {
        @session_abort();
        return false;
    }
    return true;
}

/**
 * Reopen the exact same PHP session ID after it was closed for an upstream
 * call. Returns false without emitting warnings when the session cannot be
 * reopened or the ID changes.
 */
function store_session_reopen(string $sessionId): bool
{
    if ($sessionId === '') {
        return false;
    }
    if (session_status() === PHP_SESSION_ACTIVE) {
        return session_id() === $sessionId;
    }
    if (session_id() !== $sessionId && !@session_id($sessionId)) {
        return false;
    }
    if (!@session_start()) {
        return false;
    }
    if (session_status() !== PHP_SESSION_ACTIVE || session_id() !== $sessionId) {
        if (session_status() === PHP_SESSION_ACTIVE) {
            @session_abort();
        }
        return false;
    }
    return true;
}

/**
 * Release an active session read-only without writing it back to the session
 * handler. Used after durable verification reads so verification can never
 * overwrite or mask stored data and no session lock remains during upstream
 * I/O or response emission.
 */
function store_session_discard_and_close(): bool
{
    $status = session_status();
    if ($status === PHP_SESSION_NONE) {
        return true;
    }
    if ($status !== PHP_SESSION_ACTIVE) {
        return false;
    }
    if (!@session_abort()) {
        return false;
    }
    return session_status() === PHP_SESSION_NONE;
}

// Cart state is namespaced by the configured shop and variant so two example
// stores sharing a browser cookie jar (cookies ignore ports) cannot read or
// replace each other's lines. Legacy unscoped $_SESSION['engraving_cart'] data
// is deliberately ignored and left untouched.
function store_cart_key(array $config): string
{
    return 'engraving_cart_v1_' . hash('sha256', $config['shopId'] . "\0" . $config['variantId']);
}

/**
 * @return list<array<string, mixed>>
 */
function store_cart_lines(array $config): array
{
    $raw = $_SESSION[store_cart_key($config)] ?? [];
    if (!is_array($raw)) {
        return [];
    }
    $lines = [];
    foreach ($raw as $line) {
        if (!is_array($line)) {
            continue;
        }
        $lineId = $line['lineId'] ?? null;
        $submissionId = $line['submissionId'] ?? null;
        if (!is_string($lineId) || !store_is_line_id($lineId)) {
            continue;
        }
        if (!is_string($submissionId) || !store_is_uuid($submissionId)) {
            continue;
        }
        $lines[] = $line;
    }
    return $lines;
}

/**
 * @param list<array<string, mixed>> $lines
 */
function store_cart_save(array $config, array $lines): void
{
    $_SESSION[store_cart_key($config)] = array_values($lines);
}

function store_uuid_v4(): string
{
    $bytes = random_bytes(16);
    $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
    $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
    $hex = bin2hex($bytes);
    return substr($hex, 0, 8) . '-'
        . substr($hex, 8, 4) . '-'
        . substr($hex, 12, 4) . '-'
        . substr($hex, 16, 4) . '-'
        . substr($hex, 20, 12);
}

/**
 * Fetch a submission from the configured service and verify its exact scope
 * and successful snapshot shape before trusting anything for the cart.
 *
 * @return array<string, mixed>
 */
function store_fetch_verified_line(array $config, string $sessionId, string $submissionId): array
{
    $path = '/shops/' . rawurlencode($config['shopId'])
        . '/variants/' . rawurlencode($config['variantId'])
        . '/shopper-sessions/' . rawurlencode($sessionId)
        . '/submissions/' . rawurlencode($submissionId);
    try {
        $response = store_service_request(
            $config,
            'GET',
            $path,
            null,
            null,
            STORE_MAX_SUBMISSION_RESPONSE_BYTES,
            10
        );
    } catch (StoreUpstreamError $error) {
        throw new StoreHttpError(502, 'verification_failed');
    }
    if ($response['status'] === 404) {
        throw new StoreHttpError(404, 'submission_not_found');
    }
    if ($response['status'] !== 200) {
        throw new StoreHttpError(502, 'verification_failed');
    }
    try {
        $submission = json_decode($response['body'], true, 32, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new StoreHttpError(502, 'verification_failed');
    }
    if (!is_array($submission)) {
        throw new StoreHttpError(502, 'verification_failed');
    }
    return store_validate_submission_snapshot($submission, $config, $sessionId, $submissionId);
}

/**
 * @param array<string, mixed> $submission
 * @return array<string, mixed>
 */
function store_validate_submission_snapshot(
    array $submission,
    array $config,
    string $sessionId,
    string $submissionId
): array {
    $verifiedSubmissionId = $submission['submissionId'] ?? null;
    $verifiedSessionId = $submission['sessionId'] ?? null;
    $verifiedRevisionId = $submission['revisionId'] ?? null;
    $verifiedShopId = $submission['shopId'] ?? null;
    $verifiedVariantId = $submission['variantId'] ?? null;
    $name = $submission['name'] ?? null;
    $finishId = $submission['finishId'] ?? null;

    if (
        !is_string($verifiedSubmissionId)
        || strtolower($verifiedSubmissionId) !== strtolower($submissionId)
        || !is_string($verifiedSessionId)
        || strtolower($verifiedSessionId) !== strtolower($sessionId)
        || !is_string($verifiedRevisionId)
        || !store_is_uuid($verifiedRevisionId)
        || $verifiedShopId !== $config['shopId']
        || $verifiedVariantId !== $config['variantId']
    ) {
        throw new StoreHttpError(502, 'verification_failed');
    }
    if (
        !is_string($name)
        || strlen($name) < 1
        || strlen($name) > 2048
        || trim($name) === ''
        || !is_string($finishId)
        || $finishId === ''
        || strlen($finishId) > 512
    ) {
        throw new StoreHttpError(502, 'verification_failed');
    }

    $finish = $submission['finish'] ?? null;
    if (
        !is_array($finish)
        || ($finish['id'] ?? null) !== $finishId
        || !isset($finish['name'])
        || !is_string($finish['name'])
        || trim($finish['name']) === ''
        || strlen($finish['name']) > 512
        || (isset($finish['color']) && !store_is_hex_color($finish['color']))
    ) {
        throw new StoreHttpError(502, 'verification_failed');
    }
    $safeFinish = [
        'id' => $finishId,
        'name' => $finish['name'],
        'color' => isset($finish['color']) && is_string($finish['color']) ? $finish['color'] : null,
    ];
    if ($safeFinish['color'] === null) {
        unset($safeFinish['color']);
    }

    $fit = $submission['fit'] ?? null;
    if (
        !is_array($fit)
        || ($fit['valid'] ?? null) !== true
        || !isset($fit['blockers'])
        || $fit['blockers'] !== []
        || !isset($fit['layers'])
        || !is_array($fit['layers'])
        || $fit['layers'] === []
    ) {
        throw new StoreHttpError(502, 'verification_failed');
    }
    foreach ($fit['layers'] as $fitLayer) {
        if (!is_array($fitLayer) || ($fitLayer['valid'] ?? null) !== true) {
            throw new StoreHttpError(502, 'verification_failed');
        }
    }

    $preview = $submission['preview'] ?? null;
    if (
        !is_array($preview)
        || ($preview['name'] ?? null) !== $name
        || !isset($preview['targetLayerId'])
        || !is_string($preview['targetLayerId'])
        || $preview['targetLayerId'] === ''
        || !isset($preview['layers'])
        || !is_array($preview['layers'])
        || $preview['layers'] === []
    ) {
        throw new StoreHttpError(502, 'verification_failed');
    }

    $safeLayers = [];
    $pathCharacters = 0;
    $targetLayer = null;
    $targetMatches = 0;
    foreach ($preview['layers'] as $layer) {
        if (!is_array($layer) || ($layer['valid'] ?? null) !== true) {
            throw new StoreHttpError(502, 'verification_failed');
        }
        $layerId = $layer['layerId'] ?? null;
        $type = $layer['type'] ?? null;
        $paths = $layer['paths'] ?? null;
        if (
            !is_string($layerId)
            || $layerId === ''
            || !is_string($type)
            || !in_array($type, ['text', 'drawing', 'svg'], true)
            || !is_array($paths)
            || count($paths) > 2000
        ) {
            throw new StoreHttpError(502, 'verification_failed');
        }
        $safePaths = [];
        foreach ($paths as $path) {
            if (!is_string($path) || $path === '' || strlen($path) > 200000) {
                throw new StoreHttpError(502, 'verification_failed');
            }
            $pathCharacters += strlen($path);
            if ($pathCharacters > 4 * 1024 * 1024) {
                throw new StoreHttpError(502, 'verification_failed');
            }
            $safePaths[] = $path;
        }
        $safeBounds = null;
        if (isset($layer['bounds']) && is_array($layer['bounds'])) {
            $x = store_preview_number($layer['bounds']['x'] ?? null);
            $y = store_preview_number($layer['bounds']['y'] ?? null);
            $width = store_preview_number($layer['bounds']['width'] ?? null);
            $height = store_preview_number($layer['bounds']['height'] ?? null);
            if ($x === null || $y === null || $width === null || $height === null || $width < 0 || $height < 0) {
                throw new StoreHttpError(502, 'verification_failed');
            }
            $safeBounds = ['x' => $x, 'y' => $y, 'width' => $width, 'height' => $height];
        } elseif (isset($layer['bounds']) && $layer['bounds'] !== null) {
            throw new StoreHttpError(502, 'verification_failed');
        }
        $safeLayer = [
            'layerId' => $layerId,
            'type' => $type,
            'paths' => $safePaths,
            'bounds' => $safeBounds,
            'valid' => true,
        ];
        $safeLayers[] = $safeLayer;
        if ($layerId === $preview['targetLayerId']) {
            $targetMatches += 1;
            $targetLayer = $safeLayer;
        }
    }
    if (
        $targetMatches !== 1
        || $targetLayer === null
        || $targetLayer['type'] !== 'text'
        || $targetLayer['paths'] === []
        || $targetLayer['bounds'] === null
        || $targetLayer['bounds']['width'] <= 0
        || $targetLayer['bounds']['height'] <= 0
    ) {
        throw new StoreHttpError(502, 'verification_failed');
    }

    $safePlacement = [];
    $placement = $preview['placement'] ?? null;
    if (is_array($placement)) {
        foreach (['x', 'y', 'rotation', 'size', 'radius', 'spacing'] as $key) {
            $number = store_preview_number($placement[$key] ?? null);
            if ($number !== null) {
                $safePlacement[$key] = $number;
            }
        }
        if (isset($placement['curved']) && is_bool($placement['curved'])) {
            $safePlacement['curved'] = $placement['curved'];
        }
        if (isset($placement['direction']) && in_array($placement['direction'], ['up', 'down'], true)) {
            $safePlacement['direction'] = $placement['direction'];
        }
    }

    return [
        'submissionId' => strtolower($verifiedSubmissionId),
        'sessionId' => strtolower($verifiedSessionId),
        'revisionId' => strtolower($verifiedRevisionId),
        'name' => $name,
        'finishId' => $finishId,
        'finish' => $safeFinish,
        'preview' => [
            'targetLayerId' => $preview['targetLayerId'],
            'name' => $name,
            'placement' => $safePlacement,
            'layers' => $safeLayers,
        ],
    ];
}

function store_handle_cart_request(array $config, string $method): void
{
    if ($method !== 'POST') {
        header('Allow: POST');
        throw new StoreHttpError(405, 'method_not_allowed');
    }
    if (!store_content_type_is_json()) {
        throw new StoreHttpError(415, 'unsupported_media_type');
    }
    $data = store_read_json_body(STORE_MAX_CART_BODY_BYTES);
    $allowedKeys = ['sessionId', 'submissionId', 'lineId'];
    foreach (array_keys($data) as $key) {
        if (!in_array($key, $allowedKeys, true)) {
            throw new StoreHttpError(400, 'invalid_request');
        }
    }
    $sessionId = $data['sessionId'] ?? null;
    $submissionId = $data['submissionId'] ?? null;
    if (!is_string($sessionId) || !store_is_uuid($sessionId)) {
        throw new StoreHttpError(400, 'invalid_request');
    }
    if (!is_string($submissionId) || !store_is_uuid($submissionId)) {
        throw new StoreHttpError(400, 'invalid_request');
    }
    $sessionId = strtolower($sessionId);
    $submissionId = strtolower($submissionId);
    $lineId = null;
    if (array_key_exists('lineId', $data)) {
        if (!is_string($data['lineId']) || !store_is_line_id($data['lineId'])) {
            throw new StoreHttpError(400, 'invalid_request');
        }
        $lineId = $data['lineId'];
    }

    // The client only names IDs. Scope comes from server configuration, and
    // the snapshot comes from the service, never from the browser payload.
    $verified = store_fetch_verified_line($config, $sessionId, $submissionId);

    store_session_start();
    $lines = store_cart_lines($config);

    if ($lineId !== null) {
        $index = null;
        foreach ($lines as $position => $line) {
            if (($line['lineId'] ?? null) === $lineId) {
                $index = $position;
                break;
            }
        }
        if ($index === null) {
            throw new StoreHttpError(404, 'line_not_found');
        }
        $lines[$index] = array_merge(['lineId' => $lineId], $verified);
        store_cart_save($config, $lines);
        $resultLineId = $lineId;
        $updated = true;
    } else {
        foreach ($lines as $line) {
            if (
                ($line['submissionId'] ?? null) === $verified['submissionId']
                && ($line['sessionId'] ?? null) === $verified['sessionId']
            ) {
                $resultLineId = $line['lineId'];
                $updated = false;
                store_send_json(200, [
                    'ok' => true,
                    'lineId' => $resultLineId,
                    'updated' => false,
                    'lineCount' => count($lines),
                    'submissionId' => $verified['submissionId'],
                ]);
            }
        }
        $resultLineId = store_uuid_v4();
        $lines[] = array_merge(['lineId' => $resultLineId], $verified);
        store_cart_save($config, $lines);
        $updated = false;
    }

    store_send_json(200, [
        'ok' => true,
        'lineId' => $resultLineId,
        'updated' => $updated,
        'lineCount' => count($lines),
        'submissionId' => $verified['submissionId'],
    ]);
}
