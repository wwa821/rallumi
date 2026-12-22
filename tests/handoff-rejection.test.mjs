import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Room } from '../service/room.mjs';
import { makeTempDir } from './helpers.mjs';

function run(overrides = {}) {
  const { job, ...rest } = overrides;
  return {
    cancel: false,
    asked: [],
    ...rest,
    job: { chain: [], depth: 0, ...job }
  };
}

async function openRoom() {
  const dir = await makeTempDir();
  const room = new Room(path.join(dir, 'room.sqlite'), { call: async () => ({}) }, dir);
  return room;
}

function rejectAsk(room, name, current, recipients, question) {
  assert.throws(() => room.ask(name, current, recipients, question), error => {
    rejectAsk.last = error.message;
    return true;
  });
  return rejectAsk.last;
}

test('accepted handoffs still register the same targets and question', async () => {
  const room = await openRoom();
  const current = run();
  room.ask('Coordinator', current, ['Research', 'Execution'], '  compare notes  ');
  assert.deepEqual(current.asked, [{ targets: ['Research', 'Execution'], question: 'compare notes' }]);
  room.close();
});

test('paused discussion reports that the handoff was not sent', async () => {
  const room = await openRoom();
  room.paused = true;
  assert.equal(rejectAsk(room, 'Coordinator', run(), ['Research'], 'help'), '讨论已暂停，未投递派工');
  room.close();
});

test('canceled turn reports that the handoff was not sent', async () => {
  const room = await openRoom();
  assert.equal(rejectAsk(room, 'Coordinator', run({ cancel: true }), ['Research'], 'help'), '本轮已取消，未投递派工');
  room.close();
});

test('depth limit reports the three-level cap', async () => {
  const room = await openRoom();
  const current = run({ job: { chain: ['Coordinator'], depth: 3 } });
  assert.equal(rejectAsk(room, 'Research', current, ['Execution'], 'help'), '讨论深度已达上限（3 层），未继续派工');
  const allowed = run({ job: { chain: ['Coordinator'], depth: 2 } });
  room.ask('Research', allowed, ['Execution'], 'help');
  assert.equal(allowed.asked.length, 1);
  room.close();
});

test('missing targets or an empty question keep the parse message', async () => {
  const room = await openRoom();
  assert.equal(rejectAsk(room, 'Coordinator', run(), [], 'help'), '无法识别派工，请填写成员名和具体问题');
  assert.equal(rejectAsk(room, 'Coordinator', run(), ['Research'], '   '), '无法识别派工，请填写成员名和具体问题');
  assert.equal(rejectAsk(room, 'Coordinator', run(), ['Research'], 12), '无法识别派工，请填写成员名和具体问题');
  room.close();
});

test('asking yourself names the sender', async () => {
  const room = await openRoom();
  assert.equal(rejectAsk(room, 'Coordinator', run(), ['Coordinator'], 'help'), '不能向自己派工：Coordinator');
  room.close();
});

test('unknown members are named in the rejection', async () => {
  const room = await openRoom();
  assert.equal(rejectAsk(room, 'Coordinator', run(), ['Nobody'], 'help'), '群里没有成员「Nobody」');
  room.close();
});

test('members already in the handoff chain are named', async () => {
  const room = await openRoom();
  const current = run({ job: { chain: ['Coordinator'], depth: 1 } });
  assert.equal(rejectAsk(room, 'Research', current, ['Coordinator'], 'help'), '「Coordinator」已在本次派工链中，未重复投递');
  room.close();
});

test('members already asked in this turn are named', async () => {
  const room = await openRoom();
  const current = run({ asked: [{ targets: ['Research'], question: 'first' }] });
  assert.equal(rejectAsk(room, 'Coordinator', current, ['Research'], 'again'), '本轮已经向「Research」提问过');
  room.close();
});

test('the first matching cause is reported when several apply', async () => {
  const room = await openRoom();
  room.paused = true;
  const current = run({ cancel: true, job: { chain: [], depth: 3 } });
  assert.equal(rejectAsk(room, 'Coordinator', current, ['Nobody'], ''), '讨论已暂停，未投递派工');
  room.paused = false;
  assert.equal(rejectAsk(room, 'Coordinator', current, ['Nobody'], ''), '本轮已取消，未投递派工');
  current.cancel = false;
  assert.equal(rejectAsk(room, 'Coordinator', current, ['Nobody'], ''), '讨论深度已达上限（3 层），未继续派工');
  current.job.depth = 0;
  assert.equal(rejectAsk(room, 'Coordinator', current, ['Nobody'], ''), '无法识别派工，请填写成员名和具体问题');
  assert.equal(rejectAsk(room, 'Coordinator', current, ['Coordinator', 'Nobody'], 'help'), '不能向自己派工：Coordinator');
  room.close();
});

test('malformed /ask lines keep the parse message', async () => {
  const room = await openRoom();
  const current = run();
  const result = room.extractHandoff('Coordinator', current, 'Need help\n/ask Research', null);
  assert.equal(result.error, '无法识别派工，请填写成员名和具体问题');
  assert.equal(result.answer, 'Need help\n/ask Research');
  room.close();
});

test('extractHandoff surfaces the specific ask rejection', async () => {
  const room = await openRoom();
  const current = run();
  const result = room.extractHandoff('Coordinator', current, 'Need help\n/ask Nobody please check this', null);
  assert.equal(result.error, '群里没有成员「Nobody」');
  room.close();
});

test('extractHandoff still accepts a well-formed /ask line', async () => {
  const room = await openRoom();
  const current = run();
  const result = room.extractHandoff('Coordinator', current, 'Need help\n/ask Research please check this', null);
  assert.equal(result.error, null);
  assert.equal(result.answer, 'Need help');
  assert.deepEqual(current.asked, [{ targets: ['Research'], question: 'please check this' }]);
  room.close();
});
