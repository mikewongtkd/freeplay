'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../annotate/player.js'),'utf8');
const imported=import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
class Video extends EventTarget {
 constructor({hold=false,fail=false}={}){super();Object.assign(this,{hold,fail,src:'',readyState:0,duration:60,currentTime:0,paused:true,id:'',className:'',loads:0});}
 load(){this.loads++;if(!this.src){this.readyState=0;return;}if(this.hold)return;queueMicrotask(()=>{this.readyState=this.fail?0:4;this.dispatchEvent(new Event(this.fail?'error':'loadeddata'));if(!this.fail)this.dispatchEvent(new Event('canplay')); });}
 play(){this.paused=false;return Promise.resolve();}
 pause(){this.paused=true;}
 removeAttribute(name){if(name==='src')this.src='';}
 getAttribute(name){return name==='aria-label'?'Camera 1 replay':null;}
 setAttribute(name,value){this[name]=value;}
 replaceWith(video){this.replacedWith=video;}
}
async function setup(t,options={}){
 const {ReplayPlayer}=await imported,created=[],states=[],video=new Video();video.id='camera1';
 const previous={document:global.document,cancelAnimationFrame:global.cancelAnimationFrame,requestAnimationFrame:global.requestAnimationFrame};
 global.document={getElementById:id=>id==='camera1'?video:{classList:{toggle(){}},hidden:true,textContent:''},createElement:()=>{const v=new Video(options);created.push(v);return v;}};
 global.cancelAnimationFrame=()=>{};global.requestAnimationFrame=()=>1;
 const segments=options.segments||[{file:'a.mp4',start:0,end:60,duration:60},{file:'b.mp4',start:60,end:120,duration:60},{file:'c.mp4',start:120,end:180,duration:60}];
 const player=new ReplayPlayer({match:'fixture',catalog:{duration:180,cameras:[{id:1,segments}]},onCursor(){},onState:(playing,buffering)=>states.push({playing,buffering})});
 t.after(()=>{player.dispose();for(const [key,value]of Object.entries(previous))if(value===undefined)delete global[key];else global[key]=value;});
 await player.seek(0);return {player,camera:player.cameras[0],video,created,states};
}
test('preload lead is five wall-clock seconds and respects playback rate and the last segment',async()=>{
 const {nextPreloadSegment}=await imported,segments=[{start:0},{start:60},{start:120}];
 assert.equal(nextPreloadSegment(segments,54),null);assert.equal(nextPreloadSegment(segments,55),segments[1]);
 assert.equal(nextPreloadSegment(segments,50,2),segments[1]);assert.equal(nextPreloadSegment(segments,58,.25),null);assert.equal(nextPreloadSegment(segments,58.75,.25),segments[1]);assert.equal(nextPreloadSegment(segments,121),null);
});
test('one upcoming video is prepared once and reused at the boundary without a cold load',async t=>{
 const {player,camera,created,states}=await setup(t);player.prepareNext(54);assert.equal(created.length,0);
 player.prepareNext(55);const prepared=camera.preload;await prepared.promise;player.prepareNext(56);assert.equal(created.length,1);assert.equal(prepared.video.loads,1);assert.equal(prepared.video.preload,'auto');
 states.length=0;await player.seek(60);assert.equal(camera.video,prepared.video);assert.equal(camera.key,'b.mp4');assert.equal(camera.video.loads,1);assert.equal(camera.preload,null);assert.ok(states.every(state=>!state.buffering));
});
test('seeking away cancels an irrelevant pending preload and releases its resources',async t=>{
 const {player,camera,created}=await setup(t,{hold:true});player.prepareNext(55);const prepared=camera.preload;
 await player.seek(10);await prepared.promise;assert.equal(prepared.controller.signal.aborted,true);assert.equal(prepared.video.src,'');assert.equal(prepared.error.name,'AbortError');assert.equal(camera.preload,null);assert.equal(created.length,1);
});
test('failed background preload falls back to ordinary loading instead of marking current footage unavailable',async t=>{
 const {player,camera,video}=await setup(t,{fail:true});player.prepareNext(55);const prepared=camera.preload;await prepared.promise;assert.ok(prepared.error);
 await player.seek(60);assert.equal(camera.video,video);assert.equal(camera.key,'b.mp4');assert.equal(camera.failed,null);assert.equal(video.readyState,4);
});
test('short segments keep the prepared current segment before preparing another future one',async t=>{
 const segments=[{file:'a.mp4',start:0,end:2,duration:2},{file:'b.mp4',start:2,end:4,duration:2},{file:'c.mp4',start:4,end:6,duration:2}];
 const {player,camera}=await setup(t,{segments});const prepared=camera.preload;await prepared.promise;player.prepareNext(2);assert.equal(camera.preload,prepared);
 await player.seek(2);assert.equal(camera.video,prepared.video);assert.equal(camera.preload.key,'c.mp4');
});
test('missing cameras do not preload and disposal releases the standby buffer',async t=>{
 const {player,camera}=await setup(t);player.prepareNext(55);const prepared=camera.preload;await prepared.promise;player.dispose();assert.equal(camera.preload,null);assert.equal(prepared.video.src,'');assert.equal(prepared.controller.signal.aborted,true);
 const {nextPreloadSegment}=await imported;assert.equal(nextPreloadSegment([],10),null);
});
test('pausing while a play request is pending does not mark the camera as failed',async t=>{
 const {player,camera,video}=await setup(t);let rejectPlay=null;
 video.play=()=>new Promise((resolve,reject)=>{rejectPlay=reject;});
 video.pause=()=>{video.paused=true;if(rejectPlay){rejectPlay(new DOMException('Play interrupted by pause.','AbortError'));rejectPlay=null;}};
 const playing=player.toggle();await new Promise(resolve=>setImmediate(resolve));assert.ok(rejectPlay);player.pause();await playing;
 assert.equal(player.playing,false);assert.equal(player.buffering,false);assert.equal(camera.failed,null);
});
test('drift correction does not restart an unfinished seek or repeatedly start playback during it',async t=>{
 const {player,video}=await setup(t);video.seeking=true;video.currentTime=0;video.paused=true;player.playing=true;player.anchorCursor=10;player.anchor=performance.now();
 player.tick();assert.equal(video.currentTime,0);assert.equal(video.paused,true);
});
