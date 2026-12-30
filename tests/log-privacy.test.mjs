import test from 'node:test';
import assert from 'node:assert/strict';
import { describeRelayFailure } from '../plugins/rallumi/relay-log.mjs';
import { classifyHttpError, logServerError } from '../service/http-error.mjs';
import { redactSecrets } from '../service/service-log.mjs';

const route = '/api/attachment?room=8&name=PRIVATE_REPORT.txt';
const windows = 'C:\\Users\\演示 用户\\AppData\\Local\\example.txt';
const mac = '/Users/DEMO-MAC/Library/example.txt';

test('relay logs keep diagnostics but omit attachment queries and Windows usernames', () => {
  const error = Object.assign(new Error('ENOENT ' + windows), { code: 'ENOENT' });
  const details = describeRelayFailure(error, { method: 'POST', route });
  assert.equal(details.method, 'POST');
  assert.equal(details.code, 'ENOENT');
  assert.equal(details.route, '/api/attachment');
  assert.equal(details.message, 'ENOENT [home]\\AppData\\Local\\example.txt');
});

test('HTTP error logs redact request paths, messages and stacks without changing responses', t => {
  const log = t.mock.method(console, 'error', () => {});
  const error = new Error('missing ' + mac);
  error.stack = 'Error: ' + route + '\n    at file:///C:/Users/Demo%20User/service/server.mjs:1:2';
  logServerError(error, { method: 'GET', path: route });
  const details = log.mock.calls[0].arguments[1];
  assert.equal(details.path, '/api/attachment');
  assert.equal(details.message, 'missing [home]/Library/example.txt');
  const stack = log.mock.calls[1].arguments[0];
  assert.doesNotMatch(stack, /PRIVATE_REPORT|Demo%20User/);
  assert.match(stack, /server\.mjs:1:2/);
  assert.equal(classifyHttpError(error).message, 'missing ' + mac);
});

test('log redaction handles escaped Windows and macOS paths and preserves ordinary output', () => {
  assert.doesNotMatch(redactSecrets(JSON.stringify({ windows, mac })), /演示 用户|DEMO-MAC/);
  assert.equal(redactSecrets('/api/users/profile'), '/api/users/profile');
  assert.equal(redactSecrets('Agent 群聊 http://127.0.0.1:4321'), 'Agent 群聊 http://127.0.0.1:4321');
});
