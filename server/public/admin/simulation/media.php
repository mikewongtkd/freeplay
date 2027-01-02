<?php
declare(strict_types=1);
require_once __DIR__.'/media-library.php';
try{
    $config=sim_api_access();if(!in_array($_SERVER['REQUEST_METHOD'],['GET','HEAD'],true)){header('Allow: GET, HEAD');http_response_code(405);exit;}
    $name=$_GET['match']??'';$camera=filter_var($_GET['camera']??null,FILTER_VALIDATE_INT);$segment=$_GET['segment']??'';
    if(!is_string($name)||!is_string($segment)||$camera===false)throw new InvalidArgumentException('Invalid media selection.');
    $file=sim_video_file($config,$name,$camera,$segment);$cache=sim_remux($config,$file);$handle=fopen($cache,'rb');if(!$handle)throw new RuntimeException('Cached video is unavailable.');
    $prefix=strlen(SIM_GUARD);if(fread($handle,$prefix)!==SIM_GUARD)throw new RuntimeException('Invalid media cache.');$size=fstat($handle)['size']-$prefix;$start=0;$end=$size-1;
    if(isset($_SERVER['HTTP_RANGE'])){
        if(!preg_match('/^bytes=(\d*)-(\d*)$/D',$_SERVER['HTTP_RANGE'],$range)||($range[1]===''&&$range[2]==='')){header('Content-Range: bytes */'.$size);http_response_code(416);exit;}
        if($range[1]===''){$length=(int)$range[2];$start=max(0,$size-$length);}else{$start=(int)$range[1];if($range[2]!=='')$end=min($end,(int)$range[2]);}
        if($start>$end||$start>=$size){header('Content-Range: bytes */'.$size);http_response_code(416);exit;}http_response_code(206);header("Content-Range: bytes $start-$end/$size");
    }
    header('Content-Type: video/mp4');header('Accept-Ranges: bytes');header('Cache-Control: private, max-age=3600');header('Content-Length: '.($end-$start+1));header('X-Content-Type-Options: nosniff');
    if($_SERVER['REQUEST_METHOD']==='HEAD'){fclose($handle);exit;}fseek($handle,$prefix+$start);$remaining=$end-$start+1;
    while($remaining>0&&!feof($handle)&&!connection_aborted()){$chunk=fread($handle,min(1048576,$remaining));if($chunk===false||$chunk==='')break;echo $chunk;$remaining-=strlen($chunk);}fclose($handle);
}catch(Throwable $error){sim_json(['ok'=>false,'error'=>$error->getMessage()],$error instanceof InvalidArgumentException?404:500);}
