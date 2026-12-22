import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { startService, waitFor } from './helpers.mjs';

const execFileAsync = promisify(execFile);
const fakeCodex = fileURLToPath(new URL('./fixtures/fake-codex.mjs', import.meta.url));
await chmod(fakeCodex, 0o755);

function groupById(snapshot, id) {
  return snapshot.groups.find(group => group.id === id);
}

async function sqliteHandles(pid) {
  const listed = await execFileAsync('lsof', ['-p', String(pid)]);
  return listed.stdout.split('\n').filter(line => line.includes('room.sqlite')).length;
}

async function openWaitingGroup(service, name = 'WaitingGroup') {
  const created = await service.request('/api/groups?room=1', { method: 'POST', body: { name } });
  assert.equal(created.response.status, 201);
  const roomId = created.json.id;
  const joined = await service.request('/api/member?room=' + roomId, {
    method: 'POST',
    body: { name: 'Worker', role: 'Execute approved work' }
  });
  assert.equal(joined.response.status, 200);
  const opened = await service.request('/api/state?room=' + roomId);
  assert.equal(opened.json.roomId, roomId);
  return roomId;
}

async function requestApproval(service, roomId) {
  const posted = await service.request('/api/message?room=' + roomId, {
    method: 'POST',
    body: { text: '@Worker please continue' }
  });
  assert.equal(posted.response.status, 200);
  const ready = await waitFor(async () => {
    const state = await service.request('/api/state?room=' + roomId);
    return state.json?.approvals?.length > 0;
  }, { timeoutMs: 8000 });
  assert.equal(ready, true, 'expected a pending approval in room ' + roomId);
  return (await service.request('/api/state?room=' + roomId)).json.approvals[0];
}

async function readEvents(origin, token, room, { timeoutMs = 4000, until } = {}) {
  const controller = new AbortController();
  const response = await fetch(origin + '/api/events?room=' + room, {
    headers: { Authorization: 'Bearer ' + token },
    signal: controller.signal
  });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const snapshots = [];
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      const chunk = await Promise.race([
        reader.read(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('sse timeout')), remaining))
      ]);
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        const line = frame.split('\n').find(entry => entry.startsWith('data: '));
        if (!line) continue;
        const snapshot = JSON.parse(line.slice(6));
        snapshots.push(snapshot);
        if (until?.(snapshot, snapshots)) return snapshots;
      }
    }
  } finally {
    controller.abort();
    try { await reader.cancel(); } catch {}
  }
  return snapshots;
}

test('snapshot lists pending approval counts only for already open rooms', async t => {
  const service = await startService(t, { codex: fakeCodex });
  const created = await service.request('/api/groups?room=1', { method: 'POST', body: { name: 'UnopenedGroup' } });
  assert.equal(created.response.status, 201);
  const unopenedId = created.json.id;

  const beforeOpen = await sqliteHandles(service.child.pid);
  const listed = await service.request('/api/state?room=1');
  assert.equal(listed.response.status, 200);
  assert.equal(groupById(listed.json, 1).pendingApprovals, 0);
  assert.equal(groupById(listed.json, unopenedId).pendingApprovals, 0);
  assert.equal(await sqliteHandles(service.child.pid), beforeOpen);

  const roomId = await openWaitingGroup(service, 'CountedGroup');
  await requestApproval(service, roomId);

  const current = await service.request('/api/state?room=1');
  assert.equal(groupById(current.json, roomId).pendingApprovals, 1);
  assert.equal(groupById(current.json, 1).pendingApprovals, 0);
  assert.equal(current.json.approvals.length, 0);
  assert.equal(current.json.archivedGroups.every(group => group.pendingApprovals === undefined), true);
});

test('another group pending approval invalidates unchanged /api/state for the open room', async t => {
  const service = await startService(t, { codex: fakeCodex });
  const roomId = await openWaitingGroup(service);
  const first = await service.request('/api/state?room=1');
  const revision = first.json.revision;
  const idle = await service.request('/api/state?room=1&sinceRevision=' + encodeURIComponent(revision));
  assert.deepEqual(idle.json, { unchanged: true, revision });

  const matched = await service.request('/api/state?room=1', {
    headers: { 'If-None-Match': '"' + revision + '"' }
  });
  assert.equal(matched.response.status, 304);

  await requestApproval(service, roomId);

  const changed = await service.request('/api/state?room=1&sinceRevision=' + encodeURIComponent(revision));
  assert.equal(changed.response.status, 200);
  assert.equal(changed.json.unchanged, undefined);
  assert.notEqual(changed.json.revision, revision);
  assert.equal(changed.json.roomId, 1);
  assert.equal(groupById(changed.json, roomId).pendingApprovals, 1);

  const etagMiss = await service.request('/api/state?room=1', {
    headers: { 'If-None-Match': '"' + revision + '"' }
  });
  assert.equal(etagMiss.response.status, 200);
  assert.equal(groupById(etagMiss.json, roomId).pendingApprovals, 1);

  const approval = (await service.request('/api/state?room=' + roomId)).json.approvals[0];
  const decided = await service.request('/api/approval?room=' + roomId, {
    method: 'POST',
    body: { id: approval.id, allow: false }
  });
  assert.equal(decided.response.status, 200);

  const cleared = await service.request('/api/state?room=1&sinceRevision=' + encodeURIComponent(changed.json.revision));
  assert.equal(cleared.json.unchanged, undefined);
  assert.equal(groupById(cleared.json, roomId).pendingApprovals, 0);
});

test('SSE /api/events for the open room broadcasts another group pending approval count', async t => {
  const service = await startService(t, { codex: fakeCodex });
  const roomId = await openWaitingGroup(service, 'BroadcastGroup');

  const events = readEvents(service.origin, service.token, 1, {
    timeoutMs: 8000,
    until: snapshot => groupById(snapshot, roomId)?.pendingApprovals === 1
  });
  await new Promise(resolve => setTimeout(resolve, 50));
  await requestApproval(service, roomId);
  const snapshots = await events;
  assert.ok(snapshots.length >= 1);
  assert.equal(snapshots[0].roomId, 1);
  const updated = snapshots.find(snapshot => groupById(snapshot, roomId)?.pendingApprovals === 1);
  assert.ok(updated, 'expected SSE snapshot with the other group pending approval count');
  assert.equal(updated.roomId, 1);
  assert.equal(updated.approvals.length, 0);
});

test('archived groups are omitted from sidebar pending approval badges', async t => {
  const service = await startService(t, { codex: fakeCodex });
  const created = await service.request('/api/groups?room=1', { method: 'POST', body: { name: 'ArchivePending' } });
  assert.equal(created.response.status, 201);
  const roomId = created.json.id;
  const opened = await service.request('/api/state?room=' + roomId);
  assert.equal(opened.json.roomId, roomId);

  const archived = await service.request('/api/group/archive?room=' + roomId, { method: 'POST', body: {} });
  assert.equal(archived.response.status, 200);

  const state = await service.request('/api/state?room=1');
  assert.equal(state.json.groups.some(group => group.id === roomId), false);
  const archivedGroup = state.json.archivedGroups.find(group => group.id === roomId);
  assert.ok(archivedGroup);
  assert.equal(archivedGroup.pendingApprovals, undefined);
});
