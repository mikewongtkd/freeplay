'use strict';
document.addEventListener('DOMContentLoaded',()=>{
  const csrf=JSON.parse(document.getElementById('simulationDashboard').textContent).csrf;
  const element=document.getElementById('deleteMatchModal'),modal=bootstrap.Modal.getOrCreateInstance(element),form=document.getElementById('deleteMatchForm'),confirm=document.getElementById('deleteMatchConfirm'),submit=document.getElementById('deleteMatchSubmit'),error=document.getElementById('deleteMatchError');
  let match=null,revision=null;
  for(const button of document.querySelectorAll('.delete-match'))button.addEventListener('click',()=>{match=button.dataset.match;revision=button.dataset.revision;document.getElementById('deleteMatchName').textContent=match;confirm.value='';submit.disabled=true;error.textContent='';modal.show();});
  element.addEventListener('shown.bs.modal',()=>confirm.focus());confirm.addEventListener('input',()=>submit.disabled=confirm.value!==match);
  form.addEventListener('submit',async event=>{event.preventDefault();if(confirm.value!==match)return;submit.disabled=true;
    try{const response=await fetch('/admin/simulation/api.php',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({action:'delete-match',match,revision,confirm:confirm.value})});const payload=await response.json();if(!response.ok||!payload.ok)throw new Error(payload.error||'Deletion failed.');window.location.reload();}
    catch(e){error.textContent=e.message;submit.disabled=confirm.value!==match;}
  });
});
