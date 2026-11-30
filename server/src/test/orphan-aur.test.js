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

test('session API permits one orphan per match/round, requires move confirmation and attaches the next RM',async t=>{
  const php=process.env.FREEPLAY_PHP||(fs.existsSync('/opt/homebrew/bin/php')?'/opt/homebrew/bin/php':'php');
  if(spawnSync(php,['-v']).error){t.skip('PHP unavailable');return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'freeplay-orphan-'));
  const net=require('node:net'),listener=net.createServer();await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const server=spawn(php,['-d','session.save_path='+dir,'-S','127.0.0.1:'+port,'-t',path.join(root,'public')],{stdio:['ignore','ignore','pipe']});let logs='';server.stderr.on('data',chunk=>logs+=chunk);
  t.after(async()=>{server.kill();if(server.exitCode===null)await new Promise(resolve=>server.once('exit',resolve));fs.rmSync(dir,{recursive:true,force:true});});
  const url=`http://127.0.0.1:${port}/review/api/review.php`;let first;
  for(let i=0;i<60;i++){try{first=await fetch(url+'?ring=1');break;}catch{await new Promise(resolve=>setTimeout(resolve,50));}}assert.ok(first,logs);
  const cookie=first.headers.get('set-cookie').split(';')[0];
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
  result=await post({...mark,ring:2});assert.equal(result.status,200);assert.equal(result.json.data.orphanAurs.length,2);
  result=await post({action:'reset',ring:2});assert.equal(result.json.data.orphanAurs.length,1);
  result=await post({action:'reset'});assert.equal(result.json.data.orphanAurs.length,0);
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
