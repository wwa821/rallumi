import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, sqliteSettings, SQLITE_BUSY_TIMEOUT_MS } from '../service/sqlite.mjs';
import { Room } from '../service/room.mjs';
import {
  authorizedFetch, freePort, makeTempDir, serviceRoot, spawnService, stopChild, trackChild, waitFor, writeToken
} from './helpers.mjs';

test('openDatabase enables WAL and busy_timeout', async () => {
  const dir = await makeTempDir();
  const db = openDatabase(path.join(dir, 'room.sqlite'));
  const settings = sqliteSettings(db);
  assert.equal(settings.journalMode, 'wal');
  assert.equal(settings.busyTimeout, SQLITE_BUSY_TIMEOUT_MS);
  db.close();
});

test('Room connections use WAL and busy_timeout', async () => {
  const dir = await makeTempDir();
  const room = new Room(path.join(dir, 'room.sqlite'), { call: async () => ({}) }, dir);
  const settings = sqliteSettings(room.db);
  assert.equal(settings.journalMode, 'wal');
  assert.equal(settings.busyTimeout, SQLITE_BUSY_TIMEOUT_MS);
  room.db.close();
});

test('busy_timeout lets a second writer wait instead of failing immediately', async t => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'room.sqlite');
  const db = openDatabase(dbPath);
  db.exec('CREATE TABLE t(id INTEGER)');
  db.close();

  const sqliteUrl = pathToFileURL(path.join(serviceRoot, 'sqlite.mjs')).href;
  const readyFile = path.join(dir, 'locked');
  const holder = trackChild(spawn(process.execPath, ['--input-type=module', '-e', `
    import { writeFileSync } from 'node:fs';
    import { openDatabase } from ${JSON.stringify(sqliteUrl)};
    const db = openDatabase(${JSON.stringify(dbPath)});
    db.exec('BEGIN IMMEDIATE');
    db.prepare('INSERT INTO t VALUES(1)').run();
    writeFileSync(${JSON.stringify(readyFile)}, '1');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    db.exec('COMMIT');
    db.close();
  `], { stdio: ['ignore', 'pipe', 'pipe'] }));
  holder.stdout.resume();
  holder.stderr.resume();

  t.after(() => stopChild(holder));
  const locked = await waitFor(async () => {
    try { await access(readyFile); return true; }
    catch { return false; }
  });
  assert.equal(locked, true);
  const writer = openDatabase(dbPath);
  const started = Date.now();
  writer.prepare('INSERT INTO t VALUES(2)').run();
  const elapsed = Date.now() - started;
  const rows = writer.prepare('SELECT id FROM t ORDER BY id').all().map(row => row.id);
  writer.close();
  const code = await new Promise(resolve => holder.once('exit', resolve));
  assert.equal(code, 0);
  assert.deepEqual(rows, [1, 2]);
  assert.ok(elapsed >= 150, 'second writer should wait for the busy lock, elapsed=' + elapsed);
});

test('service initializes SQLite before listening and persists WAL', async () => {
  const dir = await makeTempDir();
  const { token, tokenFile } = await writeToken(dir);
  const port = await freePort();
  const child = spawnService({ port, dataDir: dir, tokenFile, workspace: dir });
  try {
    const origin = 'http://127.0.0.1:' + port;
    const ready = await waitFor(async () => {
      try {
        const response = await authorizedFetch(origin, token, '/api/health');
        return response.ok;
      } catch {
        return false;
      }
    });
    assert.equal(ready, true, child.output().stderr);
    const health = await (await authorizedFetch(origin, token, '/api/health')).json();
    assert.equal(health.app, 'rallumi-preview');
    const state = await authorizedFetch(origin, token, '/api/state?room=1');
    assert.equal(state.ok, true);
    const fileDb = new DatabaseSync(path.join(dir, 'room.sqlite'));
    assert.equal(fileDb.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    fileDb.close();
  } finally {
    await stopChild(child);
  }
});

test('database open failure exits before the health port is bound', async () => {
  const dir = await makeTempDir();
  const { tokenFile } = await writeToken(dir);
  await mkdir(path.join(dir, 'room.sqlite'));
  const port = await freePort();
  const child = spawnService({ port, dataDir: dir, tokenFile, workspace: dir });
  let portOpened = false;
  const watcher = (async () => {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && child.exitCode === null) {
      try {
        const response = await fetch('http://127.0.0.1:' + port + '/api/health', { signal: AbortSignal.timeout(100) });
        if (response) portOpened = true;
      } catch {}
      await delay(30);
    }
  })();
  const code = await new Promise(resolve => child.once('exit', resolve));
  await watcher;
  assert.notEqual(code, 0);
  assert.equal(portOpened, false);
});
