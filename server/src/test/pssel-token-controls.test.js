'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../public/pssel/token.js'),'utf8');
const mask='*'.repeat(32),saved='a'.repeat(64),generated='b'.repeat(64);
function element(){const callbacks={},span={textContent:''},icon={className:''},classes=new Set();return {value:'',dataset:{},readOnly:true,classList:{toggle:(key,on)=>on?classes.add(key):classes.delete(key)},querySelector:selector=>selector==='span'?span:icon,addEventListener:(type,fn)=>{callbacks[type]=fn;},setAttribute(key,value){this[key]=value;},focus(){},emit(type){callbacks[type]?.();}};}
function setup({set=true,fail=false,fallback=false}={}){
 const ids=Object.fromEntries(['pssel-token','psselTokenValue','showPsselToken','copyPsselToken','generatePsselToken','confirmPsselToken','psselTokenConfirm','psselTokenStatus'].map(id=>[id,element()]));
 ids['pssel-token'].dataset.tokenSet=set?'1':'0';const requests=[],copied=[],modal={shown:0,hidden:0,show(){this.shown++;},hide(){this.hidden++;}};
 const root={getElementById:id=>ids[id],body:{append(field){root.field=field;}},createElement:()=>({style:{},select(){},remove(){root.removed=true;}}),execCommand:command=>{assert.equal(command,'copy');copied.push(root.field.value);return true;}};
 const context={};vm.runInNewContext(source+';globalThis.Controls=PsselTokenControls;',context);
 const controls=new context.Controls({root,request:async action=>{requests.push(action);if(fail)throw new Error('Request failed');return action==='generate-token'?generated:saved;},copy:fallback?null:async value=>copied.push(value),modalFactory:()=>modal});
 return {controls,ids,requests,copied,modal,root};
}
test('Show and Hide toggle the actual value, eye icon and label while keeping the display readonly',async()=>{
 const h=setup();assert.equal(h.ids['pssel-token'].value,mask);assert.equal(h.ids.psselTokenValue.value,'');
 await h.controls.toggleVisibility();assert.equal(h.ids['pssel-token'].value,saved);assert.equal(h.ids.showPsselToken.querySelector('span').textContent,'Hide token');assert.match(h.ids.showPsselToken.querySelector('i').className,/fa-eye-slash/);
 await h.controls.toggleVisibility();assert.equal(h.ids['pssel-token'].value,mask);assert.equal(h.ids.showPsselToken.querySelector('span').textContent,'Show token');assert.match(h.ids.showPsselToken.querySelector('i').className,/fa-eye$/);assert.equal(h.ids['pssel-token'].readOnly,true);assert.deepEqual(h.requests,['read-token']);
});
test('Copy always copies the real token, even while the input shows asterisks',async()=>{
 const h=setup();await h.controls.copyToken();assert.deepEqual(h.copied,[saved]);assert.equal(h.ids['pssel-token'].value,mask);assert.equal(h.ids.psselTokenValue.value,'');
});
test('Regenerate first confirms, cancellation makes no request, and confirmation stages a replacement',async()=>{
 const h=setup();h.controls.requestGeneration();assert.equal(h.modal.shown,1);assert.equal(h.requests.length,0);h.modal.hide();assert.equal(h.ids.psselTokenValue.value,'');
 h.controls.requestGeneration();h.ids.confirmPsselToken.emit('click');await new Promise(setImmediate);assert.deepEqual(h.requests,['generate-token']);assert.equal(h.ids.psselTokenValue.value,generated);assert.equal(h.ids['pssel-token'].value,mask);assert.match(h.ids.psselTokenStatus.textContent,/Save PSSEL settings/);
});
test('unset tokens hide Show and disable Copy; Generate makes a token directly without a dialog',async()=>{
 const h=setup({set:false});assert.equal(h.ids.showPsselToken.hidden,true);assert.equal(h.ids.copyPsselToken.disabled,true);assert.equal(h.ids.generatePsselToken.querySelector('span').textContent,'Generate token');
 h.controls.requestGeneration();await new Promise(setImmediate);assert.equal(h.modal.shown,0);assert.equal(h.ids.psselTokenValue.value,generated);assert.equal(h.ids.showPsselToken.hidden,false);assert.equal(h.ids.generatePsselToken.querySelector('span').textContent,'Regenerate token');await h.controls.copyToken();assert.deepEqual(h.copied,[generated]);
});
test('generation errors leave the prior token intact and do not stage a replacement',async()=>{
 const h=setup({fail:true});await h.controls.generateToken();assert.equal(h.ids['pssel-token'].value,mask);assert.equal(h.ids.psselTokenValue.value,'');assert.equal(h.ids.psselTokenStatus.textContent,'Request failed');assert.equal(h.controls.busy,false);
});
test('HTTP-compatible clipboard fallback copies actual data and removes the temporary field',async()=>{
 const h=setup({fallback:true});await h.controls.copyToken();assert.deepEqual(h.copied,[saved]);assert.equal(h.root.removed,true);assert.equal(h.ids['pssel-token'].value,mask);
});
