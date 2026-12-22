import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  freePort, isSafePid, portIsListening, repoRoot, stopChild, trackChild, waitFor
} from './helpers.mjs';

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

function childStopped(child) {
  return child.exitCode != null || child.signalCode != null;
}

test('plugin restarts a hung local service after repeated health failures', async t => {
  const port = await freePort();
  if (await portIsListening(port)) {
    t.skip('chosen port is already in use');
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
    ROOM_PORT: String(port),
    RALLUMI_TOKEN_FILE: tokenFile,
    RALLUMI_LOG_DIR: path.join(dir, 'logs'),
    ROOM_CODEX: 'codex'
  };
  const hung = trackChild(spawn(process.execPath, ['--input-type=module', '-e', `
    import http from 'node:http';
    const server = http.createServer(() => {});
    server.listen(${port}, '127.0.0.1');
  `, path.join(repoRoot, 'service/server.mjs')], {
    env, stdio: ['ignore', 'ignore', 'ignore']
  }));
  t.after(() => stopChild(hung));
  const listening = await waitFor(() => portIsListening(port), { timeoutMs: 8000 });
  assert.equal(listening, true, 'hung-service fixture did not start listening');
  assert.equal(isSafePid(hung.pid), true, 'hung listener pid must be a positive integer');

  const plugin = trackChild(spawn(process.execPath, [path.join(repoRoot, 'plugins/rallumi/server.mjs')], {
    env, stdio: ['pipe', 'pipe', 'pipe']
  }));
  plugin.stderr.on('data', () => {});
  t.after(async () => {
    try { plugin.stdin.end(); } catch {}
    await stopChild(plugin);
  });

  rpc(plugin, 'initialize', { protocolVersion: '2025-11-25' }, 1);
  await waitForId(plugin, 1, 5000);

  async function chatRequest(id) {
    rpc(plugin, 'tools/call', {
      name: 'rallumi_chat_request',
      arguments: { route: '/api/state?room=1', method: 'GET' }
    }, id);
    return waitForId(plugin, id, 45000);
  }

  let recovered = false;
  for (let id = 2; id <= 8; id++) {
    const reply = await chatRequest(id);
    const status = reply.result?._meta?.status;
    if (status !== 200) continue;
    const originalDead = await waitFor(() => childStopped(hung), { timeoutMs: 2000 });
    if (originalDead) {
      recovered = true;
      break;
    }
  }
  assert.equal(recovered, true, 'hung service should be terminated and replaced');
});
