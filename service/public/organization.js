import { t, diagnostic, language } from './i18n.js';

const svgNS = 'http://www.w3.org/2000/svg';
const labels = {
  starting:'启动中', running:'工作中', completed:'已完成',
  failed:'失败', interrupted:'已中断', closed:'已关闭'
};
const live = status => status==='starting' || status==='running';
const byId = id => document.getElementById(id);
const displayName = name => name==='子 Agent' || String(name).startsWith('子 Agent ') ? diagnostic(name) : name;
const edgeKey = ({from,to,native}) => JSON.stringify([from,to,!!native]);

function element(tag,text,className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text,action,className) {
  const node = element('button',text,className);
  node.type = 'button';
  node.onclick = action;
  return node;
}
function svg(tag,attributes) {
  const node = document.createElementNS(svgNS,tag);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  return node;
}

// The first valid incoming edge determines placement only. Every relationship
// remains available in details, including other incoming and outgoing edges.
export function layoutOrganization(nodes,edges) {
  const entries = new Map(nodes.map(node=>[node.id,{node,children:[],parent:null}]));
  const links = new Map();
  for (const edge of edges) {
    const parent = entries.get(edge.from), child = entries.get(edge.to);
    if (!parent || !child || parent===child) continue;
    links.set(edgeKey(edge),edge);
    if (child.parent) continue;
    let ancestor = parent;
    while (ancestor && ancestor!==child) ancestor = ancestor.parent;
    if (ancestor) continue;
    child.parent = parent;
    parent.children.push(child);
    child.anchor = edge;
  }
  return { roots:[...entries.values()].filter(entry=>!entry.parent),entries,links:[...links.values()] };
}

export function canConnectOrganization(from,to,edges) {
  if (!from || !to || from === to || edges.some(edge=>edge.from===from && edge.to===to)) return false;
  const pending = [to], visited = new Set();
  while (pending.length) {
    const current = pending.pop();
    if (current === from) return false;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const edge of edges) if (edge.from === current) pending.push(edge.to);
  }
  return true;
}

