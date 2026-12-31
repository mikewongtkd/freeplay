'use strict';

class PsselTokenControls {
  constructor({root=document,request=null,copy=null,modalFactory=null}={}) {
    this.root=root;this.display=root.getElementById('pssel-token');this.pending=root.getElementById('psselTokenValue');
    this.show=root.getElementById('showPsselToken');this.copy=root.getElementById('copyPsselToken');this.generate=root.getElementById('generatePsselToken');
    this.confirm=root.getElementById('confirmPsselToken');this.dialog=root.getElementById('psselTokenConfirm');this.status=root.getElementById('psselTokenStatus');
    this.saveButton=root.getElementById('psselSettingsForm')?.querySelector('button[type="submit"]');
    this.hasToken=this.display.dataset.tokenSet==='1';this.value=this.pending.value||null;this.visible=false;this.busy=false;
    this.request=request??(async action=>{
      const form=root.getElementById('psselSettingsForm');
      const body=new URLSearchParams({action,csrf:form.querySelector('[name="csrf"]').value,revision:form.querySelector('[name="revision"]').value});
      const response=await fetch('/pssel/index.php',{method:'POST',cache:'no-store',body});
      const payload=await response.json();if(!response.ok||!payload.ok)throw new Error(payload.error||'Token request failed. Reload the page and try again.');
      return payload.token;
    });
    this.copyValue=copy??(value=>this.copyToClipboard(value));
    this.modal=(modalFactory??(element=>bootstrap.Modal.getOrCreateInstance(element)))(this.dialog);
    this.show.addEventListener('click',()=>void this.toggleVisibility());
    this.copy.addEventListener('click',()=>void this.copyToken());
    this.generate.addEventListener('click',()=>this.requestGeneration());
    this.confirm.addEventListener('click',()=>{this.modal.hide();void this.generateToken();});
    this.dialog.addEventListener('shown.bs.modal',()=>this.confirm.focus());
    this.render();
  }
  render() {
    if(this.saveButton)this.saveButton.disabled=this.busy;
    this.display.value=this.hasToken?(this.visible?this.value:'*'.repeat(32)):'';
    this.show.hidden=!this.hasToken;this.show.classList.toggle('d-none',!this.hasToken);
    this.show.disabled=this.busy;this.show.setAttribute('aria-pressed',String(this.visible));
    this.show.querySelector('span').textContent=this.visible?'Hide token':'Show token';
    this.show.querySelector('i').className=`fa-solid ${this.visible?'fa-eye-slash':'fa-eye'}`;
    this.copy.disabled=this.busy||!this.hasToken;this.generate.disabled=this.busy;this.confirm.disabled=this.busy;
    this.generate.querySelector('span').textContent=this.hasToken?'Regenerate token':'Generate token';
    this.display.dataset.tokenSet=this.hasToken?'1':'0';
  }
  message(text,error=false) {this.status.textContent=text;this.status.classList.toggle('text-danger',error);}
  async run(action) {
    if(this.busy)return;
    this.busy=true;this.render();
    try {await action();}catch(error){this.message(error.message,true);}
    finally {this.busy=false;this.render();}
  }
  async actualValue() {
    if(this.value===null) {
      const value=await this.request('read-token');
      if(typeof value!=='string'||!value)throw new Error('No saved token is available. Reload the settings page.');
      this.value=value;
    }
    return this.value;
  }
  async toggleVisibility() {
    if(!this.hasToken)return;
    await this.run(async()=>{if(!this.visible)await this.actualValue();this.visible=!this.visible;});
  }
  async copyToken() {
    if(!this.hasToken)return;
    await this.run(async()=>{await this.copyValue(await this.actualValue());this.message('Token copied to the clipboard.');});
  }
  requestGeneration() {
    if(this.busy)return;
    if(this.hasToken)this.modal.show();else void this.generateToken();
  }
  async generateToken() {
    await this.run(async()=>{
      const value=await this.request('generate-token');
      if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw new Error('The server did not return a valid generated token.');
      this.value=value;this.pending.value=value;this.hasToken=true;this.visible=false;
      this.message('New token generated. Save PSSEL settings to apply it, then restart ingestion and the PSSEL receiver.');
    });
  }
  async copyToClipboard(value) {
    try {if(globalThis.navigator?.clipboard?.writeText){await navigator.clipboard.writeText(value);return;}}catch { /* Use the HTTP-compatible fallback below. */ }
    const active=this.root.activeElement,field=this.root.createElement('textarea');
    field.value=value;field.readOnly=true;field.style.position='fixed';field.style.top='-1000px';this.root.body.append(field);
    try {field.select();if(!this.root.execCommand('copy'))throw new Error('Copy failed. Use Show token, then copy the displayed value.');}
    finally {field.remove();active?.focus({preventScroll:true});}
  }
}
