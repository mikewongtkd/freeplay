import { state, notify } from './state.js';
import { playbackController } from './playback-controller.js';
import { ReviewStream } from './review-stream.js';
import { orderedEvents, eventTime, scoreAt, nextOverlayMode, latestMatch } from './score-projection.js';

export const psselController = {
  enabled:false, history:[], cursor:'0', generation:0, busy:false, mode:'bottom', fullscreenMode:'bottom', hooks:{},
  events() { return state.psselEvents; },
  goTo(id) { const event=state.psselEvents.find(e=>e.id===id); if(event)playbackController.seekTo(event.time); },
  install(hooks) {
    this.hooks=hooks;
    document.getElementById('pssEventsToggle')?.addEventListener('change',e=>void this.setEnabled(e.target.checked));
    document.addEventListener('fullscreenchange',()=>this.renderOverlay());
    this.renderMode();
  },
  renderMode() {
    const label=document.getElementById('pssEventsLabel'), toggle=document.getElementById('pssEventsToggle');
    if(label)label.textContent=`PSS Events ${this.enabled?'on':'off'}`;
    if(toggle)toggle.checked=this.enabled;
    for(const input of document.querySelectorAll('#requestMatchNumber, #requestMatchRound, #matchForm input')) input.readOnly=this.enabled;
    for(const button of document.querySelectorAll('#matchReset, #matchForm button[type="submit"]')) button.disabled=this.enabled;
    this.renderOverlay();
  },
  async setEnabled(value) {
    this.stream?.close();this.stream=null;this.streamBuffer=[];this.streamChain=Promise.resolve();this.pendingEvents=new Set();this.confirmedEvents=new Set();this.loadingSnapshot=false;this.hadStreamReady=false;this.initializingStream=true;
    this.enabled=Boolean(value);this.enabledAt=this.hooks.now?.()??Date.now()/1000;state.psselEnabled=this.enabled; this.generation++;
    if(!this.enabled) {this.history=[];this.cursor='0';state.psselEvents=[];this.hooks.onDisabled?.();}
    this.renderMode();this.hooks.onMode?.();
    if(this.enabled) {
      this.lastActionTime=0;this.needsHydration=true;this.loadingSnapshot=true;
      const generation=this.generation;
      this.stream=new ReviewStream({ring:state.ring,onMessage:message=>{if(generation===this.generation)this.receiveStream(message);},
        onState:status=>{if(status==='connected')this.streamWarned=false;
          if(status==='disconnected'&&this.enabled){this.loadingSnapshot=true;if(!this.streamWarned)this.hooks.toast?.('PSS stream disconnected. Reconnecting…','warning');this.streamWarned=true;}}});
      await this.stream.connect();
      if(!this.enabled||generation!==this.generation)return;
      await this.refresh(true);this.initializingStream=false;this.loadingSnapshot=false;this.flushStream();
    }
  },
  async refreshMatch() {
    if(this.busy) await this.inflight;
    if(this.enabled) await this.refresh();
  },
  async refresh(initial=false) {
    if(!this.enabled)return;
    if(this.busy)return this.inflight;
    initial=initial||this.needsHydration;
    const generation=this.generation;this.busy=true;
    this.inflight=(async()=>{
      try {
        let first=initial;
        do {
          const response=await fetch(`/review/api/pssel.php?ring=${state.ring}&enabled=1&cursor=${encodeURIComponent(this.cursor)}`,{cache:'no-store'});
          const payload=await response.json();if(!response.ok||!payload.ok)throw new Error(payload.error?.message||'PSS event feed is unavailable.');
          if(!this.enabled||generation!==this.generation)return;
          const data=payload.data;
          if(first && !data.registered)this.hooks.toast?.('Please remind the computer operator to register the PSS laptop, or call an IVR technician.','warning');
          if(first && !data.serverEnabled)this.hooks.toast?.('PSS event ingestion is disabled on the server. Please call an IVR technician.','warning');
          const seen=new Set(this.history.map(e=>e.eventId));
          const incoming=(data.events??[]).filter(e=>!seen.has(e.eventId));
          this.history=orderedEvents([...this.history,...incoming]);this.cursor=data.nextCursor;
          // Hydration/recovery restores state without replaying past button presses.
          if(!data.hasMore) {const model=latestMatch(this.history,data.match??state.match)??data.match;if(model)await this.hooks.onMatch?.(model,{initial});}
          if(!initial)for(const event of orderedEvents(incoming)) {
            if(this.enabled && generation===this.generation && event.observationMode==='live' && eventTime(event)>=this.enabledAt && eventTime(event)>=(this.lastActionTime??0)) {await this.hooks.onEvent?.(event);this.lastActionTime=eventTime(event);}
          }
          this.renderMode();first=false;
          if(!data.hasMore)break;
        } while(this.enabled && generation===this.generation);
        if(generation===this.generation)this.needsHydration=false;
        this.failureShown=false;notify('pss-updated');
      } catch(error) {
        if(this.enabled && !this.failureShown) {this.hooks.toast?.(error.message,'warning');this.failureShown=true;}
      } finally {
        this.busy=false;
        if(!this.loadingSnapshot)this.flushStream();
      }
    })();return this.inflight;
  },
  async reconcileDeferred() {
    if(this.reconciling || !this.enabled || state.activeReviewId || !(state.pssDeferredLifecycle||state.pssDeferredIdentity))return;
    this.reconciling=true;
    try {const model=latestMatch(this.history,state.match);if(model)await this.hooks.onMatch?.(model,{initial:true});}
    catch(error){this.hooks.toast?.(error.message,'warning');}
    finally{this.reconciling=false;}
  },
  receiveStream(message) {
    if(!this.enabled || (message.ring!=null && Number(message.ring)!==Number(state.ring)))return;
    if(message.type==='pssel-resync-required'){this.fullResync=true;this.loadingSnapshot=true;return;}
    if(message.type==='stream-ready') {
      this.hooks.onNotification?.(message);
      const reconnect=this.hadStreamReady;this.hadStreamReady=true;
      if(reconnect||!this.initializingStream)void this.recoverStream();
      return;
    }
    if(message.type==='pssel-event') {
      this.hooks.onNotification?.({type:'server-time',ring:message.ring,serverTimestampEpochUs:message.serverTimestampEpochUs});
      if(message.recovered)this.loadingSnapshot=true;
      this.streamBuffer??=[];this.streamBuffer.push(message);
      if(!this.loadingSnapshot&&!this.busy)this.flushStream();
    } else if(message.type==='pssel-persistence-error')this.hooks.toast?.(message.message,'warning');
    else if(message.type==='pssel-persisted') {
      this.pendingEvents?.delete(message.eventId);this.confirmedEvents??=new Set();this.confirmedEvents.add(message.eventId);
      if(this.confirmedEvents.size>8192)this.confirmedEvents.delete(this.confirmedEvents.values().next().value);
      // A pending live event may have fallen outside stream retention before commit.
      // Carry its body in the confirmation so recovery cannot lose the observation.
      if(message.event && !this.history.some(e=>e.eventId===message.eventId)) {
        this.streamBuffer??=[];this.streamBuffer.push({event:message.event,persisted:true,recovered:true});
        if(!this.loadingSnapshot&&!this.busy)this.flushStream();
      }
    }
    else this.hooks.onNotification?.(message);
  },
  async recoverStream() {
    const generation=this.generation;this.loadingSnapshot=true;
    if(this.fullResync){this.history=[];this.cursor='0';this.fullResync=false;}
    if(this.busy)await this.inflight;
    if(!this.enabled||generation!==this.generation)return;
    await this.refresh(true);
    if(this.enabled&&generation===this.generation){this.loadingSnapshot=false;this.flushStream();}
  },
  flushStream() {
    if(this.loadingSnapshot||this.busy||!this.enabled)return;
    const generation=this.generation;
    this.streamChain??=Promise.resolve();
    for(const message of this.streamBuffer?.splice(0)??[]) {
      this.streamChain=this.streamChain.then(async()=>{
        if(!this.enabled||generation!==this.generation)return;
        const event=message.event;
        if(!event?.eventId || Number(event.ring)!==Number(state.ring))return;
        if(event.type==='source.diagnostic') {
          this.diagnosticKeys??=new Set();const key=`${event.sourceId}:${event.mappingVersion}:${event.data.code}:${event.matchEpisodeId}`;
          if(!this.diagnosticKeys.has(key)){this.diagnosticKeys.add(key);this.hooks.toast?.(event.data.message,'warning');}
        }
        if(!['complete','partial'].includes(event.contextStatus))return;
        if(this.history.some(e=>e.eventId===event.eventId))return;
        this.history=orderedEvents([...this.history,event]);
        if(!message.persisted&&!this.confirmedEvents?.has(event.eventId)){this.pendingEvents??=new Set();this.pendingEvents.add(event.eventId);}
        const model=latestMatch(this.history,state.match);if(model)await this.hooks.onMatch?.(model,{initial:!!message.recovered});
        const time=eventTime(event);
        if(!message.recovered && event.observationMode==='live' && time>=this.enabledAt && time>=(this.lastActionTime??0)) {
          await this.hooks.onEvent?.(event);this.lastActionTime=time;
        }
        this.renderMode();notify('pss-updated');
      }).catch(error=>this.hooks.toast?.(error.message,'warning'));
    }
  },
  toggleOverlay() {
    if(document.fullscreenElement?.matches('.scv-video'))this.fullscreenMode=nextOverlayMode(this.fullscreenMode,true);
    else this.mode=nextOverlayMode(this.mode,false);
    this.renderOverlay();
  },
  renderOverlay() {
    const full=!!document.fullscreenElement?.matches('.scv-video');
    const host=full ? document.querySelector('.scv-video') : state.currentView==='MCV' ? document.querySelector('#reviewPanel') : document.querySelector('.scv-side-panel');
    const overlay=document.getElementById('scoreOverlay');
    if(!overlay)return;
    if(host && overlay.parentElement!==host)host.append(overlay);
    const mode=full?this.fullscreenMode:this.mode;
    overlay.hidden=!this.enabled||mode==='off';overlay.classList.toggle('score-overlay-top',full&&mode==='top');overlay.classList.toggle('score-overlay-fullscreen',full);
    for(const button of document.querySelectorAll('[data-action="score-overlay"]')) {button.disabled=!this.enabled;button.setAttribute('aria-pressed',String(this.enabled&&mode!=='off'));button.title=full?`Score Overlay: ${mode}. Cycle bottom, top, off (O)`:'Toggle Score Overlay (O)';}
    if(overlay.hidden)return;
    const view=scoreAt(this.history,state.playbackCursor);
    const values={context:view.number?`Match ${view.number} · Round ${view.round??'—'}`:'Waiting for PSS events',clock:view.display,
      chung:view.scores?.chung??'—',hong:view.scores?.hong??'—',chungPenalties:view.penalties?.chung??'—',hongPenalties:view.penalties?.hong??'—'};
    for(const [key,value] of Object.entries(values)) {const node=overlay.querySelector(`[data-score="${key}"]`);if(node && node.textContent!==String(value))node.textContent=String(value);}
  },
};
