<?php
declare(strict_types=1);

/**
 * Allowlisted reproduction reason codes from the service evaluator, in the
 * deterministic order the service emits them.
 *
 * @return list<string>
 */
function store_workshop_issue_codes(): array
{
    return [
        'submission_missing',
        'submission_invalid',
        'revision_missing',
        'revision_invalid',
        'archived_asset_missing',
        'archived_asset_mismatch',
        'pinned_font_invalid',
        'preset_mismatch',
        'geometry_mismatch',
        'item_fit_invalid',
    ];
}

function store_workshop_is_list(array $value): bool
{
    if ($value === []) {
        return true;
    }
    return array_keys($value) === range(0, count($value) - 1);
}

function store_workshop_persisted_text(mixed $value): ?string
{
    if (!is_string($value)) {
        return null;
    }
    if (preg_match('//u', $value) !== 1) {
        return null;
    }
    if (str_contains($value, "\0")) {
        return null;
    }
    return $value;
}

function store_workshop_persisted_nonempty(mixed $value): ?string
{
    $text = store_workshop_persisted_text($value);
    return $text !== null && $text !== '' ? $text : null;
}

function store_workshop_code_points(string $value): int
{
    $count = preg_match_all('/./us', $value);
    return $count === false ? PHP_INT_MAX : $count;
}

function store_workshop_code_units(string $value): int
{
    $units = preg_match_all('/[\x{10000}-\x{10FFFF}]|./us', $value);
    if ($units === false) {
        return PHP_INT_MAX;
    }
    $astral = preg_match_all('/[\x{10000}-\x{10FFFF}]/us', $value);
    return $astral === false ? PHP_INT_MAX : $units + $astral;
}

// Explicit ECMAScript String.prototype.trim whitespace + line terminators.
// U+0085 NEL and all other non-listed code points are NOT whitespace here.
function store_workshop_is_blank(string $value): bool
{
    return preg_match(
        '/^[\x{0009}\x{000A}\x{000B}\x{000C}\x{000D}\x{0020}\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]*$/u',
        $value
    ) === 1;
}

function store_workshop_service_label(mixed $value, int $maxCodeUnits): ?string
{
    $text = store_workshop_persisted_text($value);
    if ($text === null || store_workshop_is_blank($text)) {
        return null;
    }
    if (preg_match('/[\x00-\x1F\x7F]/', $text) === 1) {
        return null;
    }
    if (store_workshop_code_units($text) > $maxCodeUnits) {
        return null;
    }
    return $text;
}

function store_workshop_timestamp(mixed $value): ?string
{
    $text = store_workshop_persisted_text($value);
    if ($text === null || strlen($text) > 64 || store_workshop_is_blank($text)) {
        return null;
    }
    if (preg_match('/[\x00-\x1F\x7F]/', $text) === 1) {
        return null;
    }
    if (strtotime($text) === false) {
        return null;
    }
    return $text;
}

function store_workshop_number(mixed $value): ?float
{
    return store_preview_number($value);
}

function store_workshop_bounds(mixed $value): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    $x = store_workshop_number($value['x'] ?? null);
    $y = store_workshop_number($value['y'] ?? null);
    $width = store_workshop_number($value['width'] ?? null);
    $height = store_workshop_number($value['height'] ?? null);
    if ($x === null || $y === null || $width === null || $height === null) {
        return null;
    }
    if ($width < 0 || $height < 0) {
        return null;
    }
    return ['x' => $x, 'y' => $y, 'width' => $width, 'height' => $height];
}

function store_workshop_identity(mixed $value): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    $keys = array_keys($value);
    if (
        count($keys) !== 2
        || !in_array('id', $keys, true)
        || !in_array('name', $keys, true)
    ) {
        return null;
    }
    $id = store_workshop_persisted_text($value['id'] ?? null);
    $name = store_workshop_persisted_text($value['name'] ?? null);
    if ($id === null || $name === null) {
        return null;
    }
    // Identity schema limits in the service content model (UTF-16 code units).
    if (store_workshop_code_units($id) > 128 || store_workshop_code_units($name) > 256) {
        return null;
    }
    return ['id' => $id, 'name' => $name];
}

function store_workshop_finish(mixed $value, ?string $finishId): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    $allowedKeys = ['id', 'name', 'color'];
    $keys = array_keys($value);
    if (count($keys) < 2 || count($keys) > 3) {
        return null;
    }
    foreach ($keys as $key) {
        if (!is_string($key) || !in_array($key, $allowedKeys, true)) {
            return null;
        }
    }
    $id = store_workshop_persisted_nonempty($value['id'] ?? null);
    $name = store_workshop_persisted_text($value['name'] ?? null);
    if ($id === null || $name === null || $finishId === null || $id !== $finishId) {
        return null;
    }
    $safe = ['id' => $id, 'name' => $name];
    if (array_key_exists('color', $value)) {
        if (!store_is_hex_color($value['color'])) {
            return null;
        }
        $safe['color'] = $value['color'];
    }
    return $safe;
}

function store_workshop_has_exact_keys(array $value, array $keys): bool
{
    if (count($value) !== count($keys)) {
        return false;
    }
    foreach ($keys as $key) {
        if (!array_key_exists($key, $value)) {
            return false;
        }
    }
    return true;
}

