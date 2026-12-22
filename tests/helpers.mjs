import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

export const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
    server.on('error', reject);
  });
}

export async function startService(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi-test-'));
  const workspace = path.join(dir, 'workspace');
  const data = path.join(dir, 'data');
  await mkdir(workspace, { recursive: true });
  await mkdir(data, { recursive: true });
  const token = randomBytes(32).toString('hex');
  const tokenFile = path.join(dir, 'connection');
  await writeFile(tokenFile, token + '\n', { mode: 0o600 });
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(repoRoot, 'service/server.mjs')], {
    env: {
      ...process.env,
      ROOM_WORKSPACE: workspace,
      ROOM_DATA: data,
      ROOM_PORT: String(port),
      RALLUMI_TOKEN_FILE: tokenFile,
      ROOM_CODEX: process.env.ROOM_CODEX || 'codex'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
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
  t.after(() => {
    if (child.exitCode == null) child.kill('SIGTERM');
  });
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
