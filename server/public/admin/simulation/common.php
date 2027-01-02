<?php
declare(strict_types=1);
require_once dirname(__DIR__).'/data/common.php';
require_once __DIR__.'/events.php';
const SIM_GUARD="<?php http_response_code(404); exit; __halt_compiler(); ?>\n";
function sim_escape(mixed $value): string{return htmlspecialchars((string)$value,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8');}
function sim_config(): array
{
    $config=management_config();$configured=$config['simulatedMediaRoot']??null;
    if($configured!==null){if(!is_string($configured)||trim($configured)==='')throw new RuntimeException('fpConf.simulatedMediaRoot must be a nonempty path.');$root=str_starts_with($configured,'/')?$configured:$config['_configDir'].'/'.$configured;}
    else{$root=rtrim($config['dataDir']??'/data','/').'/simulated';if(!is_dir($root)&&is_dir(dirname(__DIR__,3).'/data/simulated'))$root=dirname(__DIR__,3).'/data/simulated';}
    $real=realpath($root);if($real===false||!is_dir($real)||!is_readable($real))throw new RuntimeException('Simulated media root is unavailable. Configure fpConf.simulatedMediaRoot or mount data/simulated.');
    $config['_simulationRoot']=$real;return $config;
}
function sim_session(): void
{
    if(session_status()===PHP_SESSION_ACTIVE)return;
    ini_set('session.use_strict_mode','1');session_name('freeplay_simulation_admin');
    session_set_cookie_params(['httponly'=>true,'samesite'=>'Strict','secure'=>!empty($_SERVER['HTTPS'])&&$_SERVER['HTTPS']!=='off','path'=>'/admin/simulation/']);
    session_start();$_SESSION['csrf']??=bin2hex(random_bytes(32));
}
function sim_authorized(array $config): bool{return management_authorized($config);}
function sim_csrf(): void{if(!management_csrf())throw new InvalidArgumentException('The form expired. Reload the page and try again.',403);}
function sim_json(array $data,int $status=200): never{http_response_code($status);header('Content-Type: application/json');header('Cache-Control: no-store');echo json_encode($data,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES);exit;}
function sim_api_access(): array
{
    $config=sim_config();sim_session();if(!sim_authorized($config))sim_json(['ok'=>false,'error'=>'Administrator login required.'],401);
    if(!in_array($_SERVER['REQUEST_METHOD'],['GET','HEAD'],true))sim_csrf();session_write_close();return $config;
}
function sim_page_access(array $config): bool
{
    sim_session();$error=null;
    if($_SERVER['REQUEST_METHOD']==='POST'&&($_POST['action']??'')==='login'){
        try{sim_csrf();$password=$_POST['password']??'';if(!is_string($password)||!password_verify($password,$config['adminPass']??''))throw new InvalidArgumentException('The administrator password did not match.');session_regenerate_id(true);$_SESSION['admin_hash']=hash('sha256',$config['adminPass']);header('Location: '.$_SERVER['REQUEST_URI'],true,303);exit;}catch(Throwable $e){$error=$e->getMessage();}
    }
    if(sim_authorized($config))return true;
    sim_head('Simulation administration'); ?>
    <main class="container py-4"><h1 class="h3">Simulation administration</h1><p>Enter the FreePlay administrator password.</p>
    <?php if($error): ?><div class="alert alert-danger"><?=sim_escape($error)?></div><?php endif; ?>
    <form method="post" class="card card-body" style="max-width:28rem"><input type="hidden" name="action" value="login"><input type="hidden" name="csrf" value="<?=sim_escape($_SESSION['csrf'])?>"><label for="adminPassword" class="form-label">Password</label><input id="adminPassword" name="password" type="password" class="form-control mb-3" autocomplete="current-password" required autofocus><button class="btn btn-primary">Sign in</button></form></main>
    <?php sim_foot();return false;
}
function sim_head(string $title): void{header('Cache-Control: no-store'); ?>
<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title><?=sim_escape($title)?> · FreePlay</title><link rel="stylesheet" href="/vendor/bootstrap/5.3.3/css/bootstrap.min.css"><link rel="stylesheet" href="/vendor/fontawesome-free/7.3.0/css/all.min.css"><link rel="stylesheet" href="/admin/simulation/style.css"></head><body class="bg-body-tertiary"><nav class="navbar navbar-dark bg-dark"><div class="container-fluid"><a class="navbar-brand" href="/index.php">FreePlay</a><a class="btn btn-outline-light btn-sm" href="/admin/simulation/index.php">Simulated Cameras</a></div></nav>
<?php }
function sim_foot(): void{ ?><script src="/vendor/bootstrap/5.3.3/js/bootstrap.bundle.min.js"></script></body></html><?php }
function sim_source(array $config,string $name): string
{
    if($name===''||$name==='.'||$name==='..'||preg_match('/[\\\\\/\x00-\x1f\x7f]/',$name))throw new InvalidArgumentException('Invalid match directory name.');
    $path=$config['_simulationRoot'].'/'.$name;
    if(is_link($path))throw new InvalidArgumentException('Symbolic match directories are not permitted.');
    $real=realpath($path);if($real===false||!is_dir($real)||dirname($real)!==$config['_simulationRoot'])throw new InvalidArgumentException('The match directory is missing or outside the simulated root.');return $real;
}
function sim_metadata_revision(string $directory): string
{
    $file=$directory.'/match.json';if(is_link($file))throw new RuntimeException('Symbolic match.json files are not permitted.');
    if(!is_file($file))return 'missing';if(filesize($file)>2097152)throw new RuntimeException('match.json exceeds the 2 MiB limit.');
    $hash=hash_file('sha256',$file);if($hash===false)throw new RuntimeException('Cannot read match.json.');return $hash;
}
function sim_metadata(string $directory): array
{
    $file=$directory.'/match.json';if(is_link($file))throw new RuntimeException('Symbolic match.json files are not permitted.');
    if(!is_file($file))return ['document'=>(object)['curation'=>(object)[]],'revision'=>'missing'];
    if(filesize($file)>2097152)throw new RuntimeException('match.json exceeds the 2 MiB limit.');$raw=file_get_contents($file);if($raw===false)throw new RuntimeException('match.json cannot be read.');
    $document=json_decode($raw,false,64,JSON_THROW_ON_ERROR);if(!is_object($document))throw new RuntimeException('match.json must contain a JSON object.');
    if(isset($document->curation)&&!is_object($document->curation))throw new RuntimeException('curation must be a JSON object.');
    if(isset($document->curation->events)&&!is_array($document->curation->events))throw new RuntimeException('curation.events must be a JSON array.');
    return ['document'=>$document,'revision'=>hash('sha256',$raw)];
}
function sim_offset(string $time): int
{
    if(!preg_match('/^(?:(\d+):)?(\d+):([0-5]\d(?:\.\d{1,3})?)$/D',$time,$m))throw new InvalidArgumentException('Invalid legacy timestamp: '.$time);
    return (int)round(((($m[1]??'')!==''?(int)$m[1]*3600:0)+(int)$m[2]*60+(float)$m[3])*1000);
}
function sim_annotation_ids(array $events): array
{
    $ids=[];$seen=[];$occurrences=[];
    foreach($events as $index=>$raw){
        if(is_object($raw)&&is_string($raw->id??null))$id=$raw->id;
        else{$hash=hash('sha256',json_encode($raw));$ordinal=$occurrences[$hash]??0;$occurrences[$hash]=$ordinal+1;$id='legacy-'.$hash.'-'.$ordinal;}
        if(isset($seen[$id]))throw new RuntimeException('Duplicate annotation ID in match.json. Correct it before editing.');$seen[$id]=true;$ids[$index]=$id;
    }
    return $ids;
}
function sim_annotations(object $document): array
{
    $result=[];$events=$document->curation->events??[];$ids=sim_annotation_ids($events);
    foreach($events as $index=>$raw){
        if(!is_object($raw)){$result[]=['id'=>$ids[$index],'type'=>'unsupported','round'=>1,'offset_ms'=>0,'data'=>(object)[],'notes'=>'Invalid original annotation; delete or replace it.','legacy'=>$raw];continue;}
        $event=(array)$raw;$id=$ids[$index];
        $event['id']=$id;$event['round']=$raw->round??1;$event['data']=$raw->data??(object)[];$event['notes']=$raw->notes??'';
        if(!isset($event['offset_ms'])){try{$event['offset_ms']=sim_offset((string)($raw->timestamp??''));}catch(Throwable){$event['offset_ms']=0;$event['notes'].=' [Original timestamp requires correction.]';}}
        if(!isset($event['type'])){
            $event['legacy']=$raw;$side=in_array($raw->contestant??null,['chung','hong'],true)?$raw->contestant:'chung';
            switch($raw->event??''){
                case 'start':$event['type']='round.started';break;
                case 'end':$event['type']='round.clockEnded';break;
                case 'head kick':case 'body kick':case 'punch':$event['type']='points.awarded';$event['data']=(object)['side'=>$side,'points'=>['head kick'=>3,'body kick'=>2,'punch'=>1][$raw->event]];break;
                case 'gam-jeom':$event['type']='gamJeom.awarded';$event['data']=(object)['side'=>$side,'delta'=>1];$event['notes'].=isset($raw->value)?' [Legacy value '.(string)$raw->value.' retained; verify whether it denotes a count or increment.]':'';break;
                default:$event['type']='unsupported';$event['notes'].=' [Original event: '.(string)($raw->event??'unknown').']';
            }
        }
        $result[]=$event;
    }
    usort($result,fn($a,$b)=>($a['offset_ms']<=>$b['offset_ms'])?:strcmp($a['id'],$b['id']));return $result;
}
function sim_var(): string
{
    $var=__DIR__.'/var';if(is_link($var))throw new RuntimeException('Simulation cache must not be a symbolic link.');
    if(!is_dir($var)&&!mkdir($var,0700,true)&&!is_dir($var))throw new RuntimeException('The simulation cache directory is not writable.');return $var;
}
function sim_lock(callable $callback): mixed
{
    $file=sim_var().'/admin-lock.php';if(is_link($file))throw new RuntimeException('Invalid lock path.');$handle=fopen($file,'c+');if(!$handle)throw new RuntimeException('Cannot open the simulation lock.');
    try{if(!flock($handle,LOCK_EX))throw new RuntimeException('Cannot lock simulation storage.');if(fstat($handle)['size']===0){fwrite($handle,SIM_GUARD);fflush($handle);}return $callback();}finally{flock($handle,LOCK_UN);fclose($handle);}
}
function sim_write_metadata(string $directory,object $document,string $revision): array
{
    $current=sim_metadata($directory);if(!hash_equals($current['revision'],$revision))throw new RuntimeException('match.json changed. Reload before saving; your changes have not been applied.');
    $bytes=json_encode($document,JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR)."\n";
    if(strlen($bytes)>2097152)throw new RuntimeException('match.json would exceed the 2 MiB limit.');
    $temporary=$directory.'/.match-'.bin2hex(random_bytes(12)).'.tmp';$handle=fopen($temporary,'xb');if(!$handle)throw new RuntimeException('Cannot create a temporary metadata file.');
    try{chmod($temporary,0600);if(fwrite($handle,$bytes)!==strlen($bytes)||!fflush($handle))throw new RuntimeException('Cannot write match.json.');if(function_exists('fsync'))fsync($handle);fclose($handle);$handle=null;
        if(!rename($temporary,$directory.'/match.json'))throw new RuntimeException('Cannot replace match.json.');
    }finally{if(is_resource($handle))fclose($handle);if(is_file($temporary))unlink($temporary);}
    return ['document'=>$document,'revision'=>hash('sha256',$bytes)];
}
function sim_mp4_names(string $folder): array
{
    $files=[];foreach(new DirectoryIterator($folder)as $entry){if(!$entry->isDot()&&str_ends_with($entry->getFilename(),'.mp4'))$files[]=$entry->getFilename();if(count($files)>500)throw new RuntimeException('Too many segments for one camera.');}sort($files,SORT_STRING);return $files;
}
function sim_inventory(array $config): array
{
    $matches=[];$iterator=new DirectoryIterator($config['_simulationRoot']);
    foreach($iterator as $entry){if($entry->isDot()||!$entry->isDir()||$entry->isLink())continue;$name=$entry->getFilename();$row=['name'=>$name,'description'=>'','annotations'=>0,'cameras'=>[],'error'=>null];
        try{$directory=sim_source($config,$name);$metadata=sim_metadata($directory);$curation=$metadata['document']->curation??(object)[];$description=$curation->description??($metadata['document']->description??implode(' · ',array_filter([$curation->tournament??'',isset($curation->ring)?'Ring '.$curation->ring:'',$curation->date??''])));if(!is_string($description))throw new RuntimeException('Match description must be text.');$row['description']=$description;$row['annotations']=count($curation->events??[]);$row['revision']=$metadata['revision'];
            foreach([1,2,3]as $camera){$folder=$directory.'/cam'.$camera;$row['cameras'][$camera]=is_dir($folder)&&!is_link($folder)?count(sim_mp4_names($folder)):0;}
        }catch(Throwable $e){$row['error']=$e->getMessage();try{$row['revision']=sim_metadata_revision(sim_source($config,$name));}catch(Throwable){}}$matches[]=$row;
    }
    usort($matches,fn($a,$b)=>strnatcasecmp($a['name'],$b['name']));return $matches;
}
function sim_delete_source(array $config,string $name,string $confirm,string $revision): void
{
    if(!hash_equals($name,$confirm))throw new InvalidArgumentException('Type the exact match directory name to confirm permanent deletion.');
    $directory=sim_source($config,$name);$current=sim_metadata_revision($directory);if(!hash_equals($current,$revision))throw new RuntimeException('The match metadata changed; reload before deleting.');
    $files=[];$folders=[];$iterator=new RecursiveIteratorIterator(new RecursiveDirectoryIterator($directory,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::CHILD_FIRST);
    foreach($iterator as $entry){if($entry->isLink())throw new RuntimeException('Deletion refused: the match contains a symbolic link.');if(count($files)+count($folders)>20000)throw new RuntimeException('Deletion limit exceeded.');if($entry->isDir())$folders[]=$entry->getPathname();else $files[]=$entry->getPathname();}
    // Every path was checked before any deletion. Filesystem removal is not transactional.
    foreach($files as $file)if(!unlink($file))throw new RuntimeException('Deletion failed; some files may remain. Reload the dashboard.');
    foreach($folders as $folder)if(!rmdir($folder))throw new RuntimeException('Could not remove a match subdirectory.');if(!rmdir($directory))throw new RuntimeException('Could not remove the match directory.');
}