function store_workshop_placement(mixed $value): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    if (!store_workshop_has_exact_keys($value, [
        'layerId',
        'x',
        'y',
        'rotation',
        'size',
        'curved',
        'direction',
        'radius',
        'spacing',
    ])) {
        return null;
    }
    $layerId = store_workshop_persisted_nonempty($value['layerId'] ?? null);
    $x = store_workshop_number($value['x'] ?? null);
    $y = store_workshop_number($value['y'] ?? null);
    $rotation = store_workshop_number($value['rotation'] ?? null);
    $size = store_workshop_number($value['size'] ?? null);
    $radius = store_workshop_number($value['radius'] ?? null);
    $spacing = store_workshop_number($value['spacing'] ?? null);
    $curved = $value['curved'] ?? null;
    $direction = $value['direction'] ?? null;
    if (
        $layerId === null
        || $x === null
        || $y === null
        || $rotation === null
        || $size === null
        || $radius === null
        || $spacing === null
        || !is_bool($curved)
        || !in_array($direction, ['up', 'down'], true)
    ) {
        return null;
    }
    return [
        'layerId' => $layerId,
        'x' => $x,
        'y' => $y,
        'rotation' => $rotation,
        'size' => $size,
        'curved' => $curved,
        'direction' => $direction,
        'radius' => $radius,
        'spacing' => $spacing,
    ];
}

function store_workshop_preview(mixed $value): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    $targetLayerId = store_workshop_persisted_nonempty($value['targetLayerId'] ?? null);
    $name = store_workshop_persisted_text($value['name'] ?? null);
    $placement = store_workshop_placement($value['placement'] ?? null);
    $rawLayers = $value['layers'] ?? null;
    if (
        $targetLayerId === null
        || $name === null
        || $placement === null
        || !is_array($rawLayers)
        || !store_workshop_is_list($rawLayers)
        || count($rawLayers) > 1000
    ) {
        return null;
    }
    $layers = [];
    foreach ($rawLayers as $rawLayer) {
        if (!is_array($rawLayer) || store_workshop_is_list($rawLayer)) {
            return null;
        }
        if (!store_workshop_has_exact_keys($rawLayer, [
            'layerId',
            'type',
            'paths',
            'bounds',
            'baseline',
            'valid',
            'error',
        ])) {
            return null;
        }
        $layerId = store_workshop_persisted_nonempty($rawLayer['layerId'] ?? null);
        $type = $rawLayer['type'] ?? null;
        $rawPaths = $rawLayer['paths'] ?? null;
        $valid = $rawLayer['valid'] ?? null;
        $error = store_workshop_persisted_text($rawLayer['error'] ?? null);
        if (
            $layerId === null
            || !in_array($type, ['text', 'drawing', 'svg'], true)
            || !is_array($rawPaths)
            || !store_workshop_is_list($rawPaths)
            || !is_bool($valid)
            || $error === null
        ) {
            return null;
        }
        $paths = [];
        foreach ($rawPaths as $path) {
            $safePath = store_workshop_persisted_text($path);
            if ($safePath === null) {
                return null;
            }
            $paths[] = $safePath;
        }
        $bounds = null;
        if (array_key_exists('bounds', $rawLayer) && $rawLayer['bounds'] !== null) {
            $bounds = store_workshop_bounds($rawLayer['bounds']);
            if ($bounds === null) {
                return null;
            }
        }
        $baseline = null;
        if ($rawLayer['baseline'] !== null) {
            $rawBaseline = $rawLayer['baseline'];
            if (!is_array($rawBaseline) || store_workshop_is_list($rawBaseline)) {
                return null;
            }
            if (!store_workshop_has_exact_keys($rawBaseline, ['length', 'descent'])) {
                return null;
            }
            $length = store_workshop_number($rawBaseline['length'] ?? null);
            $descent = store_workshop_number($rawBaseline['descent'] ?? null);
            if ($length === null || $descent === null) {
                return null;
            }
            $baseline = ['length' => $length, 'descent' => $descent];
        }
        $layers[] = [
            'layerId' => $layerId,
            'type' => $type,
            'paths' => $paths,
            'bounds' => $bounds,
            'baseline' => $baseline,
            'valid' => $valid,
            'error' => $error,
        ];
    }
    return [
        'targetLayerId' => $targetLayerId,
        'name' => $name,
        'placement' => $placement,
        'layers' => $layers,
    ];
}

/**
 * @return list<string>
 */
function store_workshop_shopper_blocker_codes(): array
{
    return [
        'example-only',
        'blank',
        'over-limit',
        'stale-name',
        'invalid-target',
        'font',
        'finish',
        'uncalibrated',
        'no-area',
        'empty-area',
        'out-of-area',
        'invalid-artwork',
    ];
}

/**
 * @return list<string>
 */
function store_workshop_edit_rejection_reasons(): array
{
    return [
        'permission',
        'fixed-art',
        'unknown-layer',
        'unsupported-layer',
        'invalid-value',
        'font',
        'finish',
        'wording',
        'malformed',
    ];
}

function store_workshop_fit_blocker(mixed $value): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    $code = $value['code'] ?? null;
    if (!is_string($code)) {
        return null;
    }
    if (in_array($code, store_workshop_shopper_blocker_codes(), true)) {
        if (!store_workshop_has_exact_keys($value, ['code'])
            && !store_workshop_has_exact_keys($value, ['code', 'layerId'])) {
            return null;
        }
        $blocker = ['code' => $code];
        if (array_key_exists('layerId', $value)) {
            $layerId = store_workshop_persisted_text($value['layerId']);
            if ($layerId === null) {
                return null;
            }
            $blocker['layerId'] = $layerId;
        }
        return $blocker;
    }
    if ($code !== 'edit-rejected') {
        return null;
    }
    $keys = array_keys($value);
    $allowedKeys = ['code', 'editIndex', 'editType', 'reason', 'message', 'layerId'];
    $requiredKeys = ['code', 'editIndex', 'editType', 'reason', 'message'];
    foreach ($requiredKeys as $key) {
        if (!array_key_exists($key, $value)) {
            return null;
        }
    }
    foreach ($keys as $key) {
        if (!is_string($key) || !in_array($key, $allowedKeys, true)) {
            return null;
        }
    }
    $editIndex = $value['editIndex'];
    $editType = store_workshop_persisted_text($value['editType']);
    $reason = $value['reason'];
    $message = store_workshop_persisted_text($value['message']);
    if (
        !is_int($editIndex)
        || $editIndex < 0
        || $editType === null
        || !is_string($reason)
        || !in_array($reason, store_workshop_edit_rejection_reasons(), true)
        || $message === null
    ) {
        return null;
    }
    $blocker = ['code' => $code];
    if (array_key_exists('layerId', $value)) {
        $layerId = store_workshop_persisted_text($value['layerId']);
        if ($layerId === null) {
            return null;
        }
        $blocker['layerId'] = $layerId;
    }
    return $blocker;
}

