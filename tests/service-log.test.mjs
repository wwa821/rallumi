import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createServiceLogger, redactSecrets, resolveServiceLogPath
} from '../service/service-log.mjs';
import { version } from '../service/version.mjs';
import {
  authorizedFetch, freePort, makeTempDir, repoRoot, spawnService, stopChild, waitFor, writeToken
} from './helpers.mjs';

test('installed layout writes logs beside the Rallumi data directory', () => {
  const dataDir = path.join(tmpdir(), 'Rallumi Preview', 'data');
  assert.equal(
    resolveServiceLogPath({ dataDir, logDir: '' }),
    path.join(tmpdir(), 'Rallumi Preview', 'logs', 'service.log')
  );
});

test('custom ROOM_DATA keeps logs inside that directory', () => {
  const dataDir = path.join(tmpdir(), 'rallumi-custom-data');
  assert.equal(
    resolveServiceLogPath({ dataDir, logDir: '' }),
    path.join(dataDir, 'logs', 'service.log')
  );
});

test('redacts tokens, authorization headers, and cookies', () => {
  const token = 'a'.repeat(64);
  const text = [
    'Authorization: Bearer ' + token,
    'Cookie: session=' + token,
    'plain ' + token
  ].join('\n');
  const redacted = redactSecrets(text, [token, 'Bearer ' + token]);
  assert.equal(redacted.includes(token), false);
  assert.match(redacted, /Authorization: \[redacted\]/i);
  assert.match(redacted, /Cookie: \[redacted\]/i);
});

test('rotates the service log and keeps going if rename fails', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi-log-rotate-'));
  const logger = createServiceLogger({ logDir: dir, maxBytes: 80, keep: 2 });
  logger.write('first line '.repeat(8) + '\n');
  logger.write('second line '.repeat(8) + '\n');
  logger.write('third line '.repeat(8) + '\n');
  assert.equal(existsSync(path.join(dir, 'service.log')), true);
  assert.equal(existsSync(path.join(dir, 'service.log.1')), true);

  await rm(path.join(dir, 'service.log.1'), { force: true });
  await mkdir(path.join(dir, 'service.log.1'), { recursive: true });
  logger.write('after failed rotation '.repeat(8) + '\n');
  assert.equal(logger.enabled, true);
  const current = await readFile(path.join(dir, 'service.log'), 'utf8');
  assert.match(current, /after failed rotation|third line|second line/);
});

test('service writes a timestamped startup log without secrets', async () => {
  const dir = await makeTempDir();
  const data = path.join(dir, 'data');
  await mkdir(data, { recursive: true });
  const { token, tokenFile } = await writeToken(dir);
  const port = await freePort();
  const child = spawnService({ port, dataDir: data, tokenFile, workspace: dir });
  try {
    const origin = 'http://127.0.0.1:' + port;
    const ready = await waitFor(async () => {
      try { return (await authorizedFetch(origin, token, '/api/health')).ok; }
      catch { return false; }
    });
    assert.equal(ready, true, child.output().stderr);
    const logFile = path.join(dir, 'logs', 'service.log');
    const readyLog = await waitFor(async () => existsSync(logFile));
    assert.equal(readyLog, true);
    const log = await readFile(logFile, 'utf8');
    assert.match(log, /^\d{4}-\d{2}-\d{2}T/);
    assert.match(log, new RegExp('Rallumi service version ' + version + ' pid ' + child.pid));
    assert.match(log, /Agent 群聊 /);
    assert.equal(log.includes(token), false);
    assert.equal(log.toLowerCase().includes('bearer ' + token), false);
    const support = process.platform === 'win32' ? data : path.join(data, 'Library', 'Application Support');
    assert.equal(existsSync(path.join(support, 'Rallumi Preview', 'logs', 'service.log')), false);
  } finally {
    await stopChild(child);
  }
});

test('unwritable log directory does not crash the service', async () => {
  const dir = await makeTempDir();
  const { token, tokenFile } = await writeToken(dir);
  const blocked = path.join(dir, 'not-a-directory');
  await writeFile(blocked, 'blocked');
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(repoRoot, 'service/server.mjs')], {
    env: {
      ...process.env,
      ROOM_PORT: String(port),
      ROOM_DATA: dir,
      ROOM_WORKSPACE: dir,
      RALLUMI_TOKEN_FILE: tokenFile,
      RALLUMI_LOG_DIR: blocked,
      CODEX_HOME: path.join(dir, '.codex'),
      ROOM_CODEX: path.join(dir, 'unavailable-codex')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const origin = 'http://127.0.0.1:' + port;
    const ready = await waitFor(async () => {
      try { return (await authorizedFetch(origin, token, '/api/health')).ok; }
      catch { return false; }
    });
    assert.equal(ready, true, stderr);
    assert.equal(child.exitCode, null);
    assert.match(stderr, /Rallumi service version /);
  } finally {
    await stopChild(child);
  }
});

test('a read-only log destination does not crash the service', async () => {
  const dir = await makeTempDir();
  const logDir = path.join(dir, 'logs');
  await mkdir(logDir, { recursive: true });
  // Windows implements chmod's read-only bit on files, not directories.
  const readOnly = process.platform === 'win32' ? path.join(logDir, 'service.log') : logDir;
  if (readOnly !== logDir) await writeFile(readOnly, 'untouched');
  await chmod(readOnly, 0o500);
  const { token, tokenFile } = await writeToken(dir);
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(repoRoot, 'service/server.mjs')], {
    env: {
      ...process.env,
      ROOM_PORT: String(port),
      ROOM_DATA: dir,
      ROOM_WORKSPACE: dir,
      RALLUMI_TOKEN_FILE: tokenFile,
      RALLUMI_LOG_DIR: logDir,
      CODEX_HOME: path.join(dir, '.codex'),
      ROOM_CODEX: path.join(dir, 'unavailable-codex')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    const origin = 'http://127.0.0.1:' + port;
    const ready = await waitFor(async () => {
      try { return (await authorizedFetch(origin, token, '/api/health')).ok; }
      catch { return false; }
    });
    assert.equal(ready, true);
    assert.equal(child.exitCode, null);
    if (readOnly !== logDir) assert.equal(await readFile(readOnly, 'utf8'), 'untouched');
  } finally {
    await chmod(readOnly, 0o700).catch(() => {});
    await stopChild(child);
  }
});
