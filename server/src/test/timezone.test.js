'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createClock}=require('../timezone');
const {FragmentedMp4Recorder,extractConfig}=require('../recorder');

test('configured timezone timestamps preserve instants across DST and UTC midnight',()=>{
  const clock=createClock('America/Los_Angeles');
  const examples=[
    ['2026-11-29T00:30:00.123Z','2026-11-28T16:30:00.123-08:00'],
    ['2026-07-01T12:00:00.000Z','2026-07-01T05:00:00.000-07:00'],
    ['2026-03-08T09:30:00.000Z','2026-03-08T01:30:00.000-08:00'],
    ['2026-03-08T10:30:00.000Z','2026-03-08T03:30:00.000-07:00'],
    ['2026-11-01T08:30:00.000Z','2026-11-01T01:30:00.000-07:00'],
    ['2026-11-01T09:30:00.000Z','2026-11-01T01:30:00.000-08:00'],
  ];
  for(const [utc,expected] of examples){const result=clock.format(utc);assert.equal(result,expected);assert.equal(Date.parse(result),Date.parse(utc));}
  assert.equal(createClock('Asia/Kathmandu').format('2026-11-29T00:00:00Z'),'2026-11-29T05:45:00.000+05:45');
  assert.equal(createClock('UTC').format('2026-11-29T00:00:00Z'),'2026-11-29T00:00:00.000+00:00');
  assert.throws(()=>createClock('Invalid/Zone'),/Invalid fpConf.timezone/);
  assert.throws(()=>createClock(''),/valid IANA timezone/);
});

test('recorder uses local date/time paths and safely separates repeated DST filenames',t=>{
  const videoDir=fs.mkdtempSync(path.join(os.tmpdir(),'freeplay-timezone-'));t.after(()=>fs.rmSync(videoDir,{recursive:true,force:true}));
  const config=extractConfig(Buffer.from([0,0,0,1,0x67,0x42,0,0x1f,0xaa,0,0,0,1,0x68,0xce,0x06,0xe2]));
  const files=[];
  const recorder=new FragmentedMp4Recorder({videoDir,timezone:'America/Los_Angeles',hello:{ring:1,camera:1,width:1280,height:720},codecConfig:config,
    onOpen:file=>{files.push(file);return files.length;},onClose:()=>{}});
  for(const instant of ['2026-11-29T00:30:00Z','2026-11-01T08:30:00Z','2026-11-01T09:30:00Z']){
    recorder.open({startServerEpochUs:BigInt(Date.parse(instant))*1000n});recorder.close();
  }
  assert.equal(path.relative(videoDir,files[0]),'2026-11-28/ring01/cam1/16-30-00.mp4');
  assert.equal(path.relative(videoDir,files[1]),'2026-11-01/ring01/cam1/01-30-00.mp4');
  assert.equal(path.relative(videoDir,files[2]),'2026-11-01/ring01/cam1/01-30-00-1.mp4');
  assert.ok(files.every(file=>fs.statSync(file).size>0));
});
