import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Room } from '../service/room.mjs';

test('room persistence skips rewriting an unchanged snapshot', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi-room-'));
  const dbPath = path.join(dir, 'room.sqlite');
  const rpc = { onEvent: null, onLost: null, child: null, call: async () => ({}) };
  const room = new Room(dbPath, rpc, dir, 2, 'Persist');
  const first = room.persisted;
  let writes = 0;
  const original = room.db.prepare.bind(room.db);
  room.db.prepare = sql => {
    const statement = original(sql);
    if (!String(sql).includes('INSERT OR REPLACE INTO room')) return statement;
    return {
      run: (...args) => {
        writes++;
        return statement.run(...args);
      }
    };
  };
  room.save();
  room.save();
  assert.equal(writes, 0);
  room.add('系统', 'changed');
  assert.equal(writes, 1);
  assert.notEqual(room.persisted, first);
  room.close();

  const db = new DatabaseSync(dbPath);
  const saved = JSON.parse(db.prepare('SELECT data FROM room WHERE id=?').get(2).data);
  assert.equal(saved.messages.at(-1).text, 'changed');
  db.close();
});
