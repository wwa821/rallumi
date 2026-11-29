import {execFile} from 'node:child_process';
import {realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);

export function outputViewer(file) {
  switch (path.extname(file).toLowerCase()) {
    case '.pdf': return 'Preview';
    case '.tex': return 'TextEdit';
    default: return null;
  }
}

export async function openOutputFile(reference,cwd) {
  if (process.platform!=='darwin') throw Error('当前系统不支持直接打开此文件');
  if (typeof reference!=='string' || reference.length>8192 || /[\x00-\x1f]/.test(reference) ||
      (!path.isAbsolute(reference) && !/^\.{1,2}\//.test(reference))) throw Error('无效的文件路径');
  const app=outputViewer(reference);
  if (!app) throw Error('此文件类型只能复制路径');
  const file=await realpath(path.resolve(cwd,reference)).catch(()=>null);
  if (!file || outputViewer(file)!==app || !(await stat(file).catch(()=>null))?.isFile()) throw Error('文件找不到或无法打开');
  try { await run('/usr/bin/open',['-a',app,file],{timeout:10000}); }
  catch { throw Error('文件找不到或无法打开'); }
}