export function mountOrganization(api,{memberTint,avatar,openSettings}) {
  const dialog = byId('organization'), canvas = dialog.querySelector('.org-canvas');
  const graph = byId('org-levels'), lines = byId('org-lines');
  const details = byId('org-details'), roster = byId('member-panel'), toggle = byId('org-members-toggle');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const hint = () => t('从上级下方圆点拖到下属端点，也可以依次点击两端。');
  const picking = () => t('点击目标上方圆点完成连线。');
  const ports = new Map(), folded = new Set(), destinations = new Set();
  let state, signature='', selected='', source='', nodes=[], edges=[], layout;
  let drag, preview, snap, drawing, frame, saving=false;
  let routes=[];
  const get = id => layout?.entries.get(id)?.node;
  const status = text => { byId('org-status').textContent = diagnostic(text); };
  const focus = node => node?.focus({preventScroll:true});
  const stateKey = () => JSON.stringify([
    language,state.members.map(m=>[m.id,m.name,m.role,m.color,m.colorHex,m.avatarId]),
    state.organization,state.active.map(run=>run.name)
  ]);

  function point(node,bounds=canvas.getBoundingClientRect()) {
    const rect = node.getBoundingClientRect();
    return [rect.left+rect.width/2-bounds.left,rect.top+rect.height/2-bounds.top];
  }
  function markers() {
    const defs = svg('defs',{});
    for (const [id,style] of [['normal','org-fill'],['native','org-native-fill'],['active','org-active-fill']]) {
      const marker = svg('marker',{id:'org-tip-'+id,refX:8,refY:4,markerWidth:8,markerHeight:8,
        orient:'auto',markerUnits:'userSpaceOnUse',viewBox:'0 0 8 8'});
      marker.append(svg('path',{d:'M0 0 L8 4 L0 8 Z',class:style}));
      defs.append(marker);
    }
    return defs;
  }
  function draw() {
    if (!dialog.open) return;
    for (const branch of new Set(routes.map(route=>route.branch))) {
      const stack = branch.hasAttribute('data-force-stack') || branch.getBoundingClientRect().width<270;
      branch.toggleAttribute('data-vertical',stack);
    }
    const bounds = canvas.getBoundingClientRect();
    const output = [markers()];
    let animatedPath;
    for (const {link,branch} of routes) {
      const from = ports.get(link.from), to = ports.get(link.to);
      if (!from || !to) continue;
      const [x,y] = point(from.out,bounds), [u,v] = point(to.in,bounds);
      const related = selected===link.from || selected===link.to;
      let d;
      if (branch.hasAttribute('data-vertical')) {
        const gutter = branch.getBoundingClientRect().left+6-bounds.left;
        d = `M ${x} ${y} V ${y+7} H ${gutter} V ${v} H ${u-5}`;
      } else {
        const end = v-5, middle = (y+end)/2;
        const delta = u-x;
        const radius = Math.min(7,Math.abs(delta)/2,Math.max(0,(end-y)/4));
        const direction = Math.sign(delta);
        d = radius ? `M ${x} ${y} V ${middle-radius} Q ${x} ${middle} ${x+direction*radius} ${middle} H ${u-direction*radius} Q ${u} ${middle} ${u} ${middle+radius} V ${end}` : `M ${x} ${y} V ${end}`;
      }
      const style = related ? 'active' : link.native ? 'native' : 'normal';
      const path = svg('path',{d,fill:'none',
        class:link.native ? 'org-native-edge' : 'org-edge',
        'marker-end':'url(#org-tip-'+style+')'});
      if (related) path.classList.add('org-edge-active');
      if (drawing?.key===edgeKey(link)) {
        path.setAttribute('pathLength','1');
        path.style.strokeDasharray='1';
        path.style.strokeDashoffset=String(1-drawing.position);
        path.removeAttribute('marker-end');
        animatedPath=path;
      }
      output.push(path);
    }
    lines.replaceChildren(...output);
    if (animatedPath && drawing.position>0) lines.append(arrowAt(animatedPath,animatedPath.getTotalLength()*drawing.position));
    if (preview && source && ports.has(source)) {
      const [x,y] = point(ports.get(source).out,bounds);
      const target = snap && ports.get(snap)?.in;
      const [u,v] = target ? point(target,bounds) : preview;
      const side = target && getComputedStyle(target).getPropertyValue('--org-side').trim()==='1';
      const bend = Math.max(12,Math.min(74,Math.hypot(u-x,v-y)*.35));
      const endX = side ? u-5 : u;
      const endY = target && !side ? v-5 : v;
      const lastX = side ? endX-bend : target ? endX : endX-(u-x)*.25;
      const lastY = side ? endY : target ? endY-bend : endY-(v-y)*.25;
      lines.append(svg('path',{d:`M ${x} ${y} C ${x} ${y+bend}, ${lastX} ${lastY}, ${endX} ${endY}`,
        fill:'none',class:'org-drag-edge'+(target?' org-drag-snap':''),'marker-end':'url(#org-tip-active)'}));
    }
  }
  function arrowAt(path,distance) {
    const head = path.getPointAtLength(distance);
    const before = path.getPointAtLength(Math.max(0,distance-2));
    const after = path.getPointAtLength(distance+2);
    const angle = Math.atan2(after.y-before.y,after.x-before.x)*180/Math.PI;
    return svg('path',{d:'M0 0 L-8 4 L-8 -4 Z',class:'org-active-fill org-draw-tip',
      transform:`translate(${head.x} ${head.y}) rotate(${angle})`});
  }
  function stopDrawing() {
    cancelAnimationFrame(frame);
    drawing = undefined;
  }
  function animate(link) {
    stopDrawing();
    if (reduced.matches) return;
    if (!routes.some(route=>edgeKey(route.link)===edgeKey(link))) {
      const relation=[...details.querySelectorAll('[data-relation]')].find(chip=>chip.dataset.relation===edgeKey(link));
      relation?.animate([{background:'var(--org-selection)'},{background:'transparent'}],{duration:430});
      return;
    }
    drawing = {key:edgeKey(link),position:0};
    const start = performance.now();
    function tick(now) {
      const progress = Math.max(0,Math.min((now-start)/430,1));
      if (progress===1) {
        drawing=undefined;
        draw();
        ports.get(link.to)?.card.animate([{boxShadow:'0 0 0 3px var(--org-selection)'},{boxShadow:'0 0 0 0 transparent'}],
          {duration:210,easing:'ease-out'});
        return;
      }
      drawing.position=1-(1-progress)**2;
      draw();
      frame=requestAnimationFrame(tick);
    }
    draw();
    frame=requestAnimationFrame(tick);
  }
  function updatePorts() {
    destinations.clear();
    for (const [id,port] of ports) {
      port.out.setAttribute('aria-pressed',String(source===id));
      if (!get(id)?.native && source && canConnectOrganization(source,id,edges)) destinations.add(id);
      port.in.toggleAttribute('data-target',destinations.has(id));
      port.in.toggleAttribute('data-snap',snap===id);
    }
    byId('org-cancel').hidden=!source;
  }
  function reset() {
    const gesture=drag;
    drag=undefined;
    if (gesture?.node.hasPointerCapture(gesture.id)) gesture.node.releasePointerCapture(gesture.id);
    source=''; preview=undefined; snap=undefined;
    canvas.classList.remove('org-dragging');
    updatePorts();
  }
  function previewAt(event) {
    const bounds=canvas.getBoundingClientRect();
    preview=[event.clientX-bounds.left,event.clientY-bounds.top];
    let minimum=Infinity, target;
    for (const id of destinations) {
      const [x,y]=point(ports.get(id).in,bounds);
      const distance=Math.hypot(x-preview[0],y-preview[1]);
      if (distance<18 && distance<minimum) { minimum=distance; target=id; }
    }
    if (target!==snap) {
      ports.get(snap)?.in.removeAttribute('data-snap');
      snap=target;
      ports.get(snap)?.in.setAttribute('data-snap','');
    }
    draw();
  }
  function startSource(id) {
    stopDrawing();
    source=id;
    preview=undefined;
    snap=undefined;
    updatePorts();
  }
  function bindDrag(node,id) {
    let dragged=false;
    node.addEventListener('click',event=>{
      if (dragged && event.detail) event.stopImmediatePropagation();
    },true);
    node.onpointerdown=event=>{
      if (event.button!==0 || !event.isPrimary || saving) return;
      dragged=false;
      drag={id:event.pointerId,node,x:event.clientX,y:event.clientY,active:false};
      node.setPointerCapture(event.pointerId);
    };
    node.onpointermove=event=>{
      if (drag?.node!==node || drag.id!==event.pointerId) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5) return;
        drag.active=true;
        dragged=true;
        startSource(id);
        canvas.classList.add('org-dragging');
        status(t('拖到下属端点后松开。'));
      }
      previewAt(event);
    };
    node.onpointerup=event=>{
      if (drag?.node!==node || drag.id!==event.pointerId) return;
      const active=drag.active;
      drag=undefined;
      if (!active) return;
      previewAt(event);
      const target=snap;
      reset();
      draw();
      if (target) void edit(id,target,false);
      else { update(state); status(t('已取消连线。')); }
    };
    node.onpointercancel=node.onlostpointercapture=event=>{
      if (drag?.node===node && drag.id===event.pointerId) {
        const active=drag.active;
        drag=undefined;
        if (active) { reset(); update(state); status(hint()); draw(); }
      }
    };
  }
  function readGraph() {
    const running = new Set(state.active.map(run=>run.name));
    const members = state.members.map(member=>({...member,status:running.has(member.name)?'running':null}));
    const children = state.organization?.children || [];
    const lineage = new Map(children.map(child=>[child.id,child]));
    const visible = new Set();
    for (const child of children) {
      if (!byId('org-history').checked && !live(child.status)) continue;
      for (let parent=child; parent && !visible.has(parent.id); parent=lineage.get(parent.parentThreadId)) {
        visible.add(parent.id);
      }
    }
    const native=children.filter(child=>visible.has(child.id)).map(child=>({...child,native:true}));
    nodes=[...members,...native];
    const byThread=new Map(native.map(node=>[node.id,node]));
    const byMember=new Map(members.map(node=>[node.id,node]));
    edges=[...(state.organization?.edges || [])];
    for (const child of native) {
      const parent=byThread.get(child.parentThreadId) || byMember.get(child.rootMemberId);
      if (parent) edges.push({from:parent.id,to:child.id,native:true});
    }
    layout=layoutOrganization(nodes,edges);
  }
  async function edit(from,to,remove) {
    if (saving || !state?.roomId) return;
    if (!remove && !canConnectOrganization(from,to,edges)) { status(t('该连线不可用。')); return; }
    const room=state.roomId;
    saving=true;
    try {
      await api('organization',{from,to,remove},room);
      if (state.roomId!==room) return;
      const current=state.organization || {};
      const next=[...(current.edges || [])];
      const index=next.findIndex(edge=>edge.from===from && edge.to===to);
      if (remove && index>=0) next.splice(index,1);
      if (!remove && index<0) next.push({from,to});
      state={...state,organization:{...current,edges:next}};
      signature=stateKey();
      reset();
      if (!remove) {
        selected=to;
        readGraph();
        expandFor(to);
      }
      if (dialog.open) {
        render(remove?t('已移除管理关系。'):t('已保存管理关系。'));
        if (!remove) {
          animate({from,to});
          focus(ports.get(to)?.card);
        }
      }
    } catch (error) {
      if (state.roomId===room) status(error.message);
    } finally {
      saving=false;
      if (dialog.open && state.roomId!==room) update(state);
    }
  }
  function expandFor(id) {
    let entry=layout.entries.get(id);
    while (entry?.parent) {
      entry=entry.parent;
      folded.delete(entry.node.id);
    }
  }
  function select(id,jump=false) {
    selected=id;
    if (jump) {
      expandFor(id);
      render(source?picking():hint());
    } else {
      for (const [key,port] of ports) port.card.setAttribute('aria-pressed',String(key===id));
      renderDetails();
      draw();
    }
    if (jump) ports.get(id)?.card.scrollIntoView({block:'nearest',inline:'nearest'});
    focus(ports.get(id)?.card);
  }
  function makeNode(entry) {
    const {node}=entry;
    const frame=element('div',undefined,'org-node');
    const card=button(undefined,()=>select(node.id),'org-card');
    const text=element('span',undefined,'org-card-name');
    text.append(element('strong',displayName(node.name)));
    const managerCount=layout.links.filter(edge=>edge.to===node.id).length;
    if (node.native || node.status) text.append(element('small',(node.native?t('原生子 Agent · '):'')+t(labels[node.status] || '')));
    if (managerCount>1) text.append(element('small',t('{0} 位上级',managerCount)));
    if (node.native) {
      card.dataset.native='';
    } else {
      card.classList.add('c'+(node.color ?? 0));
      memberTint(card,node.name,node.colorHex);
      card.append(avatar(node.name,node.avatarId,node.colorHex));
    }
    card.append(text);
    card.setAttribute('aria-pressed',String(selected===node.id));
    const incoming=button('',()=>{
      if (source) void edit(source,node.id,false);
      else status(t('请先点击上级 Agent 下方的圆点。'));
    },'org-port org-in');
    incoming.setAttribute('aria-label',t('连入 {0}',displayName(node.name)));
    const outgoing=button('',()=>{
      if (source===node.id) { reset(); status(hint()); }
      else { startSource(node.id); status(picking()); }
      draw();
    },'org-port org-out');
    outgoing.setAttribute('aria-label',t('从 {0} 引出管理箭头',displayName(node.name)));
    if (node.native) {
      incoming.disabled=true;
      outgoing.disabled=true;
      incoming.setAttribute('aria-hidden','true');
      outgoing.setAttribute('aria-hidden','true');
    } else bindDrag(outgoing,node.id);
    frame.append(card,incoming,outgoing);
    ports.set(node.id,{card,in:incoming,out:outgoing});
    return frame;
  }
  function makeUnit(entry) {
    const unit=element('div',undefined,'org-unit');
    unit.append(makeNode(entry));
    if (!entry.children.length) return unit;
    const branch=element('div',undefined,'org-children');
    branch.style.setProperty('--org-columns',entry.children.length);
    if (entry.children.length>3 || entry.children.some(child=>child.children.length)) branch.dataset.forceStack='';
    for (const child of entry.children) {
      routes.push({link:child.anchor,branch});
      branch.append(makeUnit(child));
    }
    unit.append(branch);
    return unit;
  }
  function updateRosterSelection() {
    for (const button of roster.querySelectorAll('[data-org-member]')) {
      button.setAttribute('aria-pressed',String(button.dataset.orgMember===selected));
    }
  }
  function renderDetails() {
    updateRosterSelection();
    const node=get(selected);
    details.replaceChildren();
    if (!node) {
      if (nodes.length) details.append(element('p',t('选择节点以查看职责和汇报关系。'),'settings-note'));
      return;
    }
    const header=element('div',undefined,'org-detail-header');
    const identity=element('div',undefined,'org-detail-identity');
    if (!node.native) identity.append(avatar(node.name,node.avatarId,node.colorHex));
    const copy=element('div');
    copy.append(element('strong',displayName(node.name)));
    for (const [label,value] of [[t('职责'),node.role],[t('委派任务'),node.task],[t('结果'),node.result]]) {
      if (value) copy.append(element('p',label+' · '+value));
    }
    identity.append(copy);
    header.append(identity);
    if (!node.native) header.append(button(t('成员设置'),()=>void openSettings(node.name)));
    details.append(header);
    for (const [key,other,label] of [['to','from','上级'],['from','to','下属']]) {
      const relations=layout.links.filter(edge=>edge[key]===node.id);
      if (!relations.length) continue;
      const row=element('div',undefined,'org-relations');
      row.append(element('span',t(label)));
      for (const edge of relations) {
        const related=get(edge[other]);
        const placement=layout.entries.get(edge.to)?.anchor;
        const chip=element('div',undefined,'org-relation');
        chip.toggleAttribute('data-secondary',placement!==edge);
        chip.dataset.relation=edgeKey(edge);
        const jump=button(undefined,()=>select(related.id,true),'org-relation-jump');
        jump.setAttribute('aria-label',t('定位 {0}',displayName(related.name)));
        if (related.native) {
          chip.dataset.native='';
        } else {
          chip.classList.add('c'+(related.color ?? 0));
          memberTint(chip,related.name,related.colorHex);
          const icon=avatar(related.name,related.avatarId,related.colorHex);
          icon.setAttribute('aria-hidden','true');
          jump.append(icon);
        }
        jump.append(element('span',displayName(related.name)));
        chip.append(jump);
        if (!edge.native) {
          const label=t('移除 {0}',displayName(get(edge.from).name)+' → '+displayName(get(edge.to).name));
          const remove=button('×',()=>{
            if (remove.hasAttribute('data-confirm')) { void edit(edge.from,edge.to,true); return; }
            remove.setAttribute('data-confirm','');
            remove.textContent=t('确认解除');
            remove.setAttribute('aria-label',t('确认解除 {0}',displayName(get(edge.from).name)+' → '+displayName(get(edge.to).name)));
          },'org-relation-remove');
          const cancel=()=>{
            remove.removeAttribute('data-confirm');
            remove.textContent='×';
            remove.setAttribute('aria-label',label);
          };
          remove.setAttribute('aria-label',label);
          remove.onblur=cancel;
          remove.onkeydown=event=>{
            if (event.key==='Escape' && remove.hasAttribute('data-confirm')) {
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          };
          chip.append(remove);
        }
        row.append(chip);
      }
      details.append(row);
    }
  }
  function render(message=hint()) {
    if (!dialog.open || !state) return;
    readGraph();
    if (source && (!get(source) || get(source).native)) reset();
    if (!get(selected)) selected=layout.roots[0]?.node.id || '';
    const previousFocus = document.activeElement;
    const focusEntry = [...ports].find(([,port])=>[port.card,port.in,port.out].includes(previousFocus));
    ports.clear();
    routes=[];
    const teams=element('div',undefined,'org-teams');
    const loose=element('div',undefined,'org-loose-nodes');
    const connected=new Set(layout.links.flatMap(edge=>[edge.from,edge.to]));
    for (const root of layout.roots) {
      if (!root.children.length && !connected.has(root.node.id)) { loose.append(makeNode(root)); continue; }
      const team=element('section',undefined,'org-team');
      const title=element('div',undefined,'org-team-title');
      title.append(element('h4',t('分支 · {0}',displayName(root.node.name))));
      if (root.children.length) {
        const foldedHere=folded.has(root.node.id);
        const disclosure=button(t(foldedHere?'展开分支':'收起分支'),()=>{
          if (!folded.delete(root.node.id)) folded.add(root.node.id);
          render();
          focus(graph.querySelectorAll('.org-team-title button')[index]);
        });
        const index=teams.querySelectorAll('.org-team-title button').length;
        disclosure.setAttribute('aria-expanded',String(!foldedHere));
        title.append(disclosure);
        team.append(title,foldedHere?makeNode(root):makeUnit(root));
      } else team.append(title,makeNode(root));
      teams.append(team);
    }
    graph.replaceChildren();
    if (!nodes.length) graph.append(element('p',t('群成员会显示在这里。')));
    if (teams.children.length) graph.append(teams);
    if (loose.children.length) {
      const waiting=element('section',undefined,'org-loose');
      waiting.append(element('h4',t('未建立汇报关系')),loose);
      graph.append(waiting);
    }
    updatePorts();
    renderDetails();
    status(message);
    draw();
    if (focusEntry && !previousFocus.isConnected) {
      const [id,oldPort]=focusEntry;
      focus(ports.get(id)?.[previousFocus===oldPort.card?'card':previousFocus===oldPort.in?'in':'out']);
    }
  }
  byId('open-organization').onclick=()=>{
    byId('member-management-error').textContent='';
    dialog.showModal();
    render();
  };
  byId('org-close').onclick=()=>dialog.close();
  byId('org-cancel').onclick=()=>{ const current=source; reset(); status(hint()); draw(); focus(ports.get(current)?.out); };
  byId('org-history').onchange=()=>{ reset(); render(); };
  toggle.onclick=()=>{
    roster.hidden=!roster.hidden;
    toggle.setAttribute('aria-expanded',String(!roster.hidden));
    toggle.textContent=t(roster.hidden?'显示成员列表':'隐藏成员列表');
  };
  dialog.onclose=()=>{ reset(); stopDrawing(); };
  dialog.addEventListener('cancel',event=>{ if (source) { event.preventDefault(); byId('org-cancel').click(); } });
  canvas.onpointermove=event=>{ if (source && !drag) previewAt(event); };
  canvas.onpointerleave=()=>{ if (!drag) { preview=undefined; snap=undefined; updatePorts(); draw(); } };
  new ResizeObserver(draw).observe(canvas);
  function update(next) {
    if (state?.roomId!==next.roomId) {
      reset();
      stopDrawing();
      selected='';
      signature='';
      folded.clear();
      roster.hidden=true;
      toggle.setAttribute('aria-expanded','false');
    }
    state=next;
    toggle.textContent=t(roster.hidden?'显示成员列表':'隐藏成员列表');
    const key=stateKey();
    if (key===signature) return;
    if (drag || saving) return;
    signature=key;
    if (dialog.open) render(source?picking():hint());
  }
  return {update,isSelected:id=>selected===id,selectMember:id=>select(id,true)};
}
