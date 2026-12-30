import { spawnSync } from 'node:child_process';
import { win32 as path } from 'node:path';

// Only the explicit IPv4 loopback address belongs to Rallumi. The remote
// endpoint of a listening socket is always 0.0.0.0:0, independent of locale.
export function listenerPid(output, port) {
  for (const row of output.split(/\r?\n/)) {
    const [protocol, local, remote, , value] = row.trim().split(/\s+/);
    if (protocol !== 'TCP' || remote !== '0.0.0.0:0' || local !== '127.0.0.1:' + port) continue;
    if (!/^[1-9]\d*$/.test(value)) continue;
    const pid = Number(value);
    if (Number.isSafeInteger(pid) && pid > 0) return pid;
  }
  return null;
}

export function matchesServiceCommand(command, executable, hints) {
  // fork() starts exactly node.exe <absolute entry>. Reject -e, other
  // programs mentioning the path, and arguments beyond the entry point.
  const argv = /^(?:"([^"]+)"|([^\s"]+))\s+(?:"([^"]+)"|([^\s"]+))$/.exec(command);
  if (!argv || !/^[a-z]:\\/i.test(executable) || path.basename(executable).toLowerCase() !== 'node.exe') return false;
  if ((argv[1] || argv[2]).toLowerCase() !== executable.toLowerCase()) return false;
  const entry = (argv[3] || argv[4]).toLowerCase();
  return hints.some(root => /^[a-z]:[\\/]/i.test(root) &&
    path.join(root, path.basename(root).toLowerCase() === 'service' ? '' : 'service', 'server.mjs').toLowerCase() === entry);
}

const inspect = String.raw`
  $ErrorActionPreference = 'Stop'
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  # CimCmdlets calls Set-Alias during import. Load its dependency first so
  # a cold profile never has to discover it across all installed modules.
  $PSModuleAutoLoadingPreference = 'None'
  Import-Module ($PSHOME + '\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1')
  Import-Module ($PSHOME + '\Modules\CimCmdlets\CimCmdlets.psd1')
  $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + [int]$env:RALLUMI_CHECK_PID)
  if (!$p) { exit 1 }
  if ($p.Name -ne 'node.exe') { exit 2 }
  if (!$p.ExecutablePath -or !$p.CommandLine) { exit 1 }
  $p | Select-Object ExecutablePath, CommandLine | ConvertTo-Json -Compress
`;

// Fail closed if process inspection is unavailable. An unknown listener
// must never receive the local credential or be killed during an upgrade.
export function windowsServicePid(port, hints) {
  const error = new Error('Cannot verify the listener on port ' + port + '. / 无法核实端口 ' + port + ' 的占用进程');
  if (!process.env.SystemRoot) throw error;
  const system = path.join(process.env.SystemRoot, 'System32');
  const options = { windowsHide: true, encoding: 'utf8', timeout: 8000 };
  function owner() {
    const sockets = spawnSync(path.join(system, 'netstat.exe'), ['-ano', '-p', 'tcp'], options);
    const pid = sockets.status === 0 && listenerPid(sockets.stdout, port);
    if (!pid) throw error;
    return pid;
  }
  const pid = owner();
  if (pid === process.pid) return null;
  const powershell = path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', inspect], {
    ...options, env: { ...process.env, RALLUMI_CHECK_PID: String(pid) }
  });
  if (owner() !== pid) throw error;
  if (child.error?.code === 'ETIMEDOUT') {
    throw new Error(error.message + ' (PowerShell timeout / PowerShell 超时)');
  }
  if (child.status === 2) return null;
  if (child.status !== 0) throw error;
  let info;
  try { info = JSON.parse(child.stdout); } catch { throw error; }
  return matchesServiceCommand(info.CommandLine, info.ExecutablePath, hints) ? pid : null;
}
