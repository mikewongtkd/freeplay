'use strict';
const bindingRows=document.getElementById('psselBindingRows');
const bindingTemplate=document.getElementById('psselBindingTemplate');
let bindingIndex=bindingRows?.children.length??0;
document.getElementById('addPsselBinding')?.addEventListener('click',()=>{
  const row=bindingTemplate.content.cloneNode(true);
  for(const input of row.querySelectorAll('[name]'))input.name=input.name.replace('__INDEX__',String(bindingIndex));
  bindingIndex++;
  bindingRows.append(row);
  bindingRows.lastElementChild?.querySelector('input')?.focus();
});
bindingRows?.addEventListener('click',event=>{
  const button=event.target.closest('[data-remove-binding]');
  if(button)button.closest('tr').remove();
});


const settingsForm=document.getElementById('psselSettingsForm');
const activeCategory=document.getElementById('psselActiveCategory');
const categoryTabs=[...document.querySelectorAll('#psselSettingsTabs [data-bs-toggle="pill"]')];
for(const tab of categoryTabs) {
  tab.addEventListener('shown.bs.tab',()=>{
    const category=tab.getAttribute('aria-controls').replace(/^pssel-/,'');
    activeCategory.value=category;
    history.replaceState(null,'',`#${category}`);
  });
}
const initialTab=categoryTabs.find(tab=>tab.getAttribute('aria-controls')===`pssel-${location.hash.slice(1)}`);
if(initialTab)bootstrap.Tab.getOrCreateInstance(initialTab).show();

if(settingsForm) {
  // Reveal the first invalid field before focusing it, including fields in hidden panels.
  settingsForm.noValidate=true;
  settingsForm.addEventListener('submit',event=>{
    const invalid=settingsForm.querySelector(':invalid');
    if(!invalid)return;
    event.preventDefault();
    const panel=invalid.closest('[role="tabpanel"]');
    const tab=panel?document.getElementById(panel.getAttribute('aria-labelledby')):null;
    if(tab&&!panel.classList.contains('active')) {
      tab.addEventListener('shown.bs.tab',()=>invalid.reportValidity(),{once:true});
      bootstrap.Tab.getOrCreateInstance(tab).show();
    } else invalid.reportValidity();
  });
}

if(document.getElementById('pssel-token'))new PsselTokenControls();
