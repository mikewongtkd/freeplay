'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),php=process.env.FREEPLAY_PHP||(fs.existsSync('/opt/homebrew/bin/php')?'/opt/homebrew/bin/php':'php');
function run(script,args=[]){const result=spawnSync(php,['-r',`require $argv[1];${script}`,path.join(root,'media-library.php'),...args],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);}
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'simulation-admin-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
test('event schema validates field ranges, distinguishes technical head bonus, and rejects invalid events',()=>{
 const data=run(`$schema=sim_event_schema();$valid=sim_validate_annotation(['type'=>'hit.observed','round'=>1,'offset_ms'=>12300,'data'=>['side'=>'hong','hitLevel'=>99]]);$invalid=[];foreach([
 ['type'=>'nope','round'=>1,'offset_ms'=>0],['type'=>'points.awarded','round'=>1,'offset_ms'=>0,'data'=>['side'=>'chung','points'=>6]],
 ['type'=>'hit.observed','round'=>1,'offset_ms'=>0,'data'=>['side'=>'hong','hitLevel'=>101]],['type'=>'round.started','round'=>5,'offset_ms'=>0],
 ['type'=>'round.started','round'=>1,'offset_ms'=>-1],['type'=>'','round'=>1,'offset_ms'=>0]
 ]as $event){try{sim_validate_annotation($event);$invalid[]=false;}catch(InvalidArgumentException){$invalid[]=true;}}echo json_encode(['valid'=>$valid,'invalid'=>$invalid,'schema'=>$schema]);`);
 assert.equal(data.valid.data.hitLevel,99);assert.ok(data.invalid.every(Boolean));assert.match(data.schema['score.changed'].fields.find(field=>field.key==='reason').options.technical_head,/\+3/);assert.ok(Object.values(data.schema).every(event=>event.fields.every(field=>field.key!=='clock')));
});
test('legacy annotations gain stable view IDs without modifying metadata, and ambiguous values are retained',t=>{
 const dir=temp(t),original={extension:{keep:true},curation:{events:[{timestamp:'0:57.7',round:1,event:'start'},{timestamp:'2:13.5',round:1,event:'head kick',contestant:'chung'},{timestamp:'3:06.7',round:1,event:'gam-jeom',contestant:'hong',value:2}]}};
 const data=run(`$doc=json_decode($argv[3]);$before=json_encode($doc);$a=sim_annotations($doc);echo json_encode(['annotations'=>$a,'same'=>$before===json_encode($doc),'again'=>sim_annotations($doc)]);`,[dir,JSON.stringify(original)]);
 assert.equal(data.same,true);assert.equal(data.annotations[0].offset_ms,57700);assert.equal(data.annotations[1].data.points,3);assert.equal(data.annotations[2].legacy.value,2);assert.match(data.annotations[2].notes,/verify/);assert.deepEqual(data.annotations,data.again);
});
test('source paths reject traversal and symlink escapes, and deletion never follows symlinks',t=>{
 const dir=temp(t),outside=temp(t);fs.mkdirSync(path.join(dir,'safe'));fs.writeFileSync(path.join(dir,'safe','match.json'),'{}');fs.writeFileSync(path.join(outside,'keep.txt'),'live');fs.symlinkSync(outside,path.join(dir,'escape'));fs.symlinkSync(path.join(outside,'keep.txt'),path.join(dir,'safe','link'));
 const data=run(`$c=['_simulationRoot'=>$argv[2]];$blocked=[];foreach(['../outside','/tmp','escape']as $name){try{sim_source($c,$name);$blocked[]=false;}catch(Throwable){$blocked[]=true;}}$m=sim_metadata($argv[2].'/safe');try{sim_delete_source($c,'safe','safe',$m['revision']);$deleted=true;}catch(Throwable){$deleted=false;}echo json_encode(['blocked'=>$blocked,'deleted'=>$deleted]);`,[dir]);
 assert.ok(data.blocked.every(Boolean));assert.equal(data.deleted,false);assert.equal(fs.readFileSync(path.join(outside,'keep.txt'),'utf8'),'live');assert.ok(fs.existsSync(path.join(dir,'safe','match.json')));
});
test('atomic metadata updates preserve unrelated objects and stale revisions cannot overwrite newer edits',t=>{
 const dir=temp(t);fs.writeFileSync(path.join(dir,'match.json'),JSON.stringify({extension:{empty:{}},curation:{tournament:'T',events:[]}}));
 const data=run(`$m=sim_metadata($argv[2]);$m['document']->curation->description='Description';$saved=sim_write_metadata($argv[2],$m['document'],$m['revision']);try{sim_write_metadata($argv[2],(object)[],$m['revision']);$stale=false;}catch(Throwable){$stale=true;}echo json_encode(['stale'=>$stale,'saved'=>$saved]);`,[dir]);
 assert.equal(data.stale,true);assert.equal(data.saved.document.curation.description,'Description');assert.deepEqual(data.saved.document.extension.empty,{});assert.equal(data.saved.document.curation.tournament,'T');
});
test('segment lookup preserves gaps, uses later overlap, and holds first and last frames at boundaries',async()=>{
 const source=fs.readFileSync(path.join(root,'annotate/player.js'),'utf8');const {segmentAt,formatOffset}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const segments=[{file:'a',start:2,end:5,duration:3},{file:'b',start:6,end:9,duration:3},{file:'c',start:8,end:10,duration:2}];
 assert.equal(segmentAt([],0),null);assert.equal(segmentAt(segments,0).still,true);assert.equal(segmentAt(segments,5.5),null);assert.equal(segmentAt(segments,8.5).segment.file,'c');assert.equal(segmentAt(segments,12).still,true);assert.ok(segmentAt(segments,12).local<2);assert.equal(formatOffset(59.96),'1:00.0');assert.equal(formatOffset(133.5),'2:13.5');
});

test('viewer shows contestant pills and point values without inferring points from penalty snapshots',async()=>{
 const source=fs.readFileSync(path.join(root,'annotate/viewer.js'),'utf8');const {annotationDetails}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 assert.deepEqual(annotationDetails({type:'points.awarded',data:{side:'hong',points:3}}),{contestants:[{side:'hong',label:'Hong'}],value:'3 points'});
 assert.equal(annotationDetails({type:'gamJeom.awarded',data:{side:'chung',delta:1}}).value,'1 point to opponent');
 assert.equal(annotationDetails({type:'gamJeom.awarded',event:'gam-jeom',data:{side:'chung',delta:1},legacy:{value:2}}).value,'2 points (legacy value)');
 assert.equal(annotationDetails({type:'gamJeom.awarded',data:{side:'chung',delta:3},legacy:{value:2}}).value,'3 points to opponent');
 assert.deepEqual(annotationDetails({type:'ivr.requested',data:{initiator:'chung'}}).contestants,[{side:'chung',label:'Chung'}]);
 assert.equal(annotationDetails({type:'gamJeom.changed',data:{chung:2,hong:1}}).value,'gam-jeoms');
 assert.deepEqual(annotationDetails({type:'round.started',data:{}}),{contestants:[],value:''});
});
