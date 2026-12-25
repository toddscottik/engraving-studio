<?php
declare(strict_types=1);

// Optional router wrapper used only by focused R2-01 tests: registers a custom
// PHP session handler before delegating to the production example router.
// Reads/writes a temp state directory from the environment; the control file
// can deterministically make write or read callbacks fail.
$storeTestSessionStateDir = getenv('PHP_TEST_SESSION_STATE_DIR');
if (!is_string($storeTestSessionStateDir) || $storeTestSessionStateDir === '') {
    throw new RuntimeException('PHP_TEST_SESSION_STATE_DIR is required for the test session handler.');
}
if (!is_dir($storeTestSessionStateDir)) {
    if (!mkdir($storeTestSessionStateDir, 0777, true) && !is_dir($storeTestSessionStateDir)) {
        throw new RuntimeException('Could not create the test session handler directory.');
    }
}

final class StoreTestFileSessionHandler implements SessionHandlerInterface
{
    private const ORDER_KEY_MARKER = 'engraving_order_v1_';
    private const CONFIRMATION_KEY_MARKER = 'engraving_order_confirmation_v1_';

    public function __construct(private string $directory)
    {
    }

    public function open(string $path, string $name): bool
    {
        return true;
    }

    public function close(): bool
    {
        return true;
    }

    public function read(string $id): string|false
    {
        if ($this->control() === 'fail_read') {
            $this->log(['type' => 'read', 'id' => $id, 'fail' => true]);
            return false;
        }
        $this->log(['type' => 'read', 'id' => $id, 'fail' => false]);
        $file = $this->sessionFile($id);
        if (!is_file($file)) {
            return '';
        }
        $data = file_get_contents($file);
        return $data === false ? false : $data;
    }

    public function write(string $id, string $data): bool
    {
        $control = $this->control();
        $fails = $control === 'fail_all'
            || ($control === 'fail_confirmation' && str_contains($data, self::CONFIRMATION_KEY_MARKER))
            || ($control === 'fail_order' && str_contains($data, self::ORDER_KEY_MARKER));
        $this->log([
            'type' => 'write',
            'id' => $id,
            'fail' => $fails,
            'order' => str_contains($data, self::ORDER_KEY_MARKER),
            'confirmation' => str_contains($data, self::CONFIRMATION_KEY_MARKER),
        ]);
        if ($fails) {
            return false;
        }
        return file_put_contents($this->sessionFile($id), $data, LOCK_EX) !== false;
    }

    public function destroy(string $id): bool
    {
        $file = $this->sessionFile($id);
        return !is_file($file) || unlink($file);
    }

    public function gc(int $max_lifetime): int|false
    {
        return 0;
    }

    private function control(): string
    {
        $file = $this->directory . DIRECTORY_SEPARATOR . 'control.txt';
        if (!is_file($file)) {
            return 'none';
        }
        $value = trim((string) file_get_contents($file));
        return $value === '' ? 'none' : $value;
    }

    private function sessionFile(string $id): string
    {
        return $this->directory . DIRECTORY_SEPARATOR . 'sess_' . $id;
    }

    /**
     * @param array<string, mixed> $entry
     */
    private function log(array $entry): void
    {
        file_put_contents(
            $this->directory . DIRECTORY_SEPARATOR . 'events.log',
            json_encode($entry, JSON_UNESCAPED_SLASHES) . "\n",
            FILE_APPEND | LOCK_EX
        );
    }
}

$GLOBALS['store_test_session_handler'] = new StoreTestFileSessionHandler($storeTestSessionStateDir);
session_set_save_handler($GLOBALS['store_test_session_handler'], true);
require dirname(__DIR__, 2) . '/examples/php-store/public/router.php';
