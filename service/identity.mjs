import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { loadVersion } from './version.mjs';

export const APP_ID = 'rallumi-preview';

export function defaultPluginJson(serviceRoot) {
  return path.join(serviceRoot, '..', 'plugins', 'rallumi', '.codex-plugin', 'plugin.json');
}

export function pluginVersion(pluginJsonPath) {
  try {
    const version = JSON.parse(readFileSync(pluginJsonPath, 'utf8')).version;
    return typeof version === 'string' && version ? version : 'unknown';
  } catch {
    return 'unknown';
  }
}

function collectFiles(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (name === '.local' || name === 'node_modules' || name === '.DS_Store') continue;
    const full = path.join(dir, name);
    const stats = statSync(full);
    if (stats.isDirectory()) collectFiles(full, base, out);
    else if (stats.isFile()) out.push(path.relative(base, full));
  }
  return out;
}

export function serviceBuildId(serviceRoot) {
  const hash = createHash('sha256');
  for (const relative of collectFiles(serviceRoot)) {
    if (relative.endsWith('.sqlite') || relative.includes('.sqlite-')) continue;
    hash.update(relative.split(path.sep).join('/'));
    hash.update('\0');
    hash.update(readFileSync(path.join(serviceRoot, relative)));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

export function loadServiceIdentity(serviceRoot, pluginJsonPath = defaultPluginJson(serviceRoot)) {
  let version;
  try {
    version = loadVersion();
  } catch {
    version = pluginVersion(pluginJsonPath);
  }
  return {
    app: APP_ID,
    version,
    build: serviceBuildId(serviceRoot)
  };
}

export function identityMatches(health, expected) {
  return !!health
    && health.app === expected.app
    && health.version === expected.version
    && health.build === expected.build;
}
