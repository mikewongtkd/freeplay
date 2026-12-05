'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../public/review/assets/js/request-reasons.js'),'utf8');
const url='data:text/javascript;base64,'+Buffer.from(source).toString('base64');

test('issue selectors restore both values, put None first in both selectors, and use reason options',async()=>{
  const {fillAnnotationIssues,annotationIssues,reasonOptions}=await import(url);
  const fields={};const previous=global.document;
  global.document={createElement:()=>({}),getElementById:id=>fields[id]??={value:'',disabled:false,required:false,tagName:id.endsWith('Reason')?'SELECT':'INPUT',classList:{toggle(){}},replaceChildren(...options){this.options=options;}}};
  try {
    const review={origin:'coach',issueType:'standard',reason:'Reason pending',issues:['Technical points','Head Kick (no head PSS)']};
    fillAnnotationIssues(review);
    assert.equal(fields.annotationIssue1Reason.value,review.issues[0]);assert.equal(fields.annotationIssue2Reason.value,review.issues[1]);
    assert.deepEqual(fields.annotationIssue1Reason.options.map(option=>option.value),['None',...reasonOptions('coach','standard').filter(value=>value!=='Reason pending')]);
    assert.equal(fields.annotationIssue2Reason.options[0].value,'None');
    review.issues=['Reason pending','Reason pending'];fillAnnotationIssues(review);
    for(const number of [1,2]) {assert.equal(fields[`annotationIssue${number}Reason`].value,'None');assert.equal(fields[`annotationIssue${number}Reason`].options.some(option=>option.value==='Reason pending'),false);}
    assert.ok(reasonOptions('coach','standard').includes('Reason pending'));assert.ok(reasonOptions('coach','technical').includes('Reason pending'));
    assert.throws(()=>annotationIssues(review,{issue1:'Reason pending',issue2:'None'}));
    review.issues=['Technical points'];fillAnnotationIssues(review);assert.equal(fields.annotationIssue2Reason.value,'None');
    assert.deepEqual(annotationIssues(review,{issue1:'Technical points',issue2:'None'}),['Technical points']);
    review.issues=[];fillAnnotationIssues(review);assert.equal(fields.annotationIssue1Reason.value,'None');assert.equal(fields.annotationIssue2Reason.value,'None');assert.deepEqual(annotationIssues(review,{issue1:'None',issue2:'None'}),[]);assert.deepEqual(annotationIssues(review,{issue1:'None',issue2:'Technical points'}),['Technical points']);
    review.issues=['Other: Obstructed camera','Gam-jeom for the opponent: Falling down'];fillAnnotationIssues(review);
    assert.equal(fields.annotationIssue1Reason.value,'Other');assert.equal(fields.annotationIssue1ReasonOther.value,'Obstructed camera');assert.equal(fields.annotationIssue1ReasonOther.required,true);
    assert.equal(fields.annotationIssue2GamJeomReason.value,'Falling down');assert.equal(fields.annotationIssue2GamJeomReason.required,true);
    assert.deepEqual(annotationIssues(review,{issue1:'Other',issue1Other:'Obstructed camera',issue2:'Gam-jeom for the opponent',issue2GamJeom:'Falling down'}),review.issues);
    review.issues=['Historical issue'];fillAnnotationIssues(review);assert.equal(fields.annotationIssue1Reason.value,'Historical issue');assert.deepEqual(annotationIssues(review,{issue1:'Historical issue',issue2:'None'}),['Historical issue']);
    review.issues=['Gam-jeom for the opponent: Historical detail'];fillAnnotationIssues(review);assert.equal(fields.annotationIssue1Reason.value,review.issues[0]);assert.deepEqual(annotationIssues(review,{issue1:review.issues[0],issue2:'None'}),review.issues);
    for(const origin of ['coach','referee']) {
      const technical={origin,issueType:'technical',issues:['PSS test']};fillAnnotationIssues(technical);
      assert.deepEqual(fields.annotationIssue1Reason.options.map(option=>option.value),['None',...reasonOptions(origin,'technical').filter(value=>value!=='Reason pending')]);
      assert.equal(fields.annotationIssue2Reason.value,'None');assert.equal(fields.annotationIssue1Reason.options.some(option=>option.value==='Other'),false);
    }
    fillAnnotationIssues({origin:'referee',issueType:'standard',issues:['Head kick after count']});assert.deepEqual(fields.annotationIssue1Reason.options.map(option=>option.value),['None',...reasonOptions('referee','standard').filter(value=>value!=='Reason pending')]);
  } finally {global.document=previous;}
});
