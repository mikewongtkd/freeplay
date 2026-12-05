'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const root=path.join(__dirname,'../..');
const moduleUrls=new Map();
function moduleUrl(name){const file=path.join(root,'public/review/assets/js',name);if(moduleUrls.has(file))return moduleUrls.get(file);const source=fs.readFileSync(file,'utf8').replace(/from "(\.\/[^"\n]+)"/g,(_,relative)=>`from "${moduleUrl(relative)}"`);const url='data:text/javascript;base64,'+Buffer.from(source).toString('base64');moduleUrls.set(file,url);return url;}

test('orphan controller scopes marks to match/round, restores them and supports Back to AUR',async()=>{
  const {state,orphanAur,replaceReviews}=await import(moduleUrl('state.js'));
  const {reviewController}=await import(moduleUrl('review-controller.js'));
  const {mockServer}=await import(moduleUrl('mock-server.js'));
  Object.assign(state,{ring:1,match:{number:'101',round:1},round:1,orphanAurs:[],timelineRange:{start:50,end:140},playbackCursor:100,liveEdge:140});replaceReviews([],null,{});
  mockServer.review=async(action,body)=>{
    assert.equal(action,'mark-orphan-aur');assert.equal(body.matchNumber,'101');assert.equal(body.round,1);
    return {data:{reviews:[],workflow:{},orphanAurs:[{matchNumber:'101',round:1,aur:body.time,version:1}]}};
  };
  await reviewController.markAUR();assert.equal(orphanAur().aur,100);assert.equal(state.aur,100);
  state.playbackCursor=130;reviewController.jumpAur();assert.equal(state.playbackCursor,100);
  state.match.round=2;assert.equal(orphanAur(),undefined);
  state.match={number:'102',round:1};assert.equal(orphanAur(),undefined);
  state.match={number:'101',round:1};assert.equal(orphanAur().aur,100);
});

