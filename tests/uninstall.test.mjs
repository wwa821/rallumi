import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, writeFile, symlink, lstat, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { installEnv, testBase } from './fixtures/install-home.mjs';
import path from 'node:path';
import {
  authorizedFetch, freePort, repoRoot, spawnService, stopChild, waitFor
} from './helpers.mjs';

const uninstaller = path.join(repoRoot, 'Uninstall Rallumi.command');
const installerSetup = path.join(repoRoot, 'setup.mjs');
const windows = process.platform === 'win32';

async function exists(file) {
  try {
    await access(file, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function makeHome() {
  const home = await mkdtemp(path.join(tmpdir(), 'rallumi 卸载 '));
  const base = testBase(home);
  const codexHome = path.join(home, '.codex');
  await mkdir(path.join(base, 'install', 'service'), { recursive: true });
  await mkdir(path.join(base, 'install', 'plugins', 'rallumi'), { recursive: true });
  await mkdir(path.join(base, 'runtime'), { recursive: true });
  await mkdir(path.join(base, 'logs'), { recursive: true });
  await mkdir(path.join(base, 'data'), { recursive: true });
  await mkdir(path.join(base, 'workspace'), { recursive: true });
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(base, 'install', 'service', 'server.mjs'), 'program');
  await writeFile(path.join(base, 'runtime', 'node'), 'runtime');
  await writeFile(path.join(base, 'logs', 'service.log'), 'log');
  await writeFile(path.join(base, 'data', 'keep-room.txt'), 'user room data');
  await writeFile(path.join(base, 'workspace', 'keep-work.txt'), 'user workspace');
  await writeFile(path.join(base, 'connection'), 'a'.repeat(64) + '\n', { mode: 0o600 });
  await writeFile(path.join(codexHome, 'keep-codex.txt'), 'codex data');
  return { home, base, codexHome };
}

async function writeFakeCodex(home) {
  const bin = path.join(home, 'bin');
  const log = path.join(home, 'codex-commands.log');
  await mkdir(bin, { recursive: true });
  if (windows) {
    const cli = path.join(bin, 'codex.mjs');
    await writeFile(cli, `import { appendFileSync } from 'node:fs';
      appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n');`);
    return { bin, log, cli };
  }
  const script = `#!/bin/zsh
print -r -- "$*" >> ${JSON.stringify(log)}
if [[ "$1" == plugin && "$2" == --help ]]; then exit 0; fi
if [[ "$1" == plugin && "$2" == add && "$3" == --help ]]; then exit 0; fi
if [[ "$1" == plugin && "$2" == remove && "$3" == --help ]]; then exit 0; fi
if [[ "$1" == plugin && "$2" == marketplace && "$3" == --help ]]; then exit 0; fi
if [[ "$1" == plugin && "$2" == marketplace && "$3" == remove && "$4" == --help ]]; then exit 0; fi
if [[ "$1" == plugin && "$2" == remove ]]; then exit 0; fi
if [[ "$1" == plugin && "$2" == marketplace && "$3" == remove ]]; then exit 0; fi
exit 0
`;
  const cli = path.join(bin, 'codex');
  await writeFile(cli, script, { mode: 0o755 });
  await chmod(cli, 0o755);
  return { bin, log, cli };
}

function runUninstall(home, args, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const entry = windows ? [path.join(repoRoot, 'scripts/windows.mjs'), 'uninstall'] : [uninstaller];
    const child = spawn(windows ? process.execPath : 'zsh', [...entry, ...args], {
      env: {
        ...process.env,
        ...installEnv(home),
        CODEX_HOME: extraEnv.CODEX_HOME || path.join(home, '.codex'),
        RALLUMI_CODEX_CLI: '',
        PATH: [path.dirname(process.execPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin'].join(path.delimiter),
        ROOM_PORT: extraEnv.ROOM_PORT || process.env.ROOM_PORT || '4321',
        ...extraEnv
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('exit', code => resolve({ code, output }));
    child.on('error', reject);
  });
}

async function runSetup(home) {
  const port = await freePort();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [installerSetup, process.execPath], {
      env: { ...process.env, ROOM_PORT: String(port), ...installEnv(home) },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('exit', code => code === 0 ? resolve(output) : reject(new Error(output || 'setup failed: ' + code)));
  });
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.listen(port, '127.0.0.1', resolve);
    server.on('error', reject);
  });
}

function closeServer(server) {
  return new Promise(resolve => server.close(() => resolve()));
}

test('default uninstall keeps group data and unregisters the plugin through Codex', async () => {
  const { home, base, codexHome } = await makeHome();
  const fake = await writeFakeCodex(home);
  const port = String(await freePort());
  const result = await runUninstall(home, ['--yes'], {
    RALLUMI_CODEX_CLI: fake.cli,
    ROOM_PORT: port
  });
  assert.equal(result.code, 0, result.output);
  assert.equal(await exists(path.join(base, 'install')), false);
  assert.equal(await exists(path.join(base, 'runtime')), false);
  assert.equal(await exists(path.join(base, 'logs')), false);
  assert.equal(await readFile(path.join(base, 'data', 'keep-room.txt'), 'utf8'), 'user room data');
  assert.equal(await readFile(path.join(base, 'workspace', 'keep-work.txt'), 'utf8'), 'user workspace');
  assert.equal(await readFile(path.join(base, 'connection'), 'utf8'), 'a'.repeat(64) + '\n');
  assert.equal(await readFile(path.join(codexHome, 'keep-codex.txt'), 'utf8'), 'codex data');
  const commands = await readFile(fake.log, 'utf8');
  assert.match(commands, /plugin remove rallumi@rallumi-preview --json/);
  assert.match(commands, /plugin marketplace remove rallumi-preview --json/);
});

test('confirmed deletion removes Rallumi data and leaves Codex home alone', async () => {
  const { home, base, codexHome } = await makeHome();
  const fake = await writeFakeCodex(home);
  const port = String(await freePort());
  const refused = await runUninstall(home, ['--yes', '--delete-data'], {
    RALLUMI_CODEX_CLI: fake.cli,
    ROOM_PORT: port
  });
  assert.notEqual(refused.code, 0, refused.output);
  assert.equal(await exists(path.join(base, 'data', 'keep-room.txt')), true);
  assert.equal(await exists(path.join(base, 'install')), true);

  const result = await runUninstall(home, ['--yes', '--delete-data', '--confirm-delete-data', 'DELETE ALL RALLUMI DATA'], {
    RALLUMI_CODEX_CLI: fake.cli,
    ROOM_PORT: port
  });
  assert.equal(result.code, 0, result.output);
  assert.equal(await exists(base), false);
  assert.equal(await readFile(path.join(codexHome, 'keep-codex.txt'), 'utf8'), 'codex data');
});

test('uninstall leaves an unrelated listener running and still removes program files', async () => {
  const { home, base } = await makeHome();
  const port = await freePort();
  const unrelated = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('not rallumi');
  });
  await listen(unrelated, port);
  try {
    const result = await runUninstall(home, ['--yes'], { ROOM_PORT: String(port) });
    assert.equal(result.code, 0, result.output);
    assert.equal(unrelated.listening, true);
    const probe = await fetch('http://127.0.0.1:' + port + '/');
    assert.equal(await probe.text(), 'not rallumi');
    assert.equal(await exists(path.join(base, 'install')), false);
    assert.equal(await exists(path.join(base, 'data', 'keep-room.txt')), true);
  } finally {
    await closeServer(unrelated);
  }
});

