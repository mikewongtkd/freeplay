<?php
declare(strict_types=1);
require_once __DIR__.'/common.php';
function sim_binary(array $config,string $name): string
{
    $key=$name==='ffprobe'?'simulatedFfprobe':'simulatedFfmpeg';$configured=$config[$key]??null;
    if($configured!==null){if(!is_string($configured)||$configured==='')throw new RuntimeException('Invalid '.$key.'.');return $configured;}
    foreach(['/usr/bin/','/usr/local/bin/','/opt/homebrew/bin/','/opt/local/bin/']as $prefix)if(is_executable($prefix.$name))return $prefix.$name;
    return $name;
}
/** Bounded, shell-free subprocess. Optional output stream avoids buffering video. */
function sim_process(array $command,int $seconds=20,int $limit=4194304,mixed $output=null): string
{
    $process=proc_open($command,[0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes,null,null,['bypass_shell'=>true]);if(!is_resource($process))throw new RuntimeException('Cannot start media utility.');
    fclose($pipes[0]);stream_set_blocking($pipes[1],false);stream_set_blocking($pipes[2],false);$start=microtime(true);$stdout='';$stderr='';$bytes=0;$exit=null;
    try{while(true){
        if(microtime(true)-$start>$seconds)throw new RuntimeException('Media processing timed out.');
        $read=[];foreach([1,2]as $pipe)if(!feof($pipes[$pipe]))$read[]=$pipes[$pipe];
        if($read){$write=null;$except=null;@stream_select($read,$write,$except,0,100000);foreach($read as $pipe){$chunk=fread($pipe,65536);if($chunk===false)throw new RuntimeException('Cannot read media utility output.');if($pipe===$pipes[1]){$bytes+=strlen($chunk);if($bytes>$limit)throw new RuntimeException('Media output size limit exceeded.');if($output!==null){if(fwrite($output,$chunk)!==strlen($chunk))throw new RuntimeException('Cannot write media cache.');}else $stdout.=$chunk;}else $stderr=substr($stderr.$chunk,-8192);}}
        $state=proc_get_status($process);if(!$state['running']&&$exit===null)$exit=$state['exitcode'];
        if(!$state['running']&&feof($pipes[1])&&feof($pipes[2]))break;
    }}catch(Throwable $e){proc_terminate($process,9);throw $e;}finally{fclose($pipes[1]);fclose($pipes[2]);$closed=proc_close($process);}
    if(($exit??$closed)!==0)throw new RuntimeException('Media utility failed: '.substr(trim($stderr),0,500));return $stdout;
}
function sim_cache_path(string $key): string{return sim_var().'/'.$key.'.php';}
function sim_cache_read(string $key): ?array
{
    $file=sim_cache_path($key);if(!is_file($file)||is_link($file))return null;$raw=file_get_contents($file);if($raw===false||!str_starts_with($raw,SIM_GUARD))return null;
    try{$value=json_decode(substr($raw,strlen(SIM_GUARD)),true,64,JSON_THROW_ON_ERROR);return is_array($value)?$value:null;}catch(Throwable){return null;}
}
function sim_cache_write(string $key,array $value): void
{
    $file=sim_cache_path($key);$tmp=$file.'.'.bin2hex(random_bytes(6)).'.php';$bytes=SIM_GUARD.json_encode($value,JSON_THROW_ON_ERROR);
    if(file_put_contents($tmp,$bytes,LOCK_EX)===false)throw new RuntimeException('Cannot write the simulation metadata cache.');chmod($tmp,0600);if(!rename($tmp,$file)){unlink($tmp);throw new RuntimeException('Cannot replace the metadata cache.');}
}
function sim_video_file(array $config,string $name,int $camera,string $file): string
{
    if(!in_array($camera,[1,2,3],true)||!preg_match('/^\d{2}-[0-5]\d-[0-5]\d\.mp4$/D',$file))throw new InvalidArgumentException('Invalid camera or segment name.');
    $directory=sim_source($config,$name);$folder=$directory.'/cam'.$camera;$candidate=$folder.'/'.$file;
    if(is_link($folder)||is_link($candidate))throw new InvalidArgumentException('Symbolic camera paths are not permitted.');$real=realpath($candidate);
    if($real===false||!is_file($real)||!is_readable($real)||dirname($real)!==$folder)throw new InvalidArgumentException('Video segment is unavailable.');return $real;
}
function sim_probe(array $config,string $file): array
{
    $stat=stat($file);$key='probe-'.hash('sha256',$file.':'.$stat['size'].':'.$stat['mtime']);$cached=sim_cache_read($key);if($cached!==null)return $cached;
    // These fragmented MP4s report an absolute end timestamp as duration. Derive
    // playable length from actual packets, never from format.duration alone.
    $json=sim_process([sim_binary($config,'ffprobe'),'-v','error','-protocol_whitelist','file,pipe','-select_streams','v:0','-show_entries','stream=codec_name,width,height,avg_frame_rate:packet=pts_time,duration_time,flags','-of','json',$file],12,2097152);
    $metadata=json_decode($json,true,64,JSON_THROW_ON_ERROR);$stream=$metadata['streams'][0]??null;$packets=$metadata['packets']??[];$start=INF;$end=-INF;$firstKey=null;
    foreach($packets as $packet){if(!isset($packet['pts_time'])||!is_numeric($packet['pts_time']))continue;$time=(float)$packet['pts_time'];$duration=(float)($packet['duration_time']??0);$start=min($start,$time);$end=max($end,$time+max(0,$duration));if(str_contains($packet['flags']??'','K'))$firstKey=$firstKey??$time;}
    if(!$stream||$stream['codec_name']!=='h264'||!is_finite($start)||!is_finite($end)||$end<=$start||$firstKey===null)throw new RuntimeException('Segment must contain decodable H.264 video with timestamped packets and a keyframe.');
    $result=['duration'=>round($end-$start,6),'captureStart'=>$start,'width'=>$stream['width'],'height'=>$stream['height'],'fps'=>$stream['avg_frame_rate'],'firstKeyframeOffset'=>max(0,$firstKey-$start)];sim_cache_write($key,$result);return $result;
}
function sim_catalog(array $config,string $name): array
{
    $directory=sim_source($config,$name);$cameras=[];$duration=0;$warnings=[];
    foreach([1,2,3]as $camera){$segments=[];$folder=$directory.'/cam'.$camera;
        if(!is_dir($folder)||is_link($folder)){$warnings[]='Camera '.$camera.' is unavailable.';$cameras[]=['id'=>$camera,'segments'=>[]];continue;}
        $files=sim_mp4_names($folder);
        foreach($files as $base){
            try{$file=sim_video_file($config,$name,$camera,$base);$probe=sim_probe($config,$file);[$hours,$minutes,$seconds]=array_map('intval',explode('-',substr($base,0,-4)));$offset=$hours*3600+$minutes*60+$seconds;
                $segment=['file'=>$base,'start'=>$offset,'end'=>$offset+$probe['duration'],'duration'=>$probe['duration'],'width'=>$probe['width'],'height'=>$probe['height'],'fps'=>$probe['fps'],'firstKeyframeOffset'=>$probe['firstKeyframeOffset']];
                $previous=end($segments);if($previous&&abs($segment['start']-$previous['end'])>0.075)$warnings[]='Camera '.$camera.': '.($segment['start']>$previous['end']?'gap':'overlap').' near '.number_format($segment['start'],1).' s (filename offsets retained).';
                $segments[]=$segment;$duration=max($duration,$segment['end']);
            }catch(Throwable $e){$warnings[]='Camera '.$camera.', '.$base.': '.$e->getMessage();}
        }
        if(!$segments)$warnings[]='Camera '.$camera.' has no usable segments.';$cameras[]=['id'=>$camera,'segments'=>$segments];
    }
    return ['name'=>$name,'duration'=>$duration,'cameras'=>$cameras,'warnings'=>$warnings];
}
function sim_prune_cache(string $keep): void
{
    $files=[];$total=0;foreach(glob(sim_var().'/{media-,probe-}*.php',GLOB_BRACE)?:[]as $file){if(is_link($file)||!preg_match('/^(?:media|probe)-[a-f0-9]{64}\.php$/D',basename($file)))continue;$size=filesize($file);$total+=$size;$files[]=['path'=>$file,'size'=>$size,'time'=>filemtime($file)];}
    usort($files,fn($a,$b)=>$a['time']<=>$b['time']);foreach($files as $file){if($total<=536870912)break;if($file['path']===$keep)continue;if(unlink($file['path']))$total-=$file['size'];}
}
function sim_remux(array $config,string $file): string
{
    $stat=stat($file);$key='media-'.hash('sha256','v1:'.$file.':'.$stat['size'].':'.$stat['mtime']);$cache=sim_cache_path($key);
    return sim_lock(function()use($config,$file,$cache){
        if(is_file($cache)&&!is_link($cache)){touch($cache);return $cache;}
        $temporary=$cache.'.'.bin2hex(random_bytes(6)).'.php';$output=fopen($temporary,'xb');if(!$output)throw new RuntimeException('Cannot create a media cache file.');chmod($temporary,0600);fwrite($output,SIM_GUARD);
        try{sim_process([sim_binary($config,'ffmpeg'),'-v','error','-nostdin','-protocol_whitelist','file,pipe','-copyts','-start_at_zero','-i',$file,'-map','0:v:0','-c:v','copy','-an','-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1'],30,134217728,$output);fflush($output);fclose($output);$output=null;
            if(!rename($temporary,$cache))throw new RuntimeException('Cannot finalize replay media.');sim_prune_cache($cache);return $cache;
        }finally{if(is_resource($output))fclose($output);if(is_file($temporary))unlink($temporary);}
    });
}