function store_workshop_fit(mixed $value): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    $valid = $value['valid'] ?? null;
    $rawBlockers = $value['blockers'] ?? null;
    $rawAffected = $value['affectedLetters'] ?? null;
    $rawLayers = $value['layers'] ?? null;
    if (
        !is_bool($valid)
        || !is_array($rawBlockers)
        || !store_workshop_is_list($rawBlockers)
        || count($rawBlockers) > 1000
        || !is_array($rawAffected)
        || !store_workshop_is_list($rawAffected)
        || count($rawAffected) > 10000
        || !is_array($rawLayers)
        || !store_workshop_is_list($rawLayers)
        || count($rawLayers) > 1000
    ) {
        return null;
    }
    $blockers = [];
    foreach ($rawBlockers as $rawBlocker) {
        $blocker = store_workshop_fit_blocker($rawBlocker);
        if ($blocker === null) {
            return null;
        }
        $blockers[] = $blocker;
    }
    $affected = [];
    foreach ($rawAffected as $rawLetter) {
        if (!is_array($rawLetter) || store_workshop_is_list($rawLetter)) {
            return null;
        }
        if (!store_workshop_has_exact_keys($rawLetter, ['layerId', 'index', 'char', 'outside'])) {
            return null;
        }
        $layerId = store_workshop_persisted_nonempty($rawLetter['layerId'] ?? null);
        $index = $rawLetter['index'] ?? null;
        $char = store_workshop_persisted_text($rawLetter['char'] ?? null);
        $outside = store_workshop_persisted_text($rawLetter['outside'] ?? null);
        if ($layerId === null || !is_int($index) || $index < 0 || $char === null || $outside === null) {
            return null;
        }
        $affected[] = [
            'layerId' => $layerId,
            'index' => $index,
            'char' => $char,
            'outside' => $outside,
        ];
    }
    $layers = [];
    foreach ($rawLayers as $rawLayer) {
        if (!is_array($rawLayer) || store_workshop_is_list($rawLayer)) {
            return null;
        }
        if (!store_workshop_has_exact_keys($rawLayer, [
            'layerId',
            'type',
            'valid',
            'error',
            'outsideCount',
            'bounds',
        ])) {
            return null;
        }
        $layerId = store_workshop_persisted_nonempty($rawLayer['layerId'] ?? null);
        $type = $rawLayer['type'] ?? null;
        $layerValid = $rawLayer['valid'] ?? null;
        $error = store_workshop_persisted_text($rawLayer['error'] ?? null);
        $outsideCount = $rawLayer['outsideCount'] ?? null;
        $bounds = null;
        if ($rawLayer['bounds'] !== null) {
            $bounds = store_workshop_bounds($rawLayer['bounds']);
            if ($bounds === null) {
                return null;
            }
        }
        if (
            $layerId === null
            || !in_array($type, ['text', 'drawing', 'svg'], true)
            || !is_bool($layerValid)
            || $error === null
            || !is_int($outsideCount)
            || $outsideCount < 0
        ) {
            return null;
        }
        $layers[] = [
            'layerId' => $layerId,
            'type' => $type,
            'valid' => $layerValid,
            'error' => $error,
            'outsideCount' => $outsideCount,
            'bounds' => $bounds,
        ];
    }
    return [
        'valid' => $valid,
        'blockers' => $blockers,
        'affectedLetters' => $affected,
        'layers' => $layers,
    ];
}

function store_workshop_machine_fit(mixed $value): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    $status = $value['status'] ?? null;
    $advisory = $value['advisory'] ?? null;
    $reviewRequired = $value['reviewRequired'] ?? null;
    if (
        !store_workshop_has_exact_keys($value, ['status', 'advisory', 'reviewRequired'])
        || !in_array($status, ['unknown', 'inside', 'outside'], true)
        || $advisory !== true
        || !is_bool($reviewRequired)
        || $reviewRequired !== ($status === 'outside')
    ) {
        return null;
    }
    return [
        'status' => $status,
        'advisory' => true,
        'reviewRequired' => $reviewRequired,
    ];
}

function store_workshop_revision(mixed $value, string $lineRevisionId): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    if (!store_workshop_has_exact_keys($value, [
        'revisionId',
        'publishedBy',
        'publishedAt',
        'contentSha256',
        'assetsSha256',
    ])) {
        return null;
    }
    $revisionId = $value['revisionId'] ?? null;
    $publishedBy = store_workshop_persisted_text($value['publishedBy'] ?? null);
    $publishedAt = store_workshop_timestamp($value['publishedAt'] ?? null);
    $contentSha256 = $value['contentSha256'] ?? null;
    $assetsSha256 = $value['assetsSha256'] ?? null;
    if (
        !is_string($revisionId)
        || !store_is_uuid($revisionId)
        || strtolower($revisionId) !== $lineRevisionId
        || $publishedBy === null
        || store_workshop_is_blank($publishedBy)
        || preg_match('/[\x00-\x1F\x7F]/', $publishedBy) === 1
        || $publishedAt === null
        || !is_string($contentSha256)
        || preg_match('/^[0-9a-f]{64}$/', $contentSha256) !== 1
        || !is_string($assetsSha256)
        || preg_match('/^[0-9a-f]{64}$/', $assetsSha256) !== 1
    ) {
        return null;
    }
    return [
        'revisionId' => strtolower($revisionId),
        'publishedBy' => $publishedBy,
        'publishedAt' => $publishedAt,
        'contentSha256' => $contentSha256,
        'assetsSha256' => $assetsSha256,
    ];
}

