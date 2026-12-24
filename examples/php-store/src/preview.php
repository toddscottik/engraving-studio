<?php
declare(strict_types=1);

function store_preview_number(mixed $value): ?float
{
    if (!is_int($value) && !is_float($value)) {
        return null;
    }
    $number = (float) $value;
    return is_finite($number) ? $number : null;
}

function store_format_number(float $value): string
{
    if (!is_finite($value)) {
        return '0';
    }
    if (abs($value) < 0.00005) {
        $value = 0.0;
    }
    $text = rtrim(rtrim(sprintf('%.4F', $value), '0'), '.');
    return $text === '' || $text === '-0' ? '0' : $text;
}

/**
 * Render the server-returned submission preview as an inert SVG. Every path
 * and numeric bound is validated, then every attribute is escaped.
 */
function store_render_preview_svg(array $line): string
{
    $name = isset($line['name']) && is_string($line['name']) ? $line['name'] : 'Engraving';
    $preview = isset($line['preview']) && is_array($line['preview']) ? $line['preview'] : [];
    $layers = isset($preview['layers']) && is_array($preview['layers']) ? $preview['layers'] : [];

    $minX = INF;
    $minY = INF;
    $maxX = -INF;
    $maxY = -INF;
    $layerPaths = [];
    foreach ($layers as $layer) {
        if (!is_array($layer)) {
            continue;
        }
        $paths = [];
        $rawPaths = isset($layer['paths']) && is_array($layer['paths']) ? $layer['paths'] : [];
        foreach ($rawPaths as $path) {
            if (is_string($path) && $path !== '' && strlen($path) <= 200000 && count($paths) < 2000) {
                $paths[] = $path;
            }
        }
        if ($paths === []) {
            continue;
        }
        $layerPaths[] = $paths;
        $bounds = isset($layer['bounds']) && is_array($layer['bounds']) ? $layer['bounds'] : null;
        if ($bounds === null) {
            continue;
        }
        $x = store_preview_number($bounds['x'] ?? null);
        $y = store_preview_number($bounds['y'] ?? null);
        $width = store_preview_number($bounds['width'] ?? null);
        $height = store_preview_number($bounds['height'] ?? null);
        if ($x === null || $y === null || $width === null || $height === null) {
            continue;
        }
        $minX = min($minX, $x, $x + $width);
        $minY = min($minY, $y, $y + $height);
        $maxX = max($maxX, $x, $x + $width);
        $maxY = max($maxY, $y, $y + $height);
    }

    if ($layerPaths === []) {
        return '<p class="preview-missing">Preview unavailable for this saved line.</p>';
    }

    $width = $maxX - $minX;
    $height = $maxY - $minY;
    if (!is_finite($minX) || !is_finite($minY) || !is_finite($width) || !is_finite($height) || $width <= 0 || $height <= 0) {
        $minX = -120.0;
        $minY = -120.0;
        $width = 240.0;
        $height = 240.0;
    }
    $padding = max(2.0, 0.06 * max($width, $height));
    $viewBox = implode(' ', [
        store_format_number($minX - $padding),
        store_format_number($minY - $padding),
        store_format_number($width + 2 * $padding),
        store_format_number($height + 2 * $padding),
    ]);

    $finish = isset($line['finish']) && is_array($line['finish']) ? $line['finish'] : [];
    $color = isset($finish['color']) && store_is_hex_color($finish['color']) ? $finish['color'] : '#1f2933';
    $label = store_e('Engraving preview: ' . $name);
    $svg = '<svg class="cart-preview-svg" xmlns="http://www.w3.org/2000/svg" viewBox="'
        . store_e($viewBox) . '" role="img" aria-label="' . $label . '"><g fill="' . store_e($color) . '">';
    foreach ($layerPaths as $paths) {
        foreach ($paths as $path) {
            $svg .= '<path d="' . store_e($path) . '"/>';
        }
    }
    $svg .= '</g></svg>';
    return $svg;
}
