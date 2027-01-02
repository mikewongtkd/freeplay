/** Display values only: never infer a score change from a snapshot or old count. */
export function annotationDetails(annotation) {
  const data=annotation.data||{};
  const side=[data.side,annotation.contestant,data.initiator,data.winner].find(value=>value==='chung'||value==='hong');
  const contestants=side?[{side,label:side==='chung'?'Chung':'Hong'}]:[];
  let value='';
  if(annotation.type==='points.awarded'){
    const points=data.points??annotation.value;
    if(points!==undefined)value=`${points} ${Number(points)===1?'point':'points'}`;
  }else if(annotation.type==='gamJeom.awarded'){
    // Old manual "value" is ambiguous; show it explicitly, without silently
    // substituting the provisional imported one-gam-jeom default.
    const legacyValue=annotation.value??(annotation.event!==undefined?annotation.legacy?.value:undefined);
    const points=legacyValue??data.delta??data.points;
    if(points!==undefined)value=`${points} ${Number(points)===1?'point':'points'}${legacyValue!==undefined?' (legacy value)':' to opponent'}`;
  }else if(annotation.type==='gamJeom.changed'){
    for(const candidate of ['chung','hong'])if(data[candidate]!==undefined)contestants.push({side:candidate,label:`${candidate==='chung'?'Chung':'Hong'}: ${data[candidate]}`});
    value='gam-jeoms';
  }
  return {contestants,value};
}
