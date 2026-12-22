import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function readVersion(file) {
  if (!existsSync(file)) return '';
  try {
    const version = JSON.parse(readFileSync(file, 'utf8')).version;
    return typeof version === 'string' ? version.trim() : '';
  } catch {
    return '';
  }
}

export function loadVersion() {
  const candidates = [
    path.join(here, '..', 'package.json'),
    path.join(here, '..', 'plugins', 'rallumi', '.codex-plugin', 'plugin.json')
  ];
  for (const file of candidates) {
    const version = readVersion(file);
    if (version) return version;
  }
  throw new Error('无法读取 Rallumi 版本');
}

export const version = loadVersion();
