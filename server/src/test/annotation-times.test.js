'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.join(__dirname,'../..');

test('annotation time fields use the configured timezone and leave missing AUR blank',async()=>{
  const source=fs.readFileSync(path.join(root,'public/review/assets/js/annotation-times.js'),'utf8');
  const {annotationTimeValue,fillAnnotationTimes}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const epoch=Date.parse('2026-11-30T00:01:02.345Z')/1000;
  assert.equal(annotationTimeValue(epoch,'America/Los_Angeles'),'16:01:02.345');
  assert.equal(annotationTimeValue(epoch,'Asia/Kathmandu'),'05:46:02.345');
  assert.equal(annotationTimeValue(null,'UTC'),'');
  const fields={};const previous=global.document;
  global.document={getElementById:id=>fields[id]??={}};
  try {
    fillAnnotationTimes({id:'R001-123456',matchNumber:'12-final',round:2,rm:epoch,aur:null},'UTC');
    assert.equal(fields.annotationRequestName.value,'R001');assert.equal(fields.annotationMatch.value,'12-final');assert.equal(fields.annotationRound.value,2);
    assert.equal(fields.annotationRequestTime.value,'00:01:02.345');assert.equal(fields.annotationActionTime.value,'');
  } finally {global.document=previous;}
});

test('time-only edits preserve local dates and DST offsets, reject invalid times, and retain unedited microseconds',t=>{
  const php=process.env.FREEPLAY_PHP||'/opt/homebrew/bin/php';
  if(spawnSync(php,['-v']).error){t.skip('PHP unavailable');return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'freeplay-annotation-times-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const config=path.join(dir,'config.json');fs.writeFileSync(config,JSON.stringify({fpConf:{timezone:'America/Los_Angeles'}}));
  const script=`require $argv[1];
    $reference=(float)(new DateTimeImmutable('2026-11-30T00:01:02.345678Z'))->format('U.u');
    $same=ivr_annotation_time('16:01:02.345',$reference);
    $changed=ivr_annotation_time('23:59:01.250',$reference);
    $fold=(float)(new DateTimeImmutable('2026-11-01T09:30:00Z'))->format('U.u');
    $foldEdit=ivr_annotation_time('01:20:00.000',$fold);
    $spring=(float)(new DateTimeImmutable('2026-03-08T09:30:00Z'))->format('U.u');
    $errors=[];foreach(['25:00','12:60','junk',''] as $value){try{ivr_annotation_time($value,$reference);$errors[]=false;}catch(InvalidArgumentException $error){$errors[]=true;}}
    try{ivr_annotation_time('02:30:00',$spring);$errors[]=false;}catch(InvalidArgumentException $error){$errors[]=true;}
    echo json_encode(compact('same','reference','changed','foldEdit','errors'));`;
  const result=spawnSync(php,['-r',script,path.join(root,'public/review/includes/review-times.php')],{encoding:'utf8',env:{...process.env,FREEPLAY_CONFIG:config}});
  assert.equal(result.status,0,result.stderr);const data=JSON.parse(result.stdout);
  assert.equal(data.same,data.reference);
  assert.equal(data.changed,Date.parse('2026-11-30T07:59:01.250Z')/1000);
  assert.equal(data.foldEdit,Date.parse('2026-11-01T09:20:00Z')/1000);
  assert.deepEqual(data.errors,[true,true,true,true,true]);
});
