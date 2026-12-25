<?php
declare(strict_types=1);

function store_embed_url(array $config, ?string $lineId): string
{
    $query = [
        'shopId' => $config['shopId'],
        'variantId' => $config['variantId'],
        'apiBase' => '/api/engraving',
        'cartUrl' => '/cart.php',
    ];
    if ($lineId !== null) {
        $query['lineId'] = $lineId;
    }
    return 'embed.html?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
}

function store_error_page(string $message): string
{
    return '<!doctype html><html lang="en"><head><meta charset="UTF-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>Storefront example</title><link rel="stylesheet" href="/store.css"></head>'
        . '<body class="store-body"><main class="store-error"><h1>Storefront example</h1>'
        . '<p>' . store_e($message) . '</p>'
        . '<p><a class="button-link" href="/">Reload storefront</a></p></main></body></html>';
}

function store_render_cart_line(array $line): string
{
    $lineId = isset($line['lineId']) && is_string($line['lineId']) ? $line['lineId'] : '';
    $name = isset($line['name']) && is_string($line['name']) ? $line['name'] : '';
    $submissionId = isset($line['submissionId']) && is_string($line['submissionId']) ? $line['submissionId'] : '';
    $revisionId = isset($line['revisionId']) && is_string($line['revisionId']) ? $line['revisionId'] : '';
    $finish = isset($line['finish']) && is_array($line['finish']) ? $line['finish'] : [];
    $finishName = isset($finish['name']) && is_string($finish['name']) ? $finish['name'] : '';
    $finishId = isset($line['finishId']) && is_string($line['finishId']) ? $line['finishId'] : '';
    $finishColor = isset($finish['color']) && store_is_hex_color($finish['color']) ? $finish['color'] : '';
    $swatch = $finishColor !== ''
        ? '<span class="finish-swatch" style="background-color: ' . store_e($finishColor) . '" aria-hidden="true"></span>'
        : '';
    $editHref = '/?edit=' . rawurlencode($lineId);
    return '<li class="cart-line" data-cart-line="' . store_e($lineId) . '">'
        . '<div class="cart-line-preview">' . store_render_preview_svg($line) . '</div>'
        . '<div class="cart-line-body">'
        . '<h3 class="cart-line-name">' . store_e($name) . '</h3>'
        . '<p class="cart-line-finish">' . $swatch . 'Finish: <strong>' . store_e($finishName)
        . '</strong> <span class="muted">(' . store_e($finishId) . ')</span></p>'
        . '<p class="cart-line-meta">Cart line <code>' . store_e($lineId) . '</code><br>'
        . 'Submission <code>' . store_e($submissionId) . '</code><br>'
        . 'Pinned revision <code>' . store_e($revisionId) . '</code></p>'
        . '<a class="button-link secondary" data-edit-line="' . store_e($lineId) . '" href="'
        . store_e($editHref) . '">Edit and reconfirm</a>'
        . '</div></li>';
}

function store_render_confirmation_inner(array $confirmation): string
{
    $orderId = $confirmation['orderId'];
    $confirmedBy = $confirmation['confirmedBy'];
    $confirmedAt = $confirmation['confirmedAt'];
    $html = '<h3 class="order-confirmation-title">Confirmed order</h3>'
        . '<p class="order-meta">Order <code data-order-id>' . store_e($orderId) . '</code><br>'
        . 'Confirmed by <strong data-confirmed-by>' . store_e($confirmedBy) . '</strong> at '
        . '<time datetime="' . store_e($confirmedAt) . '" data-confirmed-at>' . store_e($confirmedAt)
        . '</time></p><ul class="order-lines">';
    foreach ($confirmation['lines'] as $line) {
        $html .= '<li class="order-line" data-order-line="' . store_e($line['orderLineId']) . '">'
            . '<p class="order-line-title">Line <code>' . store_e($line['orderLineId']) . '</code></p>'
            . '<p class="order-line-refs">Submission <code>' . store_e($line['submissionId']) . '</code><br>'
            . 'Variant <code>' . store_e($line['variantId']) . '</code> · Session <code>'
            . store_e($line['sessionId']) . '</code><br>Revision <code>' . store_e($line['revisionId'])
            . '</code></p></li>';
    }
    $html .= '</ul>'
        . '<p class="workshop-link-row"><a class="button-link secondary" data-workshop-link href="/workshop.php?orderId='
        . store_e(rawurlencode($orderId)) . '">Open read-only workshop view</a></p>';
    return $html;
}

