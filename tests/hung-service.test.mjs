import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { repoRoot } from './helpers.mjs';

const execFileAsync = promisify(execFile);

async function listenerPid() {
  try {
    const { stdout } = await execFileAsync('lsof', ['-nP', '-iTCP:4321', '-sTCP:LISTEN', '-t'], {
      timeout: 2000
    });
    return Number(stdout.trim().split('\n')[0]) || 0;
  } catch {
    return 0;
  }
}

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

test('plugin restarts a hung local service after repeated health failures', async t => {
  if (await listenerPid()) {
    t.skip('port 4321 is already in use');
    return;
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi-hung-'));
  const workspace = path.join(dir, 'workspace');
  const data = path.join(dir, 'data');
  await mkdir(workspace, { recursive: true });
  await mkdir(data, { recursive: true });
  const token = randomBytes(32).toString('hex');
  const tokenFile = path.join(dir, 'connection');
  await writeFile(tokenFile, token + '\n', { mode: 0o600 });
  const env = {
    ...process.env,
    ROOM_WORKSPACE: workspace,
    ROOM_DATA: data,
    ROOM_PORT: '4321',
    RALLUMI_TOKEN_FILE: tokenFile,
    RALLUMI_LOG_DIR: path.join(dir, 'logs'),
    ROOM_CODEX: 'codex'
  };
  const service = spawn(process.execPath, [path.join(repoRoot, 'service/server.mjs')], {
    env, stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(() => {
    if (service.exitCode == null) service.kill('SIGKILL');
  });
  const started = Date.now();
  while (Date.now() - started < 8000) {
    try {
      const response = await fetch('http://127.0.0.1:4321/api/health', {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(300)
      });
      if (response.ok) break;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const originalPid = await listenerPid();
  assert.equal(originalPid, service.pid);

  const plugin = spawn(process.execPath, [path.join(repoRoot, 'plugins/rallumi/server.mjs')], {
    env, stdio: ['pipe', 'pipe', 'pipe']
  });
  t.after(() => {
    if (plugin.exitCode == null) plugin.kill('SIGTERM');
    const pid = service.pid;
    try { process.kill(originalPid, 'SIGKILL'); } catch {}
    try { if (pid) process.kill(pid, 'SIGKILL'); } catch {}
  });

  rpc(plugin, 'initialize', { protocolVersion: '2025-11-25' }, 1);
  await waitForId(plugin, 1, 5000);

  async function chatRequest(id) {
    rpc(plugin, 'tools/call', {
      name: 'rallumi_chat_request',
      arguments: { route: '/api/state?room=1', method: 'GET' }
    }, id);
    return waitForId(plugin, id, 20000);
  }

  const healthy = await chatRequest(2);
  assert.equal(healthy.result._meta.status, 200);

  process.kill(originalPid, 'SIGSTOP');
  let recovered = false;
  for (let id = 3; id <= 8; id++) {
    const reply = await chatRequest(id);
    const status = reply.result?._meta?.status;
    const pid = await listenerPid();
    if (status === 200 && pid && pid !== originalPid) {
      recovered = true;
      break;
    }
  }
  assert.equal(recovered, true, 'hung service should be terminated and replaced');
  try { process.kill(originalPid, 'SIGKILL'); } catch {}
});