test('uninstall stops a running Rallumi service and a later reinstall reuses kept data', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'rallumi-reinstall-home-'));
  await runSetup(home);
  const base = testBase(home);
  await writeFile(path.join(base, 'data', 'keep-room.txt'), 'kept after uninstall');
  await writeFile(path.join(base, 'workspace', 'keep-work.txt'), 'workspace kept');
  const token = (await readFile(path.join(base, 'connection'), 'utf8')).trim();
  const port = await freePort();
  const child = spawnService({
    port,
    dataDir: path.join(base, 'data'),
    tokenFile: path.join(base, 'connection'),
    workspace: path.join(base, 'workspace')
  });
  try {
    const origin = 'http://127.0.0.1:' + port;
    const ready = await waitFor(async () => {
      try { return (await authorizedFetch(origin, token, '/api/health')).ok; }
      catch { return false; }
    });
    assert.equal(ready, true, child.output().stderr);
    const result = await runUninstall(home, ['--yes'], { ROOM_PORT: String(port) });
    assert.equal(result.code, 0, result.output);
    assert.equal(await waitFor(async () => child.exitCode != null), true);
    assert.equal(await exists(path.join(base, 'install')), false);
    assert.equal(await readFile(path.join(base, 'data', 'keep-room.txt'), 'utf8'), 'kept after uninstall');
  } finally {
    await stopChild(child);
  }

  await runSetup(home);
  assert.equal(await exists(path.join(base, 'install', 'service', 'server.mjs')), true);
  assert.equal(await readFile(path.join(base, 'data', 'keep-room.txt'), 'utf8'), 'kept after uninstall');
  assert.equal(await readFile(path.join(base, 'workspace', 'keep-work.txt'), 'utf8'), 'workspace kept');
  assert.equal((await readFile(path.join(base, 'connection'), 'utf8')).trim(), token);
});

test('uninstall refuses a missing or unexpected Rallumi folder', async () => {
  const missingHome = await mkdtemp(path.join(tmpdir(), 'rallumi-missing-home-'));
  const missing = await runUninstall(missingHome, ['--yes'], { ROOM_PORT: String(await freePort()) });
  assert.notEqual(missing.code, 0, missing.output);

  const home = await mkdtemp(path.join(tmpdir(), 'rallumi-symlink-home-'));
  const outside = await mkdtemp(path.join(tmpdir(), 'rallumi-outside-'));
  await writeFile(path.join(outside, 'secret.txt'), 'do not delete');
  await mkdir(path.dirname(testBase(home)), { recursive: true });
  await symlink(outside, testBase(home), windows ? 'junction' : 'dir');
  const linked = await runUninstall(home, ['--yes'], { ROOM_PORT: String(await freePort()) });
  assert.notEqual(linked.code, 0, linked.output);
  assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'do not delete');
  const stats = await lstat(testBase(home));
  assert.equal(stats.isSymbolicLink(), true);
});

test('uninstall without Codex still removes program files and explains manual plugin removal', async () => {
  const { home, base } = await makeHome();
  const result = await runUninstall(home, ['--yes'], {
    ROOM_PORT: String(await freePort())
  });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /Codex was not found/);
  assert.match(result.output, /remove the Rallumi plugin/);
  assert.equal(await exists(path.join(base, 'install')), false);
  assert.equal(await exists(path.join(base, 'data', 'keep-room.txt')), true);
});
