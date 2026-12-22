import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, writeFile, utimes, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cleanupOrphanedAttachments, storeAttachment } from '../service/attachments.mjs';
import { startService } from './helpers.mjs';

const execFileAsync = promisify(execFile);

async function exists(file) {
  try {
    await access(file, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

test('orphaned attachment cleanup keeps referenced and recent files', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi-attach-'));
  const db = new DatabaseSync(path.join(dir, 'room.sqlite'));
  db.exec('CREATE TABLE attachment(id TEXT PRIMARY KEY, room INTEGER NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, type TEXT, size INTEGER NOT NULL, created INTEGER)');
  db.exec('CREATE TABLE group_avatars(group_id INTEGER PRIMARY KEY, attachment_id TEXT NOT NULL)');
  db.exec('CREATE TABLE room(id INTEGER PRIMARY KEY, data TEXT NOT NULL)');

  const referenced = await storeAttachment(db, dir, 1, 'keep.txt', Buffer.from('keep'));
  const avatar = await storeAttachment(db, dir, 1, 'avatar.png', Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]));
  const recent = await storeAttachment(db, dir, 1, 'draft.txt', Buffer.from('draft'));
  const stale = await storeAttachment(db, dir, 1, 'stale.txt', Buffer.from('stale'));
  const referencedRow = db.prepare('SELECT * FROM attachment WHERE id=?').get(referenced.id);
  const avatarRow = db.prepare('SELECT * FROM attachment WHERE id=?').get(avatar.id);
  const staleRow = db.prepare('SELECT * FROM attachment WHERE id=?').get(stale.id);

  db.prepare('INSERT INTO room VALUES(?,?)').run(1, JSON.stringify({
    members: [{ id: 'm1', name: 'Coordinator', avatarId: avatar.id }],
    messages: [{ id: 1, author: '你', text: 'file', attachments: [{ id: referenced.id, name: 'keep.txt' }] }],
    tasks: []
  }));
  db.prepare('INSERT INTO group_avatars VALUES(?,?)').run(1, avatar.id);

  const old = Date.now() - 25 * 60 * 60 * 1000;
  db.prepare('UPDATE attachment SET created=? WHERE id=?').run(old, stale.id);
  await utimes(staleRow.path, old / 1000, old / 1000);

  const orphanPath = path.join(dir, 'attachments', 'orphan-old.bin');
  await mkdir(path.dirname(orphanPath), { recursive: true });
  await writeFile(orphanPath, 'orphan');
  await utimes(orphanPath, old / 1000, old / 1000);

  const recentOrphan = path.join(dir, 'attachments', 'orphan-recent.bin');
  await writeFile(recentOrphan, 'recent');

  await cleanupOrphanedAttachments(db, dir, { now: Date.now() });

  assert.equal(await exists(referencedRow.path), true);
  assert.equal(await exists(avatarRow.path), true);
  assert.equal(db.prepare('SELECT id FROM attachment WHERE id=?').get(referenced.id).id, referenced.id);
  assert.equal(db.prepare('SELECT id FROM attachment WHERE id=?').get(recent.id).id, recent.id);
  assert.equal(db.prepare('SELECT id FROM attachment WHERE id=?').get(stale.id), undefined);
  assert.equal(await exists(staleRow.path), false);
  assert.equal(await exists(orphanPath), false);
  assert.equal(await exists(recentOrphan), true);
  db.close();
});

test('archiving a room releases its in-memory SQLite handle', async t => {
  const service = await startService(t);
  const created = await service.request('/api/groups?room=1', { method: 'POST', body: { name: 'ArchiveMe' } });
  assert.equal(created.response.status, 201);
  const roomId = created.json.id;
  const opened = await service.request('/api/state?room=' + roomId);
  assert.equal(opened.json.roomId, roomId);

  const before = await execFileAsync('lsof', ['-p', String(service.child.pid)]);
  const beforeCount = before.stdout.split('\n').filter(line => line.includes('room.sqlite')).length;
  assert.ok(beforeCount >= 2, 'expected service and room SQLite handles, got ' + beforeCount);

  const archived = await service.request('/api/group/archive?room=' + roomId, { method: 'POST', body: {} });
  assert.equal(archived.response.status, 200);

  await new Promise(resolve => setTimeout(resolve, 100));
  const after = await execFileAsync('lsof', ['-p', String(service.child.pid)]);
  const afterCount = after.stdout.split('\n').filter(line => line.includes('room.sqlite')).length;
  assert.ok(afterCount < beforeCount, 'archived room SQLite handle should be released: before=' + beforeCount + ' after=' + afterCount);

  const restored = await service.request('/api/group/restore?room=' + roomId, { method: 'POST', body: {} });
  assert.equal(restored.response.status, 200);
  const reopened = await service.request('/api/state?room=' + roomId);
  assert.equal(reopened.json.roomId, roomId);
});
