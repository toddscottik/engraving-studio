<?php
declare(strict_types=1);

// Order confirmation state is namespaced by the configured shop and variant,
// like cart state, so two storefronts sharing a browser cookie jar cannot read
// or replay each other's order id or confirmation summary.
function store_order_key(array $config): string
{
    return 'engraving_order_v1_' . hash('sha256', $config['shopId'] . "\0" . $config['variantId']);
}

function store_confirmation_key(array $config): string
{
    return 'engraving_order_confirmation_v1_'
        . hash('sha256', $config['shopId'] . "\0" . $config['variantId']);
}

function store_order_id(array $config): ?string
{
    $value = $_SESSION[store_order_key($config)] ?? null;
    if (!is_string($value) || !store_is_uuid($value)) {
        return null;
    }
    return strtolower($value);
}

function store_ensure_order_id(array $config): string
{
    $existing = store_order_id($config);
    if ($existing !== null) {
        $_SESSION[store_order_key($config)] = $existing;
        return $existing;
    }
    $orderId = store_uuid_v4();
    $_SESSION[store_order_key($config)] = $orderId;
    return $orderId;
}

/**
 * Build the exact service-compatible line mapping from server-verified cart
 * lines only. Browser input never supplies any of these values.
 *
 * @param list<array<string, mixed>> $cartLines
 * @return array<string, array{orderLineId:string, submissionId:string, variantId:string, sessionId:string, revisionId:string}>
 */
function store_order_lines_from_cart(array $config, array $cartLines): array
{
    $byId = [];
    foreach ($cartLines as $line) {
        $orderLineId = $line['lineId'] ?? null;
        $submissionId = $line['submissionId'] ?? null;
        $sessionId = $line['sessionId'] ?? null;
        $revisionId = $line['revisionId'] ?? null;
        if (
            !is_string($orderLineId)
            || !store_is_identifier($orderLineId)
            || !is_string($submissionId)
            || !store_is_uuid($submissionId)
            || !is_string($sessionId)
            || !store_is_uuid($sessionId)
            || !is_string($revisionId)
            || !store_is_uuid($revisionId)
            || isset($byId[$orderLineId])
        ) {
            throw new RuntimeException('A stored cart line is missing valid binding fields.');
        }
        $byId[$orderLineId] = [
            'orderLineId' => $orderLineId,
            'submissionId' => strtolower($submissionId),
            'variantId' => $config['variantId'],
            'sessionId' => strtolower($sessionId),
            'revisionId' => strtolower($revisionId),
        ];
    }
    return $byId;
}

/**
 * Validate and sanitize the service confirmation response (or a previously
 * stored confirmation) into the exact fields displayed and stored.
 *
 * @param array<string, array<string, string>>|null $expectedById
 * @return array{shopId:string, orderId:string, confirmedBy:string, confirmedAt:string, lines:list<array{orderLineId:string, submissionId:string, variantId:string, sessionId:string, revisionId:string}>}|null
 */
