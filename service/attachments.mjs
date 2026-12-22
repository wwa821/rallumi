import {randomUUID} from 'node:crypto';
import {mkdir, writeFile, readFile, unlink, readdir, stat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';

export const maxAttachment = 20 * 1024 * 1024;

function imageType(buffer) {
  if (buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (buffer.subarray(0,3).equals(Buffer.from([255,216,255]))) return 'image/jpeg';
  if (buffer.toString('ascii',0,4)==='RIFF' && buffer.toString('ascii',8,12)==='WEBP') return 'image/webp';
  if (['GIF87a','GIF89a'].includes(buffer.toString('ascii',0,6))) return 'image/gif';
  return null;
}

export async function storeAttachment(db, dir, room, filename, body) {
  const name = path.basename(String(filename || '附件').replaceAll('\\','/')).replace(/[\u0000-\u001f\u007f]/g,'').slice(0,180) || '附件';
  const id = randomUUID();
  const type = imageType(body);
  const ext = type ? '.'+type.split('/')[1].replace('jpeg','jpg') : path.extname(name).replace(/[^.\w-]/g,'').slice(0,16);
  const folder = path.resolve(dir,'attachments');
  await mkdir(folder,{recursive:true,mode:0o700});
  const storedPath = path.join(folder,id+ext);
  await writeFile(storedPath,body,{flag:'wx',mode:0o600});
  db.prepare('INSERT INTO attachment(id,room,name,path,type,size,created) VALUES(?,?,?,?,?,?,?)')
    .run(id,room,name,storedPath,type,body.length,Date.now());
  return {id,name,image:!!type,size:body.length};
}

export const attachmentGraceMs = 24 * 60 * 60 * 1000;

function collectAttachmentRefs(db) {
  const ids = new Set();
  const paths = new Set();
  const remember = value => {
    if (!value) return;
    if (typeof value === 'string' && value.includes(path.sep)) paths.add(path.resolve(value));
    else ids.add(String(value));
  };
  try {
    for (const row of db.prepare('SELECT attachment_id FROM group_avatars').all()) remember(row.attachment_id);
  } catch {}
  for (const row of db.prepare('SELECT data FROM room').all()) {
    let data;
    try { data = JSON.parse(row.data); } catch { continue; }
    for (const member of data.members || []) remember(member.avatarId);
    for (const message of data.messages || []) {
      for (const file of message.attachments || []) {
        remember(file.id);
        if (file.path) paths.add(path.resolve(file.path));
      }
    }
    for (const task of data.tasks || []) {
      for (const file of task.files || []) {
        remember(file.id);
        if (file.path) paths.add(path.resolve(file.path));
      }
    }
  }
  return {ids, paths};
}

async function fileTime(filePath, fallback) {
  if (Number.isFinite(fallback) && fallback > 0) return fallback;
  try { return (await stat(filePath)).mtimeMs; } catch { return 0; }
}

async function removeStoredFile(filePath, folder) {
  const resolved = path.resolve(filePath);
  if (resolved !== folder && !resolved.startsWith(folder + path.sep)) return;
  try { await unlink(resolved); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function cleanupOrphanedAttachments(db, dir, {graceMs = attachmentGraceMs, now = Date.now()} = {}) {
  const folder = path.resolve(dir, 'attachments');
  const {ids, paths} = collectAttachmentRefs(db);
  const removed = [];
  let rows = [];
  try { rows = db.prepare('SELECT * FROM attachment').all(); } catch { rows = []; }
  for (const row of rows) {
    const stored = path.resolve(row.path);
    if (ids.has(row.id) || paths.has(stored)) continue;
    if (now - await fileTime(stored, row.created) < graceMs) continue;
    db.prepare('DELETE FROM attachment WHERE id=?').run(row.id);
    await removeStoredFile(stored, folder);
    removed.push(row.id);
  }
  if (!existsSync(folder)) return removed;
  const known = new Set(rows.filter(row => !removed.includes(row.id)).map(row => path.resolve(row.path)));
  for (const name of await readdir(folder)) {
    const stored = path.join(folder, name);
    if (known.has(stored) || paths.has(stored)) continue;
    if (now - await fileTime(stored) < graceMs) continue;
    await removeStoredFile(stored, folder);
    removed.push(name);
  }
  return removed;
}

export function getAttachment(db, room, id) {
  return db.prepare('SELECT * FROM attachment WHERE id=? AND room=?').get(id,room);
}

export async function serveAttachment(res, file) {
  const contents = await readFile(file.path);
  res.writeHead(200,{
    'Content-Type': file.type || 'application/octet-stream',
    'X-Content-Type-Options':'nosniff',
    'Content-Disposition': (file.type ? 'inline' : 'attachment')+"; filename*=UTF-8''"+encodeURIComponent(file.name).replace(/['()]/g,c=>'%'+c.charCodeAt(0).toString(16)),
    'Cache-Control':'private, max-age=3600'
  });
  res.end(contents);
}
