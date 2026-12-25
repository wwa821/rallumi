import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { freePort, repoRoot } from './helpers.mjs';

async function exists(file) {
  try {
    await access(file, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function runSetup(home) {
  const port = await freePort();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(repoRoot, 'setup.mjs'), '/usr/bin/true'], {
      env: { ...process.env, ROOM_PORT: String(port), HOME: home, CODEX_HOME: path.join(home, '.codex') },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('exit', code => code === 0 ? resolve(output) : reject(new Error(output || 'setup failed: ' + code)));
  });
}

test('setup.mjs upgrade removes stale installed files and preserves user data', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'rallumi-home-'));
  const base = path.join(home, 'Library', 'Application Support', 'Rallumi Preview');
  const install = path.join(base, 'install');
  await mkdir(path.join(install, 'service'), { recursive: true });
  await mkdir(path.join(install, 'plugins', 'rallumi'), { recursive: true });
  await mkdir(path.join(base, 'data'), { recursive: true });
  await mkdir(path.join(base, 'workspace'), { recursive: true });
  await writeFile(path.join(install, 'service', 'stale-upgrade.txt'), 'remove me');
  await writeFile(path.join(install, 'plugins', 'rallumi', 'obsolete.js'), 'old plugin file');
  await writeFile(path.join(base, 'data', 'keep-room.txt'), 'user room data');
  await writeFile(path.join(base, 'workspace', 'keep-work.txt'), 'user workspace');
  await writeFile(path.join(base, 'connection'), 'a'.repeat(64) + '\n', { mode: 0o600 });

  await runSetup(home);

  assert.equal(await exists(path.join(install, 'service', 'stale-upgrade.txt')), false);
  assert.equal(await exists(path.join(install, 'plugins', 'rallumi', 'obsolete.js')), false);
  assert.equal(await exists(path.join(install, 'service', 'server.mjs')), true);
  assert.equal(await exists(path.join(install, 'plugins', 'rallumi', 'server.mjs')), true);
  assert.equal(await readFile(path.join(base, 'data', 'keep-room.txt'), 'utf8'), 'user room data');
  assert.equal(await readFile(path.join(base, 'workspace', 'keep-work.txt'), 'utf8'), 'user workspace');
  assert.equal(await readFile(path.join(base, 'connection'), 'utf8'), 'a'.repeat(64) + '\n');
  const config = JSON.parse(await readFile(path.join(install, 'plugins', 'rallumi', '.mcp.json'), 'utf8'));
  assert.equal(config.mcpServers.rallumi.env.HOME, home);
});