function store_normalize_confirmation(
    mixed $value,
    array $config,
    string $expectedOrderId,
    ?array $expectedById
): ?array {
    if (!is_array($value)) {
        return null;
    }
    $shopId = $value['shopId'] ?? null;
    $orderId = $value['orderId'] ?? null;
    $confirmedBy = $value['confirmedBy'] ?? null;
    $confirmedAt = $value['confirmedAt'] ?? null;
    $rawLines = $value['lines'] ?? null;
    if (
        !is_string($shopId)
        || $shopId !== $config['shopId']
        || !is_string($orderId)
        || !store_is_uuid($orderId)
        || strtolower($orderId) !== strtolower($expectedOrderId)
        || !is_string($confirmedBy)
        || trim($confirmedBy) === ''
        || strlen($confirmedBy) > 1024
        || preg_match('/[\x00-\x1F\x7F]/', $confirmedBy) === 1
        || !is_string($confirmedAt)
        || trim($confirmedAt) === ''
        || strlen($confirmedAt) > 64
        || preg_match('/[\x00-\x1F\x7F]/', $confirmedAt) === 1
        || strtotime($confirmedAt) === false
        || !is_array($rawLines)
        || $rawLines === []
        || count($rawLines) > 100
    ) {
        return null;
    }
    if (array_keys($rawLines) !== range(0, count($rawLines) - 1)) {
        return null;
    }
    $lines = [];
    $seen = [];
    foreach ($rawLines as $rawLine) {
        if (!is_array($rawLine)) {
            return null;
        }
        $lineOrderId = $rawLine['orderLineId'] ?? null;
        $submissionId = $rawLine['submissionId'] ?? null;
        $variantId = $rawLine['variantId'] ?? null;
        $sessionId = $rawLine['sessionId'] ?? null;
        $revisionId = $rawLine['revisionId'] ?? null;
        if (
            !is_string($lineOrderId)
            || !store_is_identifier($lineOrderId)
            || isset($seen[$lineOrderId])
            || !is_string($submissionId)
            || !store_is_uuid($submissionId)
            || !is_string($variantId)
            || $variantId !== $config['variantId']
            || !is_string($sessionId)
            || !store_is_uuid($sessionId)
            || !is_string($revisionId)
            || !store_is_uuid($revisionId)
        ) {
            return null;
        }
        $seen[$lineOrderId] = true;
        $line = [
            'orderLineId' => $lineOrderId,
            'submissionId' => strtolower($submissionId),
            'variantId' => $variantId,
            'sessionId' => strtolower($sessionId),
            'revisionId' => strtolower($revisionId),
        ];
        if ($expectedById !== null) {
            $expected = $expectedById[$lineOrderId] ?? null;
            if (
                !is_array($expected)
                || ($expected['submissionId'] ?? null) !== $line['submissionId']
                || ($expected['variantId'] ?? null) !== $line['variantId']
                || ($expected['sessionId'] ?? null) !== $line['sessionId']
                || ($expected['revisionId'] ?? null) !== $line['revisionId']
            ) {
                return null;
            }
        }
        $lines[] = $line;
    }
    if ($expectedById !== null && count($lines) !== count($expectedById)) {
        return null;
    }
    usort($lines, static function (array $left, array $right): int {
        return strcmp($left['orderLineId'], $right['orderLineId']);
    });
    return [
        'shopId' => $shopId,
        'orderId' => strtolower($orderId),
        'confirmedBy' => $confirmedBy,
        'confirmedAt' => $confirmedAt,
        'lines' => $lines,
    ];
}

/**
 * @return array{shopId:string, orderId:string, confirmedBy:string, confirmedAt:string, lines:list<array{orderLineId:string, submissionId:string, variantId:string, sessionId:string, revisionId:string}>}|null
 */
function store_stored_confirmation(array $config): ?array
{
    $raw = $_SESSION[store_confirmation_key($config)] ?? null;
    $orderId = store_order_id($config);
    if (!is_array($raw) || $orderId === null) {
        return null;
    }
    return store_normalize_confirmation($raw, $config, $orderId, null);
}

