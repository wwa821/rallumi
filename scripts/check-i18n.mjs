import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { english } from '../service/public/translations.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const han = /[\u4e00-\u9fff]/;
const skipHtml = new Set(['简体中文']);
const identifiers = new Set(['全体', '你', '系统', '统筹']);

const diagnosticPatterns = Object.keys(english).filter(key => key.includes('{0}')).map(key => {
  const parts = key.split(/\{\d+\}/);
  const escaped = parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp('^' + escaped.join('(.+?)') + '$', 's');
});

export function hasEnglish(message) {
  if (typeof message !== 'string' || !message) return false;
  if (translated(message) || diagnosticPatterns.some(pattern => pattern.test(message))) return true;
  if (message.includes(' · ')) {
    const detail = message.slice(message.indexOf(' · ') + 3);
    if (translated(detail) || diagnosticPatterns.some(pattern => pattern.test(detail))) return true;
  }
  return false;
}

function translated(message) {
  return Object.hasOwn(english, message) && String(english[message]).trim();
}

function read(relative) {
  return readFileSync(path.join(root, relative), 'utf8');
}

function extractTKeys(source) {
  return [...source.matchAll(/\bt\(\s*(['"])(.*?)\1/g)].map(match => match[2]);
}

function extractHtmlStrings(html) {
  const strings = [];
  for (const match of html.matchAll(/>([^<]+)</g)) {
    const text = match[1].trim();
    if (han.test(text) && !skipHtml.has(text)) strings.push(text);
  }
  for (const attribute of ['aria-label', 'title', 'placeholder']) {
    const pattern = new RegExp(attribute + '="([^"]+)"', 'g');
    for (const match of html.matchAll(pattern)) {
      if (han.test(match[1])) strings.push(match[1]);
    }
  }
  return strings;
}

function mappedUiStrings(source) {
  return [...source.matchAll(/'([\u4e00-\u9fff][^']*)'/g)]
    .map(match => match[1])
    .filter(value => !identifiers.has(value));
}

function extractQuoted(source, pattern) {
  return [...source.matchAll(pattern)].map(match => match[1]).filter(value => han.test(value));
}

function completeDiagnostic(value) {
  if (value === '未找到成员 @') return '未找到成员 @Ada。请在成员名后加空格';
  if (value === '不能向自己派工：') return '不能向自己派工：Coordinator';
  if (value === '群里没有成员「') return '群里没有成员「Ada」';
  if (value === '本轮已经向「') return '本轮已经向「Ada」提问过';
  if (value === 'Codex 连接已关闭（') return 'Codex 连接已关闭（1）';
  if (value.endsWith('：') || value.endsWith(':')) return value + 'detail';
  return value;
}

function diagnosticStrings() {
  const files = [
    ...readdirSync(path.join(root, 'service')).filter(name => name.endsWith('.mjs')).map(name => 'service/' + name),
    'plugins/rallumi/panel-transport.js',
    'plugins/rallumi/server.mjs'
  ];
  const found = [];
  for (const file of files) {
    const source = read(file);
    const values = [
      ...extractQuoted(source, /throw (?:new )?Error\('([^']*)'/g),
      ...extractQuoted(source, /error:'([^']*)'/g),
      ...extractQuoted(source, /activity:'([^']*)'/g),
      ...extractQuoted(source, /activity\s*=\s*'([^']*)'/g),
      ...extractQuoted(source, /new Error\('([^']*)'/g),
      ...extractQuoted(source, /reject\(new Error\('([^']*)'/g),
      ...extractQuoted(source, /rpcError\([^,]+,'([^']*)'/g)
    ];
    if (file.endsWith('room.mjs')) {
      values.push(
        ...extractQuoted(source, /this\.add\('系统','([^']*)'/g),
        ...extractQuoted(source, /error:'([^']*)'/g),
        ...extractQuoted(source, /activity:'([^']*)'/g)
      );
      if (source.includes("'子 Agent '")) values.push('子 Agent abc12');
      if (source.includes("'写入 '")) values.push('写入 /tmp/file');
      if (source.includes("'申请本轮额外权限'")) values.push('申请本轮额外权限');
      if (source.includes("'修改文件'")) values.push('修改文件');
      if (source.includes("'未返回可用结果'")) values.push('未返回可用结果');
      if (source.includes("'原会话的这一轮'")) values.push('原会话的这一轮已中断。', '原会话的这一轮未完成。');
      if (source.includes("'未找到成员 @'")) values.push('未找到成员 @Ada。请在成员名后加空格');
      if (source.includes('已在本次派工链中，未重复投递')) values.push('「Ada」已在本次派工链中，未重复投递');
      if (source.includes("'无法读取 Skill：'")) values.push('无法读取 Skill：detail');
    }
    if (file.endsWith('server.mjs') && source.includes("'无法读取 Skill：'")) values.push('无法读取 Skill：detail');
    if (file.endsWith('compose.mjs') && source.includes("'无法核对 Codex 选项：'")) values.push('无法核对 Codex 选项：detail');
    if (file.endsWith('rpc.mjs') && source.includes("'Codex 连接已关闭（'")) values.push('Codex 连接已关闭（1）');
    for (const value of new Set(values)) {
      if (value.startsWith(' ')) continue;
      found.push({ file, value: completeDiagnostic(value) });
    }
  }
  return found;
}

export function collectIssues() {
  const issues = [];
  for (const file of ['ui.js', 'organization.js', 'markdown.js', 'mentions.js', 'i18n.js', 'history-tools.js'].map(name => 'service/public/' + name)) {
    for (const key of extractTKeys(read(file))) {
      if (!translated(key)) issues.push(file + ': t(' + JSON.stringify(key) + ') has no English translation');
    }
  }
  for (const key of extractHtmlStrings(read('service/public/index.html'))) {
    if (!translated(key)) issues.push('service/public/index.html: ' + JSON.stringify(key) + ' has no English translation');
  }
  for (const file of ['service/public/ui.js', 'service/public/organization.js', 'service/public/markdown.js']) {
    for (const key of mappedUiStrings(read(file))) {
      if (!hasEnglish(key) && !translated(key + '{0}') && !hasEnglish(key + 'detail') && !hasEnglish(key.trim() + ' detail')) {
        issues.push(file + ': mapped string ' + JSON.stringify(key) + ' has no English translation');
      }
    }
  }
  for (const { file, value } of diagnosticStrings()) {
    if (!hasEnglish(value) && !hasEnglish(value + 'detail')) {
      issues.push(file + ': diagnostic string ' + JSON.stringify(value) + ' has no English translation');
    }
  }
  if (!read('service/public/ui.js').includes("t('从左侧新建群聊，或恢复已归档的群聊。')")) {
    issues.push('service/public/ui.js: empty-state hint is not wrapped in t(...)');
  }
  return issues;
}

export function checkI18n() {
  const issues = collectIssues();
  if (issues.length) {
    const error = new Error(issues.length + ' i18n issue(s):\n' + issues.join('\n'));
    error.issues = issues;
    throw error;
  }
  return { keys: Object.keys(english).length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = checkI18n();
    console.log('i18n check passed (' + result.keys + ' English translations)');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