/**
 * @param array<string, mixed> $config
 */
function store_normalize_workshop(mixed $value, array $config, string $expectedOrderId): ?array
{
    if (!is_array($value) || store_workshop_is_list($value)) {
        return null;
    }
    $shopId = $value['shopId'] ?? null;
    $orderId = $value['orderId'] ?? null;
    $confirmedBy = store_workshop_service_label($value['confirmedBy'] ?? null, 200);
    $confirmedAt = store_workshop_timestamp($value['confirmedAt'] ?? null);
    $status = $value['status'] ?? null;
    $productionOutputAllowed = $value['productionOutputAllowed'] ?? null;
    $machineReviewRequired = $value['machineReviewRequired'] ?? null;
    $rawLines = $value['lines'] ?? null;
    if (
        !is_string($shopId)
        || $shopId !== $config['shopId']
        || !is_string($orderId)
        || !store_is_uuid($orderId)
        || strtolower($orderId) !== strtolower($expectedOrderId)
        || $confirmedBy === null
        || $confirmedAt === null
        || !in_array($status, ['ready', 'hold_review'], true)
        || !is_bool($productionOutputAllowed)
        || !is_bool($machineReviewRequired)
        || !is_array($rawLines)
        || !store_workshop_is_list($rawLines)
        || count($rawLines) < 1
        || count($rawLines) > 100
    ) {
        return null;
    }

    $allowedIssues = store_workshop_issue_codes();
    $lines = [];
    $seenOrderLineIds = [];
    foreach ($rawLines as $rawLine) {
        if (!is_array($rawLine) || store_workshop_is_list($rawLine)) {
            return null;
        }
        $orderLineId = $rawLine['orderLineId'] ?? null;
        $submissionId = $rawLine['submissionId'] ?? null;
        $sessionId = $rawLine['sessionId'] ?? null;
        $variantId = $rawLine['variantId'] ?? null;
        $revisionId = $rawLine['revisionId'] ?? null;
        if (
            !is_string($orderLineId)
            || !store_is_identifier($orderLineId)
            || isset($seenOrderLineIds[$orderLineId])
            || !is_string($submissionId)
            || !store_is_uuid($submissionId)
            || !is_string($sessionId)
            || !store_is_uuid($sessionId)
            || !is_string($variantId)
            || !store_is_identifier($variantId)
            || !is_string($revisionId)
            || !store_is_uuid($revisionId)
        ) {
            return null;
        }
        $seenOrderLineIds[$orderLineId] = true;
        $lineRevisionId = strtolower($revisionId);

        $name = null;
        if (array_key_exists('name', $rawLine) && $rawLine['name'] !== null) {
            $name = store_workshop_persisted_text($rawLine['name']);
            if (
                $name === null
                || store_workshop_is_blank($name)
                || store_workshop_code_points($name) > 128
            ) {
                return null;
            }
        } elseif (!array_key_exists('name', $rawLine)) {
            return null;
        }
        $finishId = null;
        if (array_key_exists('finishId', $rawLine) && $rawLine['finishId'] !== null) {
            $finishId = store_workshop_persisted_text($rawLine['finishId']);
            if (
                $finishId === null
                || store_workshop_is_blank($finishId)
                || store_workshop_code_points($finishId) > 128
            ) {
                return null;
            }
        } elseif (!array_key_exists('finishId', $rawLine)) {
            return null;
        }
        $finish = null;
        if (array_key_exists('finish', $rawLine) && $rawLine['finish'] !== null) {
            $finish = store_workshop_finish($rawLine['finish'], $finishId);
            if ($finish === null) {
                return null;
            }
        } elseif (!array_key_exists('finish', $rawLine)) {
            return null;
        }
        if ($finish !== null && $finishId === null) {
            return null;
        }
        $targetLayerId = null;
        if (array_key_exists('targetLayerId', $rawLine) && $rawLine['targetLayerId'] !== null) {
            $targetLayerId = store_workshop_persisted_nonempty($rawLine['targetLayerId']);
            if ($targetLayerId === null) {
                return null;
            }
        } elseif (!array_key_exists('targetLayerId', $rawLine)) {
            return null;
        }
        $submissionCreatedAt = null;
        if (array_key_exists('submissionCreatedAt', $rawLine) && $rawLine['submissionCreatedAt'] !== null) {
            $submissionCreatedAt = store_workshop_timestamp($rawLine['submissionCreatedAt']);
            if ($submissionCreatedAt === null) {
                return null;
            }
        } elseif (!array_key_exists('submissionCreatedAt', $rawLine)) {
            return null;
        }
        $variant = null;
        if (array_key_exists('variant', $rawLine) && $rawLine['variant'] !== null) {
            $variant = store_workshop_identity($rawLine['variant']);
            if ($variant === null) {
                return null;
            }
        } elseif (!array_key_exists('variant', $rawLine)) {
            return null;
        }
        $face = null;
        if (array_key_exists('face', $rawLine) && $rawLine['face'] !== null) {
            $face = store_workshop_identity($rawLine['face']);
            if ($face === null) {
                return null;
            }
        } elseif (!array_key_exists('face', $rawLine)) {
            return null;
        }
        $revision = null;
        if (array_key_exists('revision', $rawLine) && $rawLine['revision'] !== null) {
            $revision = store_workshop_revision($rawLine['revision'], $lineRevisionId);
            if ($revision === null) {
                return null;
            }
        } elseif (!array_key_exists('revision', $rawLine)) {
            return null;
        }
        $preview = null;
        if (array_key_exists('preview', $rawLine) && $rawLine['preview'] !== null) {
            $preview = store_workshop_preview($rawLine['preview']);
            if ($preview === null) {
                return null;
            }
        } elseif (!array_key_exists('preview', $rawLine)) {
            return null;
        }
        $itemFit = null;
        if (array_key_exists('itemFit', $rawLine) && $rawLine['itemFit'] !== null) {
            $itemFit = store_workshop_fit($rawLine['itemFit']);
            if ($itemFit === null) {
                return null;
            }
        } elseif (!array_key_exists('itemFit', $rawLine)) {
            return null;
        }
        $machineFit = null;
        if (array_key_exists('machineFit', $rawLine) && $rawLine['machineFit'] !== null) {
            $machineFit = store_workshop_machine_fit($rawLine['machineFit']);
            if ($machineFit === null) {
                return null;
            }
        } elseif (!array_key_exists('machineFit', $rawLine)) {
            return null;
        }
        $reproducible = $rawLine['reproducible'] ?? null;
        $lineProductionOutputAllowed = $rawLine['productionOutputAllowed'] ?? null;
        $rawIssues = $rawLine['reproductionIssues'] ?? null;
        if (
            !is_bool($reproducible)
            || !is_bool($lineProductionOutputAllowed)
            || $lineProductionOutputAllowed !== $reproducible
            || !is_array($rawIssues)
            || !store_workshop_is_list($rawIssues)
            || count($rawIssues) > count($allowedIssues)
        ) {
            return null;
        }
        $issues = [];
        foreach ($rawIssues as $code) {
            if (!is_string($code) || !in_array($code, $allowedIssues, true) || in_array($code, $issues, true)) {
                return null;
            }
            $issues[] = $code;
        }
        if ($reproducible !== ($issues === [])) {
            return null;
        }
        if ($reproducible === true) {
            if (
                $name === null
                || $finishId === null
                || $finish === null
                || $finish['id'] !== $finishId
                || $targetLayerId === null
                || $submissionCreatedAt === null
                || $variant === null
                || $variant['id'] !== $variantId
                || $face === null
                || $revision === null
                || $revision['revisionId'] !== $lineRevisionId
                || $preview === null
                || $preview['targetLayerId'] !== $targetLayerId
                || $preview['name'] !== $name
                || $preview['placement']['layerId'] !== $targetLayerId
                || count($preview['layers']) < 1
                || $itemFit === null
                || $itemFit['valid'] !== true
                || $itemFit['blockers'] !== []
                || count($itemFit['layers']) < 1
                || $machineFit === null
            ) {
                return null;
            }
        }
        $lines[] = [
            'orderLineId' => $orderLineId,
            'submissionId' => strtolower($submissionId),
            'sessionId' => strtolower($sessionId),
            'variantId' => $variantId,
            'revisionId' => $lineRevisionId,
            'name' => $name,
            'finishId' => $finishId,
            'finish' => $finish,
            'targetLayerId' => $targetLayerId,
            'submissionCreatedAt' => $submissionCreatedAt,
            'variant' => $variant,
            'face' => $face,
            'revision' => $revision,
            'preview' => $preview,
            'itemFit' => $itemFit,
            'machineFit' => $machineFit,
            'reproducible' => $reproducible,
            'reproductionIssues' => $issues,
            'productionOutputAllowed' => $lineProductionOutputAllowed,
        ];
    }

    usort($lines, static function (array $left, array $right): int {
        return strcmp($left['orderLineId'], $right['orderLineId']);
    });
    $everyLineAllowed = true;
    $anyMachineReview = false;
    foreach ($lines as $line) {
        if ($line['productionOutputAllowed'] !== true) {
            $everyLineAllowed = false;
        }
        if ($line['machineFit'] !== null && $line['machineFit']['reviewRequired'] === true) {
            $anyMachineReview = true;
        }
    }
    if (
        $productionOutputAllowed !== ($status === 'ready')
        || $productionOutputAllowed !== $everyLineAllowed
        || $machineReviewRequired !== $anyMachineReview
    ) {
        return null;
    }

    return [
        'shopId' => $shopId,
        'orderId' => strtolower($orderId),
        'confirmedBy' => $confirmedBy,
        'confirmedAt' => $confirmedAt,
        'status' => $status,
        'productionOutputAllowed' => $productionOutputAllowed,
        'machineReviewRequired' => $machineReviewRequired,
        'lines' => $lines,
    ];
}

