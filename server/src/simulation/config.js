'use strict';
const path=require('node:path');
function simulationConfig(config={},configDir=path.resolve(__dirname,'..')) {
  const simulate=config.simulate;
  const active=simulate!==undefined && simulate!==null && (typeof simulate!=='object'||Array.isArray(simulate)||simulate.cameras!==undefined&&simulate.cameras!==null);
  const dataDir=path.resolve(config.dataDir||'/data');
  const errors=[];let sources=[];
  let root=path.join(dataDir,'simulated');
  if(active&&config.simulatedMediaRoot!==undefined){
    if(typeof config.simulatedMediaRoot!=='string'||!config.simulatedMediaRoot.trim())errors.push({key:'fpConf.simulatedMediaRoot',value:config.simulatedMediaRoot,index:null,message:'Expected a nonempty filesystem path.'});
    else root=path.resolve(configDir,config.simulatedMediaRoot);
  }
  const issue=(key,value,message,index=null)=>errors.push({key,value,index,message});
  if(!active)return {mode:'live-cameras',active:false,root,sources,errors};
  if(typeof simulate!=='object'||Array.isArray(simulate))issue('fpConf.simulate',simulate,'Expected an object or null.');
  else {
    const value=simulate.cameras;
    if(typeof value==='string')sources=[value];
    else if(Array.isArray(value)&&value.length&&value.length<=256)sources=value;
    else issue('fpConf.simulate.cameras',value,'Expected a nonempty directory name or nonempty array of up to 256 directory names.');
    sources.forEach((name,index)=>{
      if(typeof name!=='string'||!name.trim()||name!==name.trim()||name==='.'||name==='..'||/[\\/\x00-\x1f\x7f]/.test(name)||path.isAbsolute(name))issue('fpConf.simulate.cameras',name,'Each entry must name one immediate child directory; absolute paths and traversal are forbidden.',index);
    });
  }
  return {mode:'simulated-cameras',active:true,root,sources,errors};
}
function sourceForRing(settings,ring) {
  if(!Number.isSafeInteger(ring)||ring<1)throw new Error('Ring must be a positive one-based integer.');
  return settings.sources.length?settings.sources[(ring-1)%settings.sources.length]:null;
}
module.exports={simulationConfig,sourceForRing};
