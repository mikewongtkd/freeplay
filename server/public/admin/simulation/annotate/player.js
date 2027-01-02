export function formatOffset(seconds) {
  const tenths=Math.max(0,Math.round(Number(seconds||0)*10));
  return `${Math.floor(tenths/600)}:${String(Math.floor(tenths/10)%60).padStart(2,'0')}.${tenths%10}`;
}
export function segmentAt(segments,time) {
  if(!segments.length)return null;
  const first=segments[0],last=segments.at(-1);
  if(time<first.start)return {segment:first,local:0,still:true,label:`Recording starts at ${formatOffset(first.start)}`};
  if(time>=last.end)return {segment:last,local:Math.max(0,last.duration-1/30),still:true,label:'End of camera recording'};
  // Filename offsets are authoritative; later segments win a rounded overlap.
  const segment=[...segments].reverse().find(item=>time>=item.start&&time<item.end);
  return segment?{segment,local:time-segment.start,still:false}:null;
}
export function nextPreloadSegment(segments,time,rate=1,leadSeconds=5) {
  const next=segments.find(segment=>segment.start>time);
  return next&&next.start-time<=leadSeconds*rate?next:null;
}
function ready(video,signal,playable=false) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(new Error('Video loading timed out.')),45000);
    const event=playable?'canplay':'loadeddata';
    const loaded=()=>finish(),failed=()=>finish(new Error('Video unavailable. Check media diagnostics or server permissions.'));
    const aborted=()=>finish(new DOMException('Video preload cancelled.','AbortError'));
    function finish(error){clearTimeout(timer);video.removeEventListener(event,loaded);video.removeEventListener('error',failed);signal?.removeEventListener('abort',aborted);error?reject(error):resolve();}
    video.addEventListener(event,loaded,{once:true});video.addEventListener('error',failed,{once:true});signal?.addEventListener('abort',aborted,{once:true});
    if(signal?.aborted)aborted();else video.load();
  });
}
function seekReady(video,target,signal,playing) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(new Error('Video seeking timed out.')),15000);
    const events=['seeked','loadeddata','canplay'];
    const check=()=>{if(!video.seeking&&video.readyState>=(playing?3:2))finish();};
    const failed=()=>finish(new Error('Video could not be decoded.'));
    const aborted=()=>finish(new DOMException('Video seek cancelled.','AbortError'));
    function finish(error){clearTimeout(timer);for(const event of events)video.removeEventListener(event,check);video.removeEventListener('error',failed);signal.removeEventListener('abort',aborted);error?reject(error):resolve();}
    for(const event of events)video.addEventListener(event,check);video.addEventListener('error',failed,{once:true});signal.addEventListener('abort',aborted,{once:true});
    if(signal.aborted){aborted();return;}
    try{if(Math.abs(video.currentTime-target)>0.0001)video.currentTime=target;check();}catch(error){finish(error);}
  });
}
function releaseVideo(video){video.pause();video.removeAttribute('src');video.load();}
export class ReplayPlayer {
  constructor({match,catalog,onCursor,onState}) {
    Object.assign(this,{match,catalog,onCursor,onState});this.cursor=0;this.rate=1;this.playing=false;this.buffering=false;this.generation=0;this.frame=null;
    this.cameras=catalog.cameras.map(camera=>({...camera,video:document.getElementById(`camera${camera.id}`),status:document.getElementById(`cameraStatus${camera.id}`),key:null,failed:null,preload:null}));
    for(const camera of this.cameras)camera.video.preload='auto';
    this.anchor=performance.now();this.anchorCursor=0;
  }
  show(camera,message,still=false){camera.status.textContent=message;camera.status.classList.toggle('boundary-still',still);camera.status.hidden=false;}
  pauseVideos(){for(const camera of this.cameras)camera.video.pause();}
  mediaUrl(camera,key){return `/admin/simulation/media.php?${new URLSearchParams({match:this.match,camera:camera.id,segment:key})}`;}
  clearPreload(camera){const entry=camera.preload;if(!entry)return;camera.preload=null;entry.controller.abort();releaseVideo(entry.video);}
  prepareNext(time,start=true){
    for(const camera of this.cameras){
      const next=nextPreloadSegment(camera.segments,time,this.rate);
      const current=segmentAt(camera.segments,time)?.segment.file;
      // Preserve an upcoming buffer if a seek has just reached that segment.
      if(camera.preload&&camera.preload.key!==next?.file&&camera.preload.key!==current)this.clearPreload(camera);
      if(camera.preload?.key===current&&camera.key!==current)continue;
      if(!start||!next||next.file===camera.key||camera.preload?.key===next.file)continue;
      this.clearPreload(camera);
      const video=document.createElement('video');video.preload='auto';video.muted=true;video.playsInline=true;
      const entry={key:next.file,video,controller:new AbortController(),error:null,promise:null};camera.preload=entry;
      video.src=this.mediaUrl(camera,next.file);
      // Failed background preparation falls back to normal loading at the boundary.
      entry.promise=ready(video,entry.controller.signal,true).then(()=>true,error=>{entry.error=error;return false;});
    }
  }
  promote(camera,video){
    const previous=camera.video;video.id=previous.id;video.className=previous.className;
    const label=previous.getAttribute('aria-label');if(label)video.setAttribute('aria-label',label);
    previous.replaceWith(video);camera.video=video;releaseVideo(previous);
  }
  async synchronize(time,force=false) {
    this.syncController?.abort();const controller=new AbortController();this.syncController=controller;
    const generation=++this.generation;this.buffering=true;this.pauseVideos();this.prepareNext(time,false);
    const loading=this.cameras.some(camera=>{const choice=segmentAt(camera.segments,time);return choice&&(camera.key!==choice.segment.file||camera.video.readyState<2)&&!(camera.preload?.key===choice.segment.file&&camera.preload.video.readyState>=3);});
    this.onState(this.playing,loading);
    const playable=[];
    await Promise.all(this.cameras.map(async camera=>{
      const choice=segmentAt(camera.segments,time);
      if(!choice){this.show(camera,camera.segments.length?'No video at this offset':'Camera unavailable');return;}
      const key=choice.segment.file;
      try{
        if(force)camera.failed=null;
        if(camera.failed===key){this.show(camera,'Video unavailable');return;}
        if(camera.key!==key||camera.video.readyState<2){
          const prepared=camera.preload?.key===key?camera.preload:null;
          if(prepared){
            camera.preload=null;
            const cancel=()=>prepared.controller.abort();controller.signal.addEventListener('abort',cancel,{once:true});
            await prepared.promise;controller.signal.removeEventListener('abort',cancel);
            if(generation!==this.generation){prepared.controller.abort();releaseVideo(prepared.video);return;}
            if(!prepared.error&&prepared.video.readyState>=3){this.promote(camera,prepared.video);camera.key=key;}
            else releaseVideo(prepared.video);
          }
          if(camera.key!==key||camera.video.readyState<2){
            camera.key=key;this.show(camera,'Loading replay…');camera.video.src=this.mediaUrl(camera,key);
            await ready(camera.video,controller.signal);
          }
        }
        if(generation!==this.generation)return;
        const target=Math.min(choice.local,Math.max(0,camera.video.duration-0.001));
        await seekReady(camera.video,target,controller.signal,this.playing&&!choice.still);
        if(generation!==this.generation)return;
        camera.video.playbackRate=this.rate;if(choice.still)this.show(camera,choice.label,true);else camera.status.hidden=true;
        if(!choice.still)playable.push(camera);
      }catch(error){if(generation===this.generation&&error.name!=='AbortError'){camera.failed=key;this.show(camera,error.message);}}
    }));
    if(generation!==this.generation)return;
    if(this.playing)await Promise.all(playable.map(async camera=>{try{await camera.video.play();}catch(error){if(generation===this.generation&&this.playing&&error.name!=='AbortError'){camera.failed=camera.key;this.show(camera,error.message);}}}));
    if(generation!==this.generation)return;
    this.buffering=false;this.anchor=performance.now();this.anchorCursor=this.cursor;this.onState(this.playing,false);this.prepareNext(this.cursor);
    if(this.playing)this.schedule();
  }
  async seek(time) {
    this.cursor=Math.max(0,Math.min(this.catalog.duration,Number(time)||0));this.onCursor(this.cursor);cancelAnimationFrame(this.frame);await this.synchronize(this.cursor,true);
  }
  async toggle(){if(this.playing){this.pause();return;}if(this.cursor>=this.catalog.duration)this.cursor=0;this.playing=true;this.onCursor(this.cursor);await this.synchronize(this.cursor);}
  pause(){if(this.playing&&!this.buffering)this.cursor=Math.min(this.catalog.duration,this.anchorCursor+(performance.now()-this.anchor)/1000*this.rate);this.playing=false;cancelAnimationFrame(this.frame);this.pauseVideos();this.onCursor(this.cursor);this.onState(false,this.buffering);}
  async setRate(rate){this.pause();this.rate=rate;await this.synchronize(this.cursor);}
  schedule(){cancelAnimationFrame(this.frame);this.frame=requestAnimationFrame(()=>this.tick());}
  tick(){
    if(!this.playing||this.buffering)return;
    this.cursor=Math.min(this.catalog.duration,this.anchorCursor+(performance.now()-this.anchor)/1000*this.rate);this.onCursor(this.cursor);
    if(this.cursor>=this.catalog.duration){this.pause();void this.synchronize(this.cursor);return;}
    this.prepareNext(this.cursor);
    let reload=false;
    for(const camera of this.cameras){const choice=segmentAt(camera.segments,this.cursor);if(!choice){camera.video.pause();this.show(camera,camera.segments.length?'No video at this offset':'Camera unavailable');continue;}
      if(camera.key!==choice.segment.file&&camera.failed!==choice.segment.file){reload=true;break;}
      if(camera.failed===choice.segment.file)continue;
      if(choice.still){this.show(camera,choice.label,true);camera.video.pause();if(Math.abs(camera.video.currentTime-choice.local)>0.1)camera.video.currentTime=choice.local;}
      else if(camera.video.readyState>=2){if(!camera.video.seeking&&Math.abs(camera.video.currentTime-choice.local)>0.16)camera.video.currentTime=choice.local;if(!camera.video.seeking&&camera.video.paused)void camera.video.play().catch(()=>{});camera.status.hidden=true;}
    }
    if(reload){void this.synchronize(this.cursor);return;}this.schedule();
  }
  dispose(){this.pause();this.generation++;this.syncController?.abort();for(const camera of this.cameras)this.clearPreload(camera);}
  frameStep(direction){this.pause();const active=this.cameras.map(camera=>segmentAt(camera.segments,this.cursor)).find(Boolean);const parts=active?.segment.fps?.split('/')||['30','1'];const fps=Number(parts[0])/Number(parts[1]||1)||30;void this.seek(this.cursor+direction/fps);}
}
