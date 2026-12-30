import {
  appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync
} from 'node:fs';
import path from 'node:path';

export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
export const DEFAULT_KEEP = 2;

const ISO_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

export function resolveServiceLogDir({
  dataDir = process.env.ROOM_DATA,
  logDir = process.env.RALLUMI_LOG_DIR,
  serviceRoot
} = {}) {
  if (logDir) return path.resolve(logDir);
  const resolved = path.resolve(dataDir || path.join(serviceRoot || '.', '.local'));
  if (path.basename(resolved) === 'data') {
    return path.join(path.dirname(resolved), 'logs');
  }
  return path.join(resolved, 'logs');
}

export function resolveServiceLogPath(options = {}) {
  return path.join(resolveServiceLogDir(options), 'service.log');
}

export function resolvePluginLogPath(options = {}) {
  return path.join(resolveServiceLogDir(options), 'plugin.log');
}

export function logPath(route) {
  return typeof route === 'string' ? redactSecrets(route.split(/[?#]/, 1)[0]) : undefined;
}

export function redactSecrets(text, secrets = []) {
  let out = String(text);
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 8) {
      out = out.split(secret).join('[redacted]');
    }
  }
  out = out.replace(/(authorization\s*[:=]\s*)(?:bearer\s+)?[^\s,;]+/gi, '$1[redacted]');
  out = out.replace(/(bearer\s+)[A-Za-z0-9._\-+/=]+/gi, '$1[redacted]');
  out = out.replace(/((?:set-)?cookie\s*[:=]\s*)[^\n]+/gi, '$1[redacted]');
  // Errors and stack traces can contain native paths or file: URLs.
  out = out.replace(/(?:[a-z]:[\\/]+Users[\\/]+|(?<![\w.-])\/Users\/)[^\\/\r\n"]+/gi, '[home]');
  out = out.replace(/(\/api\/[\w-]+(?:\/[\w-]+)?)[?#][^\s"']*/g, '$1');
  return out;
}

function fileSize(file) {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

function rotateLogs(logFile, keep) {
  try {
    const oldest = logFile + '.' + keep;
    if (existsSync(oldest)) unlinkSync(oldest);
    for (let index = keep - 1; index >= 1; index--) {
      const from = logFile + '.' + index;
      if (existsSync(from)) renameSync(from, logFile + '.' + (index + 1));
    }
    if (existsSync(logFile)) renameSync(logFile, logFile + '.1');
    return true;
  } catch {
    return false;
  }
}

export function createServiceLogger({
  logDir,
  fileName = 'service.log',
  maxBytes = DEFAULT_MAX_BYTES,
  keep = DEFAULT_KEEP,
  secrets = []
} = {}) {
  const logFile = path.join(logDir, fileName);
  let enabled = false;
  try {
    mkdirSync(logDir, { recursive: true, mode: 0o700 });
    enabled = true;
  } catch {
    enabled = false;
  }

  function write(text) {
    if (!enabled || text == null || text === '') return false;
    const payload = String(text);
    try {
      if (fileSize(logFile) > 0 && fileSize(logFile) + Buffer.byteLength(payload) > maxBytes) {
        rotateLogs(logFile, keep);
      }
      appendFileSync(logFile, payload, { mode: 0o600 });
      return true;
    } catch {
      enabled = false;
      return false;
    }
  }

  return {
    logFile,
    write,
    redact(text) {
      return redactSecrets(text, secrets);
    },
    get enabled() {
      return enabled;
    }
  };
}

function timestampLine(line) {
  if (!line) return line;
  if (ISO_PREFIX.test(line)) return line;
  return new Date().toISOString() + ' ' + line;
}

function chunkText(chunk, encoding) {
  if (typeof chunk === 'string') return chunk;
  return Buffer.from(chunk).toString(typeof encoding === 'string' ? encoding : 'utf8');
}

export function installServiceLog({
  dataDir,
  logDir,
  serviceRoot,
  secrets = [],
  version = 'unknown',
  pid = process.pid,
  maxBytes = DEFAULT_MAX_BYTES,
  keep = DEFAULT_KEEP
} = {}) {
  if (installServiceLog.installed) return installServiceLog.logger;
  const resolvedDir = resolveServiceLogDir({ dataDir, logDir, serviceRoot });
  const logger = createServiceLogger({ logDir: resolvedDir, maxBytes, keep, secrets });
  const originalStdout = process.stdout.write.bind(process.stdout);
  const originalStderr = process.stderr.write.bind(process.stderr);
  const pending = { stdout: '', stderr: '' };

  function writeFileLines(streamName, text, flushRemainder) {
    let buffer = pending[streamName] + text;
    const lines = [];
    while (true) {
      const index = buffer.indexOf('\n');
      if (index === -1) break;
      lines.push(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
    }
    if (flushRemainder && buffer) {
      lines.push(buffer);
      buffer = '';
    }
    pending[streamName] = buffer;
    for (const line of lines) {
      logger.write(timestampLine(logger.redact(line)) + '\n');
    }
  }

  function wrap(streamName, original) {
    return function write(chunk, encoding, cb) {
      let callback = cb;
      let enc = encoding;
      if (typeof encoding === 'function') {
        callback = encoding;
        enc = undefined;
      }
      try {
        const redacted = redactSecrets(chunkText(chunk, enc), secrets);
        writeFileLines(streamName, redacted, false);
        return original(redacted, callback);
      } catch {
        return original(chunk, encoding, cb);
      }
    };
  }

  process.stdout.write = wrap('stdout', originalStdout);
  process.stderr.write = wrap('stderr', originalStderr);

  const flush = () => {
    try {
      writeFileLines('stdout', '', true);
      writeFileLines('stderr', '', true);
    } catch {}
  };
  process.once('exit', flush);

  process.stderr.write('Rallumi service version ' + version + ' pid ' + pid + '\n');

  installServiceLog.installed = true;
  installServiceLog.logger = logger;
  return logger;
}
