'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'../..');
const modules=new Map();
function moduleUrl(name){const file=path.join(root,'public/review/assets/js',name);if(modules.has(file))return modules.get(file);const source=fs.readFileSync(file,'utf8').replace(/from "(\.\/[^"\n]+)"/g,(_,relative)=>`from "${moduleUrl(relative)}"`);const url='data:text/javascript;base64,'+Buffer.from(source).toString('base64');modules.set(file,url);return url;}

test('timeline URL bounds support partial and reversed times, and rest resolves adjacent round timestamps',t=>{
  const php=process.env.FREEPLAY_PHP||'/opt/homebrew/bin/php';if(spawnSync(php,['-v']).error){t.skip('PHP unavailable');return;}
  const result=spawnSync(php,['-r',`require $argv[1];$db=new PDO('sqlite::memory:');$db->exec(file_get_contents($argv[2]));
    $db->exec("INSERT INTO ivr_tournaments(id,name) VALUES (1,'Event'); INSERT INTO ivr_rings(id,tournament_id,ring_number) VALUES (1,1,12);
      INSERT INTO ivr_matches(ring_id,match_number,round_number,status,started_at_epoch_us,ended_at_epoch_us) VALUES (1,'Final A',1,'paused',100000000,150000000),(1,'Final A',2,'active',200000000,NULL);");
    $normal=ivr_timeline_window(['start'=>'100.125','end'=>'200.5'],null,300);
    $reversed=ivr_timeline_window(['start'=>'200','end'=>'100'],null,300);
    $partial=ivr_timeline_window(['end'=>'100'],null,300);
    $throughNow=ivr_timeline_window(['start'=>'100','end'=>'now'],null,300);
    $rest=ivr_timeline_window(['match'=>'Final A','rest'=>'1','start'=>'1','end'=>'2'],$db,300);
    $db->exec("UPDATE ivr_matches SET started_at_epoch_us=NULL,recording_start_epoch_us=200000000,status='scheduled' WHERE round_number=2");
    $waiting=ivr_timeline_window(['match'=>'Final A','rest'=>'1'],$db,300);
    $ignored=ivr_timeline_window(['rest'=>'invalid'],null,300);
    $invalid=[];foreach([['start'=>'NaN'],['end'=>'1e309'],['start'=>[]],['start'=>'-1'],['match'=>'Final A','rest'=>'0'],['match'=>'Final A','rest'=>'2'],['match'=>'missing','rest'=>'1']] as $query){try{ivr_timeline_window($query,$db,300);$invalid[]=false;}catch(InvalidArgumentException $error){$invalid[]=true;}}
    echo json_encode(compact('normal','reversed','partial','rest','waiting','ignored','invalid','throughNow'));`,path.join(root,'public/review/includes/timeline-window.php'),path.join(root,'deploy/db/schema.sql')],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);const data=JSON.parse(result.stdout);
  assert.equal(data.normal.start,100.125);assert.equal(data.normal.end,200.5);assert.equal(data.reversed.start,100);assert.equal(data.reversed.end,200);assert.equal(data.partial.start,null);assert.equal(data.throughNow.end,300);
  assert.equal(data.rest.start,150);assert.equal(data.rest.end,200);assert.equal(data.rest.round,1);assert.equal(data.rest.ring,12);assert.equal(data.waiting.end,300);assert.equal(data.ignored,null);assert.deepEqual(data.invalid,Array(7).fill(true));
});

test('requested ranges stay fixed, override review playback limits, and release on Go Live',async()=>{
  const {state,replaceReviews}=await import(moduleUrl('state.js'));
  const {applyTimelineWindow}=await import(moduleUrl('timeline-window.js'));
  const {playbackController}=await import(moduleUrl('playback-controller.js'));
  const {reviewController}=await import(moduleUrl('review-controller.js'));
  Object.assign(state,{timelineRange:{start:100,end:300},timelineWindow:null,timelineStartSource:'match start',timelineFixedEnd:false,liveEdge:300,playbackCursor:290});
  replaceReviews([{id:'old',status:'completed',rm:80,aur:90}],'old',{});
  assert.equal(applyTimelineWindow({start:200,end:150,startSource:'URL start',endSource:'URL end'}),true);
  assert.deepEqual(state.timelineRange,{start:150,end:200});assert.equal(state.playbackCursor,150);assert.equal(state.timelinePaused,true);assert.equal(state.isPlaying,false);
  playbackController.syncServerTime(999);assert.equal(state.timelineRange.end,200);
  playbackController.seekTo(175);assert.equal(state.playbackCursor,175);
  reviewController.openRequest('old');assert.equal(state.timelineRange.start,150);assert.equal(state.timelineRange.end,200);assert.equal(state.playbackCursor,150);
  playbackController.goLive(400);assert.equal(state.timelineWindow,null);assert.equal(state.timelineRange.end,400);
  state.timelineRange={start:100,end:300};state.playbackCursor=50;
  applyTimelineWindow({start:null,end:50,startSource:'URL start',endSource:'URL end'},true);assert.deepEqual(state.timelineRange,{start:50,end:100});assert.equal(state.playbackCursor,50);
  assert.equal(applyTimelineWindow(null),false);
});
