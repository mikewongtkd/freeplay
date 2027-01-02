<?php
declare(strict_types=1);
/** Read only; never persist or fall back to live after an invalid simulate selection. */
function ivr_simulation_selection(): array
{
    static $selection = null;
    if ($selection !== null) return $selection;
    $paths = getenv('FREEPLAY_CONFIG') ? [getenv('FREEPLAY_CONFIG')] : [dirname(__DIR__, 3) . '/src/config.json', '/usr/local/freeplay/config.json'];
    foreach ($paths as $file) {
        if (!is_file($file)) continue;
        try {
            $config = json_decode((string) file_get_contents($file), false, 512, JSON_THROW_ON_ERROR);
            if (!isset($config->fpConf) || !is_object($config->fpConf)) throw new RuntimeException('Invalid fpConf configuration.');
            $simulate = $config->fpConf->simulate ?? null;
            $active = $simulate !== null && (!is_object($simulate) || isset($simulate->cameras));
            return $selection = ['active' => $active, 'error' => null];
        } catch (Throwable $error) {
            return $selection = ['active' => true, 'error' => 'FreePlay configuration could not be read safely. Check config.json.'];
        }
    }
    if (getenv('FREEPLAY_CONFIG')) return $selection = ['active' => true, 'error' => 'The configured FreePlay config.json is unavailable.'];
    return $selection = ['active' => false, 'error' => null];
}
