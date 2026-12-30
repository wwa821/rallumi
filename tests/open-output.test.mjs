import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openOutputFile } from '../service/open-output.mjs';

function fixture(platform) {
  const calls = [];
  const options = {
    platform, windowsRoot: 'C:\\Windows',
    files: { realpath: async file => file, stat: async () => ({ isFile: () => true }) },
    launch: async (...args) => calls.push(args)
  };
  return { calls, options };
}

test('Windows passes a local file as one argument to a system viewer', async () => {
  const { calls, options } = fixture('win32');
  const cwd = 'D:\\测试 目录';
  await openOutputFile('.\\图 & 表.PDF', cwd, options);
  await openOutputFile('C:/paper/source.tex', cwd, options);
  assert.deepEqual(calls, [
    ['C:\\Windows\\explorer.exe', ['D:\\测试 目录\\图 & 表.PDF']],
    ['C:\\Windows\\System32\\notepad.exe', ['C:\\paper\\source.tex']]
  ]);
});

test('Windows refuses nonlocal paths, devices, alternate streams and unsafe link targets', async () => {
  const { calls, options } = fixture('win32');
  const open = file => openOutputFile(file, 'D:\\data', options);
  for (const file of ['\\\\host\\share\\x.pdf', '//host/share/x.tex', '\\\\?\\C:\\x.pdf',
    '\\\\.\\x.pdf', 'D:relative.pdf', '\\x.pdf', 'C:/NUL.pdf', './COM1.tex', './a.txt:b.pdf', './x.pdf\0']) {
    await assert.rejects(open(file), /无效的文件路径/);
  }
  await assert.rejects(open('./x.pdf.exe'), /此文件类型只能复制路径/);
  for (const target of ['C:/x.exe', 'C:/x.tex', '\\\\host\\share\\x.pdf', 'C:/x:stream.pdf']) {
    options.files.realpath = async () => target;
    await assert.rejects(open('./x.pdf'), /文件找不到或无法打开/);
  }
  assert.deepEqual(calls, []);
});

test('macOS keeps Preview and TextEdit and rejects unsupported platforms', async () => {
  const { calls, options } = fixture('darwin');
  await openOutputFile('./图 表.pdf', '/work', options);
  await openOutputFile('/tmp/source.tex', '/work', options);
  assert.deepEqual(calls, [
    ['/usr/bin/open', ['-a', 'Preview', '/work/图 表.pdf'], { timeout: 10000 }],
    ['/usr/bin/open', ['-a', 'TextEdit', '/tmp/source.tex'], { timeout: 10000 }]
  ]);
  await assert.rejects(openOutputFile('./a.pdf', '/work', { platform: 'linux' }), /当前系统不支持/);
});

test('native file checks require an existing regular file before launch', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rallumi 输出 '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const platform = process.platform === 'win32' ? 'win32' : 'darwin';
  const open = () => openOutputFile('./中文 1.pdf', dir, { platform, launch: (...args) => calls.push(args) });
  await assert.rejects(open(), /文件找不到或无法打开/);
  await writeFile(path.join(dir, '中文 1.pdf'), 'sample');
  await open();
  assert.equal(calls.length, 1);
  assert.equal(path.basename(calls[0][1].at(-1)), '中文 1.pdf');
});

test('file cards decode Windows links and keep remote resources out of the local opener', async () => {
  // The i18n module scans the document once at import time.
  globalThis.document = { createTreeWalker: () => ({ nextNode: () => null }), querySelectorAll: () => [] };
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  try {
    const { renderMarkdown } = await import('../service/public/markdown.js');
    for (const [source, expected] of [
      ['[file](file:///C:/研究%20结果/test.pdf#L9)', 'C:/研究 结果/test.pdf'],
      ['[file](D:\\研究%20结果\\test.tex)', 'D:\\研究 结果\\test.tex'],
      [':codex-file-citation{path="D:\\研究 结果\\test.pdf"}', 'D:\\研究 结果\\test.pdf'],
      ['[file](.\\test.tex)', '.\\test.tex'],
      ['[file](file:///tmp/result.pdf)', '/tmp/result.pdf']
    ]) {
      const html = renderMarkdown(source);
      assert.ok(html.includes('data-open-file="' + expected + '"'), source);
      assert.ok(html.includes('data-copy-file="' + expected + '"'), source);
    }
    for (const link of ['file://host/share/a.pdf', '//host/share/a.pdf', 'https://example.org/a.pdf', 'C:/a.exe']) {
      assert.doesNotMatch(renderMarkdown('[file](' + link + ')'), /data-open-file/);
    }
  } finally {
    delete globalThis.document;
    delete globalThis.NodeFilter;
  }
});
