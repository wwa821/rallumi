import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const lsofCandidates = ['lsof', '/usr/sbin/lsof', '/usr/bin/lsof'];

export const repoRoot = fileURLToPath(new URL('..', import.meta.url));
export const serviceRoot = path.join(repoRoot, 'service');
export const pluginJson = path.join(repoRoot, 'plugins', 'rallumi', '.codex-plugin', 'plugin.json');

export async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
    server.on('error', reject);
  });
}

export async function makeTempDir(prefix = 'rallumi-test-') {
  return await mkdtemp(path.join(tmpdir(), prefix));
}

export async function writeToken(dir) {
  const token = randomBytes(32).toString('hex');
  const tokenFile = path.join(dir, 'connection');
  await writeFile(tokenFile, token + '\n', { mode: 0o600 });
  return { token, tokenFile };
}

export async function waitFor(predicate, { timeoutMs = 4000, intervalMs = 50 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await delay(intervalMs);
  }
  return predicate();
}

export function isSafePid(pid) {
  return Number.isInteger(pid) && pid > 0;
}

export function signalPid(pid, signal) {
  if (!isSafePid(pid)) {
    throw new Error('refusing to signal unsafe pid: ' + pid);
  }
  process.kill(pid, signal);
}

const trackedChildren = new Set();

export function trackChild(child) {
  if (!child) return child;
  trackedChildren.add(child);
  child.once('exit', () => trackedChildren.delete(child));
  return child;
}

function killPid(pid, signal = 'SIGKILL') {
  if (!isSafePid(pid)) return;
  try { process.kill(pid, signal); } catch {}
}

function killDirectChildren(pid) {
  if (!isSafePid(pid)) return;
  const listed = spawnSync('pgrep', ['-P', String(pid)], {
    encoding: 'utf8', timeout: 1000, killSignal: 'SIGKILL'
  });
  if (listed.status !== 0 || !listed.stdout) return;
  for (const value of listed.stdout.split(/\s+/)) {
    const childPid = Number(value);
    if (!isSafePid(childPid)) continue;
    killDirectChildren(childPid);
    killPid(childPid, 'SIGKILL');
  }
}

function killTestTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !isSafePid(child.pid)) return;
  if (process.platform === 'win32') {
    const result = spawnSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
      ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 3000 });
    if (result.status === 0) return;
  } else {
    killDirectChildren(child.pid);
  }
  try { child.kill('SIGKILL'); } catch {}
}

process.on('exit', () => {
  for (const child of trackedChildren) killTestTree(child);
});

function runWithHardTimeout(binary, args, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const child = trackChild(spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] }));
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      finish(reject, Object.assign(new Error(binary + ' timed out'), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', error => finish(reject, error));
    child.once('exit', (code, signal) => {
      if (code === 0) finish(resolve, { stdout, stderr });
      else finish(reject, Object.assign(new Error(binary + ' exited ' + code), {
        code, status: code, signal, stdout, stderr
      }));
    });
  });
}

async function execLsof(args) {
  let lastError;
  for (const binary of lsofCandidates) {
    if (binary !== 'lsof' && !existsSync(binary)) continue;
    try {
      return await runWithHardTimeout(binary, args, 3000);
    } catch (error) {
      lastError = error;
      if (error.code === 'ENOENT') continue;
      throw error;
    }
  }
  const missing = lastError || new Error('lsof is not available');
  missing.code = missing.code || 'ENOENT';
  throw missing;
}

export async function listenerPid(port) {
  try {
    const { stdout } = await execLsof(['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']);
    const pid = Number(String(stdout).trim().split('\n')[0]);
    return isSafePid(pid) ? pid : null;
  } catch {
    return null;
  }
}

export async function requireListenerPid(port) {
  const pid = await listenerPid(port);
  if (!isSafePid(pid)) {
    throw new Error('could not determine listener pid for port ' + port);
  }
  return pid;
}

