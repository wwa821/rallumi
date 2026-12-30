import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { HttpError, classifyHttpError } from '../service/http-error.mjs';
import { stopChild, trackChild } from './helpers.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('classifies validation and explicit client errors as 4xx', () => {
  assert.deepEqual(classifyHttpError(new Error('请输入消息')), {
    status: 400, message: '请输入消息', unexpected: false
  });
  assert.deepEqual(classifyHttpError(new HttpError(404, '群聊不存在或已归档')), {
    status: 404, message: '群聊不存在或已归档', unexpected: false
  });
  assert.deepEqual(classifyHttpError(new HttpError(409, '正在更新群聊会话，请稍候再试')), {
    status: 409, message: '正在更新群聊会话，请稍候再试', unexpected: false
  });
  assert.deepEqual(classifyHttpError(new HttpError(400, '请求格式无效')), {
    status: 400, message: '请求格式无效', unexpected: false
  });
});

test('classifies JSON, SQLite, and internal errors as 500', () => {
  const syntax = classifyHttpError(new SyntaxError('Unexpected token'));
  assert.equal(syntax.status, 500);
  assert.equal(syntax.unexpected, true);
  assert.equal(syntax.message, '服务器内部错误');

  const typeError = classifyHttpError(new TypeError('Cannot read properties of undefined'));
  assert.equal(typeError.status, 500);
  assert.equal(typeError.unexpected, true);

  const sqlite = new Error('SQLITE_ERROR: no such table: groups');
  sqlite.code = 'ERR_SQLITE_ERROR';
  const db = classifyHttpError(sqlite);
  assert.equal(db.status, 500);
  assert.equal(db.unexpected, true);

  const system = new Error('connect ECONNREFUSED');
  system.code = 'ECONNREFUSED';
  assert.equal(classifyHttpError(system).status, 500);
});

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
    server.on('error', reject);
  });
}

async function waitForHealth(origin, token, child) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Rallumi service exited before becoming healthy');
    try {
      const response = await fetch(origin + '/api/health', {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(300)
      });
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Rallumi service did not become healthy');
}

test('live service returns 4xx for client errors and 500 for corrupt room data', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi-http-'));
  const token = 'a'.repeat(64);
  const tokenFile = path.join(dir, 'token');
  await writeFile(tokenFile, token + '\n');
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const child = trackChild(spawn(process.execPath, [path.join(root, 'service/server.mjs')], {
    env: {
      ...process.env,
      ROOM_PORT: String(port),
      ROOM_DATA: dir,
      ROOM_WORKSPACE: dir,
      RALLUMI_TOKEN_FILE: tokenFile,
      CODEX_HOME: path.join(dir, '.codex'),
      RALLUMI_LOG_DIR: '',
      ROOM_CODEX: path.join(dir, 'unavailable-codex')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  }));
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    await stopChild(child);
    await rm(dir, { recursive: true, force: true });
  });

  await waitForHealth(origin, token, child);
  const headers = {
    Authorization: 'Bearer ' + token,
    Origin: origin,
    'Content-Type': 'application/json'
  };

  const invalidJson = await fetch(origin + '/api/groups?room=1', {
    method: 'POST', headers, body: '{not-json'
  });
  assert.equal(invalidJson.status, 400);
  assert.equal((await invalidJson.json()).error, '请求格式无效');

  const invalidName = await fetch(origin + '/api/groups?room=1', {
    method: 'POST', headers, body: JSON.stringify({ name: '' })
  });
  assert.equal(invalidName.status, 400);

  const missing = await fetch(origin + '/api/projects?room=99', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(missing.status, 404);

  const db = new DatabaseSync(path.join(dir, 'room.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS room(id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
  db.prepare('INSERT OR REPLACE INTO room(id, data) VALUES(?, ?)').run(1, '{broken');
  db.close();

  const broken = await fetch(origin + '/api/state?room=1', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(broken.status, 500);
  assert.equal((await broken.json()).error, '服务器内部错误');
  assert.match(stderr, /Rallumi 服务内部错误/);
});
