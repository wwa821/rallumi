import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export function supportDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (platform !== 'win32') return path.posix.join(home, 'Library', 'Application Support');
  const local = env.LOCALAPPDATA;
  // Never derive a destructive target from cwd, a drive root, a share or HOME.
  if (!local || !/^[a-z]:[\\/]/i.test(local) || /[:\x00-\x1f]/.test(local.slice(2)) ||
      path.win32.resolve(local).length <= 3) {
    throw Error('Invalid LOCALAPPDATA. / 本机应用数据目录无效。');
  }
  return path.win32.resolve(local);
}

export function installBase() {
  return path.join(supportDir(), 'Rallumi Preview');
}

export function checkInstallPaths(base) {
  // Directory junctions are reported as symbolic links by Node on Windows.
  for (const name of ['', 'install', 'runtime', 'logs', 'connection', 'data', 'workspace']) {
    const stats = lstatSync(path.join(base, name), { throwIfNoEntry: false });
    if (stats && (stats.isSymbolicLink() || !(name === 'connection' ? stats.isFile() : stats.isDirectory()))) {
      throw Error('Unexpected Rallumi file or link. / Rallumi 目录中存在异常文件或链接。');
    }
  }
}

export function installedPort(base) {
  const file = path.join(base, 'install', 'plugins', 'rallumi', '.mcp.json');
  try {
    const port = Number(JSON.parse(readFileSync(file, 'utf8')).mcpServers.rallumi.env.ROOM_PORT);
    if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
  } catch (error) {
    if (error.code === 'ENOENT') return;
  }
  throw Error('Invalid installed port. / 已安装的端口配置无效。');
}
