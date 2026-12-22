import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describeRelayFailure } from '../plugins/rallumi/relay-log.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('relay failures keep a user-facing message and describe the real cause', () => {
  const timeout = describeRelayFailure(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }), {
    route: '/api/state', method: 'GET'
  });
  assert.equal(timeout.reason, 'timeout');

  const network = describeRelayFailure(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), {
    route: '/api/state', method: 'GET'
  });
  assert.equal(network.reason, 'network');
  assert.equal(network.code, 'ECONNREFUSED');
});

test('panel keeps MCP Apps 2026-01-26 and warns when initialization fails', async () => {
  const source = readFileSync(path.join(root, 'plugins/rallumi/panel-transport.js'), 'utf8');
  const server = readFileSync(path.join(root, 'plugins/rallumi/server.mjs'), 'utf8');
  assert.match(source, /panelProtocol='2026-01-26'/);
  assert.match(source, /mcpServerProtocol='2025-11-25'/);
  assert.match(server, /'2025-11-25'/);
  assert.doesNotMatch(source, /void ready\.catch\(\(\)=>\{\}\)/);

  const warnings = [];
  const listeners = [];
  const context = {
    console: { warn: (...args) => warnings.push(args.join(' ')) },
    setTimeout,
    clearTimeout,
    document: { hidden: false },
    Error,
    Map,
    Uint8Array,
    atob: value => Buffer.from(value, 'base64').toString('binary'),
    globalThis: {},
    window: {
      parent: {
        postMessage(message) {
          queueMicrotask(() => {
            for (const listener of listeners) {
              listener({
                source: context.window.parent,
                data: { jsonrpc: '2.0', id: message.id, error: { message: 'host rejected ui/initialize' } }
              });
            }
          });
        }
      },
      addEventListener(type, listener) {
        if (type === 'message') listeners.push(listener);
      }
    }
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(context.globalThis.rallumiPanelInitError, 'host rejected ui/initialize');
  assert.match(warnings.join('\n'), /Initialization failed: host rejected ui\/initialize/);
  await assert.rejects(
    () => context.globalThis.rallumiTransport.request('/api/state?room=1'),
    /Rallumi 面板初始化失败：host rejected ui\/initialize/
  );
});
