#!/usr/bin/env node
import { createInterface } from 'node:readline';

let serial = 0;
const send = message => {
  process.stdout.write(JSON.stringify(message) + '\n');
};

createInterface({ input: process.stdin }).on('line', line => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === 'initialized' || message.id === undefined) return;
  if (!message.method) return;

  const reply = result => send({ id: message.id, result });
  if (message.method === 'initialize') return reply({});
  if (message.method === 'thread/start') {
    return reply({ thread: { id: 'thread-' + (++serial), ephemeral: false, cwd: message.params?.cwd || null } });
  }
  if (message.method === 'thread/name/set' || message.method === 'thread/unsubscribe' || message.method === 'turn/interrupt') {
    return reply({});
  }
  if (message.method === 'turn/start') {
    const turnId = 'turn-' + (++serial);
    reply({ turn: { id: turnId } });
    send({
      id: 'approval-' + (++serial),
      method: 'item/commandExecution/requestApproval',
      params: {
        threadId: message.params?.threadId,
        turnId,
        command: 'echo pending-approval',
        cwd: message.params?.cwd || '/tmp',
        reason: 'Need approval before continuing'
      }
    });
    return;
  }
  send({ id: message.id, error: { code: -32601, message: 'unsupported ' + message.method } });
});
