(() => {
  const pending=new Map();
  const icons=new Map();
  let serial=0;
  // MCP Apps View↔Host handshake. This is independent of the MCP server protocol (2025-11-25).
  const panelProtocol='2026-01-26';
  const mcpServerProtocol='2025-11-25';
  function warnPanel(message, detail) {
    if (detail===undefined) console.warn('[Rallumi panel] '+message);
    else console.warn('[Rallumi panel] '+message, detail);
  }
  function send(message) {
    window.parent.postMessage({jsonrpc:'2.0',...message},'*');
  }
  function call(method,params,timeout=30000) {
    return new Promise((resolve,reject)=>{
      const id=++serial;
      const deadline=setTimeout(()=>{
        pending.delete(id);
        reject(new Error('Codex 插件连接超时'));
      },timeout);
      pending.set(id,message=>{
        clearTimeout(deadline);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      });
      send({id,method,params});
    });
  }
  window.addEventListener('message',({source,data})=>{
    if (source!==window.parent || data?.jsonrpc!=='2.0' || !pending.has(data.id)) return;
    const finish=pending.get(data.id);
    pending.delete(data.id);
    finish(data);
  });
  const ready=call('ui/initialize',{
    protocolVersion:panelProtocol,appInfo:{name:'Rallumi',version:'0.3.4'},appCapabilities:{}
  },5000).then(result=>{
    const hostProtocol=result?.protocolVersion;
    if (hostProtocol && hostProtocol!==panelProtocol) {
      warnPanel('Host MCP Apps protocol is '+hostProtocol+'; panel requested '+panelProtocol+
        '. MCP server protocol '+mcpServerProtocol+' is negotiated separately and is left unchanged.');
    }
    send({method:'ui/notifications/initialized'});
    return result;
  });
  void ready.catch(error=>{
    const reason=error?.message || String(error);
    globalThis.rallumiPanelInitError=reason;
    warnPanel('Initialization failed: '+reason+
      '. Codex desktop host handshake did not complete; panel requests will stay unavailable until the panel is reopened.');
  });
  function encode(blob) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);
      reader.onerror=()=>reject(new Error('无法读取附件'));
      reader.readAsDataURL(blob);
    });
  }
  async function request(route,{method='GET',body}={}) {
    try {
      await ready;
    } catch (error) {
      throw Error('Rallumi 面板初始化失败：'+(error?.message || globalThis.rallumiPanelInitError || 'Codex 插件连接失败'));
    }
    const binary=body instanceof Blob;
    const result=await call('tools/call',{
      name:'rallumi_chat_request',arguments:{route,method,binary,body:binary ? await encode(body) : body}
    });
    const payload=result?._meta;
    if (!payload || !Number.isInteger(payload.status)) throw Error('Codex 未返回 Rallumi 响应');
    const content=payload.binary ? Uint8Array.from(atob(payload.body),char=>char.charCodeAt(0)) : payload.body;
    return new Response(content,{status:payload.status,headers:{'Content-Type':payload.type}});
  }
  async function attachment(route) {
    if (!icons.has(route)) {
      if (icons.size>=48) {
        const first=icons.keys().next().value;
        icons.delete(first);
      }
      icons.set(route,request(route).then(async res=>{
        if (!res.ok) throw Error('附件暂不可用');
        return 'data:'+res.headers.get('Content-Type')+';base64,'+await encode(await res.blob());
      }).catch(error=>{ icons.delete(route); throw error; }));
    }
    return icons.get(route);
  }
  function subscribe(room) {
    let closed=false,timer,last,revision,warned=false;
    const connection={close(){ closed=true; clearTimeout(timer); }};
    async function poll() {
      try {
        const query='/api/state?room='+room+(revision ? '&sinceRevision='+encodeURIComponent(revision) : '');
        const res=await request(query);
        if (res.status===304) return;
        if (!res.ok) throw Error('本机群聊服务暂未连接');
        const data=await res.text();
        let parsed;
        try { parsed=JSON.parse(data); } catch { parsed=null; }
        if (parsed?.unchanged) {
          if (parsed.revision) revision=parsed.revision;
          return;
        }
        if (parsed?.revision) revision=parsed.revision;
        if (!closed && data!==last) {
          last=data;
          connection.onmessage?.({data});
        }
      } catch (error) {
        last=undefined;
        revision=undefined;
        if (!warned) {
          warned=true;
          warnPanel('State sync failed: '+(error?.message || String(error)));
        }
        if (!closed) connection.onerror?.();
      } finally {
        if (!closed) timer=setTimeout(poll,document.hidden ? 7000 : 1500);
      }
    }
    timer=setTimeout(poll,0);
    return connection;
  }
  globalThis.rallumiTransport={request,attachment,subscribe};
})();
