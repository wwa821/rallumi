import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { portIsOpen, stopRallumiService } from './service/lifecycle.mjs';
import { checkInstallPaths, installBase, installedPort } from './service/install-paths.mjs';

const source = fileURLToPath(new URL('.', import.meta.url));
const home = homedir();
const windows = process.platform === 'win32';
const base = installBase();
if (windows) checkInstallPaths(base);
const install = path.join(base, 'install');
const tokenFile = path.join(base, 'connection');
const codexHome = path.resolve(process.env.CODEX_HOME || path.join(home, '.codex'));

const codex = process.argv[2];
if (!codex || !path.isAbsolute(codex)) throw Error('Missing local Codex path / 缺少本机 Codex 路径');
const previousPort = windows ? installedPort(base) : undefined;
const port = Number(process.env.ROOM_PORT || previousPort || 4321);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid Rallumi port / 无效端口');

const paths = {
  ROOM_WORKSPACE: path.join(base, 'workspace'),
  ROOM_DATA: path.join(base, 'data'),
  ROOM_CODEX: codex,
  ROOM_PORT: String(port),
  RALLUMI_TOKEN_FILE: tokenFile,
  CODEX_HOME: codexHome,
  HOME: home,
  ...(windows ? {
    USERPROFILE: home, LOCALAPPDATA: process.env.LOCALAPPDATA, APPDATA: process.env.APPDATA,
    SystemRoot: process.env.SystemRoot, PATH: process.env.PATH
  } : { LANG: 'en_US.UTF-8', PATH: process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin' })
};
for (const directory of [base, install, paths.ROOM_WORKSPACE, paths.ROOM_DATA]) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
}
if (!existsSync(tokenFile)) {
  try {
    writeFileSync(tokenFile, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}
const token = existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '';
for (const target of new Set([previousPort || port, port])) {
  await stopRallumiService({
    port: target, token,
    hints: [install, path.join(install, 'service'), source, path.join(source, 'service')]
  });
  if (target === port && await portIsOpen(port)) {
    throw Error(`Port ${port} is in use. / 端口 ${port} 仍被占用，无法安全更新 Rallumi 安装文件`);
  }
}

function replaceInstalledDirectory(from, to) {
  const parent = path.dirname(to);
  const name = path.basename(to);
  const staging = path.join(parent, '.' + name + '.staging-' + process.pid);
  const backup = path.join(parent, '.' + name + '.backup-' + process.pid);
  rmSync(staging, { recursive: true, force: true });
  rmSync(backup, { recursive: true, force: true });
  cpSync(from, staging, { recursive: true });
  const hadExisting = existsSync(to);
  if (hadExisting) renameSync(to, backup);
  try {
    renameSync(staging, to);
  } catch (error) {
    if (hadExisting && existsSync(backup) && !existsSync(to)) renameSync(backup, to);
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  rmSync(backup, { recursive: true, force: true });
}

for (const entry of ['.agents', 'plugins', 'service']) {
  replaceInstalledDirectory(path.join(source, entry), path.join(install, entry));
}
if (existsSync(path.join(source, 'package.json'))) {
  cpSync(path.join(source, 'package.json'), path.join(install, 'package.json'));
}
const plugin = path.join(install, 'plugins', 'rallumi');
const config = {
  mcpServers: {
    rallumi: {
      command: process.execPath,
      args: [path.join(plugin, 'server.mjs')],
      env: paths
    }
  }
};
atomicWrite(path.join(plugin, '.mcp.json'), JSON.stringify(config, null, 2) + '\n');
function atomicWrite(destination, data) {
  const temporary = destination + '.' + process.pid + '.tmp';
  writeFileSync(temporary, data, { mode: 0o600 });
  renameSync(temporary, destination);
}
