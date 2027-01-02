'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
const run=promisify(execFile);
const MEDIA=/\.(mp4|m4v|mov|mkv|ts|m2ts|webm|h264|264)$/i;
const inside=(root,file)=>file.startsWith(root+path.sep);
/** Read-only discovery. Paths remain unassigned until the actual curated layout is verified. */
class SimulationCatalog {
  constructor({root,probe='ffprobe',probeTimeoutMs=5000,maxEntries=10000,maxFiles=2048,maxDepth=8,maxMatches=256,cacheMs=60000,probeImpl=null}={}) {
    Object.assign(this,{root:path.resolve(root),probe,probeTimeoutMs,maxEntries,maxFiles,maxDepth,maxMatches,cacheMs});
    this.probeImpl=probeImpl;this.cache=new Map();this.tail=Promise.resolve();
  }
  inspect(name) {
    // A single bounded discovery/probe worker also coalesces duplicate requests.
    const result=this.tail.then(()=>this.inspectNow(name));this.tail=result.catch(()=>{});return result;
  }
  async discover() {
    const result=[];const directory=await fs.opendir(this.root);
    for await(const entry of directory){if(result.length>=this.maxMatches)throw new Error('Simulated match directory limit exceeded.');if(entry.isDirectory())result.push(entry.name);}
    return result.sort();
  }
  async inspectNow(name) {
    if(typeof name!=='string'||!name.trim()||name==='.'||name==='..'||/[\\/\x00-\x1f\x7f]/.test(name)||path.isAbsolute(name))throw new Error('Invalid immediate match directory name.');
    if(this.cache.has(name)&&this.cache.get(name).expires>Date.now())return this.cache.get(name).value;
    const result={source:name,files:[],errors:[],layoutVerified:false,playbackReady:false};
    try {
      const root=await fs.realpath(this.root),directory=await fs.realpath(path.join(root,name));
      if(!inside(root,directory))throw new Error('Match directory escapes the simulated media root.');
      if(!(await fs.stat(directory)).isDirectory())throw new Error('Match source is not a directory.');
      const files=[];let entries=0;const deadline=Date.now()+30000;
      const walk=async(folder,depth)=>{
        if(depth>this.maxDepth)throw new Error('Media directory depth limit exceeded.');
        const reader=await fs.opendir(folder);
        for await(const entry of reader) {
          if(++entries>this.maxEntries)throw new Error('Media directory entry limit exceeded.');
          const file=path.join(folder,entry.name);
          if(entry.isSymbolicLink())throw new Error(`Symbolic links inside curated footage are not supported: ${path.relative(directory,file)}`);
          if(entry.isDirectory())await walk(file,depth+1);
          else if(entry.isFile()&&MEDIA.test(entry.name)){
            if(files.length>=this.maxFiles)throw new Error('Media file limit exceeded.');
            const real=await fs.realpath(file);if(!inside(root,real))throw new Error('Media path escapes the simulated media root.');
            files.push(real);
          }
        }
      };
      await walk(directory,0);files.sort();
      if(!files.length)throw new Error('No supported video files were found.');
      for(const file of files){
        if(Date.now()>deadline){result.errors.push({message:'Catalog inspection exceeded its 30-second budget; remaining files were not probed.'});break;}
        const relative=path.relative(directory,file);
        try {
          const metadata=this.probeImpl?await this.probeImpl(file):JSON.parse((await run(this.probe,['-v','error','-protocol_whitelist','file,pipe','-select_streams','v:0','-show_entries','stream=codec_name,width,height,avg_frame_rate,duration,start_time:format=format_name,duration,start_time','-of','json',file],{timeout:this.probeTimeoutMs,maxBuffer:65536,windowsHide:true})).stdout);
          const video=metadata.streams?.[0],duration=Number(video?.duration??metadata.format?.duration);
          if(!video?.codec_name||!(video.width>0&&video.height>0)||!Number.isFinite(duration)||duration<=0)throw new Error('Missing valid video metadata or duration.');
          result.files.push({path:relative,duration,codec:video.codec_name,width:video.width,height:video.height,frameRate:video.avg_frame_rate,container:metadata.format?.format_name,startTime:Number(video.start_time??metadata.format?.start_time??0),metadataValidated:true,decodabilityVerified:false});
        }catch(error){result.errors.push({path:relative,message:error.code==='ENOENT'?'ffprobe is unavailable; install it or configure fpConf.simulatedFfprobe.':error.killed?'Metadata probe timed out.':'Video metadata could not be read: '+error.message.slice(0,300)});}
      }
      result.errors.push({message:'Round/camera/segment mapping is pending inspection of the actual curated filename and directory convention. Metadata probing alone does not verify decodability, gaps, overlaps, or replay compatibility.'});
    }catch(error){result.errors.push({message:`Cannot inspect source ${JSON.stringify(name)}: ${error.message}`});}
    this.cache.delete(name);while(this.cache.size>=this.maxMatches)this.cache.delete(this.cache.keys().next().value);
    this.cache.set(name,{expires:Date.now()+this.cacheMs,value:result});return result;
  }
}
module.exports={SimulationCatalog};
