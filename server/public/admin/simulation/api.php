<?php
declare(strict_types=1);
require_once __DIR__.'/media-library.php';
try{
    $config=sim_api_access();$method=$_SERVER['REQUEST_METHOD'];
    if($method==='GET'){
        $name=$_GET['match']??null;if(!is_string($name))throw new InvalidArgumentException('Choose a simulated match.');$directory=sim_source($config,$name);$metadata=sim_metadata($directory);$annotations=sim_annotations($metadata['document']);$catalog=sim_catalog($config,$name);
        sim_json(['ok'=>true,'data'=>['metadata'=>$metadata['document'],'revision'=>$metadata['revision'],'annotations'=>$annotations,'catalog'=>$catalog,'schema'=>sim_event_schema()]]);
    }
    if($method!=='POST'){header('Allow: GET, POST');sim_json(['ok'=>false,'error'=>'Use GET or POST.'],405);}
    if((int)($_SERVER['CONTENT_LENGTH']??0)>2097152)throw new InvalidArgumentException('Request is too large.');
    $body=json_decode(file_get_contents('php://input'),true,64,JSON_THROW_ON_ERROR);if(!is_array($body))throw new InvalidArgumentException('Expected a JSON object.');
    $result=sim_lock(function()use($config,$body){
        $name=$body['match']??null;$revision=$body['revision']??null;if(!is_string($name)||!is_string($revision))throw new InvalidArgumentException('A match and metadata revision are required.');
        $directory=sim_source($config,$name);$action=$body['action']??'';if($action==='delete-match'){sim_delete_source($config,$name,(string)($body['confirm']??''),$revision);return ['deleted'=>true];}$metadata=sim_metadata($directory);if(!hash_equals($metadata['revision'],$revision))throw new RuntimeException('match.json changed. Reload before saving.');$document=$metadata['document'];$action=$body['action']??'';
        $document->curation??=(object)[];
        if($action==='save-description'){$description=$body['description']??null;if(!is_string($description)||strlen($description)>2000)throw new InvalidArgumentException('Description must be at most 2,000 characters.');$document->curation->description=$description;}
        elseif(in_array($action,['save-annotation','delete-annotation'],true)){
            $events=$document->curation->events??[];$id=$body['id']??null;$index=null;
            foreach(sim_annotation_ids($events)as $i=>$eventId)if($id!==null&&$eventId===$id){$index=$i;break;}
            if($action==='delete-annotation'){if($index===null)throw new InvalidArgumentException('The selected annotation was not found.');array_splice($events,$index,1);$selected=null;}
            else{
                if($id!==null&&$index===null)throw new InvalidArgumentException('The selected annotation changed. Reload before saving.');
                $annotation=sim_validate_annotation($body['annotation']??[]);$old=$index===null?(object)[]:$events[$index];if(!is_object($old))$old=(object)['legacy'=>$old];
                if(isset($old->event)&&!isset($old->legacy))$old->legacy=clone $old;
                foreach(['event','contestant','value','timestamp']as $key)unset($old->$key);
                if(($old->type??null)===$annotation['type']&&is_object($old->data??null)){
                    $extensions=(array)$old->data;unset($extensions['clock']);foreach(sim_event_schema()[$annotation['type']]['fields']as $field)unset($extensions[$field['key']]);
                    $annotation['data']=(object)array_merge($extensions,(array)$annotation['data']);
                }
                foreach($annotation as $key=>$value)$old->$key=$value;
                $old->id=$index===null?'A'.bin2hex(random_bytes(12)):(is_string($old->id??null)?$old->id:'A'.bin2hex(random_bytes(12)));$old->updated_at=gmdate('c');$selected=$old->id;
                if($index===null)$events[]=$old;else $events[$index]=$old;
            }
            $document->curation->events=array_values($events);
        }else throw new InvalidArgumentException('Unknown management action.');
        $saved=sim_write_metadata($directory,$document,$revision);return ['revision'=>$saved['revision'],'metadata'=>$document,'annotations'=>sim_annotations($document),'selected'=>$selected??null];
    });
    sim_json(['ok'=>true,'data'=>$result]);
}catch(Throwable $error){$message=$error instanceof JsonException?'Invalid JSON metadata or request.':$error->getMessage();sim_json(['ok'=>false,'error'=>$message],$error->getCode()===403?403:($error instanceof InvalidArgumentException?400:(str_contains($message,'changed')?409:500)));}
