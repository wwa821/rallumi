import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createServiceLogger, redactSecrets, resolvePluginLogPath, resolveServiceLogDir
} from '../../service/service-log.mjs';

const serviceRoot = fileURLToPath(new URL('../../service', import.meta.url));

let cachedDir;
let cachedLogger;
let loggerOptions = {};

export function pluginLogPath(options = {}) {
  return resolvePluginLogPath({
    dataDir: options.dataDir ?? process.env.ROOM_DATA,
    logDir: options.logDir ?? process.env.RALLUMI_LOG_DIR,
    serviceRoot: options.serviceRoot ?? serviceRoot
  });
}

export function configurePluginLogger(options = {}) {
  loggerOptions = options || {};
  cachedDir = undefined;
  cachedLogger = undefined;
}

function pluginSecrets() {
  const secrets = [];
  try {
    const tokenFile = process.env.RALLUMI_TOKEN_FILE;
    if (!tokenFile) return secrets;
    const token = readFileSync(tokenFile, 'utf8').trim();
    if (token) secrets.push(token, 'Bearer ' + token);
  } catch {}
  return secrets;
}

function formatValue(value) {
  return String(value).replace(/\s+/g, ' ').slice(0, 300);
}

export function formatPluginLogLine(event, fields = {}) {
  const parts = [new Date().toISOString(), String(event || 'event')];
  for (const [key, value] of Object.entries(fields)) {
    if (value == null || value === '') continue;
    parts.push(key + '=' + formatValue(value));
  }
  return parts.join(' ');
}

function currentLogger() {
  const logDir = resolveServiceLogDir({
    dataDir: process.env.ROOM_DATA,
    logDir: process.env.RALLUMI_LOG_DIR,
    serviceRoot
  });
  if (cachedLogger && cachedDir === logDir) return cachedLogger;
  cachedDir = logDir;
  cachedLogger = createServiceLogger({
    logDir,
    fileName: 'plugin.log',
    maxBytes: loggerOptions.maxBytes,
    keep: loggerOptions.keep
  });
  return cachedLogger;
}

export function logPluginEvent(event, fields = {}) {
  try {
    const line = redactSecrets(formatPluginLogLine(event, fields), pluginSecrets()) + '\n';
    currentLogger().write(line);
  } catch {}
}
