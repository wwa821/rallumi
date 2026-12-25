import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { identityMatches, loadServiceIdentity } from '../service/identity.mjs';
import {
  ensureCurrentService, inspectRunningService, looksLikeRallumiService,
  portIsOpen, readHealth, stopRallumiService
} from '../service/lifecycle.mjs';
import {
  authorizedFetch, freePort, makeTempDir, pluginJson, repoRoot, serviceRoot,
  spawnService, stopChild, trackChild, waitFor, writeToken
} from './helpers.mjs';

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.listen(port, '127.0.0.1', resolve);
    server.on('error', reject);
  });
}

function closeServer(server) {
  return new Promise(resolve => server.close(() => resolve()));
}

test('health reports version and build identity', async () => {
  const dir = await makeTempDir();
  const { token, tokenFile } = await writeToken(dir);
  const port = await freePort();
  const child = spawnService({ port, dataDir: dir, tokenFile, workspace: dir });
  try {
    const origin = 'http://127.0.0.1:' + port;
    const ready = await waitFor(async () => {
      try { return (await authorizedFetch(origin, token, '/api/health')).ok; }
      catch { return false; }
    });
    assert.equal(ready, true, child.output().stderr);
    const health = await (await authorizedFetch(origin, token, '/api/health')).json();
    const expected = loadServiceIdentity(serviceRoot, pluginJson);
    assert.equal(health.app, 'rallumi-preview');
    assert.equal(health.version, expected.version);
    assert.equal(health.build, expected.build);
    assert.equal(identityMatches(health, expected), true);
    assert.equal(identityMatches({ app: 'rallumi-preview' }, expected), false);
    assert.equal(identityMatches({ ...health, build: 'deadbeefdeadbeef' }, expected), false);
  } finally {
    await stopChild(child);
  }
});

test('matching healthy service is reused and a mismatched service is replaced', async () => {
  const dir = await makeTempDir();
  const { token, tokenFile } = await writeToken(dir);
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const expected = loadServiceIdentity(serviceRoot, pluginJson);
  let current = spawnService({ port, dataDir: dir, tokenFile, workspace: dir });
  const children = [current];
  try {
    const ready = await waitFor(async () => {
      try { return (await authorizedFetch(origin, token, '/api/health')).ok; }
      catch { return false; }
    });
    assert.equal(ready, true, current.output().stderr);
    const firstPid = current.pid;
    let starts = 0;
    const reused = await ensureCurrentService({
      origin, port, token, expected,
      hints: [serviceRoot, repoRoot],
      start: async () => { starts += 1; }
    });
    assert.equal(reused.state, 'current');
    assert.equal(starts, 0);
    assert.equal(current.pid, firstPid);

    await stopChild(current);
    await waitFor(async () => !(await portIsOpen(port)));

    const stale = trackChild(spawn(process.execPath, ['--input-type=module', '-e', `
      import http from 'node:http';
      const token = ${JSON.stringify(token)};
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
      server.listen(${port}, '127.0.0.1');
    `, path.join(serviceRoot, 'server.mjs')], { stdio: ['ignore', 'ignore', 'ignore'] }));
    children.push(stale);
    const staleReady = await waitFor(async () => (await readHealth({ origin, token })).ok);
    assert.equal(staleReady, true);
    const staleState = await inspectRunningService({ origin, token, expected });
    assert.equal(staleState.state, 'stale');

    const replaced = await ensureCurrentService({
      origin, port, token, expected,
      hints: [serviceRoot, repoRoot],
      start: async () => {
        starts += 1;
        current = spawnService({ port, dataDir: dir, tokenFile, workspace: dir });
        children.push(current);
      }
    });
    assert.equal(starts, 1);
    assert.equal(replaced.state, 'current');
    const health = await (await authorizedFetch(origin, token, '/api/health')).json();
    assert.equal(identityMatches(health, expected), true);
    assert.notEqual(health.pid, firstPid);
  } finally {
    for (const child of children) await stopChild(child);
  }
});

test('an occupied port prevents launching a second database writer', async () => {
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const listener = http.createServer((_req, res) => res.writeHead(404).end());
  await listen(listener, port);
  try {
    let started = false;
    await assert.rejects(ensureCurrentService({
      origin, port, token: 'test', expected: loadServiceIdentity(serviceRoot, pluginJson),
      start() { started = true; throw Error('Unexpected start'); }
    }), /port is still in use/);
    assert.equal(started, false);
    assert.equal(await portIsOpen(port), true);
  } finally {
    await closeServer(listener);
  }
});

test('upgrade shutdown stops an authenticated Rallumi service and leaves unrelated listeners alone', async () => {
  const dir = await makeTempDir();
  const { token, tokenFile } = await writeToken(dir);
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const child = spawnService({ port, dataDir: dir, tokenFile, workspace: dir });
  try {
    const ready = await waitFor(async () => {
      try { return (await authorizedFetch(origin, token, '/api/health')).ok; }
      catch { return false; }
    });
    assert.equal(ready, true, child.output().stderr);
    await stopRallumiService({ port, token, hints: [serviceRoot, repoRoot], requireStopped: true });
    assert.equal(await portIsOpen(port), false);
  } finally {
    await stopChild(child);
  }

  const unrelatedPort = await freePort();
  const unrelated = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('not rallumi');
  });
  await listen(unrelated, unrelatedPort);
  try {
    const result = await stopRallumiService({
      port: unrelatedPort,
      token,
      hints: [serviceRoot],
      requireStopped: false
    });
    assert.equal(result.stopped, false);
    assert.equal(await portIsOpen(unrelatedPort), true);
    const probe = await readHealth({ origin: 'http://127.0.0.1:' + unrelatedPort, token });
    assert.equal(probe.ok, false);
  } finally {
    await closeServer(unrelated);
  }
});

test('process command matching only accepts the Rallumi node service', () => {
  assert.equal(looksLikeRallumiService('/opt/homebrew/bin/node /Users/me/Library/Application Support/Rallumi Preview/install/service/server.mjs'), true);
  assert.equal(looksLikeRallumiService('/usr/bin/python /tmp/server.mjs'), false);
  assert.equal(looksLikeRallumiService('/opt/homebrew/bin/node /tmp/other-app.mjs'), false);
  assert.equal(looksLikeRallumiService('/opt/homebrew/bin/node /tmp/unrelated/service/server.mjs'), false);
  assert.equal(looksLikeRallumiService('/opt/homebrew/bin/node /tmp/rallumi/service/server.mjs', ['/tmp/rallumi']), true);
});

test('legacy service without shutdown can still be stopped by verified pid', async () => {
  const dir = await makeTempDir();
  const { token } = await writeToken(dir);
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const script = `
    import http from 'node:http';
    const token = ${JSON.stringify(token)};
    const server = http.createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer ' + token) {
        res.writeHead(401); res.end(); return;
      }
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ app: 'rallumi-preview' }));
        return;
      }
      res.writeHead(404); res.end();
    });
    server.listen(${port}, '127.0.0.1');
    process.stdin.resume();
  `;
  const child = trackChild(spawn(process.execPath, ['--input-type=module', '-e', script, path.join(serviceRoot, 'server.mjs')], {
    stdio: ['pipe', 'ignore', 'ignore']
  }));
  try {
    const ready = await waitFor(async () => (await readHealth({ origin, token })).ok);
    assert.equal(ready, true);
    await stopRallumiService({
      port,
      token,
      hints: [serviceRoot],
      requireStopped: true
    });
    assert.equal(await portIsOpen(port), false);
  } finally {
    await stopChild(child);
  }
});
