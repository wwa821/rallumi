import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { supportDir } from '../service/install-paths.mjs';
import { freePort, repoRoot } from './helpers.mjs';
import { installEnv, testBase } from './fixtures/install-home.mjs';

test('platform storage ignores HOME on Windows and keeps macOS Application Support', () => {
  const dir = local => supportDir({ platform: 'win32', env: { HOME: 'D:\\other', LOCALAPPDATA: local } });
  assert.equal(dir('D:\\中文 路径\\Local\\'), 'D:\\中文 路径\\Local');
  assert.equal(dir('D:/本机/Local'), 'D:\\本机\\Local');
  for (const input of [undefined, '', 'Local', '\\Local', 'D:Local', 'D:\\', 'D:/a/..', '\\\\host\\share', 'D:\\a:b']) {
    assert.throws(() => dir(input), /LOCALAPPDATA/);
  }
  assert.equal(supportDir({ platform: 'darwin', home: '/tmp/测试 目录' }), '/tmp/测试 目录/Library/Application Support');
});

const onWindows = { skip: process.platform !== 'win32' };
function runBatch(action, env, input = '\r\n') {
  return spawnSync(path.join(process.env.SystemRoot, 'System32', 'cmd.exe'),
    ['/d', '/s', '/c', '""' + action + ' Rallumi.bat""'], {
      cwd: repoRoot, env, windowsVerbatimArguments: true, windowsHide: true, input,
      encoding: 'utf8', timeout: 30000
    });
}

test('Windows launchers register one path, retain the port and require exact deletion consent', onWindows, async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'Rallumi 空格 & 测试 '));
  const base = testBase(home);
  const fake = path.join(home, 'codex app.mjs');
  const log = path.join(home, 'calls.jsonl');
  writeFileSync(fake, "import {appendFileSync} from 'node:fs'; appendFileSync(" +
    JSON.stringify(log) + ", JSON.stringify(process.argv.slice(2))+'\\n');");
  const env = { ...process.env, ...installEnv(home), RALLUMI_CODEX_CLI: fake,
    ROOM_PORT: String(await freePort()), PATH: path.dirname(process.execPath) + ';' + process.env.PATH };
  const install = runBatch('Install', env);
  assert.equal(install.status, 0, install.stdout + install.stderr);
  assert.match(install.stdout, /安装完成/);
  const calls = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls.slice(-2), [
    ['plugin', 'marketplace', 'add', path.join(base, 'install'), '--json'],
    ['plugin', 'add', 'rallumi@rallumi-preview', '--json']
  ]);
  const config = () => JSON.parse(readFileSync(path.join(base, 'install', 'plugins', 'rallumi', '.mcp.json'))).mcpServers.rallumi;
  assert.equal(config().env.ROOM_CODEX, fake);
  assert.equal(config().env.ROOM_DATA, path.join(base, 'data'));
  assert.equal(config().env.USERPROFILE, home);
  assert.equal(config().env.CODEX_HOME, env.CODEX_HOME);
  assert.equal(config().command, process.execPath);
  const port = env.ROOM_PORT;
  delete env.ROOM_PORT;
  assert.equal(runBatch('Install', env).status, 0);
  assert.equal(config().env.ROOM_PORT, port);
  // After keep-data removal there is no installed port to discover.
  env.ROOM_PORT = port;
  assert.notEqual(runBatch('Uninstall', env, 'DELETE\r\n').status, 0);
  assert.equal(existsSync(path.join(base, 'install')), true);
  assert.equal(runBatch('Uninstall', env).status, 0);
  assert.equal(existsSync(path.join(base, 'install')), false);
  assert.equal(existsSync(path.join(base, 'connection')), true);
  assert.equal(runBatch('Uninstall', env, 'DELETE ALL RALLUMI DATA\r\n').status, 0);
  assert.equal(existsSync(base), false);
});

test('Windows refuses a corrupt cached Node executable before running it', onWindows, () => {
  const home = mkdtempSync(path.join(tmpdir(), 'Rallumi runtime '));
  const base = testBase(home);
  mkdirSync(path.join(base, 'runtime'), { recursive: true });
  writeFileSync(path.join(base, 'runtime', 'node.exe'), 'not node');
  const env = { ...process.env, ...installEnv(home), PATH: path.join(process.env.SystemRoot, 'System32') };
  const run = runBatch('Install', env);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr + run.stdout, /SHA-256 mismatch/);
  assert.equal(existsSync(path.join(base, 'install')), false);
});

test('Windows leaves installed files untouched when a new port is busy', onWindows, async t => {
  const busy = createServer(socket => socket.destroy());
  await new Promise(resolve => busy.listen(0, '127.0.0.1', resolve));
  t.after(() => busy.close());
  const home = mkdtempSync(path.join(tmpdir(), 'rallumi port '));
  const env = { ...process.env, ...installEnv(home), ROOM_PORT: String(busy.address().port) };
  const marker = path.join(testBase(home), 'install', 'service', 'old.txt');
  mkdirSync(path.dirname(marker), { recursive: true });
  writeFileSync(marker, 'keep');
  const setup = spawnSync(process.execPath, [path.join(repoRoot, 'setup.mjs'), process.execPath],
    { env, windowsHide: true, encoding: 'utf8', timeout: 20000 });
  assert.notEqual(setup.status, 0);
  assert.match(setup.stderr, /is in use/);
  assert.equal(busy.listening, true);
  assert.equal(readFileSync(marker, 'utf8'), 'keep');
});