export async function sqliteHandles(child) {
  if (process.platform === 'win32') {
    const response = once(child, 'message', { signal: AbortSignal.timeout(3000) });
    child.send('sqlite-handles');
    return (await response)[0];
  }
  if (!isSafePid(child.pid)) throw new Error('refusing to inspect unsafe pid: ' + child.pid);
  const { stdout } = await execLsof(['-p', String(child.pid)]);
  return stdout.split('\n').filter(line => line.includes('room.sqlite')).length;
}

export async function portIsListening(port, host = '127.0.0.1') {
  return await new Promise(resolve => {
    const socket = connect({ port, host });
    const finish = open => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(300, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export function spawnService({ port, dataDir, tokenFile, workspace }) {
  const child = trackChild(spawn(process.execPath, [path.join(serviceRoot, 'server.mjs')], {
    env: {
      ...process.env,
      HOME: dataDir,
      USERPROFILE: dataDir,
      LOCALAPPDATA: dataDir,
      CODEX_HOME: path.join(dataDir, '.codex'),
      RALLUMI_LOG_DIR: '',
      ROOM_PORT: String(port),
      ROOM_DATA: dataDir,
      ROOM_WORKSPACE: workspace || dataDir,
      RALLUMI_TOKEN_FILE: tokenFile,
      ROOM_CODEX: path.join(dataDir, 'unavailable-codex')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  }));
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  child.output = () => ({ stdout, stderr });
  return child;
}

export async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  killTestTree(child);
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    delay(1000)
  ]);
}

export async function authorizedFetch(origin, token, route, options = {}) {
  return fetch(origin + route, {
    ...options,
    headers: {
      Authorization: 'Bearer ' + token,
      Connection: 'close',
      ...(options.headers || {})
    }
  });
}

export async function ensureDir(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
}

export async function startService(t, { codex } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi-test-'));
  const workspace = path.join(dir, 'workspace');
  const data = path.join(dir, 'data');
  await mkdir(workspace, { recursive: true });
  await mkdir(data, { recursive: true });
  const token = randomBytes(32).toString('hex');
  const tokenFile = path.join(dir, 'connection');
  await writeFile(tokenFile, token + '\n', { mode: 0o600 });
  const port = await freePort();
  const windows = process.platform === 'win32';
  const args = [path.join(repoRoot, 'service/server.mjs')];
  if (windows) args.unshift('--import', new URL('./fixtures/sqlite-handles.mjs', import.meta.url).href);
  const child = trackChild(spawn(process.execPath, args, {
    env: {
      ...process.env,
      CODEX_HOME: path.join(dir, '.codex'),
      RALLUMI_LOG_DIR: '',
      ROOM_WORKSPACE: workspace,
      ROOM_DATA: data,
      ROOM_PORT: String(port),
      RALLUMI_TOKEN_FILE: tokenFile,
      ROOM_CODEX: codex || path.join(dir, 'unavailable-codex')
    },
    stdio: windows ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe']
  }));
  let output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const origin = 'http://127.0.0.1:' + port;
  const headers = { Authorization: 'Bearer ' + token };
  const started = Date.now();
  while (Date.now() - started < 8000) {
    if (child.exitCode != null) throw new Error('service exited early: ' + output);
    try {
      const response = await fetch(origin + '/api/health', { headers, signal: AbortSignal.timeout(300) });
      if (response.ok) break;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  t.after(() => stopChild(child));
  async function request(route, { method = 'GET', body, headers: extra } = {}) {
    const response = await fetch(origin + route, {
      method,
      headers: {
        ...headers,
        ...(method === 'POST' ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
        ...extra
      },
      body: body === undefined ? undefined : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)
    });
    const text = await response.text();
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { response, text, json };
  }
  const ready = Date.now();
  while (Date.now() - ready < 8000) {
    const state = await request('/api/state?room=1');
    if (state.response.ok && state.json?.roomId) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return { child, dir, data, origin, token, port, request, output: () => output };
}
