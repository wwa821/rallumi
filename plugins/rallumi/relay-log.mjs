import { logPluginEvent } from './plugin-log.mjs';
import { logPath, redactSecrets } from '../../service/service-log.mjs';

export function describeRelayFailure(error, context = {}) {
  const name = error?.name || 'Error';
  const code = error?.code || error?.cause?.code;
  const message = error?.message || String(error);
  let reason = 'network';
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'ABORT_ERR' || /timeout/i.test(message)) {
    reason = 'timeout';
  } else if (Number.isInteger(error?.status)) {
    reason = 'status';
  } else if (code) {
    reason = 'network';
  }
  return {
    reason,
    route: logPath(context.route),
    method: context.method,
    status: error?.status,
    name,
    code,
    message: redactSecrets(message)
  };
}

export function logRelayFailure(error, context = {}) {
  const details = describeRelayFailure(error, context);
  console.error('Rallumi 本机服务请求失败', details);
  logPluginEvent('relay_failure', details);
}
