import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
if (!version) throw new Error('package.json is missing version');

const pluginPath = path.join(root, 'plugins/rallumi/.codex-plugin/plugin.json');
const plugin = JSON.parse(readFileSync(pluginPath, 'utf8'));
const transportPath = path.join(root, 'plugins/rallumi/panel-transport.js');
const transport = readFileSync(transportPath, 'utf8');
const transportMatch = transport.match(/appInfo:\{name:'Rallumi',version:'([^']+)'\}/);

const mismatches = [];
if (plugin.version !== version) mismatches.push(`plugin.json=${plugin.version}`);
if (!transportMatch) mismatches.push('panel-transport.js is missing appInfo.version');
else if (transportMatch[1] !== version) mismatches.push(`panel-transport.js=${transportMatch[1]}`);

if (checkOnly) {
  if (mismatches.length) {
    throw new Error('Version mismatch against package.json ' + version + ': ' + mismatches.join(', '));
  }
  process.exit(0);
}

if (plugin.version !== version) {
  plugin.version = version;
  writeFileSync(pluginPath, JSON.stringify(plugin, null, 2) + '\n');
}
if (!transportMatch || transportMatch[1] !== version) {
  const next = transport.replace(
    /appInfo:\{name:'Rallumi',version:'[^']+'\}/,
    `appInfo:{name:'Rallumi',version:'${version}'}`
  );
  if (next === transport && transportMatch?.[1] !== version) {
    throw new Error('Unable to sync panel-transport.js version');
  }
  writeFileSync(transportPath, next);
}
