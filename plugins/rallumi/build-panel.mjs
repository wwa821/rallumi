import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pluginDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(pluginDir, '../..');
const defaultPublicDir = path.join(repoRoot, 'service/public');
const chatHtmlPath = path.join(pluginDir, 'chat.html');

export function resolveEsbuild(explicit) {
  if (explicit) return explicit;
  // Windows npm shims need a shell. Run the pinned native executable directly.
  const local = process.platform === 'win32' ? `@esbuild/win32-${process.arch}/esbuild.exe` : '.bin/esbuild';
  const candidates = [
    path.join(repoRoot, 'node_modules', local),
    path.join(process.cwd(), 'node_modules', local)
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return 'esbuild';
}

export function parseBuildArgs(argv) {
  const check = argv.includes('--check');
  const positional = argv.filter(arg => arg !== '--check');
  return {
    check,
    publicDir: positional[0] ? path.resolve(positional[0]) : defaultPublicDir,
    esbuild: positional[1]
  };
}

export function verifyPanelHtml(html, { styleCss, transport } = {}) {
  if (!html.includes('<style>') || html.includes('href="/style.css') || html.includes("href='/style.css")) {
    throw new Error('Panel CSS was not inlined into chat.html');
  }
  if (styleCss && !html.includes(styleCss)) {
    throw new Error('Panel CSS contents are missing from chat.html');
  }
  if (html.includes('src="/ui.js') || html.includes("src='/ui.js") || html.includes('src="/ui.js?')) {
    throw new Error('Panel JavaScript was not inlined into chat.html');
  }
  if (!html.includes('rallumi_chat_request') || !html.includes('rallumiTransport')) {
    throw new Error('Unable to bundle the Rallumi UI');
  }
  if (transport && !html.includes(transport.trim())) {
    throw new Error('panel-transport.js was not inlined into chat.html');
  }
  return true;
}

export function bundlePanel({ publicDir = defaultPublicDir, esbuild } = {}) {
  const read = name => readFileSync(path.join(publicDir, name), 'utf8');
  const esbuildBin = resolveEsbuild(esbuild);
  const script = execFileSync(esbuildBin, [
    path.join(publicDir, 'ui.js'),
    '--bundle',
    '--minify',
    '--format=iife',
    '--log-level=error'
  ], { encoding: 'utf8', windowsHide: true });
  const transport = readFileSync(path.join(pluginDir, 'panel-transport.js'), 'utf8');
  const styleCss = read('style.css');
  const html = read('index.html')
    .replace(/<link rel="stylesheet" href="\/style\.css[^"]*">/, () => '<style>' + styleCss + '</style>')
    .replace(/<script src="\/ui\.js[^"]*" type="module"><\/script>/, () => '<script>' + transport + '</script><script>' + script + '</script>');
  verifyPanelHtml(html, { styleCss, transport });
  return html;
}

function isMain() {
  const entry = process.argv[1] && path.resolve(process.argv[1]);
  return entry === fileURLToPath(import.meta.url);
}

if (isMain()) {
  const options = parseBuildArgs(process.argv.slice(2));
  if (!options.publicDir) {
    throw new Error('Usage: node build-panel.mjs [Rallumi public directory] [esbuild executable]');
  }
  const html = bundlePanel(options);
  if (options.check) {
    const current = existsSync(chatHtmlPath) ? readFileSync(chatHtmlPath, 'utf8') : '';
    verifyPanelHtml(current, {
      styleCss: readFileSync(path.join(options.publicDir, 'style.css'), 'utf8'),
      transport: readFileSync(path.join(pluginDir, 'panel-transport.js'), 'utf8')
    });
    if (current !== html) {
      throw new Error('plugins/rallumi/chat.html is stale; run npm run build:panel');
    }
  } else {
    writeFileSync(chatHtmlPath, html);
  }
}
