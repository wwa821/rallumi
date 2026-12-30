import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, writeFile, utimes, access, symlink, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanupOrphanedAttachments, storeAttachment } from '../service/attachments.mjs';
import { sqliteHandles, startService } from './helpers.mjs';

async function exists(file) {
  try {
    await access(file, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function attachmentFixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi 附件-'));
  const db = new DatabaseSync(path.join(dir, 'room.sqlite'));
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  db.exec('CREATE TABLE attachment(id TEXT PRIMARY KEY, room INTEGER NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, type TEXT, size INTEGER NOT NULL, created INTEGER)');
  db.exec('CREATE TABLE group_avatars(group_id INTEGER PRIMARY KEY, attachment_id TEXT NOT NULL)');
  db.exec('CREATE TABLE room(id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
  return { db, dir };
}

test('cleanup expires only managed, unreferenced uploads with a known creation time', async t => {
  const { db, dir } = await attachmentFixture(t);

  const referenced = await storeAttachment(db, dir, 1, 'keep.txt', Buffer.from('keep'));
  const avatar = await storeAttachment(db, dir, 1, 'avatar.png', Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]));
  const recent = await storeAttachment(db, dir, 1, 'draft.txt', Buffer.from('draft'));
  const stale = await storeAttachment(db, dir, 1, 'stale.txt', Buffer.from('stale'));
  const task = await storeAttachment(db, dir, 1, 'task.txt', Buffer.from('task'));
  const retry = await storeAttachment(db, dir, 1, 'retry.txt', Buffer.from('retry'));
  const legacy = await storeAttachment(db, dir, 1, 'legacy.txt', Buffer.from('legacy'));
  const group = await storeAttachment(db, dir, 1, 'group.png', Buffer.from('group'));
  const referencedRow = db.prepare('SELECT * FROM attachment WHERE id=?').get(referenced.id);
  const avatarRow = db.prepare('SELECT * FROM attachment WHERE id=?').get(avatar.id);
  const staleRow = db.prepare('SELECT * FROM attachment WHERE id=?').get(stale.id);

  db.prepare('INSERT INTO room VALUES(?,?)').run(1, JSON.stringify({
    members: [{ id: 'm1', name: 'Coordinator', avatarId: avatar.id }],
    messages: [{ id: 1, author: '你', text: 'file', attachments: [{ id: referenced.id, name: 'keep.txt' }] }],
    tasks: [{ files: [{ path: db.prepare('SELECT path FROM attachment WHERE id=?').get(task.id).path }] }],
    retries: { pending: { job: { attachments: [retry] } } }
  }));
  db.prepare('INSERT INTO group_avatars VALUES(?,?)').run(1, group.id);

  const old = Date.now() - 25 * 60 * 60 * 1000;
  db.prepare('UPDATE attachment SET created=? WHERE id<>?').run(old, recent.id);
  db.prepare('UPDATE attachment SET created=NULL WHERE id=?').run(legacy.id);
  await utimes(staleRow.path, old / 1000, old / 1000);

  const orphanPath = path.join(dir, 'attachments', 'orphan-old.bin');
  await mkdir(path.dirname(orphanPath), { recursive: true });
  await writeFile(orphanPath, 'orphan');
  await utimes(orphanPath, old / 1000, old / 1000);

  const recentOrphan = path.join(dir, 'attachments', 'orphan-recent.bin');
  await writeFile(recentOrphan, 'recent');

  assert.deepEqual(await cleanupOrphanedAttachments(db, dir), [stale.id]);

  assert.equal(await exists(referencedRow.path), true);
  assert.equal(await exists(avatarRow.path), true);
  assert.equal(db.prepare('SELECT id FROM attachment WHERE id=?').get(referenced.id).id, referenced.id);
  assert.equal(db.prepare('SELECT id FROM attachment WHERE id=?').get(recent.id).id, recent.id);
  assert.equal(db.prepare('SELECT id FROM attachment WHERE id=?').get(stale.id), undefined);
  assert.equal(await exists(staleRow.path), false);
  assert.equal(await exists(orphanPath), true);
  assert.equal(await exists(recentOrphan), true);
});

test('cleanup recognizes task paths with forward slashes and Windows case variants', async t => {
  const { db, dir } = await attachmentFixture(t);
  const upload = await storeAttachment(db, dir, 1, 'C:\\临时 文件\\报告.文档', Buffer.from('keep'));
  assert.equal(upload.name, '报告.文档');
  const file = db.prepare('SELECT path FROM attachment WHERE id=?').get(upload.id).path;
  const windows = process.platform === 'win32';
  assert.equal(path.basename(file), upload.id + (windows ? '' : '.'));
  const reference = windows ? file.replaceAll('\\', '/').toUpperCase() : file;
  db.prepare('INSERT INTO room VALUES(?,?)').run(1, JSON.stringify({
    members: [], messages: [], tasks: [{ files: [{ path: reference }] }]
  }));
  assert.deepEqual(await cleanupOrphanedAttachments(db, dir, { graceMs: 0 }), []);
  assert.equal(await exists(file), true);
  db.exec('DELETE FROM room');
  assert.deepEqual(await cleanupOrphanedAttachments(db, dir, { graceMs: 0 }), [upload.id]);
  assert.equal(await exists(file), false);
});

test('a failed reference scan never removes old attachments', async t => {
  const { db, dir } = await attachmentFixture(t);
  const upload = await storeAttachment(db, dir, 1, 'keep.txt', Buffer.from('keep'));
  const file = db.prepare('SELECT path FROM attachment WHERE id=?').get(upload.id).path;
  const sweep = () => cleanupOrphanedAttachments(db, dir, { graceMs: 0 });
  db.exec("INSERT INTO room VALUES (1, '{bad json')");
  await assert.rejects(sweep, /Invalid room data/);
  db.exec('DELETE FROM room');
  db.exec('DROP TABLE group_avatars');
  await assert.rejects(sweep, /group_avatars/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM attachment').get().n, 1);
  db.exec('DROP TABLE attachment');
  await utimes(file, 1, 1);
  await assert.rejects(sweep, /attachment/);
  assert.equal(await exists(file), true);
});

test('cleanup does not follow a redirected attachments directory', async t => {
  const { db, dir } = await attachmentFixture(t);
  const destination = path.join(dir, 'other');
  await mkdir(destination);
  await symlink(destination, path.join(dir, 'attachments'), process.platform === 'win32' ? 'junction' : 'dir');
  const upload = await storeAttachment(db, dir, 1, 'keep.txt', Buffer.from('keep'));
  assert.deepEqual(await cleanupOrphanedAttachments(db, dir, { graceMs: 0 }), []);
  assert.equal(await exists(path.join(destination, upload.id + '.txt')), true);
});

test('failed deletions retain their registration for a later cleanup', async t => {
  const { db, dir } = await attachmentFixture(t);
  const upload = await storeAttachment(db, dir, 1, 'keep.txt', Buffer.from('keep'));
  const file = db.prepare('SELECT path FROM attachment WHERE id=?').get(upload.id).path;
  await rm(file);
  await mkdir(file);
  await assert.rejects(cleanupOrphanedAttachments(db, dir, { graceMs: 0 }));
  assert.equal(db.prepare('SELECT path FROM attachment WHERE id=?').get(upload.id).path, file);
});

test('archiving a room releases its in-memory SQLite handle', async t => {
  const service = await startService(t);
  const created = await service.request('/api/groups?room=1', { method: 'POST', body: { name: 'ArchiveMe' } });
  assert.equal(created.response.status, 201);
  const roomId = created.json.id;
  const opened = await service.request('/api/state?room=' + roomId);
  assert.equal(opened.json.roomId, roomId);

  const beforeCount = await sqliteHandles(service.child);
  assert.ok(beforeCount >= 2, 'expected service and room SQLite handles, got ' + beforeCount);

  const archived = await service.request('/api/group/archive?room=' + roomId, { method: 'POST', body: {} });
  assert.equal(archived.response.status, 200);

  await new Promise(resolve => setTimeout(resolve, 100));
  const afterCount = await sqliteHandles(service.child);
  assert.ok(afterCount < beforeCount, 'archived room SQLite handle should be released: before=' + beforeCount + ' after=' + afterCount);

  const restored = await service.request('/api/group/restore?room=' + roomId, { method: 'POST', body: {} });
  assert.equal(restored.response.status, 200);
  const reopened = await service.request('/api/state?room=' + roomId);
  assert.equal(reopened.json.roomId, roomId);
});

test('permanent deletion is confirmed, archive-only, and never reuses the group id', async t => {
  const service = await startService(t);
  const created = await service.request('/api/groups?room=1', {method:'POST',body:{name:'Disposable'}});
  assert.equal(created.response.status,201);
  const id = created.json.id;
  await service.request('/api/state?room='+id);
  const post = (route, body={}) => service.request('/api/group/'+route+'?room='+id,{method:'POST',body});
  const confirmation = {confirm:true,name:'Disposable'};
  assert.equal((await post('delete',confirmation)).response.status,409);
  assert.equal((await post('archive')).response.status,200);
  assert.equal((await post('delete')).response.status,400);
  assert.equal((await post('delete',{confirm:true,name:'Wrong group'})).response.status,400);
  assert.equal((await post('delete',confirmation)).response.status,200);
  const state = (await service.request('/api/state?room=1')).json;
  assert.ok(!state.groups.some(group=>group.id===id));
  assert.ok(!state.archivedGroups.some(group=>group.id===id));
  assert.equal((await post('restore')).response.status,404);
  const db = new DatabaseSync(path.join(service.data,'room.sqlite'),{readOnly:true});
  try {
    assert.equal(db.prepare('SELECT id FROM room WHERE id=?').get(id),undefined);
    assert.equal(db.prepare('SELECT room_id FROM group_archive WHERE room_id=?').get(id),undefined);
  } finally { db.close(); }
  const recreated = await service.request('/api/groups?room=1',{method:'POST',body:{name:'Disposable'}});
  assert.equal(recreated.response.status,201);
  assert.ok(recreated.json.id > id);
});
