'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {AdapterRegistry,Adapter}=require('../adapter/base');
const {ForDaedoGen3Fop}=require('../adapter/fordaedo-gen3-fop');
const {validateBindings}=require('../model');
const read=name=>fs.readFileSync(path.join(__dirname,'fixtures',name),'utf8').trim().split('\n').map(line=>JSON.parse(line));
const mch=(number='101',id='abc')=>`mch;${number};Final;W -52kg;1;#0000FF;#FFFFFF;#FF0000;#FFFFFF;${id};Juniors;3;1:30;cntDown;17;5;`;
test('registry selects WT-family adapter from any valid initial key and rejects unknown/ambiguous formats',()=>{
  const registry=new AdapterRegistry([ForDaedoGen3Fop]);
  for(const payload of ['pre;','clk;0:02;','hl2;31;','UDP Port 6000 connected;'])assert.ok(registry.identify(payload) instanceof ForDaedoGen3Fop);
  assert.throws(()=>registry.identify('nonsense;'),/No adapter/);
  class Similar extends Adapter {static identify(){return 50;}}
  assert.throws(()=>new AdapterRegistry([ForDaedoGen3Fop,Similar]).identify('pre;'),/Ambiguous/);
});
for(const [name,count,winner] of [['log01.ndjson',480,'hong'],['log02.ndjson',536,'chung']])test(`replay ${name}: every capture record parses, including byte counts and result`,()=>{
  const adapter=new ForDaedoGen3Fop(), records=read(name),events=[];
  assert.equal(records.length,count);
  for(const record of records){assert.equal(record.data.bytes,Buffer.byteLength(record.data.payload));events.push(...adapter.parse(record.data.payload));}
  assert.equal(events.filter(e=>e.type==='match.result'&&e.data.winnerSide).at(-1).data.winnerSide,winner);
  assert.equal(events.filter(e=>e.type==='round.statistics').length,3);
  assert.equal(events.filter(e=>e.type==='round.resultConfirmed').length,3);
  if(name==='log02.ndjson'){
    assert.ok(events.some(e=>e.type==='score.adjusted'&&e.data.delta===-2&&e.data.side==='hong'));
    assert.ok(events.some(e=>e.type==='score.adjusted'&&e.data.delta===3));
    assert.deepEqual([...new Set(events.filter(e=>e.type==='hit.observed'&&e.data.side==='hong').map(e=>e.data.hitLevel))],[31]);
    const results=events.filter(e=>e.type==='match.result'&&e.data.resultText);
    assert.deepEqual(results.map(e=>e.data.resultText),['2-0 PTF','2-1 PTF']);
    assert.notEqual(results[0].context.matchEpisodeId,results[1].context.matchEpisodeId);
    assert.equal(events.filter(e=>e.type==='break.stopped').length,2);
    assert.equal(events.filter(e=>e.type==='round.started').length,3);
    const statistics=events.filter(e=>e.type==='round.statistics')[1].data;
    assert.equal(statistics.hong.technicalHeadKicks,1);
    assert.equal(events.filter(e=>e.type==='round.ended').at(-1).data.lastObservedRemainingSeconds,18);
  }
});
test('grouped payload consumes name/NOC arguments without guessing three-letter keys',()=>{
  const a=new ForDaedoGen3Fop();const events=a.parse(`pre;at1;clk;Name;USA;at2;Other;Full Name;CAN;${mch()}rdy;`);
  assert.equal(events[1].data.athletes.chung.shortName,'clk'); assert.equal(events.at(-1).type,'match.ready');
});
test('bad groups and ranges are atomic and do not corrupt source context',()=>{
  const a=new ForDaedoGen3Fop();a.parse(`pre;${mch()}`);const before=structuredClone({...a});
  for(const text of ['pre;hl1;101;','pt2;-2;','clk;0:60;','sc1;1;','rst;1;st1;0;','ch1;2;','nonsense;','pre;missing']){
    assert.throws(()=>a.parse(text)); assert.deepEqual({...a},before);
  }
});
test('start/resume, duplicate round, count-up and golden point remain distinct',()=>{
  const a=new ForDaedoGen3Fop();a.parse(`pre;${mch()}rnd;1;`);
  assert.equal(a.parse('clk;1:30;start;')[0].type,'round.started');
  a.parse('rnd;1;clk;1:28;stop;');assert.equal(a.parse('clk;1:28;start;')[0].type,'round.resumed');
  const up=new ForDaedoGen3Fop();up.parse(`pre;${mch().replace('cntDown','cntUp')}rnd;4;`);
  assert.equal(up.parse('clk;0:01;start;')[0].data.remainingSeconds,null);
});
test('WT injury and IVR optional statuses do not confuse zero acceptance and closure',()=>{
  const a=new ForDaedoGen3Fop();const events=a.parse('ch0;ch0;0;pt1;3;ch0;-1;ij2;0:55;stop;');
  assert.deepEqual(events.map(x=>x.type),['ivr.requested','ivr.accepted','points.awarded','ivr.finished','injury.stopped']);
  assert.equal(events[1].data.outcome,'accepted');assert.equal(events[2].data.actionStatus,'review_associated');assert.equal(events[4].data.side,'hong');
  assert.equal(new ForDaedoGen3Fop().parse('ch1;-1;')[0].data.outcome,null);
});
test('source registration validates conflicts and explicit historical versions',()=>{
  const b={sourceId:'one',address:'127.0.0.1',mappingVersion:'1',ring:1};
  assert.throws(()=>validateBindings([b,{...b,sourceId:'two',ring:2}]),/Conflicting/);
  validateBindings([{...b,current:false},{...b,mappingVersion:'2'}]);
});
module.exports={mch};

test('matrix/current snapshots produce one bonus and preserve exact 3-point head bonus',()=>{
  const a=new ForDaedoGen3Fop();a.parse(`pre;${mch()}sc1;0;sc2;0;rnd;1;clk;1:30;start;`);
  const events=a.parse('pt2;3;s11;0;s21;3;s12;0;s22;0;s13;0;s23;0;sc1;0;sc2;3;s11;0;s21;6;s12;0;s22;0;s13;0;s23;0;sc1;0;sc2;6;');
  const changes=events.filter(x=>x.type==='score.adjusted');assert.equal(changes.length,1);assert.equal(changes[0].data.delta,3);
});
test('explicit rest end does not create duplicate end at round start',()=>{
  const a=new ForDaedoGen3Fop();a.parse(`pre;${mch()}rnd;1;clk;1:30;start;`);
  const events=a.parse('clk;0:00;stopEnd;brk;0:30;start;brk;0:00;stopEnd;rnd;2;clk;1:30;start;');
  assert.equal(events.filter(e=>e.type==='break.ended').length,1);
});
test('external reviews from different initiators remain separate',()=>{
  const a=new ForDaedoGen3Fop();const events=a.parse('ch1;ch2;ch1;0;ch2;1;ch1;-1;ch2;-1;');
  assert.notEqual(events[0].data.externalReviewId,events[1].data.externalReviewId);
  assert.equal(events[4].data.outcome,'accepted');assert.equal(events[5].data.outcome,'rejected');
});
