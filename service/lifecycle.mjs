import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { APP_ID, identityMatches } from './identity.mjs';
import { windowsServicePid } from './windows-listener.mjs';

const defaultTimeoutMs = 700;

export function serviceOrigin(port = Number(process.env.ROOM_PORT || 4321)) {
  return 'http://127.0.0.1:' + port;
}

export async function readHealth({ origin, token, timeoutMs = defaultTimeoutMs } = {}) {
  try {
    const headers = { Connection: 'close' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(origin + '/api/health', { headers, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { ok: false, status: response.status };
    const body = await response.json();
    return { ok: true, status: response.status, health: body };
  } catch {
    return { ok: false };
  }
}

export async function portIsOpen(port, host = '127.0.0.1') {
  const net = await import('node:net');
  return await new Promise(resolve => {
    const socket = net.connect({ port, host });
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

export function looksLikeRallumiService(command, hints = []) {
  if (!command || !command.includes('server.mjs')) return false;
  if (!/(^|[/\s])node(\s|$)/.test(command) && !command.includes('/node')) return false;
  const roots = hints.filter(hint => hint && hint.startsWith('/'));
  const entries = roots.map(root => root.replace(/\/$/, '') + (root.replace(/\/$/, '').endsWith('/service') ? '/server.mjs' : '/service/server.mjs'));
  return entries.some(entry => command.includes(entry + ' ') || command.endsWith(entry))
    || /\/Library\/Application Support\/Rallumi Preview\/install\/service\/server\.mjs(?:\s|$)/.test(command);
}

export function rallumiListenerPids(port, hints) {
  return listenerPids(port).filter(pid => looksLikeRallumiService(processCommand(pid), hints));
}

async function waitUntil(predicate, { attempts = 40, intervalMs = 100 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await predicate()) return true;
    await delay(intervalMs);
  }
  return predicate();
}

async function requestShutdown({ origin, token }) {
  try {
    const response = await fetch(origin + '/api/shutdown', {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + token,
        Origin: origin,
        Connection: 'close',
        'Content-Type': 'application/json'
      },
      body: '{}',
      signal: AbortSignal.timeout(1500)
    });
    return response.ok;
  } catch {
    return false;
  }
}

function signalPids(pids, signal) {
  for (const pid of pids) {
    if (!Number.isInteger(pid) || pid <= 0) continue;
    try { process.kill(pid, signal); } catch {}
  }
}

// On Windows a live, unrecognized listener is not entitled to a health
// request containing our bearer token. Skip this check for our own child.
export async function checkServicePort(port, hints) {
  if (process.platform === 'win32' && await portIsOpen(port) && !windowsServicePid(port, hints)) {
    throw Error('Rallumi port is still in use: ' + port + ' / 端口仍被占用');
  }
}

export async function stopRallumiService({
  port = Number(process.env.ROOM_PORT || 4321),
  token,
  hints = [],
  requireStopped = false
} = {}) {
  const origin = serviceOrigin(port);
  const windows = process.platform === 'win32';
  let owner;
  if (windows) {
    if (!(await portIsOpen(port))) return { stopped: true };
    owner = windowsServicePid(port, hints);
    if (!owner) {
      if (requireStopped) throw Error('Rallumi port is still in use: ' + port + ' / 端口仍被占用');
      return { stopped: false, occupied: true };
    }
  }
  const probe = token ? await readHealth({ origin, token }) : { ok: false };
  const authenticatedRallumi = probe.ok && probe.health?.app === APP_ID;
  if (authenticatedRallumi && token) {
    const shutdownAccepted = await requestShutdown({ origin, token });
    if (shutdownAccepted) {
      const stopped = await waitUntil(async () => !(await portIsOpen(port)), { attempts: 20, intervalMs: 100 });
      if (stopped) return { stopped: true };
    }
  } else if (!(await portIsOpen(port))) {
    return { stopped: true };
  }

  if (windows) {
    // Windows emulates SIGTERM by forcibly terminating the process. Only
    // fall back after rechecking the listener, executable and entry point.
    if (!(await portIsOpen(port))) return { stopped: true };
    if (windowsServicePid(port, hints) === owner) {
      signalPids([owner], 'SIGKILL');
      if (await waitUntil(async () => !(await portIsOpen(port)))) return { stopped: true };
    }
    throw Error('Cannot stop Rallumi on port ' + port + ' / 无法停止正在运行的 Rallumi 本机服务');
  }

  const pids = rallumiListenerPids(port, hints);
  if (!pids.length) {
    if (requireStopped || authenticatedRallumi) throw Error('无法停止正在运行的 Rallumi 本机服务');
    return { stopped: false, occupied: true };
  }
  signalPids(pids, 'SIGTERM');
  const afterTerm = await waitUntil(async () => !(await portIsOpen(port)), { attempts: 20, intervalMs: 100 });
  if (afterTerm) return { stopped: true };

  const remaining = rallumiListenerPids(port, hints);
  if (remaining.length) signalPids(remaining, 'SIGKILL');
  const afterKill = await waitUntil(async () => !(await portIsOpen(port)), { attempts: 20, intervalMs: 100 });
  if (afterKill) return { stopped: true };

  if (requireStopped || authenticatedRallumi || remaining.length || pids.length) {
    throw Error('无法停止正在运行的 Rallumi 本机服务');
  }
  return { stopped: false, occupied: await portIsOpen(port) };
}

export async function inspectRunningService({ origin, token, expected }) {
  const probe = await readHealth({ origin, token });
  if (probe.ok && identityMatches(probe.health, expected)) return { state: 'current', health: probe.health };
  if (probe.ok && probe.health?.app === APP_ID) return { state: 'stale', health: probe.health };
  if (probe.status === 401) return { state: 'unauthorized' };
  return { state: 'absent', probe };
}

export async function ensureCurrentService({
  origin,
  port,
  token,
  expected,
  hints = [],
  start,
  closing = () => false
} = {}) {
  await checkServicePort(port, hints);
  const current = await inspectRunningService({ origin, token, expected });
  if (current.state === 'current') return current;
  if (closing()) throw Error('Plugin is closing');
  if (current.state === 'stale' || current.state === 'unauthorized' || await portIsOpen(port)) {
    const result = await stopRallumiService({ port, token, hints, requireStopped: current.state === 'stale' });
    // The service opens SQLite before listening. Never launch a second writer
    // when the previous service or an unrelated app still owns the port.
    if (!result.stopped) throw Error('Rallumi port is still in use');
  }
  if (closing()) throw Error('Plugin is closing');
  await start();
  const ready = await waitUntil(async () => {
    const probe = await readHealth({ origin, token });
    return probe.ok && identityMatches(probe.health, expected);
  });
  if (!ready) throw Error('Rallumi did not start');
  return inspectRunningService({ origin, token, expected });
}
