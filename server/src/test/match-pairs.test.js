'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const php=process.env.FREEPLAY_PHP||(fs.existsSync('/opt/homebrew/bin/php')?'/opt/homebrew/bin/php':'php');
const root=path.join(__dirname,'../..');
const run=(script,args=[])=>spawnSync(php,['-r',script,...args],{encoding:'utf8'});
function fixture(t){const probe=run('echo extension_loaded("pdo_sqlite")?"yes":"no";');if(probe.error||probe.stdout!=='yes'){t.skip('PHP SQLite unavailable');return null;}const dir=fs.mkdtempSync(path.join(os.tmpdir(),'freeplay-match-pairs-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}

test('pair migration preserves integer IDs, review references and autoincrement; rejects duplicate pairs',t=>{
  const dir=fixture(t);if(!dir)return;
  const current=fs.readFileSync(path.join(root,'deploy/db/schema.sql'),'utf8');
  const legacy=current.replace("match_number TEXT NOT NULL CHECK (length(trim(match_number))>0)",'match_number TEXT NOT NULL')
    .replace("round_number INTEGER NOT NULL CHECK (typeof(round_number)='integer' AND round_number > 0)",'round_number INTEGER CHECK (round_number IS NULL OR round_number > 0)')
    .replace('UNIQUE (match_number, round_number)','UNIQUE (ring_id, match_number)').replace('UNIQUE (ring_id, external_id, round_number)','UNIQUE (ring_id, external_id)');
  const file=path.join(dir,'legacy.sql');fs.writeFileSync(file,legacy);
  const result=run(`require ${JSON.stringify(path.join(root,'deploy/db/migrate/match-round.php'))};
    $schema=file_get_contents(${JSON.stringify(path.join(root,'deploy/db/schema.sql'))});$legacy=file_get_contents($argv[1]);
    function old_db($sql){$db=new PDO('sqlite::memory:');$db->setAttribute(PDO::ATTR_ERRMODE,PDO::ERRMODE_EXCEPTION);$db->exec($sql);$db->exec("INSERT INTO ivr_tournaments(id,name) VALUES (1,'T');INSERT INTO ivr_rings(id,tournament_id,ring_number) VALUES (1,1,1),(2,1,2)");return $db;}
    $db=old_db($legacy);
    $db->exec("INSERT INTO ivr_matches(id,ring_id,match_number,round_number) VALUES (7,1,'001',1),(100,1,'002',1);DELETE FROM ivr_matches WHERE id=100;
      INSERT INTO ivr_review_requests(id,public_id,ring_id,match_id,side,origin,request_mark_epoch_us) VALUES (3,'R001',1,7,'chung','coach',1),(4,'R002',1,NULL,'hong','referee',1);
      UPDATE ivr_review_requests SET linked_review_id=4 WHERE id=3;
      INSERT INTO ivr_review_decisions(review_request_id,result,decided_at_epoch_us) VALUES (3,'accepted',1)");
    if(!migrate_match_round($db,$schema)['dryRun'])exit(1);
    if(ivr_has_match_round_schema($db))exit(2);
    migrate_match_round($db,$schema,true);
    if(!ivr_has_match_round_schema($db))exit(3);
    if($db->query('SELECT id FROM ivr_matches')->fetchColumn()!=7)exit(4);
    if($db->query('SELECT match_id FROM ivr_review_requests WHERE id=3')->fetchColumn()!=7)exit(5);
    if($db->query('SELECT linked_review_id FROM ivr_review_requests WHERE id=3')->fetchColumn()!=4)exit(6);
    if($db->query('SELECT count(*) FROM ivr_review_decisions')->fetchColumn()!=1)exit(7);
    $db->exec("INSERT INTO ivr_matches(ring_id,match_number,round_number) VALUES (1,'001',2)");if($db->lastInsertId()<=100)exit(8);
    if($db->query('PRAGMA foreign_key_check')->fetchAll())exit(9);
    if(migrate_match_round($db,$schema,true)['changed'])exit(10);
    $bad=old_db($legacy);$bad->exec("INSERT INTO ivr_matches(ring_id,match_number,round_number) VALUES (1,'001',1),(2,'001',1)");
    try{migrate_match_round($bad,$schema,true);exit(11);}catch(RuntimeException $e){if(!str_contains($e->getMessage(),'Duplicate'))throw $e;}
    if($bad->query('SELECT count(*) FROM ivr_matches')->fetchColumn()!=2)exit(12);
    $digits=str_replace('CHECK (length(trim(match_number))>0)',"CHECK (length(match_number)>0 AND match_number NOT GLOB '*[^0-9]*')",$schema);
    $restricted=old_db($digits);
    $restricted->exec("INSERT INTO ivr_matches(id,ring_id,match_number,round_number) VALUES (7,1,'001',1)");
    if(ivr_has_match_round_schema($restricted))exit(14);
    migrate_match_round($restricted,$schema,true);
    $restricted->exec("INSERT INTO ivr_matches(ring_id,match_number,round_number) VALUES (1,'Final A',1)");
    if($restricted->query("SELECT id FROM ivr_matches WHERE match_number='001'")->fetchColumn()!=7)exit(15);
    $null=old_db($legacy);$null->exec("INSERT INTO ivr_matches(ring_id,match_number) VALUES (1,'001')");
    try{migrate_match_round($null,$schema,true);exit(13);}catch(RuntimeException $e){}
  `,[file]);assert.equal(result.status,0,result.stderr+' exit='+result.status);
});

test('match upsert keeps ID across date/ring changes and creates new rounds regardless of stale form ID',async t=>{
  const dir=fixture(t);if(!dir)return;
  const db=path.join(dir,'freeplay.sqlite');
  const setup=run('$db=new PDO("sqlite:".$argv[1]);$db->exec(file_get_contents($argv[2]));',[db,path.join(root,'deploy/db/schema.sql')]);assert.equal(setup.status,0,setup.stderr);
  const net=require('node:net'),listener=net.createServer();
  await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const server=spawn(php,['-d','session.save_path='+dir,'-S','127.0.0.1:'+port,'-t',path.join(root,'public')],{env:{...process.env,FREEPLAY_DB:db},stdio:['ignore','ignore','pipe']});let logs='';server.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{server.kill();if(server.exitCode===null)await new Promise(resolve=>server.once('exit',resolve));});
  const url=`http://127.0.0.1:${port}/review/api/match.php`;let ready=false;
  for(let i=0;i<60;i++){try{await fetch(url);ready=true;break;}catch{await new Promise(resolve=>setTimeout(resolve,50));}}assert.ok(ready,logs);
  const body={ring:1,matchNumber:'001',round:1,start:1795824000,chungName:'Chung',hongName:'Hong'};
  async function save(changes={}){const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,...changes})});return {status:res.status,json:await res.json()};}
  const first=await save();assert.equal(first.status,200,JSON.stringify(first.json));const id=first.json.data.match.id;assert.equal(typeof id,'number');
  const updated=await save({start:body.start+86400,chungName:'Updated'});assert.equal(updated.json.data.match.id,id);assert.equal(updated.json.data.match.chung.name,'Updated');
  const second=await save({matchId:id,round:2});assert.equal(second.status,200,JSON.stringify(second.json));assert.notEqual(second.json.data.match.id,id);
  const ring=await save({ring:2});assert.equal(ring.json.data.match.id,id);
  const lookup=await fetch(url+'?ring=1&match=001&round=2');assert.equal((await lookup.json()).data.match.id,second.json.data.match.id);
  for(const matchNumber of ['A-12','1.5','Final 1']) {
    const created=await save({matchNumber});assert.equal(created.status,200,JSON.stringify(created.json));
    const updated=await save({matchNumber,chungName:'Changed'});assert.equal(updated.json.data.match.id,created.json.data.match.id);
  }
  for(const matchNumber of ['', '   '])assert.equal((await save({matchNumber})).status,400);
  const count=run('$db=new PDO("sqlite:".$argv[1]);echo $db->query("SELECT count(*) FROM ivr_matches")->fetchColumn();',[db]);assert.equal(count.stdout,'5');
  const selected=await save({action:'select',matchNumber:'102',round:1,division:'Senior',stage:'Wrong',chungName:'Must clear',referee:'Must clear'});
  assert.equal(selected.status,200,JSON.stringify(selected.json));
  const fresh=selected.json.data.match;
  assert.equal(selected.json.data.created,true);assert.equal(fresh.stage,'Final');assert.equal(fresh.division,'Senior');
  assert.equal(fresh.chung.name,'');assert.equal(fresh.hong.name,'');assert.equal(fresh.referee,'');
  assert.equal(fresh.recordingStart,null);assert.equal(fresh.status,'scheduled');
  const decorated=await save({matchNumber:'102',round:1,division:'Junior',stage:'Semifinal',chungName:'Alice',hongName:'Bob',chungTeam:'CAN',hongTeam:'USA',referee:'Referee',reviewJury:'Jury',chungQuota:2,hongQuota:1});
  assert.equal(decorated.status,200,JSON.stringify(decorated.json));
  const inherited=await save({action:'select',matchNumber:'102',round:2,division:'Should not replace previous'});
  assert.equal(inherited.json.data.created,true);assert.equal(inherited.json.data.match.chung.name,'Alice');
  assert.equal(inherited.json.data.match.division,'Junior');assert.equal(inherited.json.data.match.referee,'Referee');
  assert.equal(inherited.json.data.match.chung.quota,2);assert.equal(inherited.json.data.match.recordingStart,null);
  assert.notEqual(inherited.json.data.match.id,fresh.id);
  const edited=await save({matchNumber:'102',round:2,chungName:'Changed round two',hongName:'Bob'});assert.equal(edited.status,200);
  const original=await save({action:'select',matchNumber:'102',round:1});
  assert.equal(original.json.data.created,false);assert.equal(original.json.data.match.chung.name,'Changed round two');
  assert.equal(original.json.data.match.referee,'Referee');assert.equal(original.json.data.match.id,fresh.id);
  const reload=await save({action:'select',matchNumber:'102',round:2});
  assert.equal(reload.json.data.created,false);assert.equal(reload.json.data.match.chung.name,'Changed round two');
  const highRound=await save({action:'select',matchNumber:'102',round:4});
  assert.equal(highRound.status,200);assert.equal(highRound.json.data.match.round,4);
  const share=run(`$db=new PDO("sqlite:".$argv[1]);$db->exec("INSERT INTO ivr_matches(ring_id,match_number,round_number,chung_competitor_id)
    SELECT ring_id,'UNRELATED',1,chung_competitor_id FROM ivr_matches WHERE match_number='102' AND round_number=1");`,[db]);
  assert.equal(share.status,0,share.stderr);
  const propagated=await save({matchNumber:'102',round:2,chungName:'All rounds Chung',chungTeam:'New Chung Team',hongName:'Bob',hongTeam:'New Hong Team'});
  assert.equal(propagated.status,200,JSON.stringify(propagated.json));
  for(const round of [1,2,4]) {
    const row=await save({action:'select',matchNumber:'102',round});
    assert.equal(row.json.data.match.chung.name,'All rounds Chung');assert.equal(row.json.data.match.chung.team,'New Chung Team');
    assert.equal(row.json.data.match.hong.name,'Bob');assert.equal(row.json.data.match.hong.team,'New Hong Team');
    if(round===1){assert.equal(row.json.data.match.chung.quota,2);assert.equal(row.json.data.match.referee,'Referee');assert.equal(row.json.data.match.stage,'Semifinal');}
  }
  const unrelated=await save({action:'select',matchNumber:'UNRELATED',round:1});
  assert.equal(unrelated.json.data.match.chung.name,'Changed round two');
  const cleared=await save({matchNumber:'102',round:2,chungName:'',chungTeam:'',hongName:'Bob',hongTeam:'New Hong Team'});
  assert.equal(cleared.status,200);
  const clearedOther=await save({action:'select',matchNumber:'102',round:4});assert.equal(clearedOther.json.data.match.chung.name,'');assert.equal(clearedOther.json.data.match.chung.team,'');

  const blankSave=await save({matchNumber:'103',round:1,start:'',chungName:'',hongName:''});
  assert.equal(blankSave.status,200,JSON.stringify(blankSave.json));
  const invalidRound=await save({action:'select',matchNumber:'103',round:1.5});assert.equal(invalidRound.status,400);
  const started=await save({action:'start',matchNumber:'103',round:1});
  assert.equal(started.status,200,JSON.stringify(started.json));assert.equal(started.json.data.match.status,'active');
  const stopped=await save({action:'stop',matchNumber:'103',round:1,end:body.start+20});
  assert.equal(stopped.status,200,JSON.stringify(stopped.json));assert.equal(stopped.json.data.match.status,'paused');
  assert.equal(stopped.json.data.match.round,1);assert.equal(stopped.json.data.match.recordingEnd,body.start+20);
  const stoppedAgain=await save({action:'stop',matchNumber:'103',round:1,end:body.start+40});
  assert.equal(stoppedAgain.json.data.match.recordingEnd,body.start+20);
  const restarted=await save({action:'start',matchNumber:'103',round:1,start:body.start+60});
  assert.equal(restarted.status,200,JSON.stringify(restarted.json));assert.equal(restarted.json.data.match.recordingEnd,null);
  assert.equal(restarted.json.data.match.status,'active');assert.equal(restarted.json.data.match.round,1);
  assert.equal(restarted.json.data.match.id,started.json.data.match.id);
  const custom=run(`$db=new PDO("sqlite:".$argv[1]);$db->exec("PRAGMA foreign_keys=ON;
    INSERT INTO ivr_tournaments(id,external_id,name,status) VALUES (99,'custom','Custom event','active');
    INSERT INTO ivr_rings(id,tournament_id,ring_number) VALUES (99,99,1);
    INSERT INTO ivr_competitors(id,tournament_id,display_name) VALUES (900,99,'Original Chung'),(901,99,'Original Hong');
    INSERT INTO ivr_matches(id,ring_id,match_number,round_number,status,chung_competitor_id,hong_competitor_id,recording_start_epoch_us,started_at_epoch_us,ended_at_epoch_us)
      VALUES (900,99,'CUSTOM',1,'completed',900,901,1795824000000000,1795824000000000,1795824060000000);
    INSERT INTO ivr_review_requests(public_id,ring_id,match_id,side,origin,request_mark_epoch_us) VALUES ('CUSTOM-R1',99,900,'chung','coach',1795824000000000)");`,[db]);
  assert.equal(custom.status,0,custom.stderr);
  const loaded=await fetch(url+'?ring=1&match=CUSTOM&round=1');assert.equal((await loaded.json()).data.match.id,900);
  const matchesPage=await fetch(`http://127.0.0.1:${port}/review/matches.php`);const matchesHtml=await matchesPage.text();
  assert.match(matchesHtml,/data-match-number="CUSTOM"/);assert.equal((matchesHtml.match(/id="matchModal"/g)||[]).length,1);
  assert.match(matchesHtml,/match-editor\.js/);
  assert.match(matchesHtml,/<td class="text-end d-print-none">/);
  assert.match(matchesHtml,/<th class="d-print-none">/);
  const reportPage=await fetch(`http://127.0.0.1:${port}/review/report.php`);const reportHtml=await reportPage.text();assert.match(reportHtml,/Edit IVR Report/);assert.match(reportHtml,/data-review-id=/);assert.equal((reportHtml.match(/id="annotationModal"/g)||[]).length,1);assert.doesNotMatch(reportHtml,/id="matchModal"/);
  const reportEdited=await save({matchNumber:'CUSTOM',chungName:'Edited competitor'});
  assert.equal(reportEdited.status,200,JSON.stringify(reportEdited.json));assert.equal(reportEdited.json.data.match.id,900);
  assert.equal(reportEdited.json.data.match.status,'completed');assert.equal(reportEdited.json.data.match.recordingEnd,1795824060);
  const preserved=run('$db=new PDO("sqlite:".$argv[1]);echo $db->query("SELECT r.tournament_id FROM ivr_matches m JOIN ivr_rings r ON r.id=m.ring_id WHERE m.id=900")->fetchColumn();',[db]);
  assert.equal(preserved.stdout,'99');assert.equal(reportEdited.json.data.match.chung.name,'Edited competitor');



});
