'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),helper=path.join(root,'public/pssel/settings.php'),page=path.join(root,'public/pssel/index.php');
const php=process.env.FREEPLAY_PHP||(fs.existsSync('/opt/homebrew/bin/php')?'/opt/homebrew/bin/php':'php');
function fixture(t,document=null){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pssel-settings-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const config=path.join(dir,'config.json');if(document!==null)fs.writeFileSync(config,JSON.stringify(document),{mode:0o640});return {dir,config};}
function run(code,args=[],f){const result=spawnSync(php,['-d',`session.save_path=${f.dir}`,'-r',code,...args],{encoding:'utf8',env:{...process.env,FREEPLAY_CONFIG:f.config}});assert.equal(result.status,0,result.stderr||result.stdout);return result;}
function load(f){return JSON.parse(run('require $argv[1]; echo json_encode(pssel_load_settings(),JSON_THROW_ON_ERROR);',[helper],f).stdout);}
function post(model){return {settings:Object.fromEntries(Object.entries(model.settings).filter(([key])=>!['stream','bindings','token'].includes(key)).map(([key,value])=>[key,typeof value==='boolean'?(value?'1':'0'):String(value)])),stream:Object.fromEntries(Object.entries(model.settings.stream).map(([key,value])=>[key,String(value)])),bindings:model.settings.bindings.map(b=>({...b,current:b.current===false?'0':'1'}))};}
function validate(f,body){return JSON.parse(run('require $argv[1]; try{$loaded=pssel_load_settings();$settings=pssel_validate_settings(json_decode($argv[2],true),$loaded["settings"],pssel_adapter_choices());echo json_encode(["ok"=>true,"settings"=>$settings]);}catch(Throwable $e){echo json_encode(["ok"=>false,"error"=>$e->getMessage()]);}',[helper,JSON.stringify(body)],f).stdout);}
function request(f,{session='',method='GET',body={}}={}){
 const wrapper=`if($argv[3]!=="")session_id($argv[3]);$_SERVER['REQUEST_METHOD']=$argv[2];$_SERVER['HTTP_HOST']='localhost';$_POST=json_decode($argv[4],true);register_shutdown_function(function(){fwrite(STDERR,"\\nRESULT:".json_encode(['session'=>session_id(),'status'=>http_response_code()?:200]));});require $argv[1];`;
 const result=run(wrapper,[page,method,session,JSON.stringify(body)],f);return {html:result.stdout,...JSON.parse(result.stderr.match(/RESULT:(\{[^\n]+\})/)[1])};
}
function field(html,name){const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');const match=html.match(new RegExp(`<input[^>]*name="${escaped}"[^>]*value="([^"]*)"`));assert.ok(match,`Missing form field ${name}`);return match[1].replaceAll('&amp;','&').replaceAll('&quot;','"');}

test('missing configuration falls back to config-default without writing on GET',t=>{
 const f=fixture(t),model=load(f);assert.equal(model.revision,'missing');assert.equal(model.settings.port,6000);assert.equal(model.settings.adapter,'daedo-gen3-fop');assert.equal(model.settings.stream.retention,4096);
 const first=request(f);assert.match(first.html,/PSSEL settings/);assert.match(first.html,/cryptographically random bytes/);assert.equal(field(first.html,'settings[token]'),'');assert.match(first.html,/Generate token/);assert.match(first.html,/<button id="showPsselToken"[^>]*hidden/);assert.equal(fs.existsSync(f.config),false);
 const again=request(f,{session:first.session});assert.equal(field(again.html,'settings[token]'),field(first.html,'settings[token]'),'opening the page does not stage an implicit replacement');
});
test('save creates config, stores generated token and typed settings, and redirects',t=>{
 const f=fixture(t),model=load(f),get=request(f),body={...post(model),action:'save',csrf:field(get.html,'csrf'),revision:field(get.html,'revision')};body.settings.token=field(get.html,'settings[token]');body.settings.enabled='1';
 const saved=request(f,{session:get.session,method:'POST',body});assert.equal(saved.status,303);
 const conf=JSON.parse(fs.readFileSync(f.config,'utf8'));assert.equal(conf.fpConf.pssel.enabled,true);assert.equal(conf.fpConf.pssel.port,6000);assert.match(conf.fpConf.pssel.token,/^[a-f0-9]{64}$/);assert.equal(body.settings.token,'');assert.equal(conf.fpConf.port,9000);
 const redirected=request(f,{session:get.session});assert.match(redirected.html,/settings saved/);assert.equal(field(redirected.html,'settings[token]'),'');assert.ok(!redirected.html.includes(conf.fpConf.pssel.token),'existing secret is fetched only on demand');assert.match(redirected.html,/<input id="pssel-token"[^>]*value="\*{32}"[^>]*readonly/);
});
test('existing values override defaults, blank token retains secret, and unrelated JSON shapes survive',t=>{
 const original={extra:{empty:{}},fpConf:{port:9999,adminPass:'',feature:{empty:{}},pssel:{port:6001,healthPort:6002,token:'existing-private-token',extension:{nested:{}},stream:{custom:{}}}}};const f=fixture(t,original),model=load(f);
 assert.equal(model.settings.port,6001);assert.equal(model.settings.tcp,true);const get=request(f);assert.ok(!get.html.includes(original.fpConf.pssel.token));
 const body={...post(model),action:'save',csrf:field(get.html,'csrf'),revision:model.revision};body.settings.token='';body.settings.udp='0';
 assert.equal(request(f,{session:get.session,method:'POST',body}).status,303);
 const saved=JSON.parse(fs.readFileSync(f.config,'utf8'));assert.deepEqual(saved.extra,original.extra);assert.deepEqual(saved.fpConf.feature,original.fpConf.feature);assert.deepEqual(saved.fpConf.pssel.extension,original.fpConf.pssel.extension);assert.deepEqual(saved.fpConf.pssel.stream.custom,{});assert.equal(saved.fpConf.port,9999);assert.equal(saved.fpConf.pssel.token,original.fpConf.pssel.token);assert.equal(saved.fpConf.pssel.udp,false);
});
test('controlled values, numeric ranges, URLs, tokens and transport toggles are validated',t=>{
 const f=fixture(t),baseline=post(load(f));
 for(const patch of [{healthPort:'6000'},{adapter:'../../outside'},{inputProfile:'udp_datagram'},{port:'70000'},{maxPending:'1.5'},{host:'not-an-ip'},{ingestionUrl:'file:///tmp/settings'},{ingestionUrl:'http://localhost:9000/wrong'},{publicReviewOrigin:'https://example.test/path'},{token:'short'},{tcp:'0',udp:'0'}]){
  const body=structuredClone(baseline);Object.assign(body.settings,patch);assert.equal(validate(f,body).ok,false,JSON.stringify(patch));
 }
 const valid=structuredClone(baseline);Object.assign(valid.settings,{adapter:'',host:'::',inputProfile:'wrapper_ndjson',ingestionUrl:'http://ingestion:9000/api/ivr/v1/pssel/events',publicReviewOrigin:'https://example.test:3137'});
 const checked=validate(f,valid);assert.equal(checked.ok,true);assert.match(checked.settings.token,/^[a-f0-9]{64}$/);assert.equal(checked.settings.adapter,'');
});
test('binding validation preserves history and rejects duplicate current rings/IPs and versions',t=>{
 const f=fixture(t),baseline=post(load(f)),one={sourceId:'ring-one',address:'127.0.0.1',ring:'1',mappingVersion:'1',current:'1'};
 for(const rows of [[one,{...one,sourceId:'other',address:'127.0.0.2'}],[one,{...one,sourceId:'other',ring:'2',address:'::ffff:127.0.0.1'}],[one,{...one,current:'0'}],[{...one,address:'bad'}],[{...one,mappingVersion:'0'}]])assert.equal(validate(f,{...baseline,bindings:rows}).ok,false);
 const result=validate(f,{...baseline,bindings:[{...one,current:'0'},{...one,mappingVersion:'2'}]});assert.equal(result.ok,true);assert.equal(result.settings.bindings[0].current,false);assert.equal(result.settings.bindings[1].current,true);
});
test('adapter select discovers installed filenames without base or extensions',t=>{
 const f=fixture(t);const dir=path.join(f.dir,'adapters');fs.mkdirSync(dir);for(const name of ['base.js','one.js','two.cjs','.hidden.js'])fs.writeFileSync(path.join(dir,name),'');fs.mkdirSync(path.join(dir,'subdir'));
 const result=JSON.parse(run('require $argv[1];echo json_encode(pssel_adapter_choices($argv[2]));',[helper,dir],f).stdout);assert.deepEqual(result,['one','two']);
 const get=request(f);assert.match(get.html,/<select[^>]*name="settings\[adapter\]"/);assert.match(get.html,/<select[^>]*name="settings\[inputProfile\]"/);assert.match(get.html,/role="switch"[^>]*type="checkbox"/);
});
test('CSRF and stale form revision reject writes without replacing configuration',t=>{
 const f=fixture(t,{fpConf:{adminPass:'',pssel:{token:'keep-this-existing-token'}}}),model=load(f),get=request(f),before=fs.readFileSync(f.config,'utf8');
 const body={...post(model),action:'save',csrf:'wrong',revision:model.revision};assert.equal(request(f,{session:get.session,method:'POST',body}).status,403);assert.equal(fs.readFileSync(f.config,'utf8'),before);
 body.csrf=field(get.html,'csrf');fs.writeFileSync(f.config,JSON.stringify({fpConf:{adminPass:'',port:9998,pssel:{token:'keep-this-existing-token'}}}));const changed=fs.readFileSync(f.config,'utf8');
 const stale=request(f,{session:get.session,method:'POST',body});assert.match(stale.html,/Configuration changed/);assert.equal(field(stale.html,'revision'),model.revision);assert.equal(fs.readFileSync(f.config,'utf8'),changed);
});
test('administrator password gates token generation and settings writes',t=>{
 const f=fixture(t);const hash=run('echo password_hash("correct-password",PASSWORD_DEFAULT);',[],f).stdout;fs.writeFileSync(f.config,JSON.stringify({fpConf:{adminPass:hash,pssel:{}}}));
 const locked=request(f);assert.match(locked.html,/Administrator login/);assert.doesNotMatch(locked.html,/name="settings\[token\]"/);
 const denied=request(f,{session:locked.session,method:'POST',body:{action:'login',csrf:field(locked.html,'csrf'),password:'wrong'}});assert.equal(denied.status,401);
 const login=request(f,{session:locked.session,method:'POST',body:{action:'login',csrf:field(locked.html,'csrf'),password:'correct-password'}});assert.equal(login.status,303);
 const unlocked=request(f,{session:login.session});assert.match(unlocked.html,/name="settings\[token\]"/);assert.doesNotMatch(unlocked.html,/No administrator password is configured/);
});
test('malformed config fails closed instead of overwriting it with defaults',t=>{
 const f=fixture(t);fs.writeFileSync(f.config,'{invalid');const get=request(f);assert.match(get.html,/invalid JSON/);assert.doesNotMatch(get.html,/id="psselSettingsForm"/);assert.equal(fs.readFileSync(f.config,'utf8'),'{invalid');
});

test('public review origin is normalized to the browser form required by stream tickets',t=>{
 const f=fixture(t),baseline=post(load(f));
 for(const origin of ['https://FREEPLAY.example:443','http://[0:0:0:0:0:0:0:1]:80','http://[::ffff:192.0.2.1]:3137']){
  const body=structuredClone(baseline);body.settings.publicReviewOrigin=origin;const result=validate(f,body);assert.equal(result.ok,true);assert.equal(result.settings.publicReviewOrigin,new URL(origin).origin);
 }
});

test('validation errors keep historical binding toggles off when the browser omits unchecked values',t=>{
 const f=fixture(t,{fpConf:{pssel:{bindings:[{sourceId:'old',address:'127.0.0.1',ring:1,mappingVersion:'1',current:false}]}}}),model=load(f),get=request(f);
 const body={...post(model),action:'save',csrf:field(get.html,'csrf'),revision:model.revision};delete body.bindings[0].current;body.settings.port='70000';
 const invalid=request(f,{session:get.session,method:'POST',body});const input=invalid.html.match(/<input[^>]*name="bindings\[0\]\[current\]"[^>]*>/)[0];assert.doesNotMatch(input,/checked/);
});

test('flat installed/Docker layout finds adapters beside the active config',t=>{
 const f=fixture(t,{fpConf:{root:'..',pssel:{}}});const adapters=path.join(f.dir,'pssel/adapter');fs.mkdirSync(adapters,{recursive:true});fs.writeFileSync(path.join(adapters,'base.js'),'');fs.writeFileSync(path.join(adapters,'installed-fop.js'),'');
 const choices=JSON.parse(run('require $argv[1];echo json_encode(pssel_adapter_choices(null,pssel_load_settings()));',[helper],f).stdout);assert.deepEqual(choices,['installed-fop']);
 const get=request(f);assert.match(get.html,/installed-fop/);assert.doesNotMatch(get.html,/adapter directory is unavailable/);
});
test('configured roots support both flat installs and repository-style adapter directories',t=>{
 for(const layout of ['pssel/adapter','src/pssel/adapter']) {
  const f=fixture(t,{fpConf:{root:'runtime',pssel:{}}}),adapters=path.join(f.dir,'runtime',layout);fs.mkdirSync(adapters,{recursive:true});fs.writeFileSync(path.join(adapters,'root-fop.js'),'');
  const choices=JSON.parse(run('require $argv[1];echo json_encode(pssel_adapter_choices(null,pssel_load_settings()));',[helper],f).stdout);assert.deepEqual(choices,['root-fop']);
 }
});
test('a separately mounted web directory resolves defaults and adapters through FREEPLAY_CONFIG',t=>{
 const f=fixture(t,{fpConf:{root:'..',pssel:{}}}),web=path.join(f.dir,'web/pssel');fs.mkdirSync(web,{recursive:true});const mountedHelper=path.join(web,'settings.php');fs.copyFileSync(helper,mountedHelper);
 fs.copyFileSync(path.join(root,'src/config-default.json'),path.join(f.dir,'config-default.json'));
 const adapters=path.join(f.dir,'pssel/adapter');fs.mkdirSync(adapters,{recursive:true});fs.writeFileSync(path.join(adapters,'docker-fop.js'),'');
 const result=JSON.parse(run('require $argv[1];$loaded=pssel_load_settings();echo json_encode(["choices"=>pssel_adapter_choices(null,$loaded),"port"=>$loaded["settings"]["port"]]);',[mountedHelper],f).stdout);assert.deepEqual(result.choices,['docker-fop']);assert.equal(result.port,6000);
});
test('unavailable explicit adapter directories report the checked location and read permissions',t=>{
 const f=fixture(t),missing=path.join(f.dir,'missing');const error=run('require $argv[1];try{pssel_adapter_choices($argv[2]);}catch(Throwable $e){echo $e->getMessage();}',[helper,missing],f).stdout;
 assert.ok(error.includes(missing));assert.match(error,/PHP can read/);
});

test('token generation and reveal require CSRF, preserve the saved value until Save, and never persist the mask',t=>{
 const original='old-private-token-value-'.repeat(2),f=fixture(t,{fpConf:{pssel:{token:original}}}),model=load(f),get=request(f),csrf=field(get.html,'csrf');
 assert.ok(!get.html.includes(original));assert.match(get.html,/<input id="pssel-token"[^>]*value="\*{32}"[^>]*readonly/);
 const read=request(f,{session:get.session,method:'POST',body:{action:'read-token',csrf,revision:model.revision}});assert.equal(JSON.parse(read.html).token,original);
 const denied=request(f,{session:get.session,method:'POST',body:{action:'generate-token',csrf:'wrong',revision:model.revision}});assert.equal(denied.status,403);assert.equal(JSON.parse(denied.html).ok,false);
 const generated=request(f,{session:get.session,method:'POST',body:{action:'generate-token',csrf,revision:model.revision}}),token=JSON.parse(generated.html).token;
 assert.match(token,/^[a-f0-9]{64}$/);assert.notEqual(token,original);assert.equal(JSON.parse(fs.readFileSync(f.config,'utf8')).fpConf.pssel.token,original);
 const body={...post(model),action:'save',csrf,revision:model.revision};body.settings.token=token;assert.equal(request(f,{session:get.session,method:'POST',body}).status,303);
 assert.equal(JSON.parse(fs.readFileSync(f.config,'utf8')).fpConf.pssel.token,token);assert.notEqual(token,'*'.repeat(32));
});
test('Generate works for an unset token without creating config or staging an implicit replacement on GET',t=>{
 const f=fixture(t),model=load(f),get=request(f);assert.match(get.html,/<button id="showPsselToken"[^>]*hidden/);assert.match(get.html,/<span>Generate token<\/span>/);
 const body={action:'generate-token',csrf:field(get.html,'csrf'),revision:model.revision};
 const first=JSON.parse(request(f,{session:get.session,method:'POST',body}).html).token,second=JSON.parse(request(f,{session:get.session,method:'POST',body}).html).token;
 assert.match(first,/^[a-f0-9]{64}$/);assert.match(second,/^[a-f0-9]{64}$/);assert.notEqual(first,second);assert.equal(fs.existsSync(f.config),false);
});
test('protected token endpoints deny unauthenticated access and stale config revisions',t=>{
 const f=fixture(t),hash=run('echo password_hash("correct-password",PASSWORD_DEFAULT);',[],f).stdout;
 fs.writeFileSync(f.config,JSON.stringify({fpConf:{adminPass:hash,pssel:{token:'protected-token'}}}));const model=load(f),get=request(f);
 const denied=request(f,{session:get.session,method:'POST',body:{action:'read-token',csrf:field(get.html,'csrf'),revision:model.revision}});assert.equal(denied.status,401);assert.ok(!denied.html.includes('protected-token'));
 const unlocked=fixture(t,{fpConf:{pssel:{token:'unchanged-token'}}}),active=load(unlocked),form=request(unlocked);
 fs.appendFileSync(unlocked.config,'\n');const stale=request(unlocked,{session:form.session,method:'POST',body:{action:'generate-token',csrf:field(form.html,'csrf'),revision:active.revision}});assert.equal(stale.status,409);assert.equal(JSON.parse(stale.html).ok,false);
});
