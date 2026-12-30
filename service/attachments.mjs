import {randomUUID} from 'node:crypto';
import {mkdir, writeFile, readFile, unlink, lstat} from 'node:fs/promises';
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
  // A non-ASCII extension can sanitize to a lone dot, which Windows drops.
  const storedPath = path.join(folder,id+(process.platform === 'win32' && ext === '.' ? '' : ext));
  await writeFile(storedPath,body,{flag:'wx',mode:0o600});
  try {
    db.prepare('INSERT INTO attachment(id,room,name,path,type,size,created) VALUES(?,?,?,?,?,?,?)')
      .run(id,room,name,storedPath,type,body.length,Date.now());
  } catch (error) {
    await unlink(storedPath).catch(() => {});
    throw error;
  }
  return {id,name,image:!!type,size:body.length};
}

export const attachmentGraceMs = 24 * 60 * 60 * 1000;

function referenceKey(filename) {
  const absolute = path.resolve(filename);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

function collectAttachmentRefs(db) {
  const ids = new Set();
  const paths = new Set();
  const remember = value => {
    if (!value) return;
    if (typeof value === 'string' && (value.includes(path.sep) || value.includes('/'))) paths.add(referenceKey(value));
    else ids.add(String(value));
  };
  function rememberFiles(files) {
    for (const file of files || []) {
      if (typeof file === 'string') remember(file);
      else {
        remember(file.id);
        remember(file.path);
      }
    }
  }
  for (const row of db.prepare('SELECT attachment_id FROM group_avatars').all()) remember(row.attachment_id);
  for (const row of db.prepare('SELECT data FROM room').all()) {
    let data;
    try { data = JSON.parse(row.data); } catch { throw Error('Invalid room data during attachment cleanup'); }
    if (!Array.isArray(data?.members) || !Array.isArray(data?.messages)) {
      throw Error('Incomplete room data during attachment cleanup');
    }
    for (const member of data.members) remember(member.avatarId);
    for (const message of data.messages) rememberFiles(message.attachments);
    for (const task of data.tasks || []) rememberFiles(task.files);
    for (const retry of Object.values(data.retries || {})) rememberFiles(retry.job?.attachments);
  }
  return {ids, paths};
}

const storedFilename = /^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})(?:\.[\w-]{0,15})?$/i;

export async function cleanupOrphanedAttachments(db, dir, {graceMs = attachmentGraceMs, now = Date.now()} = {}) {
  const folder = path.resolve(dir, 'attachments');
  try {
    if (!(await lstat(folder)).isDirectory()) return [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  // Only expire registered uploads with a known creation time. An incomplete
  // reference scan or a failed transaction must leave every file in place.
  const removed = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    const rows = db.prepare('SELECT * FROM attachment WHERE created > 0 AND created <= ?').all(now - graceMs);
    const {ids, paths} = collectAttachmentRefs(db);
    const forget = db.prepare('DELETE FROM attachment WHERE id=?');
    for (const row of rows) {
      const stored = path.resolve(row.path);
      if (ids.has(row.id) || paths.has(referenceKey(stored))) continue;
      if (path.dirname(stored) !== folder || storedFilename.exec(path.basename(stored))?.[1] !== row.id) continue;
      forget.run(row.id);
      removed.push(row);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  let failure;
  for (const row of removed) {
    try {
      await unlink(path.resolve(row.path));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      // Keep a failed deletion eligible for retry without scanning unknown files.
      db.prepare('INSERT OR IGNORE INTO attachment(id,room,name,path,type,size,created) VALUES(?,?,?,?,?,?,?)')
        .run(row.id,row.room,row.name,row.path,row.type,row.size,row.created);
      failure ??= error;
    }
  }
  if (failure) throw failure;
  return removed.map(row => row.id);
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
