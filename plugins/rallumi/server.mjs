import { fork } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { identityMatches, loadServiceIdentity } from '../../service/identity.mjs';
import {
  checkServicePort, ensureCurrentService, inspectRunningService, portIsOpen, readHealth, serviceOrigin, stopRallumiService
} from '../../service/lifecycle.mjs';
import { version } from '../../service/version.mjs';
import { logRelayFailure } from './relay-log.mjs';
import { logPluginEvent } from './plugin-log.mjs';

const hungHealthLimit = 3;

const port=Number(process.env.ROOM_PORT || 4321);
const origin=serviceOrigin(port);
const tokenFile=process.env.RALLUMI_TOKEN_FILE;
const serviceRoot=fileURLToPath(new URL('../../service', import.meta.url));
const pluginRoot=fileURLToPath(new URL('.', import.meta.url));
const expectedIdentity=loadServiceIdentity(serviceRoot, path.join(pluginRoot, '.codex-plugin', 'plugin.json'));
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
  'preferences','groups','group/restore','group/delete','group/archive','group/rename','group/avatar','group/visibility',
  'member','member/remove','member/location','member/rename','member/profile','member/settings','member/conversation',
  'organization','retry','approval','task/save','message','message/remove','pause',
  'native-queue/cancel','native-queue/stop-sync','attachment','file/open'
]);

let service, starting, closing=false, healthFailures=0;
const expectedStops=new WeakSet();
const serviceEntry=new URL('../../service/server.mjs',import.meta.url);
const serviceHints=[serviceRoot, pluginRoot, 'Rallumi Preview'];
function markExpectedStop(child=service) {
  if (child) expectedStops.add(child);
}
async function pluginToken() {
  return (await readFile(tokenFile,'utf8')).trim();
}
function serviceAlive(child=service) {
  return !!child && child.exitCode==null && child.signalCode==null;
}
async function currentService(token) {
  return inspectRunningService({ origin, token, expected: expectedIdentity });
}
async function waitUntilCurrent(token, attempts) {
  const interval=100;
  // On Windows give all retries one slow-start window, including time
  // spent waiting for HTTP. A hung listener used to cost 9 full timeouts.
  const deadline=process.platform==='win32' ? performance.now()+(attempts+1)*interval : Infinity;
  for (let attempt=0; attempt<=attempts; attempt++) {
    const remaining=Math.ceil(deadline-performance.now());
    if (remaining<=0) break;
    const probe=await readHealth({origin,token,timeoutMs:Number.isFinite(remaining) ? remaining : undefined});
    if (probe.ok && identityMatches(probe.health,expectedIdentity)) return true;
    if (attempt===attempts || performance.now()+interval>=deadline) break;
    await delay(interval);
  }
  return false;
}
async function recoverHungService(token) {
  const child=service;
  if (serviceAlive(child)) {
    markExpectedStop(child);
    child.kill('SIGTERM');
    const exited=await Promise.race([
      new Promise(resolve=>child.once('exit',()=>resolve(true))),
      delay(1500).then(()=>false)
    ]);
    if (!exited && serviceAlive(child)) child.kill('SIGKILL');
    if (service===child) service=undefined;
  }
  await stopRallumiService({ port, token, hints: serviceHints, requireStopped: false });
  healthFailures=0;
  await delay(100);
}
async function startCurrentService(token) {
  await ensureCurrentService({
    origin, port, token, expected: expectedIdentity,
    hints: serviceHints,
    closing: () => closing,
    start: async () => {
      if (service) {
        markExpectedStop(service);
        service.kill('SIGKILL');
        service=undefined;
      }
      const child=fork(serviceEntry,[],{stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
      service=child;
      const cleared=()=>{if(service===child) service=undefined;};
      child.once('exit',(code,signal)=>{
        if (!closing && !expectedStops.has(child)) {
          logPluginEvent('service_exit',{pid:child.pid,code,signal});
        }
        cleared();
      });
      child.once('error',error=>{
        logPluginEvent('start_failed',{message:error?.message || String(error)});
        cleared();
      });
    }
  });
}
async function ensureService() {
  if (closing) throw Error('Plugin is closing');
  const token=await pluginToken();
  if (!serviceAlive() && !starting) await checkServicePort(port,serviceHints);
  if ((await currentService(token)).state==='current') {
    healthFailures=0;
    return;
  }
  if (starting) {
    await starting;
    return;
  }
  starting ??= (async()=>{
    const latest=await currentService(token);
    if (latest.state==='current') {
      healthFailures=0;
      return;
    }
    if (latest.state==='stale' || latest.state==='unauthorized') {
      healthFailures=0;
      logPluginEvent('replace_stale',{state:latest.state,version:latest.health?.version});
      try {
        await startCurrentService(token);
      } catch (error) {
        logPluginEvent('start_failed',{state:latest.state,message:error?.message || String(error)});
        throw error;
      }
      return;
    }
    const occupied=serviceAlive() || await portIsOpen(port);
    if (occupied) {
      if (await waitUntilCurrent(token, 8)) {
        healthFailures=0;
        return;
      }
      healthFailures++;
      if (healthFailures<hungHealthLimit) throw Error('Rallumi did not start');
      logPluginEvent('recover_hung',{healthFailures,port});
      await recoverHungService(token);
    }
    try {
      await startCurrentService(token);
    } catch (error) {
      logPluginEvent('start_failed',{message:error?.message || String(error)});
      throw error;
    }
    healthFailures=0;
  })().finally(()=>{starting=undefined;});
  await starting;
}

function stopService() {
  closing=true;
  markExpectedStop(service);
  if (!serviceAlive()) return;
  const child=service;
  if (process.platform!=='win32' || !child.connected) {
    child.kill('SIGKILL');
    return;
  }
  child.disconnect(); // service closes its SQLite and Codex handles on IPC EOF
  const timeout=setTimeout(()=>{ if (serviceAlive(child)) child.kill('SIGKILL'); },2000);
  timeout.unref();
}
process.once('exit',()=>{ if (!closing && process.platform!=='win32') stopService(); });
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
  const options={method:args.method,signal:AbortSignal.timeout(25000),headers:new Headers({Connection:'close'})};
  try {
    options.headers.set('Authorization','Bearer '+(await pluginToken()));
  } catch {
    return {status:503,type:'application/json',body:JSON.stringify({error:'请重新运行安装 Rallumi，修复本机连接'})};
  }
  if (args.method==='POST') {
    options.headers.set('Origin',origin);
    options.headers.set('Content-Type',args.binary ? 'application/octet-stream' : 'application/json');
    options.body=args.binary ? Buffer.from(args.body || '','base64') : args.body;
  }
  try {
    await ensureService();
    const response=await fetch(target,{...options,redirect:'error'});
    const type=response.headers.get('content-type') || 'application/octet-stream';
    const binary=!type.startsWith('application/json');
    const body=binary ? Buffer.from(await response.arrayBuffer()).toString('base64') : await response.text();
    return {status:response.status,type,binary,body};
  } catch (error) {
    logRelayFailure(error,{route:args.route,method:args.method});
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
        serverInfo:{name:'rallumi',version,icons:[icon]}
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
