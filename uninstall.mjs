import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { looksLikeRallumiService, portIsOpen, stopRallumiService } from './service/lifecycle.mjs';
import { spawnSync } from 'node:child_process';

const DELETE_CONFIRMATION = 'DELETE ALL RALLUMI DATA';
const PROGRAM_ENTRIES = ['install', 'runtime', 'logs'];
const DATA_ENTRIES = ['data', 'workspace', 'connection'];
const KNOWN_ENTRIES = new Set([...PROGRAM_ENTRIES, ...DATA_ENTRIES]);

const source = fileURLToPath(new URL('.', import.meta.url));

function fail(english, chinese) {
  const error = new Error(english + ' / ' + chinese);
  error.english = english;
  error.chinese = chinese;
  throw error;
}

function parseArgs(argv) {
  const options = {
    deleteData: false,
    confirmation: '',
    stopOnly: false,
    json: false,
    port: Number(process.env.ROOM_PORT || 4321)
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--keep-data') {
      options.deleteData = false;
      continue;
    }
    if (arg === '--stop-only') {
      options.stopOnly = true;
      continue;
    }
    if (arg === '--json') {
      options.json = true;
      continue;
    }
    if (arg === '--delete-data') {
      options.deleteData = true;
      continue;
    }
    if (arg === '--confirm-delete-data') {
      options.confirmation = argv[++index] || '';
      continue;
    }
    if (arg === '--port') {
      options.port = Number(argv[++index]);
      continue;
    }
    fail('Unknown uninstall option: ' + arg, '未知的卸载选项：' + arg);
  }
  if (!Number.isInteger(options.port) || options.port <= 0 || options.port > 65535) {
    fail('The uninstall port is invalid.', '卸载使用的端口无效。');
  }
  return options;
}

function resolvedHome() {
  const home = process.env.HOME || homedir();
  if (!home || !path.isAbsolute(home) || home === path.parse(home).root) {
    fail('HOME is missing or unexpected, so Rallumi was not uninstalled.', 'HOME 缺失或异常，未卸载 Rallumi。');
  }
  if (!existsSync(home)) {
    fail('HOME is missing or unexpected, so Rallumi was not uninstalled.', 'HOME 缺失或异常，未卸载 Rallumi。');
  }
  return realpathSync(home);
}

function expectedBase(home) {
  return path.join(home, 'Library', 'Application Support', 'Rallumi Preview');
}

function assertSafeBase(home) {
  const base = expectedBase(home);
  if (!existsSync(base)) {
    fail(
      'The Rallumi folder is missing, so nothing was removed: ' + base,
      '未找到 Rallumi 目录，未删除任何文件：' + base
    );
  }
  const stats = lstatSync(base);
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    fail(
      'The Rallumi folder is unexpected, so nothing was removed: ' + base,
      'Rallumi 目录异常，未删除任何文件：' + base
    );
  }
  const realBase = realpathSync(base);
  const support = path.join(home, 'Library', 'Application Support');
  if (!existsSync(support)) {
    fail(
      'The Rallumi folder is unexpected, so nothing was removed: ' + base,
      'Rallumi 目录异常，未删除任何文件：' + base
    );
  }
  const realSupport = realpathSync(support);
  if (path.dirname(realBase) !== realSupport || path.basename(realBase) !== 'Rallumi Preview') {
    fail(
      'The Rallumi folder is unexpected, so nothing was removed: ' + realBase,
      'Rallumi 目录异常，未删除任何文件：' + realBase
    );
  }
  const names = readdirSync(realBase);
  if (!names.some(name => KNOWN_ENTRIES.has(name))) {
    fail(
      'The Rallumi folder does not look like a Rallumi install, so nothing was removed.',
      '该目录不像 Rallumi 安装目录，未删除任何文件。'
    );
  }
  return realBase;
}

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function removeKnownEntry(base, name) {
  const target = path.join(base, name);
  let stats;
  try {
    stats = lstatSync(target);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (stats.isSymbolicLink()) {
    rmSync(target);
    return true;
  }
  const realTarget = realpathSync(target);
  if (!isInside(base, realTarget) || path.basename(realTarget) !== name) {
    fail(
      'Refusing to remove an unexpected path: ' + target,
      '拒绝删除异常路径：' + target
    );
  }
  rmSync(target, { recursive: true, force: true });
  return true;
}

function listenerPids(port) {
  for (const binary of ['lsof', '/usr/sbin/lsof', '/usr/bin/lsof']) {
    const result = spawnSync(binary, ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL'
    });
    if (result.error?.code === 'ENOENT') continue;
    if (result.status !== 0 || !result.stdout) return [];
    return [...new Set(result.stdout.split(/\s+/).map(value => Number(value)).filter(pid => Number.isInteger(pid) && pid > 0))];
  }
  return [];
}

function processCommand(pid) {
  const result = spawnSync('ps', ['-p', String(pid), '-ww', '-o', 'command='], {
    encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL'
  });
  return result.status === 0 ? result.stdout.trim() : '';
}

function rallumiStillListening(port, hints) {
  return listenerPids(port).some(pid => looksLikeRallumiService(processCommand(pid), hints));
}

async function stopService(base, port) {
  const tokenFile = path.join(base, 'connection');
  const token = existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '';
  const install = path.join(base, 'install');
  const hints = [install, path.join(install, 'service'), source, path.join(source, 'service'), 'Rallumi Preview'];
  const result = await stopRallumiService({
    port,
    token,
    hints,
    requireStopped: false
  });
  if (rallumiStillListening(port, hints)) {
    fail(
      'The Rallumi service is still running, so install files were not removed.',
      'Rallumi 服务仍在运行，未删除安装文件。'
    );
  }
  if (await portIsOpen(port)) {
    return { stopped: false, occupied: true, unrelated: true };
  }
  return { stopped: result.stopped !== false, occupied: false, unrelated: false };
}

function remainingNames(base) {
  try {
    return readdirSync(base);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.stopOnly && options.deleteData && options.confirmation !== DELETE_CONFIRMATION) {
    fail(
      'Deleting Rallumi data requires typing DELETE ALL RALLUMI DATA. Nothing was removed.',
      '删除 Rallumi 数据前必须输入 DELETE ALL RALLUMI DATA。未删除任何文件。'
    );
  }

  const home = resolvedHome();
  const base = assertSafeBase(home);
  const stop = await stopService(base, options.port);
  if (options.stopOnly) {
    if (options.json) process.stdout.write(JSON.stringify({ base, stop, stopOnly: true }) + '\n');
    return;
  }

  const removed = [];
  for (const name of PROGRAM_ENTRIES) {
    if (removeKnownEntry(base, name)) removed.push(name);
  }

  const kept = [];
  if (options.deleteData) {
    for (const name of DATA_ENTRIES) {
      if (removeKnownEntry(base, name)) removed.push(name);
    }
    if (!remainingNames(base).length) {
      rmdirSync(base);
      removed.push('base');
    }
  } else {
    for (const name of DATA_ENTRIES) {
      if (existsSync(path.join(base, name))) kept.push(name);
    }
  }

  const summary = {
    base,
    deleteData: options.deleteData,
    removed,
    kept,
    stop
  };
  if (options.json) process.stdout.write(JSON.stringify(summary) + '\n');
}

try {
  await main();
} catch (error) {
  const english = error.english || error.message || 'Rallumi uninstall failed.';
  const chinese = error.chinese || 'Rallumi 卸载失败。';
  process.stderr.write(english + '\n' + chinese + '\n');
  process.exit(1);
}
