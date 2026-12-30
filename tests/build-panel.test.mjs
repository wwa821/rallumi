import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bundlePanel, parseBuildArgs, resolveEsbuild, verifyPanelHtml } from '../plugins/rallumi/build-panel.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = path.join(root, 'service/public');

test('build-panel resolves local esbuild when the path argument is omitted', () => {
  const resolved = resolveEsbuild();
  assert.ok(path.isAbsolute(resolved));
  assert.equal(path.basename(resolved), process.platform === 'win32' ? 'esbuild.exe' : 'esbuild');
  const parsed = parseBuildArgs([]);
  assert.equal(parsed.publicDir, publicDir);
  assert.equal(parsed.esbuild, undefined);
  const compat = parseBuildArgs([publicDir, '/tmp/custom-esbuild']);
  assert.equal(compat.esbuild, '/tmp/custom-esbuild');
});

test('verifyPanelHtml requires inlined CSS and JS', async () => {
  const styleCss = await readFile(path.join(publicDir, 'style.css'), 'utf8');
  const transport = await readFile(path.join(root, 'plugins/rallumi/panel-transport.js'), 'utf8');
  assert.throws(
    () => verifyPanelHtml('<html><link rel="stylesheet" href="/style.css"></html>', { styleCss, transport }),
    /CSS was not inlined/
  );
  assert.throws(
    () => verifyPanelHtml('<html><style>' + styleCss + '</style><script src="/ui.js" type="module"></script></html>', { styleCss, transport }),
    /JavaScript was not inlined/
  );
  const html = bundlePanel({ publicDir });
  assert.equal(verifyPanelHtml(html, { styleCss, transport }), true);
  assert.match(html, /<style>/);
  assert.equal(html.includes('href="/style.css'), false);
  assert.equal(html.includes('src="/ui.js'), false);
});

test('check:panel rebuilds to the committed chat.html', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'plugins/rallumi/build-panel.mjs'), '--check'], {
    cwd: root,
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('legacy CLI accepts an explicit esbuild executable and a Unicode source path', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi 面板 '));
  try {
    for (const name of ['index.html', 'style.css']) {
      await writeFile(path.join(dir, name), await readFile(path.join(publicDir, name)));
    }
    await writeFile(path.join(dir, 'ui.js'), 'console.log(1)');
    const html = bundlePanel({ publicDir: dir, esbuild: resolveEsbuild() });
    assert.throws(() => bundlePanel({ publicDir: dir, esbuild: path.join(dir, 'missing') }), { code: 'ENOENT' });
    assert.match(html, /console\.log\(1\)/);
    assert.match(html, /rallumi_chat_request/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
