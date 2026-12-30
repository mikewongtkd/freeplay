// Persistent transport only: scoring interpretation and recovery stay in the controller.
export class ReviewStream {
  constructor({ring,onMessage,onState=()=>{},EventSourceImpl=window.EventSource,fetchImpl=fetch,base=null,streamUrl=null}) {
    Object.assign(this,{ring,onMessage,onState,EventSourceImpl,fetchImpl});
    const configured=base??window.FREEPLAY_IVR?.config?.replayApiBase;
    this.base=(configured??`${window.location.protocol}//${window.location.hostname}:9000/api/ivr/v1`).replace(/\/$/,'');
    this.url=streamUrl??window.FREEPLAY_IVR?.config?.psselStreamUrl??`${this.base}/pssel/stream`;
    this.after=null;this.stopped=false;this.attempt=0;this.generation=0;
  }
  async connect() {
    if(this.stopped)return false;
    const generation=++this.generation;clearTimeout(this.retryTimer);this.source?.close();this.onState('connecting');
    try {
      const response=await this.fetchImpl(`/review/api/pssel-stream.php?ring=${this.ring}`,{cache:'no-store',signal:AbortSignal.timeout(5000)});
      const payload=await response.json();if(!response.ok||!payload.ok)throw new Error(payload.error?.message??'PSS stream authorization failed.');
      if(this.stopped||generation!==this.generation)return false;
      const url=new URL(this.url,window.location.href);
      url.searchParams.set('ring',String(this.ring));url.searchParams.set('ticket',payload.data.ticket);
      if(this.after)url.searchParams.set('after',this.after);
      const source=this.source=new this.EventSourceImpl(url.href);
      return await new Promise(resolve=>{
        this.resolveConnect=resolve;
        const finish=value=>{clearTimeout(this.handshakeTimer);if(this.resolveConnect===resolve)this.resolveConnect=null;resolve(value);};
        this.handshakeTimer=setTimeout(()=>{finish(false);this.retry(generation);},5000);
        source.onmessage=event=>{
          if(this.stopped||generation!==this.generation)return;
          let message;try{message=JSON.parse(event.data);}catch{return;}
          if(message.ring!=null && Number(message.ring)!==this.ring)return;
          if(event.lastEventId)this.after=event.lastEventId;
          if(message.type==='stream-auth-expired'){finish(false);this.retry(generation,true);return;}
          if(message.type==='stream-ready'){this.attempt=0;this.onState('connected');finish(true);}
          this.onMessage(message);
        };
        source.onerror=()=>{finish(false);this.retry(generation);};
      });
    } catch(error) {
      if(!this.stopped&&generation===this.generation){this.onState('disconnected',error);this.retry(generation);}
      return false;
    }
  }
  retry(generation,renew=false) {
    if(this.stopped||generation!==this.generation)return;
    // Close native auto-retry so a renewed ticket and the last cursor are used.
    this.generation++;this.source?.close();clearTimeout(this.handshakeTimer);clearTimeout(this.retryTimer);
    this.onState('disconnected');
    const delay=renew?0:Math.min(1000*2**Math.min(this.attempt++,4),15000);
    this.retryTimer=setTimeout(()=>void this.connect(),delay);
  }
  close() {
    this.stopped=true;this.generation++;clearTimeout(this.retryTimer);clearTimeout(this.handshakeTimer);this.source?.close();this.resolveConnect?.(false);this.resolveConnect=null;
  }
}
