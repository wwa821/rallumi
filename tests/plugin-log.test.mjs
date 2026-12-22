import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  configurePluginLogger, logPluginEvent, pluginLogPath
} from '../plugins/rallumi/plugin-log.mjs';
import { logRelayFailure } from '../plugins/rallumi/relay-log.mjs';
import { createServiceLogger } from '../service/service-log.mjs';
import {
  freePort, isSafePid, makeTempDir, repoRoot, signalPid, stopChild, waitFor, writeToken
} from './helpers.mjs';

const execFileAsync = promisify(execFile);
const realPluginLog = path.join(homedir(), 'Library', 'Application Support', 'Rallumi Preview', 'logs', 'plugin.log');
const realPluginLogExisted = existsSync(realPluginLog);

function rpc(child, method, params, id) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
}

function waitForId(child, id, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      child.stdout.off('data', onData);
      reject(new Error('MCP timeout for id ' + id + ': ' + buffer));
    }, timeoutMs);
    function onData(chunk) {
      buffer += chunk;
      for (const line of buffer.split('\n')) {
        if (!line.trim()) continue;
        try {
          const message = JSON.parse(line);
          if (message.id === id) {
            clearTimeout(timer);
            child.stdout.off('data', onData);
            resolve(message);
            return;
          }
        } catch {}
      }
    }
    child.stdout.on('data', onData);
  });
}

async function stopPlugin(plugin) {
  if (!plugin) return;
  try { plugin.stdin.end(); } catch {}
  await stopChild(plugin);
}


