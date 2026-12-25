import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafePid, signalPid } from './helpers.mjs';

test('signal helpers refuse pid 0, negative pids, and non-integers', () => {
  assert.equal(isSafePid(0), false);
  assert.equal(isSafePid(-1), false);
  assert.equal(isSafePid(1.5), false);
  assert.equal(isSafePid(null), false);
  assert.throws(() => signalPid(0, 'SIGSTOP'), /unsafe pid/);
  assert.throws(() => signalPid(-9, 'SIGKILL'), /unsafe pid/);
  assert.throws(() => signalPid(undefined, 'SIGTERM'), /unsafe pid/);
});
