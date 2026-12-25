import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Room } from '../service/room.mjs';
import { makeTempDir } from './helpers.mjs';

function openRoom(dir) {
  const room = new Room(path.join(dir, 'room.sqlite'), { call: async () => ({}) }, dir);
  const triggered = [];
  room.enqueue = (name, job) => {
    triggered.push({ name, messageId: job.messageId });
  };
  return { room, triggered };
}

test('Room.post returns the original message for a repeated clientSendId', async () => {
  const dir = await makeTempDir();
  const { room, triggered } = openRoom(dir);
  const clientSendId = 'a'.repeat(32);
  const first = room.post('hello team', { clientSendId });
  const second = room.post('hello team', { clientSendId });
  assert.equal(second, first);
  const posted = room.data.messages.filter(message => message.author === '你' && message.clientSendId === clientSendId);
  assert.equal(posted.length, 1);
  assert.equal(triggered.length, room.data.members.length);
  assert.ok(triggered.every(entry => entry.messageId === first));
  room.db.close();
});

test('Room.post still creates a new message for a different clientSendId', async () => {
  const dir = await makeTempDir();
  const { room, triggered } = openRoom(dir);
  const first = room.post('first', { clientSendId: 'b'.repeat(32) });
  const second = room.post('second', { clientSendId: 'c'.repeat(32) });
  assert.notEqual(second, first);
  assert.equal(room.data.messages.filter(message => message.author === '你').length, 2);
  assert.equal(triggered.length, room.data.members.length * 2);
  room.db.close();
});

test('retry with the same clientSendId does not retrigger members after pause', async () => {
  const dir = await makeTempDir();
  const { room, triggered } = openRoom(dir);
  const clientSendId = 'd'.repeat(32);
  const first = room.post('keep this', { clientSendId });
  const before = triggered.length;
  room.pause(true);
  const retry = room.post('keep this', { clientSendId });
  assert.equal(retry, first);
  assert.equal(triggered.length, before);
  room.db.close();
});