test('database API permits one orphan per match/round, requires move confirmation and attaches the next RM',async t=>{
  const php=process.env.FREEPLAY_PHP||(fs.existsSync('/opt/homebrew/bin/php')?'/opt/homebrew/bin/php':'php');
  if(spawnSync(php,['-v']).error){t.skip('PHP unavailable');return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'freeplay-orphan-'));
  const database=path.join(dir,'freeplay.sqlite');
  const initialized=spawnSync(php,['-r',"$db=new PDO('sqlite:'.$argv[1]);$db->exec(file_get_contents($argv[2]));$db->exec('DROP TABLE ivr_orphan_aur_history; DROP TABLE ivr_orphan_aurs');",database,path.join(root,'deploy/db/schema.sql')],{encoding:'utf8'});assert.equal(initialized.status,0,initialized.stderr);
  const net=require('node:net'),listener=net.createServer();await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const server=spawn(php,['-d','session.save_path='+dir,'-S','127.0.0.1:'+port,'-t',path.join(root,'public')],{stdio:['ignore','ignore','pipe'],env:{...process.env,FREEPLAY_DB:database,FREEPLAY_SCHEMA:path.join(root,'deploy/db/schema.sql')}});let logs='';server.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{server.kill();if(server.exitCode===null)await new Promise(resolve=>server.once('exit',resolve));fs.rmSync(dir,{recursive:true,force:true});});
  const url=`http://127.0.0.1:${port}/review/api/review.php`;let first;
  for(let i=0;i<60;i++){try{first=await fetch(url+'?ring=1');break;}catch{await new Promise(resolve=>setTimeout(resolve,50));}}assert.ok(first,logs);
  assert.equal(first.status,200,logs);
  assert.equal(first.headers.get('set-cookie'),null);
  const cookie='unrelated-client=1';
  const post=async body=>{const response=await fetch(url,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({ring:1,...body})});return {status:response.status,json:await response.json()};};
  const mark={action:'mark-orphan-aur',matchNumber:'101',round:1,time:100};
  let result=await post(mark);assert.equal(result.status,200);assert.equal(result.json.data.reviews.length,0);assert.equal(result.json.data.orphanAurs.length,1);
  result=await post({...mark,time:110});assert.equal(result.status,409);
  assert.equal((await post({...mark,ring:2})).status,409);
  result=await post({...mark,time:110,replace:true,expectedVersion:1});assert.equal(result.status,200);assert.equal(result.json.data.orphanAurs.length,1);
  assert.equal(result.json.data.orphanAurs[0].version,2);assert.equal(result.json.data.orphanAurs[0].aurHistory[0].aur,100);
  assert.equal((await post({...mark,time:120,replace:true,expectedVersion:1})).status,409);
  result=await post({...mark,round:2,time:220});assert.equal(result.json.data.orphanAurs.length,2);
  const reloaded=await fetch(url+'?ring=1',{headers:{Cookie:cookie}});assert.equal((await reloaded.json()).data.orphanAurs.length,2);
  result=await post({action:'create-request',matchNumber:'201',round:1,side:'chung',timestamp:125});assert.equal(result.json.data.orphanAurs.length,2);assert.equal(result.json.data.review.aur,null);
  result=await post({action:'create-request',matchNumber:'101',round:1,side:'hong',timestamp:130});assert.equal(result.status,200);
  assert.equal(result.json.data.review.rm,130);assert.equal(result.json.data.review.aur,110);assert.equal(result.json.data.review.aurHistory.length,1);
  assert.equal(result.json.data.orphanAurs.length,1);assert.equal(result.json.data.orphanAurs[0].round,2);
  assert.equal((await post({...mark,ring:2})).status,409);
  result=await post({...mark,ring:2,matchNumber:'202'});assert.equal(result.status,200);assert.equal(result.json.data.orphanAurs.length,1);
  assert.equal((await post({action:'reset',ring:2})).status,409);
  const secondClient=await fetch(url+'?ring=1');const shared=await secondClient.json();assert.equal(shared.data.reviews.length,2);assert.equal(shared.data.orphanAurs.length,1);
  const reviewId=shared.data.reviews.find(review=>review.matchNumber==='201').id;
  assert.equal((await post({action:'start',reviewId})).status,200);
  assert.equal((await post({action:'create-request',matchNumber:'201',round:1,startImmediately:true})).status,409);
  assert.equal((await post({action:'mark-aur',reviewId,time:-1})).status,400);
  assert.equal((await post({action:'mark-aur',reviewId,time:120})).status,200);
  assert.equal((await post({action:'set-result',reviewId,result:'accepted'})).status,200);
  assert.equal((await post({action:'annotate',reviewId,annotation:{reviewJury:'Jury',reason:'PSS test',notes:'Persistent note'}})).status,200);
  const annotationRow=spawnSync(php,['-r',`$db=new PDO('sqlite:'.$argv[1]);echo json_encode($db->query('SELECT review_jury,reason,notes,metadata_json FROM ivr_review_annotations')->fetch(PDO::FETCH_ASSOC));`,database],{encoding:'utf8'});assert.equal(annotationRow.status,0,annotationRow.stderr);const persistedAnnotation=JSON.parse(annotationRow.stdout);assert.equal(persistedAnnotation.review_jury,'Jury');assert.equal(persistedAnnotation.reason,'PSS test');assert.equal(persistedAnnotation.notes,'Persistent note');assert.equal(JSON.parse(persistedAnnotation.metadata_json).reason,'PSS test');
  const reportUrl=`http://127.0.0.1:${port}/review/report.php?ring=1`;
  let reportHtml=await (await fetch(reportUrl)).text();assert.match(reportHtml,/IVR report reason/);assert.match(reportHtml,/PSS test/);assert.match(reportHtml,/>Jury</);assert.match(reportHtml,/Persistent note/);
  const read=await (await fetch(url+'?ring=1')).json();const saved=read.data.reviews.find(review=>review.id===reviewId);assert.equal(saved.result,'accepted');assert.equal(saved.annotation.notes,'Persistent note');
  const bootFor=async query=>{const html=await (await fetch(`http://127.0.0.1:${port}/review/index.php?${query}`)).text();const boot=html.match(/window\.FREEPLAY_IVR = ([\s\S]*?);<\/script>/);assert.ok(boot,html.slice(-1000));return JSON.parse(boot[1]);};
  const named=await bootFor('request=r001');assert.equal(named.request,reviewId);assert.equal(named.match,'201');assert.equal(named.round,1);assert.equal(named.ring,1);assert.equal(named.requestError,null);
  assert.equal((await bootFor('request='+encodeURIComponent(reviewId))).request,reviewId);
  assert.equal((await bootFor('request=r999')).request,null);assert.match((await bootFor('request=r999')).requestError,/not found/);
  assert.equal((await bootFor('request=r001&ring=2')).request,null);
  assert.match(reportHtml,/request=R001/);assert.match(reportHtml,/> Review<\/a>/);
  const originalReason=saved.reason;
  result=await post({action:'annotate',reviewId,annotation:{issues:['Technical points','Head Kick (no head PSS)']}});assert.equal(result.status,200);assert.deepEqual(result.json.data.review.issues,['Technical points','Head Kick (no head PSS)']);assert.equal(result.json.data.review.reason,originalReason);
  const issueRow=spawnSync(php,['-r',`$db=new PDO('sqlite:'.$argv[1]);$q=$db->prepare('SELECT issues_json FROM ivr_review_requests WHERE public_id=?');$q->execute([$argv[2]]);echo $q->fetchColumn();`,database,reviewId],{encoding:'utf8'});assert.equal(issueRow.status,0,issueRow.stderr);assert.deepEqual(JSON.parse(issueRow.stdout),['Technical points','Head Kick (no head PSS)']);
  const issuesReport=await (await fetch(reportUrl)).text();assert.match(issuesReport,/Technical points, Head Kick \(no head PSS\)/);
  result=await post({action:'annotate',reviewId,annotation:{issues:[]}});assert.equal(result.status,200);assert.deepEqual(result.json.data.review.issues,[]);assert.equal(result.json.data.review.reason,originalReason);
  const emptyIssues=await (await fetch(url+'?ring=1')).json();assert.deepEqual(emptyIssues.data.reviews.find(review=>review.id===reviewId).issues,[]);
  const noneReport=await (await fetch(reportUrl)).text();assert.match(noneReport,/Issues Found<\/div><div>None<\/div>/);
  const emptyRow=spawnSync(php,['-r',`$db=new PDO('sqlite:'.$argv[1]);$q=$db->prepare('SELECT issues_json FROM ivr_review_requests WHERE public_id=?');$q->execute([$argv[2]]);echo $q->fetchColumn();`,database,reviewId],{encoding:'utf8'});assert.equal(emptyRow.status,0,emptyRow.stderr);assert.equal(emptyRow.stdout,'[]');
