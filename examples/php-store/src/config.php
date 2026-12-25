<?php
declare(strict_types=1);

const STORE_DEFAULT_SERVICE_URL = 'http://127.0.0.1:3001';
const STORE_DEFAULT_SHOP_ID = 'workshop-a';
const STORE_DEFAULT_VARIANT_ID = 'ring-56t';
const STORE_DEFAULT_PRODUCT_NAME = 'PASS QUEST 56T chainring';
const STORE_MAX_PROXY_REQUEST_BYTES = 2 * 1024 * 1024;
const STORE_MAX_PROXY_RESPONSE_BYTES = 32 * 1024 * 1024;
const STORE_MAX_CART_BODY_BYTES = 16 * 1024;
const STORE_MAX_ORDER_BODY_BYTES = 16 * 1024;
const STORE_MAX_ORDER_RESPONSE_BYTES = 256 * 1024;
const STORE_MAX_SUBMISSION_RESPONSE_BYTES = 8 * 1024 * 1024;
const STORE_MAX_WORKSHOP_RESPONSE_BYTES = 32 * 1024 * 1024;
const STORE_MAX_EXPORT_RESPONSE_BYTES = 32 * 1024 * 1024;

function store_env(string $name, string $default): string
{
    $value = getenv($name);
    if ($value === false || trim($value) === '') {
        return $default;
    }
    return trim($value);
}

function store_is_identifier(string $value): bool
{
    return strlen($value) >= 1
        && strlen($value) <= 200
        && preg_match('/^[A-Za-z0-9._~-]+$/', $value) === 1
        && preg_match('/^\.+$/', $value) !== 1;
}

function store_is_uuid(string $value): bool
{
    return preg_match(
        '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i',
        $value
    ) === 1;
}

function store_is_line_id(string $value): bool
{
    return strlen($value) >= 1
        && strlen($value) <= 64
        && preg_match('/^[A-Za-z0-9._~-]+$/', $value) === 1
        && preg_match('/^\.+$/', $value) !== 1;
}

function store_is_hex_color(mixed $value): bool
{
    return is_string($value) && preg_match('/^#[0-9a-fA-F]{6}$/', $value) === 1;
}

/**
 * Read the optional server-only merchant token for order confirmation. The
 * token is never rendered, logged, stored in the PHP session or forwarded by
 * the anonymous browser proxy; it is sent only as the Authorization header of
 * the server-to-service order confirmation POST. Blank or control-character
 * values are treated as not configured.
 */
function store_merchant_token(): ?string
{
    $value = getenv('MERCHANT_TOKEN');
    if ($value === false) {
        return null;
    }
    $token = trim($value);
    if ($token === '' || preg_match('/[\x00-\x1F\x7F]/', $token) === 1) {
        return null;
    }
    return $token;
}

/**
 * Read storefront configuration from the environment. No secrets are built in;
 * the service URL, shop and variant identifiers are server-side configuration.
 *
 * @return array{serviceUrl:string, shopId:string, variantId:string, productName:string, embedDistDir:string}
 */
function store_config(): array
{
    $serviceUrl = rtrim(store_env('SERVICE_URL', STORE_DEFAULT_SERVICE_URL), '/');
    $parts = parse_url($serviceUrl);
    if (
        !is_array($parts)
        || !isset($parts['scheme'], $parts['host'])
        || !in_array(strtolower((string) $parts['scheme']), ['http', 'https'], true)
    ) {
        throw new RuntimeException('SERVICE_URL must be an http(s) URL.');
    }
    $shopId = store_env('SHOP_ID', STORE_DEFAULT_SHOP_ID);
    $variantId = store_env('VARIANT_ID', STORE_DEFAULT_VARIANT_ID);
    if (!store_is_identifier($shopId) || !store_is_identifier($variantId)) {
        throw new RuntimeException('SHOP_ID and VARIANT_ID must be URL-safe identifiers.');
    }
    $productName = store_env('PRODUCT_NAME', STORE_DEFAULT_PRODUCT_NAME);
    $defaultDist = dirname(__DIR__, 3) . DIRECTORY_SEPARATOR . 'dist';
    return [
        'serviceUrl' => $serviceUrl,
        'shopId' => $shopId,
        'variantId' => $variantId,
        'productName' => $productName,
        'embedDistDir' => store_env('EMBED_DIST_DIR', $defaultDist),
    ];
}