function store_render_product_page(
    array $config,
    array $lines,
    ?array $editLine,
    ?string $editError,
    ?array $confirmation = null
): string {
    $editing = $editLine !== null;
    $productName = $config['productName'];
    $embedUrl = store_embed_url($config, $editing ? (string) $editLine['lineId'] : null);

    if ($editError !== null) {
        $embedPanel = '<div class="embed-message warning" role="alert" data-embed-unavailable>'
            . '<p>' . store_e($editError) . '</p>'
            . '<a class="button-link" href="/">Start a new personalization</a></div>';
    } else {
        $panelHeading = $editing
            ? 'Edit cart line: ' . (string) ($editLine['name'] ?? '')
            : 'Personalize a new cart line';
        $panelHelp = $editing
            ? 'Submitting replaces this cart line only after you review and confirm the new spelling, preview and finish. Other cart lines stay unchanged.'
            : 'Enter a name, choose the offered finish and font, then review and confirm. Each confirmed design becomes its own cart line.';
        $cancel = $editing
            ? '<p class="edit-cancel"><a href="/">Cancel edit and start a new line</a></p>'
            : '';
        $embedPanel = '<div class="embed-message" data-embed-mode="' . ($editing ? 'edit' : 'new') . '">'
            . '<h2>' . store_e($panelHeading) . '</h2>'
            . '<p>' . store_e($panelHelp) . '</p>' . $cancel
            . '</div>'
            . '<iframe id="engraving-embed" class="embed-frame" title="Engraving personalization" src="'
            . store_e($embedUrl) . '"></iframe>'
            . '<div id="engraving-placeholder" class="embed-message" hidden>'
            . '<h2>Personalization closed</h2>'
            . '<p>The editor was closed. Reload this page or start a new personalization.</p>'
            . '<a class="button-link" href="/">Start a new personalization</a></div>';
    }

    $cartHtml = '';
    if ($lines === []) {
        $cartHtml = '<p class="muted empty-cart">Your cart is empty. Add a personalized design to see its preview and details here.</p>';
    } else {
        $cartHtml = '<ul class="cart-lines">';
        foreach ($lines as $line) {
            $cartHtml .= store_render_cart_line($line);
        }
        $cartHtml .= '</ul>';
    }

    $orderPanel = '';
    if ($lines !== []) {
        $merchantConfigured = store_merchant_token() !== null;
        $orderHint = $merchantConfigured
            ? 'Confirm the scoped cart lines with the server-only merchant token. This demo does not process pricing, tax, payment or fulfillment.'
            : 'Order confirmation requires the server-only MERCHANT_TOKEN process variable. No token is shown in the browser.';
        $orderPanel = '<section class="order-panel" data-order-panel data-order-configured="'
            . ($merchantConfigured ? 'true' : 'false') . '" aria-labelledby="order-heading">'
            . '<h2 id="order-heading" class="section-title">Order confirmation (demo)</h2>'
            . '<p class="order-hint" data-order-hint>' . store_e($orderHint) . '</p>'
            . '<button type="button" class="order-button" id="confirm-order-button" data-order-confirm'
            . '>Confirm order (demo)</button>'
            . '<p class="order-message error" role="alert" data-order-error hidden></p>'
            . '<p class="order-message status" role="status" aria-live="polite" data-order-status hidden></p>'
            . '</section>';
    }
    $confirmationHtml = '<div class="order-confirmation" data-order-confirmation'
        . ($confirmation === null ? ' hidden' : '') . '>'
        . ($confirmation === null ? '' : store_render_confirmation_inner($confirmation))
        . '</div>';
    $cartHtml .= $orderPanel . $confirmationHtml;

    $variantId = store_e($config['variantId']);
    $shopId = store_e($config['shopId']);

    return '<!doctype html><html lang="en"><head><meta charset="UTF-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>' . store_e($productName) . ' · Storefront example</title>'
        . '<link rel="stylesheet" href="/store.css"></head>'
        . '<body class="store-body">'
        . '<header class="store-header"><p class="kicker">Workshop storefront · PHP example</p>'
        . '<h1>' . store_e($productName) . '</h1>'
        . '<p class="product-meta">Variant <code>' . $variantId . '</code> · Shop <code>' . $shopId
        . '</code> · Pictured front face</p>'
        . '<p class="product-note">This local example demonstrates embedded personalization, server-verified cart attachment and demo order confirmation. '
        . 'Pricing, tax, payment and fulfillment stay with a real store and are not implemented here.</p>'
        . '</header>'
        . '<main class="store-layout">'
        . '<section class="store-panel" aria-labelledby="personalize-heading">'
        . '<h2 id="personalize-heading" class="section-title">Personalization</h2>'
        . $embedPanel
        . '</section>'
        . '<aside class="store-panel cart-panel" aria-labelledby="cart-heading">'
        . '<div class="cart-head"><h2 id="cart-heading" class="section-title">Cart</h2>'
        . '<span class="cart-count" data-cart-count="' . count($lines) . '">' . count($lines) . ' line'
        . (count($lines) === 1 ? '' : 's') . '</span></div>'
        . $cartHtml
        . '<p class="cart-note">Each line is bound to a server-verified submission and pinned revision. '
        . 'Editing one line requires a fresh preview and confirmation and leaves other lines untouched. '
        . 'Confirming an order binds these lines once; repeating it without changes replays the original confirmation.</p>'
        . '</aside></main>'
        . '<script src="/store.js" defer></script>'
        . '</body></html>';
}

function store_handle_product_page(array $config, string $method): void
{
    if ($method !== 'GET') {
        header('Allow: GET');
        throw new StoreHttpError(405, 'method_not_allowed');
    }
    store_session_start();
    $lines = store_cart_lines($config);
    $confirmation = store_stored_confirmation($config);
    $editLine = null;
    $editError = null;
    $requested = $_GET['edit'] ?? null;
    if (is_string($requested) && $requested !== '') {
        if (!store_is_line_id($requested)) {
            $editError = 'That cart line could not be found in this session cart.';
        } else {
            foreach ($lines as $line) {
                if (($line['lineId'] ?? null) === $requested) {
                    $editLine = $line;
                    break;
                }
            }
            if ($editLine === null) {
                $editError = 'That cart line is not in this session cart. It may belong to another shopper session or have been replaced.';
            }
        }
    }
    store_send_html(200, store_render_product_page($config, $lines, $editLine, $editError, $confirmation));
}