function store_workshop_machine_fit_text(array $machineFit): string
{
    $status = $machineFit['status'];
    $review = $machineFit['reviewRequired'] ? 'yes' : 'no';
    if ($status === 'outside') {
        return 'outside — known reach conflict flagged for workshop review (advisory; review required: '
            . $review . ')';
    }
    if ($status === 'inside') {
        return 'inside — fits the saved marking field (advisory; review required: ' . $review . ')';
    }
    return 'unknown — no marking field or measurement available (advisory; review required: ' . $review . ')';
}

/**
 * @param array<string, mixed> $config
 * @param array<string, mixed> $workshop
 */
function store_render_workshop_page(array $config, array $workshop): string
{
    $ready = $workshop['status'] === 'ready';
    $statusLabel = $ready ? 'Ready' : 'Hold for review — production output disabled';
    $statusClass = $ready ? 'ready' : 'hold';
    $machineReviewRequired = $workshop['machineReviewRequired'] ? 'true' : 'false';
    $machineSummary = $workshop['machineReviewRequired']
        ? 'Machine review required: a line has a known marking-field reach conflict (advisory; does not block production).'
        : 'No machine reach conflict flagged (machine fit remains advisory).';
    $html = '<!doctype html><html lang="en"><head><meta charset="UTF-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>Workshop order ' . store_e($workshop['orderId']) . ' · Storefront example</title>'
        . '<link rel="stylesheet" href="/store.css"></head>'
        . '<body class="store-body workshop-body"><main class="workshop-page">'
        . '<header class="workshop-header"><p class="kicker">Workshop order view · read-only</p>'
        . '<h1>Order <code data-workshop-order-id>' . store_e($workshop['orderId']) . '</code></h1>'
        . '<p class="product-meta">Shop <code>' . store_e($workshop['shopId']) . '</code> · Confirmed by '
        . '<strong>' . store_e($workshop['confirmedBy']) . '</strong> at <time datetime="'
        . store_e($workshop['confirmedAt']) . '">' . store_e($workshop['confirmedAt']) . '</time></p>'
        . '<p class="product-note">Read-only view of the approved order for the workshop. This demo does not '
        . 'edit or delete lines, confirm or change the order, or run checkout. Production SVG/PDF downloads '
        . 'appear only for lines verified as reproducible; held lines remain disabled.</p>'
        . '</header>'
        . '<section class="workshop-banner ' . store_e($statusClass) . '" data-workshop-status="'
        . store_e($workshop['status']) . '" data-production-output-allowed="'
        . ($workshop['productionOutputAllowed'] ? 'true' : 'false') . '" data-machine-review-required="'
        . $machineReviewRequired . '">'
        . '<h2>' . store_e($statusLabel) . '</h2>'
        . '<p>Production output allowed: <strong>'
        . ($workshop['productionOutputAllowed'] ? 'yes' : 'no') . '</strong> · Machine review required: <strong>'
        . ($workshop['machineReviewRequired'] ? 'yes' : 'no') . '</strong></p>'
        . '<p class="workshop-machine-summary">' . store_e($machineSummary) . '</p></section>'
        . '<section class="workshop-lines" aria-label="Order lines">';

    foreach ($workshop['lines'] as $line) {
        $name = $line['name'];
        $finish = $line['finish'];
        $finishId = $line['finishId'];
        $finishLabel = 'Unavailable';
        $swatch = '';
        if ($finish !== null) {
            $finishLabel = $finish['name'] . ' (' . $finish['id'] . ')';
            if (isset($finish['color']) && store_is_hex_color($finish['color'])) {
                $swatch = '<span class="finish-swatch" style="background-color: '
                    . store_e($finish['color']) . '" aria-hidden="true"></span>';
            }
        } elseif ($finishId !== null) {
            $finishLabel = $finishId . ' (snapshot unavailable)';
        }
        $variantLabel = $line['variant'] !== null
            ? $line['variant']['name'] . ' (' . $line['variant']['id'] . ')'
            : 'Unavailable';
        $faceLabel = $line['face'] !== null
            ? $line['face']['name'] . ' (' . $line['face']['id'] . ')'
            : 'Unavailable';
        $previewHtml = $line['preview'] !== null
            ? store_render_preview_svg([
                'name' => $name ?? 'Engraving',
                'finish' => $finish ?? [],
                'preview' => $line['preview'],
            ])
            : '<p class="preview-missing">Preview unavailable for this line.</p>';
        $revisionHtml = '<p class="workshop-refs">Pinned revision metadata unavailable.</p>';
        if ($line['revision'] !== null) {
            $revision = $line['revision'];
            $revisionHtml = '<div class="workshop-revision" data-pinned-revision="'
                . store_e($revision['revisionId']) . '">'
                . '<h3>Pinned revision</h3>'
                . '<p class="workshop-refs">Revision <code>' . store_e($revision['revisionId']) . '</code><br>'
                . 'Published by <strong>' . store_e($revision['publishedBy']) . '</strong> at <time datetime="'
                . store_e($revision['publishedAt']) . '">' . store_e($revision['publishedAt']) . '</time><br>'
                . 'Content SHA-256 <code>' . store_e($revision['contentSha256']) . '</code><br>'
                . 'Assets SHA-256 <code>' . store_e($revision['assetsSha256']) . '</code></p></div>';
        }
        $itemFitHtml = '<p>Item fit: unavailable.</p>';
        if ($line['itemFit'] !== null) {
            $fit = $line['itemFit'];
            $fitLabel = $fit['valid'] ? 'valid' : 'invalid';
            $blockerCodes = [];
            foreach ($fit['blockers'] as $blocker) {
                $blockerCodes[] = '<code>' . store_e($blocker['code']) . '</code>';
            }
            $itemFitHtml = '<div class="workshop-fit" data-item-fit="' . ($fit['valid'] ? 'valid' : 'invalid')
                . '"><h3>Item fit</h3><p>Item fit: <strong>' . store_e($fitLabel) . '</strong> · Blockers: '
                . count($fit['blockers']) . ($blockerCodes === [] ? '' : ' (' . implode(', ', $blockerCodes) . ')')
                . ' · Affected letters: ' . count($fit['affectedLetters']) . '</p>'
                . '<ul class="workshop-fit-layers">';
            foreach ($fit['layers'] as $fitLayer) {
                $itemFitHtml .= '<li>Layer <code>' . store_e($fitLayer['layerId']) . '</code> ('
                    . store_e($fitLayer['type']) . '): '
                    . ($fitLayer['valid'] ? 'valid' : 'invalid') . ' · outside ' . $fitLayer['outsideCount']
                    . '</li>';
            }
            $itemFitHtml .= '</ul></div>';
        }
        $machineFitHtml = '<p>Machine fit: unavailable.</p>';
        if ($line['machineFit'] !== null) {
            $machineFit = $line['machineFit'];
            $machineFitHtml = '<div class="workshop-machine-fit" data-machine-fit="'
                . store_e($machineFit['status']) . '" data-machine-review-required="'
                . ($machineFit['reviewRequired'] ? 'true' : 'false') . '"><h3>Machine fit</h3>'
                . '<p>Machine fit: <strong>' . store_e($machineFit['status']) . '</strong> — '
                . store_e(store_workshop_machine_fit_text($machineFit)) . '</p></div>';
        }
        $issuesHtml = '<p>Reproduction issues: none.</p>';
        if ($line['reproductionIssues'] !== []) {
            $issueItems = '';
            foreach ($line['reproductionIssues'] as $issue) {
                $issueItems .= '<li><code>' . store_e($issue) . '</code></li>';
            }
            $issuesHtml = '<div class="workshop-issues" data-reproduction-issues="'
                . store_e(implode(' ', $line['reproductionIssues'])) . '"><h3>Reproduction issues</h3>'
                . '<ul>' . $issueItems . '</ul></div>';
        }
        $exportHtml = '';
        if ($line['reproducible'] === true && $line['productionOutputAllowed'] === true) {
            $exportBase = '/workshop.php?orderId=' . rawurlencode($workshop['orderId'])
                . '&lineId=' . rawurlencode($line['orderLineId']);
            $svgHref = $exportBase . '&export=svg';
            $pdfHref = $exportBase . '&export=pdf';
            $exportHtml = '<div class="workshop-exports" data-export-available="true">'
                . '<h3>Production output</h3>'
                . '<p class="workshop-export-links">'
                . '<a class="export-link" data-export-link="svg" href="' . store_e($svgHref)
                . '" download>Download SVG artwork</a>'
                . '<a class="export-link" data-export-link="pdf" href="' . store_e($pdfHref)
                . '" download>Download placement PDF (1:1)</a>'
                . '</p></div>';
        } else {
            $exportHtml = '<p class="workshop-export-held" data-export-held="true">'
                . 'Production output is held for this line until reproduction succeeds. '
                . 'No download is available.</p>';
        }
        $html .= '<article class="workshop-line" data-workshop-line="' . store_e($line['orderLineId'])
            . '" data-reproducible="' . ($line['reproducible'] ? 'true' : 'false') . '">'
            . '<div class="workshop-preview">' . $previewHtml . '</div>'
            . '<div class="workshop-line-body">'
            . '<h2 class="workshop-line-name">' . ($name !== null ? store_e($name) : 'Name unavailable') . '</h2>'
            . '<p class="workshop-line-status">Line <code>' . store_e($line['orderLineId']) . '</code> · '
            . 'Reproducible: <strong>' . ($line['reproducible'] ? 'yes' : 'no') . '</strong> · '
            . 'Production output: <strong>'
            . ($line['productionOutputAllowed'] ? 'allowed' : 'disabled') . '</strong></p>'
            . '<p class="workshop-finish">'
            . ($swatch !== '' ? $swatch : '') . 'Finish: <strong>' . store_e($finishLabel) . '</strong></p>'
            . '<p class="workshop-meta">Variant: <strong>' . store_e($variantLabel) . '</strong><br>'
            . 'Face: <strong>' . store_e($faceLabel) . '</strong><br>'
            . 'Target layer: '
            . ($line['targetLayerId'] !== null ? '<code>' . store_e($line['targetLayerId']) . '</code>' : 'unavailable')
            . '<br>Submission created: '
            . ($line['submissionCreatedAt'] !== null
                ? '<time datetime="' . store_e($line['submissionCreatedAt']) . '">'
                    . store_e($line['submissionCreatedAt']) . '</time>'
                : 'unavailable') . '</p>'
            . '<p class="workshop-refs">Submission <code>' . store_e($line['submissionId']) . '</code><br>'
            . 'Session <code>' . store_e($line['sessionId']) . '</code> · Variant <code>'
            . store_e($line['variantId']) . '</code><br>'
            . 'Pinned revision <code>' . store_e($line['revisionId']) . '</code></p>'
            . $revisionHtml
            . $itemFitHtml
            . $machineFitHtml
            . $issuesHtml
            . $exportHtml
            . '</div></article>';
    }

    return $html . '</section></main></body></html>';
}

