import { execFile, fork } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const hungHealthLimit = 3;

const origin='http://127.0.0.1:4321';
const tokenFile=process.env.RALLUMI_TOKEN_FILE;
const resourceUri='ui://rallumi/preview-v5';
const mimeType='text/html;profile=mcp-app';
const resource={uri:resourceUri,name:'Rallumi',mimeType};
const icon={
  src:'data:image/png;base64,'+await readFile(new URL('./assets/rallumi-symbol.png',import.meta.url),'base64'),
  mimeType:'image/png',
  sizes:['256x256']
};
const tool={
  name:'rallumi_open',
  title:'Rallumi',
  icons:[icon],
  description:'Open local Rallumi group chats.',
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  annotations:{readOnlyHint:true,openWorldHint:false},
  _meta:{
    ui:{resourceUri,visibility:['app']},
    'openai/ui':{entrypoints:[{type:'global'}]}
  }
};
const bridge={
  name:'rallumi_chat_request',
  title:'Rallumi group chat request',
  description:'Read or update local chats from the Rallumi panel.',
  inputSchema:{
    type:'object',properties:{
      route:{type:'string'},method:{enum:['GET','POST']},body:{type:'string'},
      binary:{type:'boolean'}
    },required:['route','method'],additionalProperties:false
  },
  _meta:{ui:{visibility:['app']}}
};
const reads=new Set(['state','projects','threads','skills','member/location','compose','attachment']);
const writes=new Set([
  'preferences','groups','group/restore','group/archive','group/rename','group/avatar','group/visibility',
  'member','member/remove','member/location','member/rename','member/profile','member/settings','member/conversation',
  'organization','retry','approval','task/save','message','message/remove','pause',
  'native-queue/cancel','native-queue/stop-sync','attachment','file/open'
]);

let service, starting, closing=false, healthFailures=0;
const serviceEntry=new URL('../../service/server.mjs',import.meta.url);
function serviceAlive(child=service) {
  return !!child && child.exitCode==null && child.signalCode==null;
}
async function healthy(headers) {
  try {
    const response=await fetch(origin+'/api/health',{headers,signal:AbortSignal.timeout(700)});
    return response.ok && (await response.json()).app==='rallumi-preview';
  } catch { return false; }
}
async function commandFor(pid) {
  try {
    const {stdout}=await execFileAsync('ps',['-p',String(pid),'-o','command=']);
    return stdout.trim();
  } catch { return ''; }
}
function looksLikeRallumiService(command) {
  return /(?:^|[/\s])service\/server\.mjs(?:\s|$)/.test(command);
}
async function listenerPids() {
  try {
    const {stdout}=await execFileAsync('lsof',['-nP','-iTCP:4321','-sTCP:LISTEN','-t']);
    return [...new Set(stdout.trim().split('\n').filter(Boolean).map(Number).filter(pid=>pid>0 && pid!==process.pid))];
  } catch { return []; }
}
async function waitForPidExit(pid, timeoutMs) {
  const deadline=Date.now()+timeoutMs;
  while (Date.now()<deadline) {
    try { process.kill(pid,0); } catch { return true; }
    await delay(50);
  }
  try { process.kill(pid,0); return false; } catch { return true; }
}
async function terminatePid(pid) {
  try { process.kill(pid,'SIGTERM'); } catch (error) {
    if (error.code!=='ESRCH') throw error;
    return;
  }
  if (await waitForPidExit(pid,1500)) return;
  try { process.kill(pid,'SIGKILL'); } catch (error) {
    if (error.code!=='ESRCH') throw error;
  }
  await waitForPidExit(pid,500);
}
async function waitUntilHealthy(headers, attempts) {
  for (let attempt=0; attempt<attempts; attempt++) {
    if (await healthy(headers)) return true;
    await delay(100);
  }
  return false;
}
async function recoverHungService() {
  const child=service;
  if (serviceAlive(child)) {
    child.kill('SIGTERM');
    const exited=await Promise.race([
      new Promise(resolve=>child.once('exit',()=>resolve(true))),
      delay(1500).then(()=>false)
    ]);
    if (!exited && serviceAlive(child)) child.kill('SIGKILL');
    if (service===child) service=undefined;
  }
  for (const pid of await listenerPids()) {
    if (!looksLikeRallumiService(await commandFor(pid))) continue;
    await terminatePid(pid);
  }
  healthFailures=0;
  await delay(100);
}
async function ensureService(headers) {
  if (await healthy(headers)) {
    healthFailures=0;
    return;
  }
  if (closing) throw Error('Plugin is closing');
  if (starting) {
    await starting;
    return;
  }
  const occupied=serviceAlive() || (await listenerPids()).length>0;
  if (occupied) {
    if (await waitUntilHealthy(headers, 8)) {
      healthFailures=0;
      return;
    }
    healthFailures++;
    if (healthFailures<hungHealthLimit) throw Error('Rallumi did not start');
    await recoverHungService();
  }
  starting ??= (async()=>{
    if (!serviceAlive()) {
      const child=fork(serviceEntry,[],{stdio:['ignore','ignore','inherit','ipc']});
      service=child;
      const cleared=()=>{if(service===child) service=undefined;};
      child.once('exit',cleared);
      child.once('error',cleared);
    }
    if (await waitUntilHealthy(headers, 40)) {
      healthFailures=0;
      return;
    }
    throw Error('Rallumi did not start');
  })().finally(()=>{starting=undefined;});
  await starting;
}

