import { spawn } from 'node:child_process';
import { cp, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { portIsListening, repoRoot, stopChild, trackChild, waitFor } from './helpers.mjs';

// Start the old executable at its real path before installing new files.
// An arbitrary process that only mentions server.mjs must never be killed.
export async function previousService(t, dir, mode, env) {
  const root = path.join(await realpath(dir), '旧版 Rallumi', 'install');
  const entry = path.join(root, 'service', 'server.mjs');
  await mkdir(path.dirname(entry), { recursive: true });
  await cp(new URL('./fixtures/previous-service.mjs', import.meta.url), entry);
  const child = trackChild(spawn(process.execPath, [entry], {
    env: { ...process.env, ...env, RALLUMI_FIXTURE: mode }, stdio: 'ignore'
  }));
  t.after(() => stopChild(child));
  if (!await waitFor(() => portIsListening(Number(env.ROOM_PORT)), { timeoutMs: 8000 })) {
    throw Error('Previous service did not start');
  }
  if (mode !== 'legacy') {
    for (const source of ['plugins', 'service', 'package.json']) {
      await cp(path.join(repoRoot, source), path.join(root, source), { recursive: true });
    }
  }
  return { root, child, plugin: path.join(root, 'plugins', 'rallumi', 'server.mjs') };
}
