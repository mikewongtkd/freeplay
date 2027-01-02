import {ReplayPlayer,formatOffset} from './player.js';
import {annotationDetails} from './viewer.js';
const boot=JSON.parse(document.getElementById('simulationAnnotator').textContent),get=id=>document.getElementById(id);
let model=null,player=null,selected=null,dirty=false,busy=false,deleteId=null;
const modal=bootstrap.Modal.getOrCreateInstance(get('deleteAnnotationModal'));
function message(text,tone='info'){const region=get('annotationMessage');region.className=`alert alert-${tone}`;region.textContent=text;}
async function request(body=null){const response=await fetch(`/admin/simulation/api.php${body?'':`?${new URLSearchParams({match:boot.match})}`}`,{method:body?'POST':'GET',cache:'no-store',headers:body?{'Content-Type':'application/json','X-CSRF-Token':boot.csrf}:{},body:body?JSON.stringify({match:boot.match,revision:model.revision,...body}):undefined});const payload=await response.json();if(!response.ok||!payload.ok)throw new Error(payload.error||'The request failed.');return payload.data;}
function setBusy(value){busy=value;get('saveAnnotation').disabled=value;get('confirmDeleteAnnotation').disabled=value;}
function cursor(time){get('timeline').value=String(time);get('cursorReadout').textContent=formatOffset(time);get('editorCursor').textContent=formatOffset(time);}
function state(playing,buffering){const button=get('playPause');button.replaceChildren();const icon=document.createElement('i');icon.className=`fa-solid ${playing?'fa-pause':'fa-play'}`;icon.setAttribute('aria-hidden','true');button.append(icon,document.createTextNode(buffering?' Loading…':playing?' Pause':' Play'));}
function fields(data={}){
  const definition=model.schema[get('eventType').value];get('eventParameters').replaceChildren();get('eventHelp').textContent=definition?.help||'';
  for(const field of definition?.fields||[]){
    const wrapper=document.createElement('div');wrapper.className='col-sm-6';const label=document.createElement('label');label.className='form-label';label.htmlFor=`parameter-${field.key}`;label.textContent=field.label;
    const input=document.createElement(field.kind==='select'?'select':'input');input.id=label.htmlFor;input.dataset.parameter=field.key;input.className=field.kind==='select'?'form-select':'form-control';input.required=!field.optional;
    if(field.kind==='select'){const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Please select one';placeholder.disabled=!field.optional;input.append(placeholder);for(const [value,text]of Object.entries(field.options)){const option=document.createElement('option');option.value=value;option.textContent=text;input.append(option);}}
    else if(field.kind==='integer'){input.type='number';input.min=field.min;input.max=field.max;input.step='1';}
    else{input.type='text';input.maxLength=500;}
    if(data[field.key]!==undefined)input.value=String(data[field.key]);else input.value='';
    wrapper.append(label,input);get('eventParameters').append(wrapper);
  }
}
function choose(id=null,seek=true){
  const annotation=id?model.annotations.find(item=>item.id===id):null;selected=annotation?.id||null;
  const select=get('eventType');for(const option of [...select.options])if(option.dataset.unknown)option.remove();
  if(annotation&&!model.schema[annotation.type]){const option=document.createElement('option');option.value=annotation.type;option.textContent=`Unsupported: ${annotation.type} — choose a replacement`;option.dataset.unknown='1';select.append(option);}
  select.value=annotation?.type||'';fields(annotation?.data||{});if(annotation)get('eventRound').value=annotation.round??'';
  get('eventOffset').value=((annotation?.offset_ms??Math.round((player?.cursor||0)*1000))/1000).toFixed(1);get('annotationNotes').value=annotation?.notes||'';
  get('legacyDetails').hidden=!annotation?.legacy;get('legacyAnnotation').textContent=annotation?.legacy?JSON.stringify(annotation.legacy,null,2):'';
  get('editingLabel').textContent=selected?'Editing saved annotation':'New annotation';dirty=false;renderList();
  if(annotation&&seek)void player.seek(annotation.offset_ms/1000);
}
function renderList(){
  const list=get('annotationList');list.replaceChildren();get('annotationCount').textContent=model.annotations.length;get('timelineMarkers').replaceChildren();
  if(!model.annotations.length){const empty=document.createElement('p');empty.className='text-black p-3 mb-0';empty.textContent='No annotations yet. Seek to an action and save its event.';list.append(empty);}
  for(const annotation of model.annotations){
    const row=document.createElement('div');row.className=`list-group-item d-flex align-items-center gap-2 ${selected===annotation.id?'bg-primary-subtle':''}`;
    const button=document.createElement('button');button.type='button';button.className='btn annotation-select p-0 flex-grow-1';
    const details=annotationDetails(annotation),label=document.createElement('span');label.textContent=`${formatOffset(annotation.offset_ms/1000)} · R${annotation.round} · ${model.schema[annotation.type]?.label||annotation.type}`;button.append(label);
    for(const contestant of details.contestants){const badge=document.createElement('span');badge.className=`badge rounded-pill text-black border ms-2 ${contestant.side==='hong'?'bg-danger-subtle border-danger':'bg-primary-subtle border-primary'}`;badge.textContent=contestant.label;button.append(badge);}
    if(details.value){const value=document.createElement('span');value.className='ms-2';value.textContent=details.value;button.append(value);}
    button.setAttribute('aria-pressed',String(selected===annotation.id));button.addEventListener('click',()=>{if(!dirty||window.confirm('Discard unsaved annotation changes?'))choose(annotation.id);});
    const remove=document.createElement('button');remove.type='button';remove.className='btn btn-sm btn-outline-danger text-black';remove.setAttribute('aria-label',`Delete ${button.textContent}`);const icon=document.createElement('i');icon.className='fa-solid fa-trash';icon.setAttribute('aria-hidden','true');remove.append(icon);remove.addEventListener('click',()=>{deleteId=annotation.id;modal.show();});row.append(button,remove);list.append(row);
    if(model.catalog.duration>0&&annotation.offset_ms/1000<=model.catalog.duration){const marker=document.createElement('button');marker.type='button';marker.className=`annotation-marker ${details.contestants.length===1?details.contestants[0].side:''} ${selected===annotation.id?'selected':''}`;marker.style.left=`${annotation.offset_ms/1000/model.catalog.duration*100}%`;marker.title=button.textContent;marker.setAttribute('aria-label',button.textContent);marker.addEventListener('click',()=>button.click());get('timelineMarkers').append(marker);}
  }
}
function ticks(){
  if(!model)return;const canvas=get('timelineTicks'),width=canvas.clientWidth;canvas.width=Math.max(1,width*devicePixelRatio);canvas.height=28*devicePixelRatio;const context=canvas.getContext('2d');context.scale(devicePixelRatio,devicePixelRatio);context.fillStyle='#68737d';context.strokeStyle='#aab3bc';context.font='11px system-ui';const duration=model.catalog.duration;if(!duration)return;const labels=Math.max(1,Math.ceil(60*duration/Math.max(1,width)/10));
  for(let time=0;time<=duration;time+=10){const x=8+time/duration*(width-16);context.beginPath();context.moveTo(x,0);context.lineTo(x,5);context.stroke();if((time/10)%labels===0){context.textAlign=time===0?'left':'center';context.fillText(formatOffset(time).slice(0,-2),x,21);}}
}
async function save(body){if(busy)return;setBusy(true);try{const result=await request(body);Object.assign(model,result);message('Saved to match.json.','success');if(body.action==='save-annotation')choose(result.selected,false);else if(body.action==='delete-annotation'){modal.hide();deleteId=null;if(selected&&!model.annotations.some(item=>item.id===selected))choose(null,false);else renderList();}}catch(error){message(error.message,'danger');}finally{setBusy(false);}}
get('eventType').addEventListener('change',()=>{fields();dirty=true;});get('annotationForm').addEventListener('input',()=>dirty=true);
get('newAnnotation').addEventListener('click',()=>{if(!dirty||window.confirm('Discard unsaved annotation changes?'))choose();});
get('useCursor').addEventListener('click',()=>{get('eventOffset').value=(player?.cursor||0).toFixed(1);dirty=true;});
get('annotationForm').addEventListener('submit',event=>{event.preventDefault();if(!model.schema[get('eventType').value]){message('Choose a supported event type.','warning');return;}const data={};for(const input of get('eventParameters').querySelectorAll('[data-parameter]'))data[input.dataset.parameter]=input.type==='number'&&input.value!==''?Number(input.value):input.value;void save({action:'save-annotation',id:selected,annotation:{type:get('eventType').value,round:Number(get('eventRound').value),offset_ms:Math.round(Number(get('eventOffset').value)*1000),data,notes:get('annotationNotes').value}});});
get('confirmDeleteAnnotation').addEventListener('click',()=>{if(deleteId)void save({action:'delete-annotation',id:deleteId});});
get('timeline').addEventListener('input',()=>{if(player){const time=Number(get('timeline').value);player.pause();void player.seek(time);}});
get('playPause').addEventListener('click',()=>void player?.toggle());get('backFive').addEventListener('click',()=>{player?.pause();void player?.seek(player.cursor-5);});get('forwardFive').addEventListener('click',()=>{player?.pause();void player?.seek(player.cursor+5);});
get('backFrame').addEventListener('click',()=>player?.frameStep(-1));get('forwardFrame').addEventListener('click',()=>player?.frameStep(1));
get('playbackRate').addEventListener('change',()=>{const playing=player?.playing;void player?.setRate(Number(get('playbackRate').value)).then(()=>{if(playing)void player.toggle();});});
window.addEventListener('keydown',event=>{if(!player||event.target.closest('input,select,textarea,button')||document.querySelector('.modal.show'))return;if(event.code==='Space'){event.preventDefault();void player.toggle();}if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();player.frameStep(event.key==='ArrowLeft'?-1:1);}});
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});window.addEventListener('pagehide',()=>player?.dispose());window.addEventListener('resize',ticks);
async function initialize(){
  if(boot.error){message(boot.error,'danger');return;}
  try{model=await request();for(const [type,definition]of Object.entries(model.schema)){const option=document.createElement('option');option.value=type;option.textContent=`${definition.label} (${type})`;get('eventType').append(option);}
    get('annotationFields').disabled=false;get('timeline').max=model.catalog.duration;get('durationReadout').textContent=formatOffset(model.catalog.duration);
    for(const warning of model.catalog.warnings){const item=document.createElement('li');item.textContent=warning;get('mediaWarnings').append(item);}
    player=new ReplayPlayer({match:boot.match,catalog:model.catalog,onCursor:cursor,onState:state});choose();ticks();message(model.catalog.duration?'Ready. Seek to an action, choose its event, and save.':'No usable footage is available. Metadata annotation remains available.',model.catalog.duration?'info':'warning');await player.seek(0);
  }catch(error){message(error.message,'danger');}
}
void initialize();
