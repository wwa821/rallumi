import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stopRallumiService, portIsOpen } from '../service/lifecycle.mjs';
import { listenerPid, matchesServiceCommand } from '../service/windows-listener.mjs';
import { freePort, makeTempDir, serviceRoot, stopChild, trackChild, waitFor, writeToken } from './helpers.mjs';

test('Windows netstat only selects the exact loopback listener', () => {
  const rows = [
    '  TCP    0.0.0.0:4321       0.0.0.0:0         LISTENING    1',
    '  TCP    127.0.0.1:43210    0.0.0.0:0         LISTENING    2',
    '  TCP    127.0.0.1:4321     127.0.0.1:50234   ESTABLISHED  3',
    '  TCP    127.0.0.1:4321     0.0.0.0:0         LISTENING    0',
    '  TCP    127.0.0.1:4321     0.0.0.0:0         LISTENING    -1',
    '  TCP    127.0.0.1:4321     0.0.0.0:0         侦听         4'
  ].join('\r\n');
  assert.equal(listenerPid(rows, 4321), 4);
  assert.equal(listenerPid(rows, 50), null);
  assert.equal(listenerPid('', 4321), null);
});

test('Windows verifies node.exe and the actual script, even with spaces and Chinese characters', () => {
  const node = 'C:\\Program Files\\nodejs\\node.exe';
  const root = 'D:\\临时 文件\\Rallumi Preview\\install';
  const entry = path.win32.join(root, 'service', 'server.mjs');
  const command = '"' + node + '" "' + entry + '"';
  assert.equal(matchesServiceCommand(command, node, [root]), true);
  assert.equal(matchesServiceCommand(command, node, [path.win32.dirname(entry)]), true);
  assert.equal(matchesServiceCommand(command, 'C:\\fake\\node.exe', [root]), false);
  assert.equal(matchesServiceCommand(command, node, ['Rallumi Preview']), false);
  assert.equal(matchesServiceCommand('D:\\node.exe D:\\app\\service\\server.mjs', 'D:\\node.exe', ['D:\\app']), true);
  for (const arg of ['-e "run()" "' + entry + '"', 'other.js "' + entry + '"', '"' + entry + '.bak"', '"' + entry + '" extra']) {
    assert.equal(matchesServiceCommand('"' + node + '" ' + arg, node, [root]), false);
  }
});

if (process.platform === 'win32') {
  test('Windows refuses unknown owners and ignores a listener with the service path as an argument', async t => {
    const { token, tokenFile } = await writeToken(await makeTempDir());
    const port = await freePort();
    // Even a service-shaped health response is insufficient proof of ownership.
    const fixture = fileURLToPath(new URL('./fixtures/previous-service.mjs', import.meta.url));
    const other = trackChild(spawn(process.execPath, [fixture, path.join(serviceRoot, 'server.mjs')], {
      env: { ...process.env, ROOM_PORT: String(port), RALLUMI_TOKEN_FILE: tokenFile, RALLUMI_FIXTURE: 'stale' },
      stdio: 'ignore'
    }));
    t.after(() => stopChild(other));
    assert.equal(await waitFor(() => portIsOpen(port)), true);
    const stop = () => stopRallumiService({ port, token, hints: [serviceRoot] });
    const system = process.env.SystemRoot;
    try {
      delete process.env.SystemRoot;
      await assert.rejects(stop(), /Cannot verify the listener/);
    } finally {
      process.env.SystemRoot = system;
    }
    assert.deepEqual(await stop(), { stopped: false, occupied: true });
    assert.equal(await portIsOpen(port), true);
  });
}
