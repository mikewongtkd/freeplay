#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {SimulationService}=require('./service');
(async()=>{
  const configPath=path.resolve(process.env.FREEPLAY_CONFIG||path.join(__dirname,'../config.json'));
  const config=JSON.parse(fs.readFileSync(configPath,'utf8')).fpConf;
  const service=new SimulationService({config,configDir:path.dirname(configPath)});
  await service.ready;
  const status=await service.status(1);
  console.log(JSON.stringify({...status,mediaRoot:service.settings.root},null,2));
  if(status.active&&(status.configurationErrors.length||status.catalog.some(source=>source.errors.length)))process.exitCode=1;
})().catch(error=>{console.error(error.message);process.exitCode=1;});
