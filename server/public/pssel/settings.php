<?php
declare(strict_types=1);

/** Settings metadata follows the listener, intake service and event hub defaults. */
function pssel_settings_schema(): array
{
    return [
        'enabled'=>['Enable PSSEL','toggle',false,'Enables PSSEL intake and SSE in ingestion, and permits the separate receiver to start.'],
        'host'=>['Listen address','host','0.0.0.0','Address on this server to bind. 0.0.0.0 listens on all IPv4 interfaces; use :: for IPv6 or a specific local address.'],
        'port'=>['Receiver port','port',6000,'TCP and UDP use this port. The ingestion HTTP port remains fpConf.port (normally 9000).'],
        'healthHost'=>['Health listen address','host','127.0.0.1','HTTP health endpoint bind address. Default is localhost; use 0.0.0.0 on a private Docker network when PHP runs separately.'],
        'healthPort'=>['Health HTTP port','port',6001,'Separate HTTP port for GET /health. Keep distinct from receiver and ingestion ports.'],
        'tcp'=>['Accept TCP','toggle',true,'Accept newline-delimited source records over TCP.'],
        'udp'=>['Accept UDP','toggle',true,'Accept self-contained source datagrams over UDP.'],
        'adapter'=>['Receiver adapter','adapter','daedo-gen3-fop','Select an installed adapter, or allow identification from the initial source message.'],
        'inputProfile'=>['TCP input format','profile','auto','auto identifies native text or capture NDJSON from the first complete line. UDP datagrams are framed independently.'],
        'ingestionUrl'=>['Ingestion endpoint','endpoint','','Leave blank to use loopback and fpConf.port. Across containers, use the ingestion service address and /api/ivr/v1/pssel/events.'],
        'outboxPath'=>['Outbox directory','path','var','Durable raw records and pending deliveries. Relative paths start at src/pssel; use a persistent writable directory.'],
        'maxPending'=>['Pending outbox records','integer',10000,'Maximum queued source records. TCP applies backpressure; UDP overload is reported.'],
        'maxRecordBytes'=>['Maximum source record bytes','integer',65536,'Reject larger input records to bound receiver memory.'],
        'maxSources'=>['Maximum receiver sources','integer',256,'Limit simultaneous TCP connections and tracked UDP source endpoints.'],
        'maxBufferedRecords'=>['Buffered records per source','integer',256,'Bound each source queue; TCP is paused while records drain.'],
        'sourceIdleMs'=>['Source idle timeout (ms)','integer',300000,'Close idle TCP peers and expire idle UDP contexts.'],
        'intakeMaxPending'=>['Pending database operations','integer',256,'Limit queued operations in the ingestion PSSEL database worker.'],
        'maxRequestBytes'=>['Maximum intake request bytes','integer',1048576,'Limit normalized JSON request size on ingestion. Allow room for the original source data.'],
        'publicReviewOrigin'=>['Public review origin','origin','','Normally inferred by PHP. Set the exact public origin, e.g. https://freeplay.example:3137, when TLS or a proxy changes the visible host/scheme.'],
    ];
}
function pssel_stream_schema(): array
{
    return [
        'retention'=>['Retained stream messages','integer',4096,'Recent messages available for reconnect replay. Older cursors trigger a history resynchronization.'],
        'maxClients'=>['Maximum SSE clients','integer',100,'Maximum simultaneous review event-stream connections.'],
        'maxBufferedBytes'=>['Buffered bytes per SSE client','integer',1048576,'Disconnect slower clients when their write buffer exceeds this limit; they can reconnect and recover.'],
        'heartbeatMs'=>['SSE heartbeat interval (ms)','integer',15000,'Send server-time and connection-health messages at this interval.'],
    ];
}
function pssel_adapter_choices(?string $directory=null,?array $loaded=null): array
{
    if ($directory!==null) $candidates=[$directory];
    else {
        $loaded??=pssel_load_settings();
        $configDir=dirname($loaded['path']);
        $candidates=[$configDir.'/pssel/adapter'];
        $root=$loaded['config']['root']??null;
        if (is_string($root) && $root!=='') {
            $root=str_starts_with($root,'/')?$root:$configDir.'/'.$root;
            $candidates[]=$root.'/src/pssel/adapter';
            $candidates[]=$root.'/pssel/adapter';
        }
        $candidates[]=dirname(__DIR__,2).'/src/pssel/adapter';
        $candidates[]='/usr/local/freeplay/pssel/adapter';
        $candidates[]='/usr/local/freeplay/src/pssel/adapter';
        $candidates=array_values(array_unique($candidates));
    }
    foreach ($candidates as $candidate) {
        if (!is_dir($candidate) || !is_readable($candidate)) continue;
        try {
            $choices=[];
            foreach (new DirectoryIterator($candidate) as $file) {
                if (!$file->isFile() || str_starts_with($file->getFilename(),'.')) continue;
                $name=pathinfo($file->getFilename(),PATHINFO_FILENAME);
                if ($name!=='base') $choices[$name]=$name;
            }
            sort($choices,SORT_STRING);
            return array_values($choices);
        } catch (UnexpectedValueException $error) { continue; }
    }
    throw new RuntimeException('The installed adapter directory is unavailable or unreadable. Checked: '.implode(', ',$candidates).'. Ensure PHP can read the mounted PSSEL source directory.');
}
function pssel_read_document(string $path): array
{
    $raw=@file_get_contents($path);
    if ($raw===false) throw new RuntimeException('The configuration could not be read.');
    $document=json_decode($raw,true,512,JSON_THROW_ON_ERROR);
    if (!is_array($document) || !is_array($document['fpConf']??null)) throw new RuntimeException('The configuration must contain an fpConf object.');
    return [$document,$raw];
}
function pssel_load_settings(): array
{
    $root=dirname(__DIR__,2);
    $override=getenv('FREEPLAY_CONFIG');
    $locations=[$root.'/src/config.json','/usr/local/freeplay/config.json','/usr/local/freeplay/src/config.json'];
    $path=$override?:null;
    if ($path===null) {
        foreach ($locations as $candidate) if (is_file($candidate)) { $path=$candidate;break; }
        if ($path===null) foreach ($locations as $candidate) if (is_file(dirname($candidate).'/config-default.json')) { $path=$candidate;break; }
        $path??=$locations[0];
    }
    // Follow an explicitly configured symlink without replacing the link itself.
    if (is_link($path) && !is_file($path)) throw new RuntimeException('The configured file link is unavailable.');
    if (is_file($path)) $path=realpath($path);
    $defaultLocations=[dirname($path).'/config-default.json',$root.'/src/config-default.json','/usr/local/freeplay/config-default.json','/usr/local/freeplay/src/config-default.json'];
    $defaultPath=null;
    foreach ($defaultLocations as $candidate) if (is_file($candidate)) { $defaultPath=$candidate;break; }
    if ($defaultPath===null) throw new RuntimeException('config-default.json is unavailable. Check the mounted code/configuration directories and FREEPLAY_CONFIG.');
    [$defaults,$defaultRaw]=pssel_read_document($defaultPath);
    [$document,$raw]=is_file($path) ? pssel_read_document($path) : [$defaults,null];
    $fp=array_replace($defaults['fpConf'],$document['fpConf']);
    if (isset($fp['pssel']) && !is_array($fp['pssel'])) throw new RuntimeException('fpConf.pssel must be an object.');
    $pssel=array_replace($defaults['fpConf']['pssel']??[],$fp['pssel']??[]);
    foreach (pssel_settings_schema() as $key=>$field) if (!array_key_exists($key,$pssel)) $pssel[$key]=$field[2];
    if (isset($pssel['stream']) && !is_array($pssel['stream'])) throw new RuntimeException('fpConf.pssel.stream must be an object.');
    $pssel['stream']=array_replace($defaults['fpConf']['pssel']['stream']??[],$pssel['stream']??[]);
    foreach (pssel_stream_schema() as $key=>$field) if (!array_key_exists($key,$pssel['stream'])) $pssel['stream'][$key]=$field[2];
    $pssel['bindings']??=[];
    if (!is_array($pssel['bindings'])) throw new RuntimeException('fpConf.pssel.bindings must be a list of laptop bindings.');
    $fp['pssel']=$pssel;
    $hash=$fp['adminPass']??'';
    if (!is_string($hash) || ($hash!=='' && (password_get_info($hash)['algoName']??'unknown')==='unknown')) throw new RuntimeException('fpConf.adminPass must be blank or a supported PHP password_hash.');
    return ['path'=>$path,'defaults'=>$defaults,'defaultsRaw'=>$defaultRaw,'document'=>$document,'config'=>$fp,'settings'=>$pssel,'revision'=>$raw===null?'missing':hash('sha256',$raw)];
}
function pssel_text(mixed $value,string $label,int $max=2048): string
{
    if (!is_string($value) || strlen($value)>$max || preg_match('/[\x00-\x1f\x7f]/',$value)) throw new InvalidArgumentException("{$label} must be plain text, at most {$max} characters.");
    return trim($value);
}
function pssel_boolean(mixed $value): bool
{
    if ($value===null || $value==='0' || $value===false) return false;
    if ($value==='1' || $value===true) return true;
    throw new InvalidArgumentException('Toggle values must be true or false.');
}
function pssel_field_value(mixed $value,array $field,array $adapters): mixed
{
    [$label,$type]=$field;
    if ($type==='toggle') return pssel_boolean($value);
    $text=pssel_text($value,$label);
    if (in_array($type,['integer','port'],true)) {
        if (!preg_match('/^[1-9]\d*$/D',$text)) throw new InvalidArgumentException("{$label} must be a positive integer.");
        $parsed=filter_var($text,FILTER_VALIDATE_INT,['options'=>['min_range'=>1,'max_range'=>$type==='port'?65535:2147483647]]);
        if ($parsed===false) throw new InvalidArgumentException("{$label} is outside the allowed range.");
        return $parsed;
    }
    if ($type==='adapter' && $text!=='' && !in_array($text,$adapters,true)) throw new InvalidArgumentException('Choose an installed adapter.');
    if ($type==='profile' && !in_array($text,['auto','tcp_text','wrapper_ndjson'],true)) throw new InvalidArgumentException('Choose a supported input format.');
    if ($type==='host' && filter_var($text,FILTER_VALIDATE_IP)===false) throw new InvalidArgumentException('Listen address must be a local IPv4 or IPv6 address.');
    if ($type==='path' && $text==='') throw new InvalidArgumentException('Outbox directory is required.');
    if (in_array($type,['endpoint','origin'],true) && $text!=='') {
        $url=parse_url($text);
        if (!$url || !in_array($url['scheme']??'', ['http','https'],true) || empty($url['host']) || isset($url['user']) || isset($url['pass']) || isset($url['fragment'])) throw new InvalidArgumentException("{$label} must be an HTTP(S) URL without credentials or a fragment.");
        if ($type==='origin' && (isset($url['query']) || !empty($url['path']))) throw new InvalidArgumentException('Public review origin must not include a path, trailing slash or query.');
        if ($type==='endpoint' && (($url['path']??'')!=='/api/ivr/v1/pssel/events' || isset($url['query']))) throw new InvalidArgumentException('Ingestion endpoint must end in /api/ivr/v1/pssel/events without a query.');
        if ($type==='origin') {
            // Match the browser/Node URL.origin representation used by SSE tickets.
            $host=strtolower($url['host']);
            if (str_starts_with($host,'[')) {
                $packed=inet_pton(trim($host,'[]'));
                if ($packed===false || strlen($packed)!==16) throw new InvalidArgumentException('Public review origin has an invalid IPv6 host.');
                $host=inet_ntop($packed);
                if (substr($packed,0,12)===str_repeat("\0",10)."\xff\xff") $host='::ffff:'.dechex(unpack('n',substr($packed,12,2))[1]).':'.dechex(unpack('n',substr($packed,14,2))[1]);
                $host='['.$host.']';
            } elseif (!preg_match('/^[a-z0-9._-]+$/D',$host) || (preg_match('/^[0-9.]+$/D',$host) && filter_var($host,FILTER_VALIDATE_IP,FILTER_FLAG_IPV4)===false)) throw new InvalidArgumentException('Use an ASCII/punycode hostname or canonical IP in the public review origin.');
            $port=$url['port']??null;
            $text=$url['scheme'].'://'.$host.(($port!==null && $port!==($url['scheme']==='https'?443:80))?':'.$port:'');
        }
    }
    return $text;
}
function pssel_validate_bindings(mixed $input): array
{
    if (!is_array($input) || count($input)>256) throw new InvalidArgumentException('Use at most 256 laptop bindings.');
    $bindings=[];$versions=[];$ips=[];$rings=[];
    foreach ($input as $row) {
        if (!is_array($row)) throw new InvalidArgumentException('Invalid laptop binding.');
        $id=pssel_text($row['sourceId']??'','Source ID',256);$address=pssel_text($row['address']??'','PSS laptop IP',64);
        if ($id==='' && $address==='') continue;
        if ($id==='' || filter_var($address,FILTER_VALIDATE_IP)===false) throw new InvalidArgumentException('Each binding requires a source ID and a valid laptop IP address.');
        $ring=filter_var($row['ring']??null,FILTER_VALIDATE_INT,['options'=>['min_range'=>1,'max_range'=>14]]);
        $version=pssel_text($row['mappingVersion']??'','Mapping version',32);
        if ($ring===false || !preg_match('/^[1-9]\d*$/D',$version)) throw new InvalidArgumentException('Binding ring must be 1–14 and mapping version must be a positive decimal number.');
        $current=pssel_boolean($row['current']??null);$identity=$id.':'.$version;
        if (isset($versions[$identity])) throw new InvalidArgumentException('Source ID and mapping version must be unique.');
        $versions[$identity]=true;
        if ($current) {
            $packed=inet_pton($address);
            if (strlen($packed)===16 && substr($packed,0,12)===str_repeat("\0",10)."\xff\xff") $packed=substr($packed,12);
            $key=bin2hex($packed);
            if (isset($ips[$key]) || isset($rings[$ring])) throw new InvalidArgumentException('Each current ring and current laptop IP may have only one binding.');
            $ips[$key]=true;$rings[$ring]=true;
        }
        $bindings[]=['sourceId'=>$id,'address'=>$address,'ring'=>$ring,'mappingVersion'=>$version,'current'=>$current];
    }
    return $bindings;
}
function pssel_validate_settings(array $post,array $old,array $adapters): array
{
    $input=$post['settings']??[];$stream=$post['stream']??[];
    if (!is_array($input) || !is_array($stream)) throw new InvalidArgumentException('Invalid settings form.');
    $settings=$old;
    foreach (pssel_settings_schema() as $key=>$field) {
        $value=pssel_field_value($input[$key]??null,$field,$adapters);
        if (in_array($key,['ingestionUrl','publicReviewOrigin'],true) && $value==='') unset($settings[$key]); else $settings[$key]=$value;
    }
    if ($settings['tcp'] && $settings['healthPort'] === $settings['port']) throw new InvalidArgumentException('Health HTTP port must differ from the TCP receiver port.');
    if (!$settings['tcp'] && !$settings['udp']) throw new InvalidArgumentException('Enable at least TCP or UDP before saving.');
    foreach (pssel_stream_schema() as $key=>$field) $settings['stream'][$key]=pssel_field_value($stream[$key]??null,$field,$adapters);
    $settings['bindings']=pssel_validate_bindings($post['bindings']??[]);
    $token=$input['token']??'';
    if (!is_string($token) || strlen($token)>1024 || preg_match('/[\x00-\x20\x7f]/',$token)) throw new InvalidArgumentException('Token must not contain whitespace and must be at most 1024 characters.');
    if ($token!=='') {
        if (strlen($token)<32) throw new InvalidArgumentException('A replacement token must contain at least 32 characters. Leave it blank to retain or generate a secure token.');
        $settings['token']=$token;
    } elseif (!is_string($old['token']??null) || trim($old['token'])==='') $settings['token']=bin2hex(random_bytes(32));
    return $settings;
}
function pssel_save_settings(array $loaded,array $settings,string $revision): void
{
    $path=$loaded['path'];$directory=dirname($path);
    if (!is_dir($directory) || !is_writable($directory) || (is_file($path) && !is_writable($path))) throw new RuntimeException('The config file and its directory must be writable by PHP. Read-only config mounts cannot be saved.');
    $lock=@fopen($path.'.lock','c');
    if (!$lock) throw new RuntimeException('Could not lock the configuration.');
    $temporary=null;
    try {
        if (!flock($lock,LOCK_EX)) throw new RuntimeException('Could not lock the configuration.');
        [$document,$raw]=is_file($path)?pssel_read_document($path):[$loaded['defaults'],null];
        $actual=$raw===null?'missing':hash('sha256',$raw);
        if (!hash_equals($actual,$revision)) throw new RuntimeException('Configuration changed after this form was loaded. Reload the page before saving.');
        // Keep object/list shapes and every unrelated setting exactly as JSON values.
        $output=json_decode($raw??$loaded['defaultsRaw'],false,512,JSON_THROW_ON_ERROR);
        $target=is_object($output->fpConf->pssel??null)?$output->fpConf->pssel:new stdClass();
        foreach (array_keys(pssel_settings_schema()) as $key) {
            if (array_key_exists($key,$settings)) $target->$key=$settings[$key]; else unset($target->$key);
        }
        $target->token=$settings['token'];$target->bindings=$settings['bindings'];
        $stream=is_object($target->stream??null)?$target->stream:new stdClass();
        foreach (array_keys(pssel_stream_schema()) as $key) $stream->$key=$settings['stream'][$key];
        $target->stream=$stream;$output->fpConf->pssel=$target;
        $json=json_encode($output,JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR)."\n";
        $temporary=@tempnam($directory,'.pssel-config-');
        if (!$temporary) throw new RuntimeException('Could not prepare the updated configuration.');
        $mode=is_file($path)?fileperms($path)&0777:0640;
        if (!@chmod($temporary,$mode)) throw new RuntimeException('Could not preserve configuration permissions.');
        if (is_file($path)) { $group=filegroup($path);if (filegroup($temporary)!==$group && !@chgrp($temporary,$group)) throw new RuntimeException('Could not preserve the configuration group.'); }
        $file=@fopen($temporary,'wb');if (!$file) throw new RuntimeException('Could not write the updated configuration.');
        try {if (fwrite($file,$json)!==strlen($json) || !fflush($file) || (function_exists('fsync') && !fsync($file))) throw new RuntimeException('Could not finish writing the configuration.');}
        finally {fclose($file);}
        if (!@rename($temporary,$path)) throw new RuntimeException('Could not replace config.json. For Docker, mount a writable configuration directory instead of an individual read-only or bind-mounted file.');
        $temporary=null;
    } finally {
        if ($temporary!==null && is_file($temporary)) unlink($temporary);
        flock($lock,LOCK_UN);fclose($lock);
    }
}
