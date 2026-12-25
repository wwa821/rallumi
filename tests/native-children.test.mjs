import test from 'node:test';
import assert from 'node:assert/strict';
import { Organization, nativeChildLimit } from '../service/organization.mjs';

function makeOrganization(children) {
  const data = { members: [{ id: 'member-1', name: 'Coordinator' }], nativeChildren: children };
  return new Organization(data, () => {});
}

test('nativeChildren retention keeps the newest settled records within the cap', () => {
  const organization = makeOrganization({});
  for (let index = 0; index < nativeChildLimit + 40; index++) {
    const id = 'child-' + String(index).padStart(3, '0');
    organization.data.nativeChildren[id] = {
      id,
      parentThreadId: 'root',
      rootMemberId: 'member-1',
      name: '子 Agent',
      status: 'completed',
      updatedAt: index + 1
    };
  }
  organization.data.nativeChildren.running = {
    id: 'running',
    parentThreadId: 'root',
    rootMemberId: 'member-1',
    name: '子 Agent',
    status: 'running',
    updatedAt: 1
  };
  organization.prune();
  const remaining = Object.values(organization.data.nativeChildren);
  assert.equal(remaining.length, nativeChildLimit);
  assert.ok(organization.data.nativeChildren.running);
  assert.equal(organization.data.nativeChildren['child-000'], undefined);
  assert.ok(organization.data.nativeChildren['child-' + String(nativeChildLimit + 39).padStart(3, '0')]);
});

test('nativeChildren pruning does not drop active records to satisfy the cap', () => {
  const organization = makeOrganization({});
  for (let index = 0; index < nativeChildLimit + 10; index++) {
    const id = 'active-' + index;
    organization.data.nativeChildren[id] = {
      id,
      parentThreadId: 'root',
      rootMemberId: 'member-1',
      name: '子 Agent',
      status: 'running',
      updatedAt: index + 1
    };
  }
  organization.prune();
  assert.equal(Object.keys(organization.data.nativeChildren).length, nativeChildLimit + 10);
});
