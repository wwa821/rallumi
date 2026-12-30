import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);

export function outputViewer(file,platform=process.platform) {
  const windows=platform==='win32';
  switch ((windows ? path.win32 : path.posix).extname(file).toLowerCase()) {
    case '.pdf': return windows ? 'explorer.exe' : 'Preview';
    case '.tex': return windows ? 'System32\\notepad.exe' : 'TextEdit';
    default: return null;
  }
}

function localWindowsPath(file) {
  // Exclude UNC and device paths, alternate data streams and reserved names.
  return /^[a-z]:[\\/]/i.test(file) && !/[:*?"<>|]/.test(file.slice(2)) &&
    !/[\\/](?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:[.\\/]|$)/i.test(file);
}

async function startViewer(command,args) {
  // The viewer can stay open for the entire editing session.
  const child=spawn(command,args,{stdio:'ignore'});
  await once(child,'spawn');
  child.unref();
}

export async function openOutputFile(reference,cwd,{
  platform=process.platform, files=fs, windowsRoot=process.env.SystemRoot,
  launch=platform==='win32' ? startViewer : run
}={}) {
  const windows=platform==='win32';
  if (!windows && platform!=='darwin') throw Error('当前系统不支持直接打开此文件');
  const paths=windows ? path.win32 : path.posix;
  const allowed=windows ? /^(?:[a-z]:|\.{1,2})[\\/]/i : /^(?:\/|\.{1,2}\/)/;
  if (typeof reference!=='string' || reference.length>8192 || /[\x00-\x1f]/.test(reference) ||
      !allowed.test(reference)) throw Error('无效的文件路径');
  const candidate=paths.resolve(cwd,reference);
  if (windows && !localWindowsPath(candidate)) throw Error('无效的文件路径');
  const app=outputViewer(reference,platform);
  if (!app) throw Error('此文件类型只能复制路径');
  const file=await files.realpath(candidate).catch(()=>null);
  if (!file || (windows && !localWindowsPath(file)) || outputViewer(file,platform)!==app ||
      !(await files.stat(file).catch(()=>null))?.isFile()) throw Error('文件找不到或无法打开');
  try {
    if (windows) await launch(paths.join(windowsRoot,app),[file]);
    else await launch('/usr/bin/open',['-a',app,file],{timeout:10000});
  }
  catch { throw Error('文件找不到或无法打开'); }
}
