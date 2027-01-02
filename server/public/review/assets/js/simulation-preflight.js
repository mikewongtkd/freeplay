function diagnosticsRegion() {
  let region=document.getElementById('simulationDiagnostics');
  if(!region){region=document.createElement('section');region.id='simulationDiagnostics';region.className='container-fluid py-2';region.setAttribute('aria-live','polite');document.getElementById('ivrMain').before(region);}
  return region;
}
function render(status) {
  const region=diagnosticsRegion();region.replaceChildren();
  const alert=document.createElement('div');alert.className='alert alert-warning mb-0';alert.setAttribute('role','alert');
  const heading=document.createElement('strong');heading.textContent=`Simulated cameras — Ring ${status.ring}, source ${JSON.stringify(status.source)}. `;alert.append(heading);
  alert.append(document.createTextNode(status.preparing?'Inspecting configured sources. Playback and training writes are blocked.':'Preparation only: playback and training writes are blocked pending verified footage mapping and database provenance.'));
  const list=document.createElement('ul');list.className='mb-0 mt-2';
  for(const error of status.configurationErrors||[]){const item=document.createElement('li');item.textContent=`${error.key}${error.index==null?'':`[${error.index}]`} = ${JSON.stringify(error.value)}: ${error.message}`;list.append(item);}
  for(const catalog of status.catalog||[])for(const error of catalog.errors||[]){const item=document.createElement('li');item.textContent=`fpConf.simulate.cameras source ${JSON.stringify(catalog.source)}${catalog.source===status.source?` (Ring ${status.ring})`:' (other configured source)'}${error.path?`, ${error.path}`:''}: ${error.message}`;list.append(item);}
  alert.append(list);region.append(alert);
  // No controller bootstrap or training POST may start in this preparation phase.
  for(const input of document.querySelectorAll('#ivrMain button, #ivrMain input, #ivrMain select'))input.disabled=true;
}
export async function simulationPreflight(toast) {
  const selected=window.FREEPLAY_IVR?.simulationSelected===true;
  const ring=window.FREEPLAY_IVR?.ring||1;
  const base=(window.FREEPLAY_IVR?.config?.replayApiBase||`${window.location.protocol}//${window.location.hostname}:9000/api/ivr/v1`).replace(/\/$/,'');
  const url=`${base}/simulation?${new URLSearchParams({ring})}`;
  async function load() {
    const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new Error('Simulation diagnostics are unavailable from ingestion.');
    const payload=await response.json();if(!payload.ok||typeof payload.data?.active!=='boolean')throw new Error('Invalid simulation diagnostics.');return payload.data;
  }
  let status;
  try {status=await load();}catch(error){
    if(!selected)return true; // Compatibility with existing live ingestion servers.
    render({ring,source:null,configurationErrors:[],catalog:[]});
    toast(`${error.message} Check the ingestion service and shared config.json. Training remains blocked.`,'danger');return false;
  }
  if(!selected&&!status.active)return true;
  render(status);
  if(selected!==status.active)toast('PHP and ingestion disagree about simulated-camera mode. Check their shared config.json. Training remains blocked.','danger');
  if(status.active&&window.EventSource){
    const events=new EventSource(`${base}/simulation/events?${new URLSearchParams({ring})}`);
    let lastError=0,lastRejection=0;
    events.onmessage=event=>{
      try {
        const notification=JSON.parse(event.data);
        if(notification.type==='simulation-status')void load().then(render).catch(()=>{});
        if(notification.type==='simulation-camera-rejected'&&notification.id!==lastRejection){lastRejection=notification.id;toast(notification.message,'warning');}
      }catch{/* Ignore malformed diagnostics. */}
    };
    events.onerror=()=>{if(Date.now()-lastError>60000){lastError=Date.now();toast('Simulation notifications disconnected; real camera rejection remains enforced by ingestion.','warning');}};
    window.addEventListener('pagehide',()=>events.close(),{once:true});
  }
  return false;
}
