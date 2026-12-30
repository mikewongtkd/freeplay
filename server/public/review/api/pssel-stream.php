<?php
declare(strict_types=1);
require __DIR__ . '/../includes/api-common.php';
require_once dirname(__DIR__, 2) . '/admin/data/common.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') ivr_json(['ok'=>false,'error'=>['message'=>'Only GET is supported.']],405);
$ring=filter_var($_GET['ring']??1,FILTER_VALIDATE_INT,['options'=>['min_range'=>1,'max_range'=>14]]);
if ($ring===false) ivr_json(['ok'=>false,'error'=>['message'=>'Ring must be between 1 and 14.']],400);
try {
    $conf=management_config();
    $pssel=$conf['pssel']??[];
    if (empty($pssel['enabled']) || !is_string($pssel['token']??null) || $pssel['token']==='') throw new RuntimeException('PSS event streaming is disabled.');
    $origin=$pssel['publicReviewOrigin']??((!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS']!=='off'?'https':'http').'://'.($_SERVER['HTTP_HOST']??''));
    $parts=parse_url($origin);
    if (!$parts || !in_array($parts['scheme']??'', ['http','https'],true) || empty($parts['host']) || isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment']) || !empty($parts['path'])) throw new RuntimeException('Invalid public review origin.');
    $encode=static fn(string $s):string=>rtrim(strtr(base64_encode($s),'+/','-_'),'=');
    $claims=['v'=>1,'ring'=>$ring,'origin'=>$origin,'exp'=>time()+300];
    $body=$encode(json_encode($claims,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));
    $signature=$encode(hash_hmac('sha256','freeplay-pssel-stream-v1.'.$body,$pssel['token'],true));
    // Same PHP page access policy as the review app; no adapter token leaves this process.
    header('Referrer-Policy: no-referrer');
    ivr_json(['ok'=>true,'data'=>['ticket'=>$body.'.'.$signature,'expiresAt'=>$claims['exp']]]);
} catch(Throwable $error) {
    error_log('IVR stream authorization: '.$error->getMessage());
    ivr_json(['ok'=>false,'error'=>['message'=>'PSS stream authorization is unavailable. Please call an IVR technician.']],503);
}
