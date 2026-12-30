import { t } from './i18n.js';
import MarkdownIt from './vendor/markdown-it.mjs';

const parser = new MarkdownIt({html:false,linkify:true,breaks:true});
const escape = parser.utils.escapeHtml;
const validate = parser.validateLink.bind(parser);
const localFile = /^file:\/\/(?:localhost)?\/[^/]/i;
const localPath = /^(?:\/(?![\\/])|(?:\.{1,2}|[a-z]:)[\\/](?![\\/]))/i;
parser.validateLink = url => localFile.test(url) || validate(url);
const rules = parser.renderer.rules;

function copyPath(href) {
  // MarkdownIt encodes backslashes in Windows links as %5C.
  let path = href.replace(/#L\d+(?:-L\d+)?$/i,'');
  if (localFile.test(path)) path = path.replace(/^file:\/\/(?:localhost)?/i,'');
  try { path = decodeURIComponent(path); } catch {}
  path = path.replace(/^\/(?=[a-z]:[\\/])/i,'');
  return localPath.test(path) && !/[\u0000-\u001f]/.test(path) ? path : null;
}
function linkAttributes(href) {
  const path = copyPath(href);
  if (path) return ' href="#" data-copy-file="'+escape(path)+'" title="'+escape(t('复制文件路径 · {0}',path))+'"';
  if (/^https?:\/\//i.test(href)) return ' href="'+escape(href)+'" target="_blank" rel="noopener noreferrer"';
  if (/^mailto:/i.test(href)) return ' href="'+escape(href)+'"';
  return '';
}
function fileKind(path) {
  const name=path.split(/[\\/]/).pop() || path;
  const extension=name.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  return { name, kind:extension?.toUpperCase() || t('文件') };
}
function fileCard({path,href,purpose,label}) {
  const {name,kind}=fileKind(path);
  const title=escape(label || name);
  const metadata=kind+(purpose==='output' ? ' · '+t('输出文件') : '');
  const contents='<span class="markdown-file-icon" aria-hidden="true"></span>'+
    '<span class="markdown-file-text"><strong title="'+escape(name)+'">'+title+'</strong>'+
    '<small>'+escape(metadata)+'</small></span>';
  if (href) {
    return '<a class="markdown-file-card"'+linkAttributes(href)+'>'+contents+
      '<span class="markdown-file-action" aria-hidden="true">'+escape(t('打开文件'))+' ↗</span></a>';
  }
  if (/\.(pdf|tex)$/i.test(path) && localPath.test(path)) {
    const escapedPath=escape(path);
    return '<span class="markdown-file-row"><button class="markdown-file-card" type="button" data-open-file="'+escapedPath+'"'+
      ' aria-label="'+escape(t('打开文件 · {0}',name))+'" title="'+escapedPath+'">'+contents+
      '<span class="markdown-file-action" aria-hidden="true">'+escape(t('打开文件'))+' ↗</span></button>'+
      '<button class="markdown-file-copy" type="button" data-copy-file="'+escapedPath+'" aria-label="'+
      escape(t('复制文件路径 · {0}',name))+'" title="'+escape(t('复制路径'))+'">⧉</button></span>';
  }
  return '<button class="markdown-file-card" type="button" data-copy-file="'+escape(path)+'"'+
    ' aria-label="'+escape(t('复制文件路径 · {0}',name))+'" title="'+escape(path)+'">'+contents+
    '<span class="markdown-file-action" aria-hidden="true">'+escape(t('复制路径'))+'</span></button>';
}

// Parse native file references as inline tokens. Fences, code spans and
// escaped markers keep their literal text because MarkdownIt owns those rules.
parser.inline.ruler.before('text','codex_file_citation',(state,silent)=>{
  const prefix=':codex-file-citation{';
  if (state.linkLevel || !state.src.startsWith(prefix,state.pos)) return false;
  const attributes=Object.create(null);
  const attribute=/[ \t]*([a-z][\w-]*)[ \t]*=[ \t]*"((?:[^"\\\r\n]|\\[^\r\n])*)"/iy;
  let end=state.pos+prefix.length;
  for (;;) {
    while (state.src[end]===' ' || state.src[end]==='\t') end++;
    if (state.src[end]==='}') break;
    attribute.lastIndex=end;
    const match=attribute.exec(state.src);
    if (!match || attribute.lastIndex>state.pos+8192) return false;
    attributes[match[1]]=match[2].replace(/\\(["\\])/g,'$1');
    end=attribute.lastIndex;
  }
  const value=attributes.path;
  if (!value || /[\u0000-\u001f]/.test(value)) return false;
  const path=localFile.test(value) ? copyPath(value) : localPath.test(value) ? value : null;
  if (!path) return false;
  if (!silent) state.push('codex_file_card','',0).meta={path,purpose:attributes.purpose};
  state.pos=end+1;
  return true;
});
// Model replies sometimes leave a space before the closing bold delimiter.
parser.inline.ruler.before('emphasis','spaced_bold',(state,silent)=>{
  if (!state.src.startsWith('**',state.pos) || state.src[state.pos-1]==='*') return false;
  const match=state.src.slice(state.pos,state.posMax).match(/^\*\*([^*`<>\n]+)\*\*(?!\*)/);
  const text=match?.[1];
  if (!text?.trim() || text.trim()===text) return false;
  if (!silent) {
    state.push('strong_open','strong',1);
    const inline=[];
    state.md.inline.parse(text.trim(),state.md,state.env,inline);
    state.tokens.push(...inline);
    state.push('strong_close','strong',-1);
  }
  state.pos+=match[0].length;
  return true;
});
rules.codex_file_card = (tokens,index) => fileCard(tokens[index].meta);

function standaloneFile(parts,Token) {
  if (parts.length===1 && parts[0].type==='codex_file_card') return parts[0];
  if (parts[0]?.type!=='link_open' || parts.at(-1)?.type!=='link_close' ||
      !parts.slice(1,-1).every(part=>part.type==='text' || part.type==='code_inline')) return null;
  const href=parts[0].attrGet('href') || '';
  const local=copyPath(href);
  const remote=/^https?:\/\//i.test(href) ? href : null;
  let path=local;
  if (remote) {
    try { path=new URL(remote).pathname; }
    catch { return null; }
  }
  if (!path) return null;
  if (remote) { try { path=decodeURIComponent(path); } catch {} }
  const pdf=/\.pdf$/i.test(path);
  if (!pdf && (!local || !/\.[a-z0-9]{1,8}$/i.test(path))) return null;
  const label=pdf ? undefined : parts.slice(1,-1).map(part=>part.content).join('').trim();
  const card=new Token('codex_file_card','',0);
  card.meta={path,href:remote,label};
  return card;
}

parser.core.ruler.after('linkify','standalone_file_cards',state=>{
  const result=[];
  const cards=[];
  function flushCards() {
    if (!cards.length) return;
    const open=new state.Token('file_group_open','div',1);
    open.attrSet('class','markdown-file-group');
    result.push(open,...cards,new state.Token('file_group_close','div',-1));
    cards.length=0;
  }
  for (let index=0;index<state.tokens.length;index++) {
    const token=state.tokens[index];
    const inline=state.tokens[index+1];
    if (token.type==='paragraph_open' && token.level===0 && inline?.type==='inline' &&
        state.tokens[index+2]?.type==='paragraph_close') {
      const card=standaloneFile(inline.children || [],state.Token);
      if (card) {
        inline.children=[card];
        cards.push(inline);
        index+=2;
        continue;
      }
      if (inline.children?.[0]?.type==='strong_open') {
        const parts=inline.children;
        const closing=parts.findIndex(part=>part.type==='strong_close');
        const text=parts.slice(1,closing).map(part=>part.content).join('');
        if (closing>1 && (/^\d+[.、)]\s*/.test(text) || parts[closing+1]?.type==='softbreak' ||
            parts[closing+1]?.type==='hardbreak' || closing===parts.length-1)) {
          token.attrJoin('class','markdown-section-lead');
        }
      }
    }
    flushCards();
    result.push(token);
  }
  flushCards();
  state.tokens=result;
});
rules.link_open = (tokens,index) => '<a'+linkAttributes(tokens[index].attrGet('href') || '')+'>';
// Render referenced images as links. Uploaded images use the room's existing attachment gallery.
rules.image = (tokens,index,options,env,renderer) => {
  const token=tokens[index];
  const label=renderer.renderInlineAsText(token.children || [],options,env);
  return '<a class="markdown-image-link"'+linkAttributes(token.attrGet('src') || '')+'>'+escape(label || t('图片'))+'</a>';
};
rules.table_open = () => '<div class="markdown-table" tabindex="0" role="region" aria-label="'+escape(t('消息表格'))+'"><table>\n';
rules.table_close = () => '</table></div>\n';
for (const key of ['th_open','td_open']) {
  rules[key] = (tokens,index,options,env,renderer) => {
    const token=tokens[index];
    const alignment=token.attrGet('style')?.match(/^text-align:(left|center|right)$/)?.[1];
    if (alignment) {
      token.attrs=token.attrs.filter(([name])=>name!=='style');
      token.attrJoin('class','markdown-align-'+alignment);
    }
    if(key==='th_open') token.attrSet('scope','col');
    return renderer.renderToken(tokens,index,options);
  };
}
for (const key of ['fence','code_block']) {
  const render=rules[key];
  rules[key] = (tokens,index,options,env,renderer) => {
    const name=parser.utils.unescapeAll(tokens[index].info || '').trim().split(/\s+/)[0];
    return '<div class="markdown-code"><div class="markdown-code-bar"><span>'+escape(name || t('代码'))+'</span>'+
      '<button type="button" data-copy-code>'+escape(t('复制代码'))+'</button></div>'+render(tokens,index,options,env,renderer)+'</div>\n';
  };
}

export function renderMarkdown(text) {
  return parser.render(text);
}
export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return; } catch {}
  }
  const field=document.createElement('textarea');
  field.value=text;
  field.className='markdown-clipboard';
  const focused=document.activeElement;
  document.body.append(field);
  field.select();
  try {
    if (!document.execCommand('copy')) throw Error(t('无法复制'));
  } finally {
    field.remove();
    focused?.focus({preventScroll:true});
  }
}

const buttonFeedback = new WeakMap();
export function flashButtonLabel(button,label) {
  const previous=buttonFeedback.get(button);
  const original=previous?.original ?? button.textContent;
  clearTimeout(previous?.timer);
  button.textContent=label;
  button.classList.add('control-confirmed');
  const timer=setTimeout(()=>{
    button.textContent=original;
    button.classList.remove('control-confirmed');
    buttonFeedback.delete(button);
  },1400);
  buttonFeedback.set(button,{original,timer});
}

export function markdownBody(text,openFile) {
  const body=document.createElement('div');
  body.className='body markdown-output';
  if (!text) return body;
  try { body.innerHTML=renderMarkdown(text); }
  catch { body.className='body'; body.textContent=text; }
  body.addEventListener('click',async event=>{
    const control=event.target.closest('[data-copy-file],[data-copy-code],[data-open-file]');
    if (!control || !body.contains(control)) return;
    event.preventDefault();
    const code=control.hasAttribute('data-copy-code');
    const path=control.dataset.openFile;
    const value=code ? control.closest('.markdown-code').querySelector('pre code')?.textContent : path || control.dataset.copyFile;
    if (!value) return;
    let feedback=body.querySelector('.markdown-feedback');
    if (!feedback) {
      feedback=document.createElement('small');
      feedback.className='markdown-feedback';
      feedback.setAttribute('role','status');
      body.append(feedback);
    }
    try {
      if (path && openFile) {
        await openFile(path);
        feedback.textContent=t('已打开文件');
        return;
      }
      await copyText(value);
      if (code) flashButtonLabel(control,t('已复制'));
      feedback.textContent=code?t('已复制代码'):t('已复制文件路径');
    } catch(error) { feedback.textContent=path ? error.message : t('复制失败，请手动选择内容复制'); }
  });
  return body;
}
