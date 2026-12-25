import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../service/version.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = file => readFileSync(path.join(root, file), 'utf8');

test('package.json is the single version source', () => {
  const pkg = JSON.parse(read('package.json'));
  const plugin = JSON.parse(read('plugins/rallumi/.codex-plugin/plugin.json'));
  const transport = read('plugins/rallumi/panel-transport.js');
  const chat = read('plugins/rallumi/chat.html');
  const pluginServer = read('plugins/rallumi/server.mjs');
  const rpc = read('service/rpc.mjs');

  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(version, pkg.version);
  assert.equal(plugin.version, pkg.version);
  assert.match(transport, new RegExp(`appInfo:\\{name:'Rallumi',version:'${pkg.version}'\\}`));
  assert.match(chat, new RegExp(`appInfo:\\{name:'Rallumi',version:'${pkg.version}'\\}`));
  assert.match(pluginServer, /version \} from '\.\.\/\.\.\/service\/version\.mjs'/);
  assert.doesNotMatch(pluginServer, /version:'0\.3\.4'/);
  assert.match(rpc, /from '\.\/version\.mjs'/);
  assert.doesNotMatch(rpc, /version:'0\.1'/);
});

test('sync-version --check accepts the current tree', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/sync-version.mjs'), '--check'], {
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
