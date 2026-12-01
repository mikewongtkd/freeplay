'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
  const listeners = {}, moves = [], errors = [];
  let finishes = 0;
  const marker = {dataset:{time:'100',reviewId:'R001-000001'},style:{},classList:{add(){},remove(){}},setPointerCapture(){},hasPointerCapture(){return true;},releasePointerCapture(){}};
  const timeline = {addEventListener(type,fn){listeners[type]=fn;}, getBoundingClientRect(){return {left:0};}};
  const context = {Date};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../public/review/assets/js/marker-drag.js'),'utf8').replace('export function','function'),context);
  context.installMarkerDrag(timeline,{positionFromEvent:event=>event.clientX,moveRequest:async(...args)=>moves.push(args),onError:error=>errors.push(error),onFinish:()=>finishes++});
  const event = (x=100) => ({clientX:x,button:0,pointerId:1,target:{closest:()=>marker},preventDefault(){this.prevented=true;},stopPropagation(){},stopImmediatePropagation(){this.stopped=true;}});
  return {listeners,marker,moves,errors,event,finishes:()=>finishes};
}

test('dragging a request marker saves its new time and suppresses click-to-start', async()=>{
  const f=setup();
  f.listeners.pointerdown(f.event());
  f.listeners.pointermove(f.event(120));
  assert.equal(f.marker.dataset.time,'120');
  await f.listeners.pointerup({...f.event(120),type:'pointerup'});
  assert.deepEqual(f.moves,[['R001-000001',120,100]]);
  assert.equal(f.finishes(),1);
  const click=f.event(120);f.listeners.click(click);assert.equal(click.stopped,true);
});

test('a click or cancelled drag never changes the saved request time',async()=>{
  const f=setup();
  f.listeners.pointerdown(f.event());
  await f.listeners.pointerup({...f.event(102),type:'pointerup'});
  assert.equal(f.moves.length,0);
  const click=f.event();f.listeners.click(click);assert.equal(click.stopped,undefined);
  f.listeners.pointerdown(f.event());f.listeners.pointermove(f.event(150));
  await f.listeners.pointercancel({...f.event(150),type:'pointercancel'});
  assert.equal(f.moves.length,0);assert.equal(f.finishes(),1);
});
