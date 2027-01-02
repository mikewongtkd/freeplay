<?php
declare(strict_types=1);
/** Annotation vocabulary from the supplied Daedo analysis §6.1 and WT V2.6.1.
 * These are curation records, not outgoing PSSEL messages. */
function sim_event_schema(): array
{
    $side=['key'=>'side','label'=>'Contestant','kind'=>'select','options'=>['chung'=>'Chung (Blue)','hong'=>'Hong (Red)']];
    $winner=['key'=>'winner','label'=>'Winner','kind'=>'select','options'=>['none'=>'None / not established','chung'=>'Chung (Blue)','hong'=>'Hong (Red)']];
    $count=fn($key,$label)=>['key'=>$key,'label'=>$label,'kind'=>'integer','min'=>0,'max'=>999];
    $text=fn($key,$label)=>['key'=>$key,'label'=>$label,'kind'=>'text','optional'=>true];
    $events=[];
    $add=function($type,$label,$fields=[],$help='')use(&$events){$events[$type]=['label'=>$label,'fields'=>$fields,'help'=>$help];};
    $add('match.loaded','Match loaded',[$text('matchNumber','Match number'),$text('phase','Phase'),$text('division','Division'),$text('sourceMatchId','Source match ID'),$text('chungName','Chung name'),$text('chungNoc','Chung NOC / team'),$text('hongName','Hong name'),$text('hongNoc','Hong NOC / team'),['key'=>'court','label'=>'Source court / ring','kind'=>'integer','min'=>1,'max'=>999,'optional'=>true],['key'=>'roundCount','label'=>'Number of rounds','kind'=>'integer','min'=>1,'max'=>4,'optional'=>true],['key'=>'clockDirection','label'=>'Clock direction','kind'=>'select','options'=>['unknown'=>'Unspecified','cntDown'=>'Count down','cntUp'=>'Count up']],['key'=>'bodyThreshold','label'=>'Body PSS threshold','kind'=>'integer','min'=>1,'max'=>100,'optional'=>true],['key'=>'headThreshold','label'=>'Head PSS threshold','kind'=>'integer','min'=>1,'max'=>100,'optional'=>true]]);
    $add('match.ready','Match ready');
    $add('round.selected','Round selected');
    foreach(['started'=>'Round started','paused'=>'Round paused','resumed'=>'Round resumed','ended'=>'Round ended','clockEnded'=>'Round clock ended','clockUpdated'=>'Round clock updated'] as $name=>$label)$add('round.'.$name,$label,[],$name==='clockEnded'?'A terminal clock does not by itself establish a winner or decision reason.':'');
    foreach(['started'=>'Rest started','paused'=>'Rest paused','resumed'=>'Rest resumed','ended'=>'Rest ended','clockUpdated'=>'Rest clock updated']as $name=>$label)$add('break.'.$name,$label,[]);
    $add('points.awarded','Points awarded',[$side,['key'=>'points','label'=>'Base points','kind'=>'select','options'=>['1'=>'1 — Punch','2'=>'2 — Body kick','3'=>'3 — Head kick']]],'Base awards only. Technical bonuses and corrections appear as score changes; do not count them twice.');
    $add('hit.observed','Sensor hit observed',[$side,['key'=>'hitLevel','label'=>'Hit level','kind'=>'integer','min'=>1,'max'=>100]],'Measured athlete-specific sensor value; no physical unit or technique channel is established.');
    $add('score.changed','Score changed',[$count('chung','Chung score'),$count('hong','Hong score'),['key'=>'reason','label'=>'Change reason','kind'=>'select','options'=>['unknown'=>'Unattributed / unknown','base_award'=>'Base award','technical_body'=>'Technical body bonus (+2)','technical_head'=>'Technical head bonus (+3)','gam_jeom'=>'Gam-jeom','correction'=>'Correction / removal']]],'Absolute scores may decrease. Technical head bonus is +3 (six total); the WT illustration showing +2 is incorrect.');
    $add('gamJeom.awarded','Gam-jeom awarded',[$side,['key'=>'delta','label'=>'Gam-jeoms added','kind'=>'integer','min'=>1,'max'=>99],['key'=>'count','label'=>'Resulting round total (optional)','kind'=>'integer','min'=>0,'max'=>99,'optional'=>true]],'The score snapshot accounts for the opponent point. Do not add a punch award.');
    $add('gamJeom.changed','Gam-jeom counts changed',[$count('chung','Chung gam-jeoms'),$count('hong','Hong gam-jeoms')],'Use for resets, removals, and absolute corrections.');
    $add('superiority.changed','Superiority changed',[['key'=>'side','label'=>'Provisional superiority','kind'=>'select','options'=>['none'=>'None','chung'=>'Chung (Blue)','hong'=>'Hong (Red)']]],'Provisional advantage is not a round winner; retain it separately from the result.');
    foreach(['started'=>'Injury clock started','stopped'=>'Injury clock stopped','ended'=>'Injury clock ended','clockUpdated'=>'Injury clock updated']as $name=>$label)$add('injury.'.$name,$label,[$side],'Specified by WT; not observed in the two supplied Daedo captures.');
    $initiator=['key'=>'initiator','label'=>'Initiator','kind'=>'select','options'=>['referee'=>'Referee','chung'=>'Chung coach','hong'=>'Hong coach']];
    foreach(['requested'=>'IVR requested','accepted'=>'IVR accepted','rejected'=>'IVR rejected','finished'=>'IVR finished']as $name=>$label)$add('ivr.'.$name,$label,[$initiator,$text('externalReviewId','Review correlation ID')],'Specified by WT, not observed in the supplied captures. A request does not establish an Action Under Review timestamp.');
    $add('round.result','Round result',[$winner,['key'=>'decision','label'=>'Decision','kind'=>'select','options'=>['unknown'=>'Unknown','PTF'=>'PTF','SUP'=>'SUP','PTG'=>'PTG','PUN'=>'PUN','RSC'=>'RSC','WDR'=>'WDR','DSQ'=>'DSQ']]],'SUP/PTG/PUN are inferred or manually curated; rsr carries no decision code.');
    $add('round.resultConfirmed','Round result confirmed');
    $statistics=[];foreach(['chung'=>'Chung','hong'=>'Hong']as $key=>$label)foreach(['body'=>'Body','head'=>'Head','punch'=>'Punch','turning'=>'Turning','spinning'=>'Spinning','gamJeom'=>'Gam-jeom']as $field=>$name)$statistics[]=$count($key.ucfirst($field),$label.' '.$name);
    $add('round.statistics','Round statistics',$statistics,'Raw WT counts may require technique reclassification; no totals are inferred by this editor.');
    $add('match.result','Match result',[$winner,$text('winnerName','Winner name'),$text('classification','Classification, e.g. 2-1 PTF')]);
    $add('source.connected','Source connected',[['key'=>'port','label'=>'Source port','kind'=>'integer','min'=>1,'max'=>65535]],'A source connection is not a match start.');
    $add('source.disconnected','Source disconnected',[['key'=>'port','label'=>'Source port','kind'=>'integer','min'=>1,'max'=>65535]],'A source disconnection is not a match end.');
    return $events;
}
function sim_validate_annotation(array $input): array
{
    $schema=sim_event_schema();$type=$input['type']??null;
    if(!is_string($type)||!isset($schema[$type]))throw new InvalidArgumentException('Select a supported normalized event type.');
    $round=filter_var($input['round']??null,FILTER_VALIDATE_INT,['options'=>['min_range'=>1,'max_range'=>4]]);
    $offset=$input['offset_ms']??null;
    if($round===false||!is_int($offset)||$offset<0||$offset>86400000)throw new InvalidArgumentException('Round must be 1–4 and offset must be integer milliseconds between 0 and 24 hours.');
    $raw=$input['data']??[];if(!is_array($raw))throw new InvalidArgumentException('Event parameters must be an object.');$data=[];
    foreach($schema[$type]['fields']as $field){
        $key=$field['key'];$value=$raw[$key]??null;
        if(($value===null||$value==='')&&!empty($field['optional']))continue;
        if($field['kind']==='integer'){
            $parsed=filter_var($value,FILTER_VALIDATE_INT,['options'=>['min_range'=>$field['min'],'max_range'=>$field['max']]]);
            if($parsed===false)throw new InvalidArgumentException($field['label'].' is outside the allowed range.');$data[$key]=$parsed;
        }elseif($field['kind']==='select'){
            if(!is_scalar($value)||!array_key_exists((string)$value,$field['options']))throw new InvalidArgumentException('Choose a valid '.$field['label'].'.');$data[$key]=$key==='points'?(int)$value:(string)$value;
        }else{if(!is_string($value)||strlen($value)>500)throw new InvalidArgumentException($field['label'].' must be at most 500 characters.');$data[$key]=trim($value);}
    }
    $notes=$input['notes']??'';if(!is_string($notes)||strlen($notes)>5000)throw new InvalidArgumentException('Notes must be at most 5,000 characters.');
    return ['type'=>$type,'round'=>$round,'offset_ms'=>$offset,'data'=>(object)$data,'notes'=>$notes];
}