function store_workshop_export_filename(string $orderId, string $orderLineId, string $format): string
{
    $clean = static function (string $value): string {
        $sanitized = preg_replace('/[^A-Za-z0-9._-]/', '_', $value);
        if (!is_string($sanitized)) {
            $sanitized = '';
        }
        $sanitized = ltrim($sanitized, '.');
        if ($sanitized === '') {
            $sanitized = 'export';
        }
        return substr($sanitized, 0, 80);
    };
    return $clean($orderId) . '-' . $clean($orderLineId) . '-'
        . ($format === 'svg' ? 'artwork.svg' : 'placement.pdf');
}

function store_workshop_export_body_valid(string $format, string $body, int $maxBytes): bool
{
    if ($body === '' || strlen($body) > $maxBytes) {
        return false;
    }
    if ($format === 'svg') {
        return !str_contains($body, "\0")
            && preg_match('//u', $body) === 1
            && preg_match('/^<svg(?:\s|>)/', $body) === 1
            && str_ends_with($body, '</svg>');
    }
    return str_starts_with($body, '%PDF-')
        && str_contains(substr($body, -2048), '%%EOF');
}

function store_workshop_export_error_code(string $body): ?string
{
    try {
        $decoded = json_decode($body, true, 16, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        return null;
    }
    if (!is_array($decoded) || !isset($decoded['error']) || !is_string($decoded['error'])) {
        return null;
    }
    return $decoded['error'];
}

/**
 * @param array<string, mixed> $config
 */
function store_handle_workshop_export_request(
    array $config,
    string $orderId,
    string $orderLineId,
    string $format,
    ?string $token
): void {
    if ($token === null) {
        store_send_html(
            503,
            store_error_page(
                'The workshop order view is not configured on this server. Set the server-only MERCHANT_TOKEN process variable.'
            )
        );
        return;
    }
    $suffix = $format === 'svg' ? '/artwork.svg' : '/placement.pdf';
    $path = '/shops/' . rawurlencode($config['shopId'])
        . '/orders/' . rawurlencode($orderId)
        . '/lines/' . rawurlencode($orderLineId)
        . $suffix;
    try {
        $response = store_service_request(
            $config,
            'GET',
            $path,
            null,
            null,
            STORE_MAX_EXPORT_RESPONSE_BYTES,
            15,
            $token
        );
    } catch (StoreUpstreamError $error) {
        store_send_html(
            502,
            store_error_page('The production file is unavailable. The service could not be reached.')
        );
        return;
    }

    $upstreamStatus = $response['status'];
    if ($upstreamStatus === 200) {
        $expectedType = $format === 'svg' ? 'image/svg+xml; charset=utf-8' : 'application/pdf';
        if (
            strcasecmp(trim($response['contentType']), $expectedType) !== 0
            || !store_workshop_export_body_valid($format, $response['body'], STORE_MAX_EXPORT_RESPONSE_BYTES)
        ) {
            store_send_html(
                502,
                store_error_page('The production file is unavailable. The service returned an invalid response.')
            );
            return;
        }
        $filename = store_workshop_export_filename($orderId, $orderLineId, $format);
        http_response_code(200);
        header('Content-Type: ' . $expectedType);
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        header('Content-Length: ' . strlen($response['body']));
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        echo $response['body'];
        exit;
    }

    $errorCode = store_workshop_export_error_code($response['body']);
    if ($upstreamStatus === 404) {
        if ($errorCode === 'order_not_found') {
            store_send_html(404, store_error_page('Order not found.'));
            return;
        }
        if ($errorCode === 'line_not_found') {
            store_send_html(404, store_error_page('Order line not found.'));
            return;
        }
    }
    if ($upstreamStatus === 409) {
        if ($errorCode === 'reproduction_failed') {
            store_send_html(
                409,
                store_error_page(
                    'Production output is blocked because this order line could not be reproduced. Review the reproduction issues on the workshop view.'
                )
            );
            return;
        }
        if ($errorCode === 'export_failed') {
            store_send_html(
                409,
                store_error_page(
                    'Production output is blocked because the file could not be generated for this order line.'
                )
            );
            return;
        }
    }
    store_send_html(
        502,
        store_error_page('The production file is unavailable. The service returned an error.')
    );
}

/**
 * @param array<string, mixed> $config
 */
function store_handle_workshop_request(array $config, string $method): void
{
    if ($method !== 'GET') {
        header('Allow: GET');
        throw new StoreHttpError(405, 'method_not_allowed');
    }
    $rawOrderId = $_GET['orderId'] ?? null;
    if (!is_string($rawOrderId) || !store_is_uuid($rawOrderId)) {
        throw new StoreHttpError(400, 'bad_request');
    }
    $orderId = strtolower($rawOrderId);
    $hasLineId = array_key_exists('lineId', $_GET);
    $hasExport = array_key_exists('export', $_GET);
    if ($hasLineId || $hasExport) {
        $rawLineId = $_GET['lineId'] ?? null;
        $rawExport = $_GET['export'] ?? null;
        if (
            !is_string($rawLineId)
            || !store_is_identifier($rawLineId)
            || !is_string($rawExport)
            || !in_array($rawExport, ['svg', 'pdf'], true)
        ) {
            store_send_html(
                400,
                store_error_page('A valid orderId, lineId and export=svg|pdf query are required for a production download.')
            );
            return;
        }
        store_handle_workshop_export_request(
            $config,
            $orderId,
            $rawLineId,
            $rawExport,
            store_merchant_token()
        );
        return;
    }
    $token = store_merchant_token();
    if ($token === null) {
        store_send_html(
            503,
            store_error_page(
                'The workshop order view is not configured on this server. Set the server-only MERCHANT_TOKEN process variable.'
            )
        );
        return;
    }

    $path = '/shops/' . rawurlencode($config['shopId'])
        . '/orders/' . rawurlencode($orderId)
        . '/workshop';
    try {
        $response = store_service_request(
            $config,
            'GET',
            $path,
            null,
            null,
            STORE_MAX_WORKSHOP_RESPONSE_BYTES,
            15,
            $token
        );
    } catch (StoreUpstreamError $error) {
        store_send_html(
            502,
            store_error_page('The workshop order view is unavailable. The service could not be reached.')
        );
        return;
    }

    $upstreamStatus = $response['status'];
    $upstreamBody = null;
    try {
        $upstreamBody = json_decode($response['body'], true, 64, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        $upstreamBody = null;
    }

    if ($upstreamStatus === 404) {
        if (
            is_array($upstreamBody)
            && isset($upstreamBody['error'])
            && $upstreamBody['error'] === 'order_not_found'
        ) {
            store_send_html(404, store_error_page('Order not found.'));
            return;
        }
        store_send_html(502, store_error_page('The workshop order view is unavailable. The service returned an invalid response.'));
        return;
    }
    if ($upstreamStatus !== 200) {
        store_send_html(502, store_error_page('The workshop order view is unavailable. The service returned an error.'));
        return;
    }
    $trimmed = ltrim($response['body']);
    if ($trimmed === '' || $trimmed[0] !== '{' || !is_array($upstreamBody)) {
        store_send_html(502, store_error_page('The workshop order view is unavailable. The service returned an invalid response.'));
        return;
    }
    $workshop = store_normalize_workshop($upstreamBody, $config, $orderId);
    if ($workshop === null) {
        store_send_html(502, store_error_page('The workshop order view is unavailable. The service returned an invalid response.'));
        return;
    }
    store_send_html(200, store_render_workshop_page($config, $workshop));
}
