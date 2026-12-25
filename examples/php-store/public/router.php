<?php
declare(strict_types=1);

$storeBase = dirname(__DIR__);
require $storeBase . '/src/config.php';
require $storeBase . '/src/http.php';
require $storeBase . '/src/preview.php';
require $storeBase . '/src/cart.php';
require $storeBase . '/src/order.php';
require $storeBase . '/src/render.php';
require $storeBase . '/src/workshop.php';

$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
$path = parse_url($uri, PHP_URL_PATH);
if (!is_string($path) || $path === '') {
    $path = '/';
}
$isApi = $path === '/api/engraving' || str_starts_with($path, '/api/engraving/');
$isCart = $path === '/cart.php';
$isOrder = $path === '/order.php';
$isWorkshop = $path === '/workshop.php';

try {
    $config = store_config();

    if ($path === '/' || $path === '/index.php') {
        store_handle_product_page($config, $method);
        return;
    }
    if ($isCart) {
        store_handle_cart_request($config, $method);
        return;
    }
    if ($isOrder) {
        store_handle_order_request($config, $method);
        return;
    }
    if ($isWorkshop) {
        store_handle_workshop_request($config, $method);
        return;
    }
    if ($path === '/embed.html') {
        if ($method !== 'GET') {
            header('Allow: GET');
            throw new StoreHttpError(405, 'method_not_allowed');
        }
        store_serve_embed_file($config);
        return;
    }
    if ($isApi) {
        store_handle_proxy_request($config, $method, $path);
        return;
    }
    if (str_starts_with($path, '/assets/')) {
        if ($method !== 'GET') {
            header('Allow: GET');
            throw new StoreHttpError(405, 'method_not_allowed');
        }
        store_serve_asset($config, $path);
        return;
    }
    if ($path === '/store.css' || $path === '/store.js') {
        if ($method !== 'GET') {
            header('Allow: GET');
            throw new StoreHttpError(405, 'method_not_allowed');
        }
        store_serve_public_file(substr($path, 1));
        return;
    }
    throw new StoreHttpError(404, 'not_found');
} catch (StoreHttpError $error) {
    if ($isApi) {
        store_send_json($error->status, ['error' => $error->errorCode]);
    }
    if ($isCart) {
        store_send_json($error->status, ['ok' => false, 'error' => $error->errorCode]);
    }
    if ($isOrder) {
        store_send_json($error->status, ['ok' => false, 'error' => $error->errorCode]);
    }
    if ($isWorkshop) {
        $message = 'Workshop view request could not be completed.';
        if ($error->status === 400) {
            $message = 'A valid orderId query parameter is required.';
        } elseif ($error->status === 405) {
            $message = 'Only GET is allowed for the workshop view.';
        }
        store_send_html($error->status, store_error_page($message));
    }
    store_send_html(
        $error->status,
        store_error_page($error->status === 404 ? 'Page not found.' : 'Request could not be completed.')
    );
} catch (Throwable $error) {
    error_log('Storefront example error: ' . get_class($error));
    if ($isApi) {
        store_send_json(500, ['error' => 'internal_error']);
    }
    if ($isCart) {
        store_send_json(500, ['ok' => false, 'error' => 'internal_error']);
    }
    if ($isOrder) {
        store_send_json(500, ['ok' => false, 'error' => 'internal_error']);
    }
    if ($isWorkshop) {
        store_send_html(
            500,
            store_error_page('The workshop view could not be completed. Check SERVICE_URL and the storefront log.')
        );
    }
    store_send_html(
        500,
        store_error_page('The storefront example could not complete this request. Check SERVICE_URL and the storefront log.')
    );
}
