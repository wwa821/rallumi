import { spawnSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { checkInstallPaths, installBase } from '../service/install-paths.mjs';

const root = path.resolve(import.meta.dirname, '..');
const plugin = 'rallumi@rallumi-preview';
const phrase = 'DELETE ALL RALLUMI DATA';

function cli(file, ...args) {
  if (!file || !path.isAbsolute(file) || !/\.(exe|m?js)$/i.test(file) || !existsSync(file)) return false;
  const script = /\.m?js$/i.test(file);
  const result = spawnSync(script ? process.execPath : file, script ? [file, ...args] : args, {
    windowsHide: true, timeout: 60000, stdio: 'ignore'
  });
  return result.status === 0;
}

function findCodex(install) {
  const works = file => install ? cli(file, 'plugin', 'add', '--help') &&
    cli(file, 'plugin', 'marketplace', 'add', '--help') : cli(file, 'plugin', '--help');
  if ('RALLUMI_CODEX_CLI' in process.env) {
    const file = process.env.RALLUMI_CODEX_CLI;
    return works(file) ? file : undefined;
  }
  // A Store installation need not expose an app execution alias on PATH.
  const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const store = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); (Get-AppxPackage OpenAI.Codex).InstallLocation'
  ], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (store.status === 0 && store.stdout.trim()) {
    const file = path.join(store.stdout.trim(), 'app', 'resources', 'codex.exe');
    if (works(file)) return file;
  }
  for (const item of (process.env.PATH || '').split(path.delimiter)) {
    const dir = item.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    for (const entry of ['codex.exe', 'node_modules/@openai/codex/bin/codex.js']) {
      const file = path.join(dir, entry);
      if (works(file)) return file;
    }
  }
}

function run(node, script, ...args) {
  const result = spawnSync(node, [path.join(root, script), ...args], { stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw Error('Rallumi ' + script + ' failed. / 操作失败，请检查上方提示。');
}

async function uninstallOptions(args) {
  if (args[0] === '--yes') {
    if (args.length === 1) return ['--keep-data'];
    if (args.length === 4 && args[1] === '--delete-data' && args[2] === '--confirm-delete-data' && args[3] === phrase) {
      return args.slice(1);
    }
  } else if (!args.length) {
    console.log('Enter keeps groups, attachments, workspace and connection. / 回车卸载并保留数据和连接凭证。');
    console.log('Delete all Rallumi data? Type / 如需删除全部 Rallumi 数据，请输入 ' + phrase);
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await prompt.question('> ');
      if (answer === '') return ['--keep-data'];
      if (answer === phrase) return ['--delete-data', '--confirm-delete-data', answer];
    } finally { prompt.close(); }
  }
  throw Error('Confirmation failed. Nothing removed. / 确认失败，未删除任何文件。');
}

async function main([action, ...args]) {
  if (process.platform !== 'win32' || !['install', 'uninstall'].includes(action)) throw Error('Windows only');
  const base = installBase();
  checkInstallPaths(base);
  const portable = args[0] === '--portable';
  if (portable) args.shift();
  if (action === 'install') {
    const codex = findCodex(true);
    if (!codex) throw Error('Update Codex or set RALLUMI_CODEX_CLI to its full executable path. / 请更新 Codex 或指定 CLI 完整路径。');
    let node = process.execPath;
    if (portable) {
      const runtime = path.join(base, 'runtime');
      mkdirSync(runtime, { recursive: true });
      node = path.join(runtime, 'node.exe');
      // The bootstrapper verified either the cached runtime or a fresh download.
      if (!existsSync(node)) copyFileSync(process.execPath, node, constants.COPYFILE_EXCL);
    }
    run(node, 'setup.mjs', codex);
    if (!cli(codex, 'plugin', 'marketplace', 'add', path.join(base, 'install'), '--json') ||
        !cli(codex, 'plugin', 'add', plugin, '--json')) {
      throw Error('Cannot register Rallumi. Check local plugin permissions. / 注册失败，请检查本地插件权限。');
    }
    console.log('Installation complete. Reopen Codex. / 安装完成，请重新打开 Codex。');
  } else {
    const options = await uninstallOptions(args);
    run(process.execPath, 'uninstall.mjs', '--stop-only');
    const codex = findCodex(false);
    if (!codex) console.warn('Codex was not found. / 未找到 Codex。');
    const removed = cli(codex, 'plugin', 'remove', plugin, '--json');
    const unregistered = cli(codex, 'plugin', 'marketplace', 'remove', 'rallumi-preview', '--json');
    if (!removed || !unregistered) {
      console.warn('If still listed, remove the Rallumi plugin and rallumi-preview source in Codex. / 如仍列出，请在 Codex 中移除插件和来源。');
    }
    run(process.execPath, 'uninstall.mjs', ...options);
    console.log(options[0] === '--keep-data' ? 'Uninstalled. Data kept. / 已卸载并保留数据。' :
      'Uninstalled. Rallumi data deleted. / 已卸载并删除 Rallumi 数据。');
  }
}

try { await main(process.argv.slice(2)); }
catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