assert.equal((await post({action:'annotate',reviewId,annotation:{issues:['One','Two','Three']}})).status,400);assert.equal((await post({action:'annotate',reviewId,annotation:{issues:['One',null]}})).status,400);
  result=await post({action:'annotate',reviewId,annotation:{issues:['Punch misidentification']}});assert.equal(result.status,200);assert.deepEqual(result.json.data.review.issues,['Punch misidentification']);assert.equal(result.json.data.review.reason,originalReason);
  const issuesReload=await (await fetch(url+'?ring=1')).json();assert.deepEqual(issuesReload.data.reviews.find(review=>review.id===reviewId).issues,['Punch misidentification']);
  const firstMove=await post({action:'move-request',reviewId,time:140,expectedTime:125});assert.equal(firstMove.status,200);assert.equal(firstMove.json.data.review.rst,saved.rst);assert.equal(firstMove.json.data.review.decisionAt,saved.decisionAt);assert.equal(firstMove.json.data.review.result,'accepted');
  assert.equal((await post({action:'move-request',reviewId,time:145,expectedTime:125})).status,409);
  result=await post({action:'move-request',reviewId,time:150,expectedTime:140});assert.equal(result.status,200);assert.deepEqual(result.json.data.review.annotation.repositionedFrom,[140,125]);assert.match(result.json.data.review.annotation.notes,/^Persistent note\nRepositioned from: /);
  assert.equal((await post({action:'annotate',reviewId,annotation:{notes:'Edited note',repositionedFrom:[]}})).status,200);
  const moved=await (await fetch(url+'?ring=1')).json();const restoredMove=moved.data.reviews.find(review=>review.id===reviewId);assert.equal(restoredMove.rm,150);assert.deepEqual(restoredMove.annotation.repositionedFrom,[140,125]);assert.match(restoredMove.annotation.notes,/^Edited note\nRepositioned from: /);assert.equal((restoredMove.annotation.notes.match(/Repositioned from:/g)||[]).length,1);
  const {annotationTimeValue}=await import(moduleUrl('annotation-times.js'));
  const timezone=moved.data.timezone;
  const editedRequestTime=annotationTimeValue(155,timezone),editedActionTime=annotationTimeValue(145,timezone);
  result=await post({action:'annotate',reviewId,annotation:{requestTime:editedRequestTime,actionTime:editedActionTime,notes:'Edited note'}});assert.equal(result.status,200);assert.equal(result.json.data.review.rm,155);assert.equal(result.json.data.review.aur,145);assert.deepEqual(result.json.data.review.annotation.repositionedFrom,[150,140,125]);assert.equal(result.json.data.review.rst,saved.rst);assert.equal(result.json.data.review.decisionAt,saved.decisionAt);
  assert.equal((await post({action:'annotate',reviewId,annotation:{requestTime:'25:00',notes:'Must not save'}})).status,400);
  let updatedRead=await (await fetch(url+'?ring=1')).json();let updatedReview=updatedRead.data.reviews.find(review=>review.id===reviewId);assert.equal(updatedReview.rm,155);assert.doesNotMatch(updatedReview.annotation.notes,/Must not save/);
  result=await post({action:'annotate',reviewId,annotation:{actionTime:''}});assert.equal(result.status,200);assert.equal(result.json.data.review.aur,null);
  result=await post({action:'annotate',reviewId,annotation:{actionTime:editedActionTime}});assert.equal(result.status,200);assert.equal(result.json.data.review.aur,145);
  restoredMove.annotation.notes=result.json.data.review.annotation.notes;
  const verify=spawnSync(php,['-r',`$db=new PDO('sqlite:'.$argv[1]);echo json_encode(['decisions'=>$db->query('SELECT count(*) FROM ivr_review_decisions')->fetchColumn(),'annotations'=>$db->query('SELECT count(*) FROM ivr_review_annotations')->fetchColumn(),'attached'=>$db->query("SELECT count(*) FROM ivr_orphan_aur_history WHERE review_request_id IS NOT NULL")->fetchColumn(),'foreignKeys'=>$db->query('PRAGMA foreign_key_check')->fetchAll()]);`,database],{encoding:'utf8'});assert.equal(verify.status,0,verify.stderr);const counts=JSON.parse(verify.stdout);assert.equal(counts.decisions,1);assert.equal(counts.annotations,1);assert.equal(counts.attached,3);assert.deepEqual(counts.foreignKeys,[]);
  const fresh=spawnSync(php,['-r',`require $argv[2];$db=new PDO('sqlite:'.$argv[1]);$db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE,PDO::FETCH_ASSOC);$store=new IvrReviewStore($db,false);echo json_encode(['reviews'=>$store->load(1),'orphans'=>$store->orphans(1)]);$store->rollback();`,database,path.join(root,'public/review/includes/review-store.php')],{encoding:'utf8'});assert.equal(fresh.status,0,fresh.stderr);const restored=JSON.parse(fresh.stdout);assert.equal(restored.reviews.find(review=>review.id===reviewId).annotation.notes,restoredMove.annotation.notes);assert.equal(Object.values(restored.orphans)[0].round,2);
  assert.equal((await post({action:'delete-request',reviewId})).status,200);
  reportHtml=await (await fetch(reportUrl)).text();assert.match(reportHtml,/data-bs-target="#deleteRequestModal"/);
  const cancelledBoot=await bootFor('request=r001');assert.equal(cancelledBoot.request,reviewId);
  const cancelledData=await (await fetch(url+'?ring=1&request='+encodeURIComponent(reviewId))).json();assert.equal(cancelledData.data.reviews.find(review=>review.id===reviewId).status,'cancelled');
  assert.equal((await (await fetch(url+'?ring=1')).json()).data.reviews.some(review=>review.id===reviewId),false);

  assert.equal((await post({action:'delete-request',reviewId,ring:2})).status,404);
  assert.equal((await post({action:'delete-request',reviewId})).status,200);
  assert.equal((await post({action:'annotate',reviewId,annotation:{notes:'Cannot resurrect'}})).status,404);
  const resolvedId=shared.data.reviews.find(review=>review.matchNumber==='101').id;
  assert.equal((await post({action:'resolve-without-review',reviewId:resolvedId})).status,200);
  assert.equal((await post({action:'annotate',reviewId:resolvedId,annotation:{notes:'Resolved note'}})).status,200);

  result=await post({action:'create-request',matchNumber:'201',round:1,timestamp:150});assert.match(result.json.data.review.id,/^R003-/);
  const linked=await post({action:'create-request',matchNumber:'201',round:1,timestamp:160,linkedReviewId:resolvedId});assert.equal(linked.status,200);
  assert.equal((await post({action:'delete-request',reviewId:resolvedId})).status,200);
  const afterDeletion=await (await fetch(url+'?ring=1')).json();assert.equal(afterDeletion.data.reviews.find(review=>review.id===linked.json.data.review.id).linkedReviewId,null);
  const deletedRows=spawnSync(php,['-r',`$db=new PDO('sqlite:'.$argv[1]);echo json_encode(['annotations'=>$db->query('SELECT count(*) FROM ivr_review_annotations')->fetchColumn(),'decisions'=>$db->query('SELECT count(*) FROM ivr_review_decisions')->fetchColumn(),'history'=>$db->query('SELECT count(*) FROM ivr_orphan_aur_history WHERE review_request_id IS NOT NULL')->fetchColumn(),'foreignKeys'=>$db->query('PRAGMA foreign_key_check')->fetchAll()]);`,database],{encoding:'utf8'});assert.equal(deletedRows.status,0,deletedRows.stderr);const remaining=JSON.parse(deletedRows.stdout);assert.equal(remaining.annotations,0);assert.equal(remaining.decisions,0);assert.equal(remaining.history,0);assert.deepEqual(remaining.foreignKeys,[]);
  reportHtml=await (await fetch(reportUrl)).text();assert.doesNotMatch(reportHtml,new RegExp(`data-review-id="${reviewId}"`));assert.doesNotMatch(reportHtml,new RegExp(`data-review-id="${resolvedId}"`));
  const slash={action:'mark-orphan-aur',matchNumber:'101/redo',round:1,time:160};assert.equal((await post(slash)).status,200);
  result=await post({...slash,time:170,replace:true,expectedVersion:1});assert.equal(result.status,200);assert.equal(result.json.data.orphanAurs.find(aur=>aur.matchNumber==='101/redo').version,2);
  result=await post({action:'create-request',matchNumber:slash.matchNumber,round:1,timestamp:180});assert.equal(result.status,200);assert.equal(result.json.data.review.aur,170);


});

