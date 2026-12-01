<?php
declare(strict_types=1);
require_once dirname(__DIR__, 2) . '/includes/service-status.php';

function fp_network_address(mixed $value): ?string
{
    if (!is_string($value)) return null;
    $address = trim($value);
    if (str_starts_with(strtolower($address), '::ffff:') && filter_var(substr($address, 7), FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) $address = substr($address, 7);
    return filter_var($address, FILTER_VALIDATE_IP) ? $address : null;
}

function fp_network_db(string $path): PDO
{
    if (!is_file($path)) throw new RuntimeException('The ingestion database is unavailable.');
    $flags = class_exists(\Pdo\Sqlite::class) ? \Pdo\Sqlite::ATTR_OPEN_FLAGS : constant('PDO::SQLITE_ATTR_OPEN_FLAGS');
    $readOnly = class_exists(\Pdo\Sqlite::class) ? \Pdo\Sqlite::OPEN_READONLY : constant('PDO::SQLITE_OPEN_READONLY');
    $db = new PDO('sqlite:' . $path, null, null, [$flags=>$readOnly, PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC]);
    $db->exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000');
    return $db;
}

function fp_network_laptop_file(array $config): string
{
    return rtrim($config['dataDir'] ?? dirname($config['db']), '/') . '/network-laptops.json';
}

function fp_network_laptops(array $config): array
{
    $path = fp_network_laptop_file($config);
    if (!is_file($path)) return [];
    $file = @fopen($path, 'r');
    if ($file === false) throw new RuntimeException('Laptop discovery storage is unavailable.');
    try {
        if (!flock($file, LOCK_SH)) throw new RuntimeException('Laptop discovery storage could not be locked.');
        $raw = stream_get_contents($file);
        $laptops = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
        return is_array($laptops) ? $laptops : [];
    } finally { flock($file, LOCK_UN); fclose($file); }
}

function fp_network_register_laptop(array $config, int $ring, string $address): void
{
    $address = fp_network_address($address);
    if ($ring < 1 || $ring > 14 || $address === null) throw new InvalidArgumentException('A valid ring and browser address are required.');
    $file = @fopen(fp_network_laptop_file($config), 'c+');
    if ($file === false) throw new RuntimeException('Laptop discovery storage is not writable.');
    try {
        if (!flock($file, LOCK_EX)) throw new RuntimeException('Laptop discovery storage could not be locked.');
        $raw = stream_get_contents($file);
        $laptops = $raw === '' ? [] : json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
        if (!is_array($laptops)) throw new RuntimeException('Laptop discovery storage is invalid.');
        $laptops[$ring] = ['address'=>$address,'seenAt'=>gmdate('c')];
        $json = json_encode($laptops, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT);
        rewind($file);
        if (!ftruncate($file, 0) || fwrite($file, $json) !== strlen($json) || !fflush($file)) throw new RuntimeException('Laptop discovery could not be saved.');
    } finally { flock($file, LOCK_UN); fclose($file); }
}

/** Configured addresses override the latest camera connection address. */
function fp_network_devices(?PDO $db, array $config): array
{
    $rings = []; $addresses = [];
    if ($db !== null) {
        $rows = $db->query('SELECT COALESCE(c.ring,c.ring_no) AS ring,COALESCE(c.camera,c.camera_no) AS camera,s.remote_address
            FROM cameras c LEFT JOIN sessions s ON s.id=(SELECT id FROM sessions WHERE camera_id=c.id AND remote_address IS NOT NULL AND trim(remote_address)<>\'\' ORDER BY id DESC LIMIT 1)
            ORDER BY s.id DESC,c.id DESC')->fetchAll();
        foreach ($rows as $row) {
            $ring = (int) $row['ring']; $camera = (int) $row['camera'];
            if ($ring < 1 || $ring > 14 || $camera < 1 || $camera > 3) continue;
            $rings[$ring] = true;
            $addresses[$ring]['camera ' . $camera] ??= fp_network_address($row['remote_address']);
        }
        if ($db->query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ivr_rings'")->fetchColumn()) {
            foreach ($db->query('SELECT DISTINCT ring_number FROM ivr_rings WHERE active=1') as $row) {
                $ring = (int) $row['ring_number']; if ($ring >= 1 && $ring <= 14) $rings[$ring] = true;
            }
        }
    }
    foreach (fp_network_laptops($config) as $ring=>$laptop) {
        $ring = (int) $ring;
        $address = is_array($laptop) ? fp_network_address($laptop['address'] ?? null) : null;
        if ($ring < 1 || $ring > 14 || $address === null) continue;
        $rings[$ring] = true; $addresses[$ring]['laptop'] = $address;
    }
    $configured = $config['networkDevices'] ?? [];
    if (!is_array($configured)) throw new RuntimeException('fpConf.networkDevices must be an array of ring, device, and address entries.');
    foreach ($configured as $entry) {
        if (!is_array($entry)) throw new RuntimeException('Invalid networkDevices entry.');
        $ring = filter_var($entry['ring'] ?? null, FILTER_VALIDATE_INT, ['options'=>['min_range'=>1,'max_range'=>14]]);
        $device = strtolower(trim((string) ($entry['device'] ?? '')));
        $address = fp_network_address($entry['address'] ?? null);
        if ($ring === false || !in_array($device, ['camera 1','camera 2','camera 3','laptop'], true) || $address === null) throw new RuntimeException('Each network device needs a ring (1–14), camera 1–3 or laptop, and a valid IP address.');
        $rings[$ring] = true; $addresses[$ring][$device] = $address;
    }
    ksort($rings, SORT_NUMERIC);
    $devices = [];
    foreach ($rings as $ring=>$_) foreach (['camera 1','camera 2','camera 3','laptop'] as $device) {
        $devices[] = ['ring'=>$ring,'device'=>$device,'address'=>$addresses[$ring][$device] ?? null,'latencyMs'=>null,'status'=>isset($addresses[$ring][$device]) ? 'not_measured' : 'not_configured'];
    }
    return $devices;
}

function fp_network_ping_binary(): ?string
{
    foreach (['/bin/ping','/usr/bin/ping','/sbin/ping','/usr/sbin/ping'] as $path) if (is_executable($path)) return $path;
    return null;
}

function fp_network_ping_result(string $output, int $exitCode): array
{
    if ($exitCode === 0 && preg_match('/time\s*([=<])\s*([0-9]+(?:\.[0-9]+)?)\s*ms/i', $output, $matches)) {
        return ['latencyMs'=>(float) $matches[2],'lessThan'=>$matches[1] === '<','status'=>'reachable'];
    }
    if (preg_match('/not permitted|permission denied|operation not supported/i', $output)) return ['latencyMs'=>null,'status'=>'permission_denied'];
    return ['latencyMs'=>null,'status'=>'unreachable'];
}

/** One ICMP round trip per unique IP, up to eight probes concurrently. */
function fp_network_measure(array $devices): array
{
    $binary = fp_network_ping_binary();
    $available = $binary !== null && function_exists('proc_open');
    $pending = []; $results = []; $running = [];
    foreach ($devices as $device) if (($address = fp_network_address($device['address'])) !== null) $pending[$address] = true;
    if (!$available) {
        foreach ($devices as &$device) if ($device['address'] !== null) $device['status'] = 'probe_unavailable';
        return $devices;
    }
    $pending = array_keys($pending);
    while ($pending || $running) {
        while ($pending && count($running) < 8) {
            $address = array_shift($pending);
            $command = [$binary];
            if (str_contains($address, ':') && PHP_OS_FAMILY === 'Linux') $command[] = '-6';
            if (str_contains($address, ':') && PHP_OS_FAMILY === 'Darwin') {
                $ping6 = dirname($binary) . '/ping6';
                if (!is_executable($ping6)) { $results[$address] = ['latencyMs'=>null,'status'=>'probe_unavailable']; continue; }
                $command = [$ping6];
            }
            array_push($command, '-n', '-c', '1', '-W', PHP_OS_FAMILY === 'Darwin' ? '1000' : '1', $address);
            $pipes = [];
            $process = @proc_open($command, [0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']], $pipes, null, ['LC_ALL'=>'C']);
            if (!is_resource($process)) { $results[$address] = ['latencyMs'=>null,'status'=>'probe_unavailable']; continue; }
            fclose($pipes[0]); stream_set_blocking($pipes[1], false); stream_set_blocking($pipes[2], false);
            $running[$address] = ['process'=>$process,'pipes'=>$pipes,'deadline'=>microtime(true)+1.5,'output'=>''];
        }
        foreach ($running as $address=>&$probe) {
            $probe['output'] .= stream_get_contents($probe['pipes'][1]) . stream_get_contents($probe['pipes'][2]);
            $status = proc_get_status($probe['process']);
            $expired = microtime(true) >= $probe['deadline'];
            if ($status['running'] && !$expired) continue;
            if ($status['running']) proc_terminate($probe['process'], 9);
            $probe['output'] .= stream_get_contents($probe['pipes'][1]) . stream_get_contents($probe['pipes'][2]);
            fclose($probe['pipes'][1]); fclose($probe['pipes'][2]); proc_close($probe['process']);
            $results[$address] = fp_network_ping_result($probe['output'], $status['running'] ? 1 : $status['exitcode']);
            unset($running[$address]);
        }
        unset($probe);
        if ($running) usleep(10000);
    }
    foreach ($devices as &$device) if ($device['address'] !== null) $device = array_merge($device, $results[$device['address']]);
    return $devices;
}

function fp_network_inventory(array $config): array
{
    $warning = null; $db = null;
    try { $db = fp_network_db(getenv('FREEPLAY_DB') ?: $config['db']); }
    catch (Throwable $error) { $warning = 'Camera addresses could not be read from the ingestion database. Configured devices are still available.'; }
    return ['devices'=>fp_network_devices($db, $config),'warning'=>$warning];
}
