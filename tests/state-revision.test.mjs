import test from 'node:test';
import assert from 'node:assert/strict';
import { startService } from './helpers.mjs';

test('/api/state returns a full snapshot without revision and stays compatible', async t => {
  const service = await startService(t);
  const first = await service.request('/api/state?room=1');
  assert.equal(first.response.status, 200);
  assert.equal(first.json.roomId, 1);
  assert.ok(Array.isArray(first.json.messages));
  assert.ok(first.json.revision);
  assert.equal(first.json.unchanged, undefined);
});

test('/api/state sinceRevision returns unchanged when idle and a full snapshot after a change', async t => {
  const service = await startService(t);
  const first = await service.request('/api/state?room=1');
  const revision = first.json.revision;
  const idle = await service.request('/api/state?room=1&sinceRevision=' + encodeURIComponent(revision));
  assert.equal(idle.response.status, 200);
  assert.deepEqual(idle.json, { unchanged: true, revision });
  assert.ok(idle.text.length < first.text.length);

  const renamed = await service.request('/api/group/rename?room=1', {
    method: 'POST',
    body: { name: 'RevisionRoom' }
  });
  assert.equal(renamed.response.status, 200);

  const changed = await service.request('/api/state?room=1&sinceRevision=' + encodeURIComponent(revision));
  assert.equal(changed.response.status, 200);
  assert.equal(changed.json.unchanged, undefined);
  assert.equal(changed.json.groups[0].name, 'RevisionRoom');
  assert.notEqual(changed.json.revision, revision);

  const idleAgain = await service.request('/api/state?room=1&sinceRevision=' + encodeURIComponent(changed.json.revision));
  assert.deepEqual(idleAgain.json, { unchanged: true, revision: changed.json.revision });
});

test('/api/state If-None-Match returns 304 when the revision is current', async t => {
  const service = await startService(t);
  const first = await service.request('/api/state?room=1');
  const matched = await service.request('/api/state?room=1', {
    headers: { 'If-None-Match': '"' + first.json.revision + '"' }
  });
  assert.equal(matched.response.status, 304);
  assert.equal(matched.text, '');
});