test('another orphan placement confirms moving the existing AUR and cancellation leaves it unchanged',async()=>{
  const vm=require('node:vm');
  const source=fs.readFileSync(path.join(root,'public/review/assets/js/app.js'),'utf8');
  const dispatch=source.slice(source.indexOf('async function dispatch('),source.indexOf('async function bootstrapApp()'));
  let orphan=null,confirmed=false,placements=0,confirmations=0;const notices=[];
  const context={state:{playbackCursor:100},aurPlacementPending:false,
    activeReview:()=>null,selectedReview:()=>null,orphanAur:()=>orphan,
    confirmAurReplacement:async(existing,time)=>{confirmations++;assert.equal(existing.aur,100);assert.equal(time,110);return confirmed;},
    reviewController:{markAUR:async time=>{placements++;orphan={aur:time};}},toast:(message,tone)=>notices.push({message,tone})};
  vm.createContext(context);vm.runInContext(dispatch,context);
  await context.dispatch('mark-aur');assert.equal(placements,1);assert.equal(confirmations,0);
  assert.equal(notices[0].tone,'warning');assert.match(notices[0].message,/Review Marker must be placed/);
  context.state.playbackCursor=110;
  await context.dispatch('mark-aur');assert.equal(placements,1);assert.equal(orphan.aur,100);
  confirmed=true;await context.dispatch('mark-aur');assert.equal(placements,2);assert.equal(orphan.aur,110);assert.equal(confirmations,2);
});