function spawnPlugin(env) {
  const child = spawn(process.execPath, [path.join(repoRoot, 'plugins/rallumi/server.mjs')], {
    env, stdio: ['pipe', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stderrText = () => stderr;
  return child;
}

async function pluginEnv(dir, extras = {}) {
  const workspace = path.join(dir, 'workspace');
  const data = path.join(dir, 'data');
  const logs = path.join(dir, 'logs');
  await mkdir(workspace, { recursive: true });
  await mkdir(data, { recursive: true });
  const { token, tokenFile } = await writeToken(dir);
  const port = extras.port ?? await freePort();
  return {
    token,
    port,
    logs,
    env: {
      ...process.env,
      ROOM_WORKSPACE: workspace,
      ROOM_DATA: data,
      ROOM_PORT: String(port),
      RALLUMI_TOKEN_FILE: tokenFile,
      RALLUMI_LOG_DIR: logs,
      ROOM_CODEX: extras.codex || process.env.ROOM_CODEX || 'codex',
      ...extras.env
    }
  };
}

async function chatRequest(plugin, id) {
  rpc(plugin, 'tools/call', {
    name: 'rallumi_chat_request',
    arguments: { route: '/api/state?room=1', method: 'GET' }
  }, id);
  return waitForId(plugin, id, 45000);
}

test('installed layout writes plugin logs beside the Rallumi data directory', () => {
  const dataDir = path.join('/tmp', 'Rallumi Preview', 'data');
  assert.equal(
    pluginLogPath({ dataDir, serviceRoot: '/unused' }),
    path.join('/tmp', 'Rallumi Preview', 'logs', 'plugin.log')
  );
});

test('plugin log writes relay failures and keeps console output', async () => {
  const dir = await makeTempDir('rallumi-plugin-log-');
  const logs = path.join(dir, 'logs');
  const { token, tokenFile } = await writeToken(dir);
  const previous = {
    logDir: process.env.RALLUMI_LOG_DIR,
    tokenFile: process.env.RALLUMI_TOKEN_FILE,
    data: process.env.ROOM_DATA
  };
  process.env.RALLUMI_LOG_DIR = logs;
  process.env.RALLUMI_TOKEN_FILE = tokenFile;
  process.env.ROOM_DATA = path.join(dir, 'data');
  configurePluginLogger();
  const errors = [];
  const original = console.error;
  console.error = (...args) => { errors.push(args); };
  try {
    logRelayFailure(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), {
      route: '/api/state', method: 'GET'
    });
    assert.equal(errors.length, 1);
    assert.equal(errors[0][0], 'Rallumi 本机服务请求失败');
    assert.equal(errors[0][1].reason, 'network');
    const log = await readFile(path.join(logs, 'plugin.log'), 'utf8');
    assert.match(log, /^\d{4}-\d{2}-\d{2}T/);
    assert.match(log, /relay_failure/);
    assert.match(log, /reason=network/);
    assert.match(log, /route=\/api\/state/);
    assert.equal(log.includes(token), false);
    assert.equal(existsSync(realPluginLog), realPluginLogExisted);
  } finally {
    console.error = original;
    if (previous.logDir === undefined) delete process.env.RALLUMI_LOG_DIR;
    else process.env.RALLUMI_LOG_DIR = previous.logDir;
    if (previous.tokenFile === undefined) delete process.env.RALLUMI_TOKEN_FILE;
    else process.env.RALLUMI_TOKEN_FILE = previous.tokenFile;
    if (previous.data === undefined) delete process.env.ROOM_DATA;
    else process.env.ROOM_DATA = previous.data;
    configurePluginLogger();
  }
});

test('plugin log redacts tokens, authorization headers, and cookies', async () => {
  const dir = await makeTempDir('rallumi-plugin-redact-');
  const logs = path.join(dir, 'logs');
  const { token, tokenFile } = await writeToken(dir);
  process.env.RALLUMI_LOG_DIR = logs;
  process.env.RALLUMI_TOKEN_FILE = tokenFile;
  configurePluginLogger();
  logPluginEvent('relay_failure', {
    message: 'Authorization: Bearer ' + token + ' Cookie: session=' + token + ' plain ' + token
  });
  const log = await readFile(path.join(logs, 'plugin.log'), 'utf8');
  assert.equal(log.includes(token), false);
  assert.match(log, /Authorization: \[redacted\]/i);
  assert.match(log, /Cookie: \[redacted\]/i);
  configurePluginLogger();
});

test('plugin log rotates and keeps going if rename fails', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi-plugin-rotate-'));
  const logger = createServiceLogger({ logDir: dir, fileName: 'plugin.log', maxBytes: 80, keep: 2 });
  logger.write('first line '.repeat(8) + '\n');
  logger.write('second line '.repeat(8) + '\n');
  logger.write('third line '.repeat(8) + '\n');
  assert.equal(existsSync(path.join(dir, 'plugin.log')), true);
  assert.equal(existsSync(path.join(dir, 'plugin.log.1')), true);

  process.env.RALLUMI_LOG_DIR = dir;
  configurePluginLogger({ maxBytes: 80, keep: 2 });
  logPluginEvent('relay_failure', { message: 'rotate-one '.repeat(8) });
  logPluginEvent('relay_failure', { message: 'rotate-two '.repeat(8) });
  logPluginEvent('relay_failure', { message: 'rotate-three '.repeat(8) });
  assert.equal(existsSync(path.join(dir, 'plugin.log.1')), true);

  const { rm } = await import('node:fs/promises');
  await rm(path.join(dir, 'plugin.log.1'), { force: true });
  await mkdir(path.join(dir, 'plugin.log.1'), { recursive: true });
  logPluginEvent('relay_failure', { message: 'after failed rotation '.repeat(8) });
  const current = await readFile(path.join(dir, 'plugin.log'), 'utf8');
  assert.match(current, /after failed rotation|rotate-three|rotate-two/);
  configurePluginLogger();
});

test('unwritable plugin log directory does not throw or change relay logging', async () => {
  const dir = await makeTempDir('rallumi-plugin-unwritable-');
  const blocked = path.join(dir, 'not-a-directory');
  await writeFile(blocked, 'blocked');
  process.env.RALLUMI_LOG_DIR = blocked;
  configurePluginLogger();
  const errors = [];
  const original = console.error;
  console.error = (...args) => { errors.push(args); };
  try {
    logRelayFailure(new Error('fetch failed'), { route: '/api/state', method: 'GET' });
    assert.equal(errors[0][0], 'Rallumi 本机服务请求失败');
  } finally {
    console.error = original;
    configurePluginLogger();
  }
});

test('plugin process records relay and start failures without changing Codex replies', { timeout: 30000 }, async t => {
  const dir = await makeTempDir('rallumi-plugin-start-fail-');
  const setup = await pluginEnv(dir);
  await writeFile(setup.env.RALLUMI_TOKEN_FILE, 'not-a-valid-token\n', { mode: 0o600 });
  const plugin = spawnPlugin(setup.env);
  t.after(() => stopPlugin(plugin));
  rpc(plugin, 'initialize', { protocolVersion: '2025-11-25' }, 1);
  await waitForId(plugin, 1, 5000);
  const reply = await chatRequest(plugin, 2);
  assert.equal(reply.result._meta.status, 503);
  assert.match(reply.result._meta.body, /暂时无法连接 Rallumi 本机服务/);
  assert.match(plugin.stderrText(), /Rallumi 本机服务请求失败/);
  const logFile = path.join(setup.logs, 'plugin.log');
  const wrote = await waitFor(async () => existsSync(logFile));
  assert.equal(wrote, true);
  const log = await readFile(logFile, 'utf8');
  assert.match(log, /start_failed/);
  assert.match(log, /relay_failure/);
  assert.equal(log.includes(setup.token), false);
  assert.equal(existsSync(realPluginLog), realPluginLogExisted);
});

test('plugin records replacement of an outdated local service', { timeout: 30000 }, async t => {
  const dir = await makeTempDir('rallumi-plugin-stale-');
  const setup = await pluginEnv(dir);
  const stale = spawn(process.execPath, ['--input-type=module', '-e', `
    import http from 'node:http';
    const token = ${JSON.stringify(setup.token)};
    const server = http.createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer ' + token) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      if (req.method === 'GET' && req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ app: 'rallumi-preview' }));
        return;
      }
      if (req.method === 'POST' && req.url === '/api/shutdown') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        server.close(() => process.exit(0));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(${setup.port}, '127.0.0.1');
  `, path.join(repoRoot, 'service/server.mjs')], { stdio: ['ignore', 'ignore', 'inherit'] });
  t.after(() => stopChild(stale));

  const staleReady = await waitFor(async () => {
    try {
      const response = await fetch('http://127.0.0.1:' + setup.port + '/api/health', {
        headers: { Authorization: 'Bearer ' + setup.token },
        signal: AbortSignal.timeout(300)
      });
      return response.ok;
    } catch {
      return false;
    }
  });
  assert.equal(staleReady, true);
  const plugin = spawnPlugin(setup.env);
  t.after(() => stopPlugin(plugin));
  rpc(plugin, 'initialize', { protocolVersion: '2025-11-25' }, 1);
  await waitForId(plugin, 1, 5000);
  const reply = await chatRequest(plugin, 2);
  assert.equal(reply.result._meta.status, 200, plugin.stderrText());
  const log = await readFile(path.join(setup.logs, 'plugin.log'), 'utf8');
  assert.match(log, /replace_stale/);
  assert.match(log, /state=stale/);
  assert.equal(log.includes(setup.token), false);
});

test('plugin records recovery of a hung local service', { timeout: 60000 }, async t => {
  const dir = await makeTempDir('rallumi-plugin-hung-');
  const setup = await pluginEnv(dir);
  const service = spawn(process.execPath, [path.join(repoRoot, 'service/server.mjs')], {
    env: setup.env, stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(() => stopChild(service));
  const ready = await waitFor(async () => {
    try {
      const response = await fetch('http://127.0.0.1:' + setup.port + '/api/health', {
        headers: { Authorization: 'Bearer ' + setup.token },
        signal: AbortSignal.timeout(300)
      });
      return response.ok;
    } catch {
      return false;
    }
  }, { timeoutMs: 8000 });
  assert.equal(ready, true);
  assert.equal(isSafePid(service.pid), true, 'service pid must be a positive integer');
  const originalPid = service.pid;
  const plugin = spawnPlugin(setup.env);
  t.after(async () => {
    await stopPlugin(plugin);
    try { signalPid(originalPid, 'SIGKILL'); } catch {}
  });
  rpc(plugin, 'initialize', { protocolVersion: '2025-11-25' }, 1);
  await waitForId(plugin, 1, 5000);
  const healthy = await chatRequest(plugin, 2);
  assert.equal(healthy.result._meta.status, 200);
  signalPid(originalPid, 'SIGSTOP');
  let recovered = false;
  for (let id = 3; id <= 8; id++) {
    const reply = await chatRequest(plugin, id);
    const status = reply.result?._meta?.status;
    if (status !== 200) continue;
    const originalDead = await waitFor(
      () => service.exitCode != null || service.signalCode != null,
      { timeoutMs: 2000 }
    );
    if (originalDead) {
      recovered = true;
      break;
    }
  }
  assert.equal(recovered, true, 'hung service should be terminated and replaced');
  const log = await readFile(path.join(setup.logs, 'plugin.log'), 'utf8');
  assert.match(log, /recover_hung/);
  try { signalPid(originalPid, 'SIGKILL'); } catch {}
});

test('plugin records an unexpected local service exit', { timeout: 30000 }, async t => {
  const dir = await makeTempDir('rallumi-plugin-exit-');
  const setup = await pluginEnv(dir);
  const plugin = spawnPlugin(setup.env);
  t.after(() => stopPlugin(plugin));
  rpc(plugin, 'initialize', { protocolVersion: '2025-11-25' }, 1);
  await waitForId(plugin, 1, 5000);
  const started = await chatRequest(plugin, 2);
  assert.equal(started.result._meta.status, 200, plugin.stderrText());
  const serviceLog = path.join(setup.logs, 'service.log');
  const loggedPid = await waitFor(async () => {
    try {
      return / pid [1-9]\d*/.test(await readFile(serviceLog, 'utf8'));
    } catch {
      return false;
    }
  });
  assert.equal(loggedPid, true, 'service log did not record a pid');
  const servicePid = Number((await readFile(serviceLog, 'utf8')).match(/ pid ([1-9]\d*)/)[1]);
  assert.equal(isSafePid(servicePid), true, 'service pid must be a positive integer');
  signalPid(servicePid, 'SIGKILL');
  const logged = await waitFor(async () => {
    try {
      const log = await readFile(path.join(setup.logs, 'plugin.log'), 'utf8');
      return /service_exit/.test(log);
    } catch {
      return false;
    }
  });
  assert.equal(logged, true);
  const log = await readFile(path.join(setup.logs, 'plugin.log'), 'utf8');
  assert.match(log, /service_exit/);
  assert.equal(log.includes(setup.token), false);
});

test('plugin process keeps Codex replies when the log directory is unwritable', { timeout: 30000 }, async t => {
  const dir = await makeTempDir('rallumi-plugin-log-fail-');
  const setup = await pluginEnv(dir);
  const blocked = path.join(dir, 'blocked-logs');
  await writeFile(blocked, 'blocked');
  setup.env.RALLUMI_LOG_DIR = blocked;
  const plugin = spawnPlugin(setup.env);
  t.after(() => stopPlugin(plugin));
  rpc(plugin, 'initialize', { protocolVersion: '2025-11-25' }, 1);
  await waitForId(plugin, 1, 5000);
  const reply = await chatRequest(plugin, 2);
  assert.equal(reply.result._meta.status, 200, plugin.stderrText());
  assert.equal(plugin.exitCode, null);
});

test('read-only plugin log directory does not crash the plugin', { timeout: 30000 }, async t => {
  const dir = await makeTempDir('rallumi-plugin-readonly-');
  const setup = await pluginEnv(dir);
  await mkdir(setup.logs, { recursive: true });
  await chmod(setup.logs, 0o500);
  const plugin = spawnPlugin(setup.env);
  t.after(async () => {
    await chmod(setup.logs, 0o700).catch(() => {});
    await stopPlugin(plugin);
  });
  rpc(plugin, 'initialize', { protocolVersion: '2025-11-25' }, 1);
  await waitForId(plugin, 1, 5000);
  const reply = await chatRequest(plugin, 2);
  assert.equal(reply.result._meta.status, 200, plugin.stderrText());
  assert.equal(plugin.exitCode, null);
});

test('installed plugin directory can import the shared service logger', async () => {
  const dir = await makeTempDir('rallumi-plugin-install-');
  const install = path.join(dir, 'install');
  await cp(path.join(repoRoot, 'plugins'), path.join(install, 'plugins'), { recursive: true });
  await cp(path.join(repoRoot, 'service'), path.join(install, 'service'), { recursive: true });
  await cp(path.join(repoRoot, 'package.json'), path.join(install, 'package.json'));
  const moduleUrl = pathToFileURL(path.join(install, 'plugins', 'rallumi', 'plugin-log.mjs')).href;
  const logs = path.join(dir, 'logs');
  const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', `
    process.env.RALLUMI_LOG_DIR = ${JSON.stringify(logs)};
    const pluginLog = await import(${JSON.stringify(moduleUrl)});
    pluginLog.logPluginEvent('start_failed', { message: 'installed layout' });
    process.stdout.write(pluginLog.pluginLogPath());
  `]);
  assert.equal(stdout, path.join(logs, 'plugin.log'));
  const log = await readFile(path.join(logs, 'plugin.log'), 'utf8');
  assert.match(log, /start_failed/);
  assert.match(log, /installed layout/);
});