function stopService() {
  closing=true;
  service?.kill();
}
process.once('exit',stopService);
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>process.exit(0));

async function relay(args) {
  if (typeof args?.route!=='string' || !args.route.startsWith('/api/')) {
    throw rpcError(-32602,'无效的本机群聊路径');
  }
  const target=new URL(args.route,origin);
  const route=target.pathname.slice('/api/'.length);
  if (target.origin!==origin || !(args.method==='GET' ? reads : args.method==='POST' ? writes : new Set()).has(route) ||
      (args.binary && (args.method!=='POST' || route!=='attachment'))) {
    throw rpcError(-32602,'该请求不属于 Rallumi 群聊');
  }
  const options={method:args.method,signal:AbortSignal.timeout(25000),headers:new Headers()};
  try {
    options.headers.set('Authorization','Bearer '+(await readFile(tokenFile,'utf8')).trim());
  } catch {
    return {status:503,type:'application/json',body:JSON.stringify({error:'请重新运行安装 Rallumi，修复本机连接'})};
  }
  if (args.method==='POST') {
    options.headers.set('Origin',origin);
    options.headers.set('Content-Type',args.binary ? 'application/octet-stream' : 'application/json');
    options.body=args.binary ? Buffer.from(args.body || '','base64') : args.body;
  }
  try {
    await ensureService(options.headers);
    const response=await fetch(target,options);
    const type=response.headers.get('content-type') || 'application/octet-stream';
    const binary=!type.startsWith('application/json');
    const body=binary ? Buffer.from(await response.arrayBuffer()).toString('base64') : await response.text();
    return {status:response.status,type,binary,body};
  } catch {
    return {status:503,type:'application/json',body:JSON.stringify({error:'暂时无法连接 Rallumi 本机服务'})};
  }
}

function rpcError(code,message) {
  return Object.assign(new Error(message),{code});
}

async function handle(method,params={}) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(params.protocolVersion)
          ? params.protocolVersion : '2025-11-25',
        capabilities:{tools:{},resources:{}},
        serverInfo:{name:'rallumi',version:'0.3.4',icons:[icon]}
      };
    case 'ping': return {};
    case 'tools/list': return {tools:[tool,bridge]};
    case 'tools/call':
      if (params.name===tool.name) return {content:[{type:'text',text:'Rallumi local group chats'}]};
      if (params.name===bridge.name) return {content:[],_meta:await relay(params.arguments)};
      throw rpcError(-32602,'Unknown tool');
    case 'resources/list': return {resources:[resource]};
    case 'resources/templates/list': return {resourceTemplates:[]};
    case 'resources/read':
      if (![resourceUri,'ui://rallumi/preview-v4','ui://rallumi/preview-v3','ui://rallumi/chat-v2','ui://rallumi/home'].includes(params.uri)) {
        throw rpcError(-32002,'Resource not found');
      }
      return {contents:[{
        uri:params.uri,mimeType,
        text:await readFile(new URL('./chat.html',import.meta.url),'utf8')
      }]};
    default: throw rpcError(-32601,'Method not found');
  }
}

const lines=createInterface({input:process.stdin});
for await (const line of lines) {
  let request;
  try { request=JSON.parse(line); } catch { continue; }
  if (!request || !Object.hasOwn(request,'id')) continue;
  const respond=payload=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request.id,...payload})+'\n');
  void handle(request.method,request.params)
    .then(result=>respond({result}))
    .catch(error=>respond({error:{code:error.code || -32603,message:error.message}}));
}

stopService();