function store_handle_order_request(array $config, string $method): void
{
    if ($method !== 'POST') {
        header('Allow: POST');
        throw new StoreHttpError(405, 'method_not_allowed');
    }
    if (!store_content_type_is_json()) {
        throw new StoreHttpError(415, 'unsupported_media_type');
    }
    $raw = store_read_raw_body(STORE_MAX_ORDER_BODY_BYTES);
    $trimmed = ltrim($raw);
    if ($trimmed === '') {
        throw new StoreHttpError(400, 'invalid_json');
    }
    try {
        $decoded = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new StoreHttpError(400, 'invalid_json');
    }
    if (!is_array($decoded) || $trimmed[0] !== '{') {
        throw new StoreHttpError(400, 'invalid_request');
    }
    foreach (array_keys($decoded) as $key) {
        if (!is_string($key)) {
            throw new StoreHttpError(400, 'invalid_request');
        }
    }
    if ($decoded !== []) {
        throw new StoreHttpError(400, 'invalid_request');
    }

    $token = store_merchant_token();
    if ($token === null) {
        throw new StoreHttpError(503, 'merchant_not_configured');
    }

    store_session_start();
    if (session_status() !== PHP_SESSION_ACTIVE) {
        throw new StoreHttpError(503, 'order_persistence_failed');
    }
    $lines = store_cart_lines($config);
    if ($lines === []) {
        throw new StoreHttpError(400, 'empty_cart');
    }
    $orderId = store_ensure_order_id($config);
    $sessionId = session_id();
    if (
        !is_string($sessionId)
        || $sessionId === ''
        || ($_SESSION[store_order_key($config)] ?? null) !== $orderId
    ) {
        throw new StoreHttpError(503, 'order_persistence_failed');
    }
    $expectedById = store_order_lines_from_cart($config, $lines);
    $payload = [
        'shopId' => $config['shopId'],
        'lines' => array_values($expectedById),
    ];
    $encoded = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($encoded === false) {
        throw new RuntimeException('Order request encoding failed.');
    }
    $path = '/shops/' . rawurlencode($config['shopId'])
        . '/orders/' . rawurlencode($orderId)
        . '/confirmation';
    // Persist the scoped order id before the upstream request so an
    // interruption after the service commits still replays the same order.
    if (!store_session_persist_and_close()) {
        throw new StoreHttpError(503, 'order_persistence_failed');
    }
    // session_write_close()/status alone do not prove durable storage with a
    // failing session handler write callback. Reopen the same session id and
    // verify the persisted order id, then discard read-only without writing.
    if (!store_session_reopen($sessionId)) {
        store_session_discard_and_close();
        throw new StoreHttpError(503, 'order_persistence_failed');
    }
    if (
        ($_SESSION[store_order_key($config)] ?? null) !== $orderId
        || store_order_id($config) !== $orderId
    ) {
        store_session_discard_and_close();
        throw new StoreHttpError(503, 'order_persistence_failed');
    }
    if (!store_session_discard_and_close()) {
        throw new StoreHttpError(503, 'order_persistence_failed');
    }
    try {
        $response = store_service_request(
            $config,
            'POST',
            $path,
            $encoded,
            'application/json',
            STORE_MAX_ORDER_RESPONSE_BYTES,
            10,
            $token
        );
    } catch (StoreUpstreamError $error) {
        store_send_json(502, ['ok' => false, 'error' => 'service_unavailable']);
        return;
    }

    $upstreamStatus = $response['status'];
    $upstreamBody = null;
    try {
        $upstreamBody = json_decode($response['body'], true, 64, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        $upstreamBody = null;
    }

    if ($upstreamStatus === 200 || $upstreamStatus === 201) {
        $confirmation = store_normalize_confirmation($upstreamBody, $config, $orderId, $expectedById);
        if ($confirmation === null) {
            store_send_json(502, ['ok' => false, 'error' => 'service_unavailable']);
            return;
        }
        // The session was closed for the upstream call; reopen the same session
        // and persist the confirmation summary before reporting success.
        if (!store_session_reopen($sessionId)) {
            store_session_discard_and_close();
            throw new StoreHttpError(503, 'order_persistence_failed');
        }
        $_SESSION[store_confirmation_key($config)] = $confirmation;
        if (!store_session_persist_and_close()) {
            throw new StoreHttpError(503, 'order_persistence_failed');
        }
        // Reopen once more and verify the durable stored confirmation matches
        // the validated response; never report success for an unsaved summary.
        if (!store_session_reopen($sessionId)) {
            store_session_discard_and_close();
            throw new StoreHttpError(503, 'order_persistence_failed');
        }
        $storedConfirmation = store_stored_confirmation($config);
        if ($storedConfirmation === null || $storedConfirmation !== $confirmation) {
            store_session_discard_and_close();
            throw new StoreHttpError(503, 'order_persistence_failed');
        }
        if (!store_session_discard_and_close()) {
            throw new StoreHttpError(503, 'order_persistence_failed');
        }
        store_send_json(200, [
            'ok' => true,
            'status' => $upstreamStatus,
            'orderId' => $confirmation['orderId'],
            'confirmedBy' => $confirmation['confirmedBy'],
            'confirmedAt' => $confirmation['confirmedAt'],
            'lines' => $confirmation['lines'],
        ]);
        return;
    }

    $errorCode = '';
    if (is_array($upstreamBody) && isset($upstreamBody['error']) && is_string($upstreamBody['error'])) {
        $errorCode = $upstreamBody['error'];
    }
    if (
        $upstreamStatus === 409
        && in_array(
            $errorCode,
            ['order_conflict', 'order_line_conflict', 'variant_mismatch', 'session_mismatch', 'revision_mismatch'],
            true
        )
    ) {
        $errorBody = ['ok' => false, 'error' => $errorCode];
        if ($errorCode === 'order_line_conflict') {
            $lineId = $upstreamBody['orderLineId'] ?? null;
            if (is_string($lineId) && store_is_identifier($lineId)) {
                $errorBody['orderLineId'] = $lineId;
            }
        }
        store_send_json(409, $errorBody);
        return;
    }
    if ($upstreamStatus === 404 && $errorCode === 'submission_not_found') {
        store_send_json(404, ['ok' => false, 'error' => 'submission_not_found']);
        return;
    }
    store_send_json(502, ['ok' => false, 'error' => 'service_unavailable']);
}
