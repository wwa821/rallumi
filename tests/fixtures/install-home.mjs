import path from 'node:path';

export function installEnv(home) {
  return {
    HOME: home,
    USERPROFILE: home,
    PSModuleAnalysisCachePath: path.join(home, 'cache'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    CODEX_HOME: path.join(home, '.codex')
  };
}

export function testBase(home) {
  const parent = process.platform === 'win32' ? installEnv(home).LOCALAPPDATA : path.join(home, 'Library', 'Application Support');
  return path.join(parent, 'Rallumi Preview');
}
