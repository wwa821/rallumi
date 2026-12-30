import { logPath, redactSecrets } from './service-log.mjs';

const unexpectedNames = new Set([
  'TypeError',
  'ReferenceError',
  'RangeError',
  'EvalError',
  'URIError',
  'AggregateError'
]);

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export function isSqliteError(error) {
  const code = String(error?.code || '');
  const name = String(error?.name || '');
  const message = String(error?.message || '');
  return code.startsWith('SQLITE') || code.startsWith('ERR_SQLITE') ||
    /sqlite/i.test(name) || /SQLITE_/i.test(message);
}

export function isUnexpectedError(error) {
  if (!error || typeof error !== 'object') return true;
  if (error instanceof HttpError) return error.status >= 500;
  if (error instanceof SyntaxError) return true;
  if (unexpectedNames.has(error.name)) return true;
  if (isSqliteError(error)) return true;
  const code = String(error.code || '');
  if (/^(E[A-Z0-9]+|ERR_)/.test(code)) return true;
  return !(error instanceof Error);
}

export function classifyHttpError(error) {
  if (error instanceof HttpError || (error?.name === 'HttpError' && Number.isInteger(error.status))) {
    const status = error.status;
    const unexpected = status >= 500;
    return {
      status,
      message: unexpected ? '服务器内部错误' : (error.message || '请求失败'),
      unexpected
    };
  }
  if (isUnexpectedError(error)) {
    return { status: 500, message: '服务器内部错误', unexpected: true };
  }
  return { status: 400, message: error?.message || '请求失败', unexpected: false };
}

export function logServerError(error, context = {}) {
  const detail = {
    method: context.method,
    path: logPath(context.path),
    name: error?.name,
    code: error?.code,
    message: redactSecrets(error?.message || String(error))
  };
  console.error('Rallumi 服务内部错误', detail);
  if (error?.stack) console.error(redactSecrets(error.stack));
}
