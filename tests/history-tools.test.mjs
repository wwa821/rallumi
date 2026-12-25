import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachmentDisplayNames,
  downloadTextFile,
  exportGroupMarkdown,
  isPanelVisibleMessage,
  markdownFilename,
  messageMatchesQuery,
  searchShownMessages,
  shownPanelMessages
} from '../service/public/history-tools.js';

const snapshot = {
  showAgentInteractions: true,
  retries: [],
  messages: [
    { id: 1, author: '你', text: 'Please review the Draft', time: Date.parse('2026-12-22T09:00:00'), attachments: [{ id: 'a1', name: 'Notes.PDF', path: '/tmp/secret/Notes.PDF' }] },
    { id: 2, author: 'Ada', text: 'Looks good', time: Date.parse('2026-12-22T09:01:00'), replyTo: 1 },
    { id: 3, author: '系统', text: 'internal progress', time: Date.parse('2026-12-22T09:02:00'), interaction: true },
    { id: 4, author: 'Ada', text: 'Need a second pass', time: Date.parse('2026-12-22T09:03:00'), kind: 'question' },
    { id: 5, author: '系统', text: 'Ada · Codex 后台拒绝续接', time: Date.parse('2026-12-22T09:04:00') },
    { id: 6, author: '系统', text: 'Ada · 原 Codex 会话仍有写入者', time: Date.parse('2026-12-22T09:05:00') },
    { id: 7, author: '你', text: 'removed later', time: Date.parse('2026-12-22T09:06:00'), removed: true }
  ]
};

test('panel visibility hides removed messages and optional agent interactions', () => {
  assert.equal(isPanelVisibleMessage(snapshot, snapshot.messages[0]), true);
  assert.equal(isPanelVisibleMessage(snapshot, snapshot.messages[6]), false);
  assert.equal(isPanelVisibleMessage({ showAgentInteractions: false }, snapshot.messages[2]), false);
  assert.equal(isPanelVisibleMessage({ showAgentInteractions: false }, snapshot.messages[3]), false);
  assert.equal(isPanelVisibleMessage({ showAgentInteractions: false }, snapshot.messages[1]), true);
});

test('shown messages follow panel visibility and collapsed lock notices', () => {
  const shown = shownPanelMessages(snapshot, { dayKey: () => 'same-day' });
  assert.deepEqual(shown.map(message => message.id), [1, 2, 3, 4, 6]);

  const hiddenInteractions = shownPanelMessages({ ...snapshot, showAgentInteractions: false }, { dayKey: () => 'same-day' });
  assert.deepEqual(hiddenInteractions.map(message => message.id), [1, 2, 6]);
});

test('search matches text, authors, and attachment names case-insensitively', () => {
  const shown = shownPanelMessages(snapshot, { dayKey: () => 'same-day' });
  const authorLabel = author => author === '你' ? 'You' : author;
  assert.deepEqual(searchShownMessages(shown, 'draft', { authorLabel }).map(message => message.id), [1]);
  assert.deepEqual(searchShownMessages(shown, 'YOU', { authorLabel }).map(message => message.id), [1]);
  assert.deepEqual(searchShownMessages(shown, 'ada', { authorLabel }).map(message => message.id), [2, 4, 6]);
  assert.deepEqual(searchShownMessages(shown, 'notes.pdf', { authorLabel }).map(message => message.id), [1]);
  assert.equal(messageMatchesQuery(shown[0], '/tmp/secret', { authorLabel }), false);
  assert.deepEqual(searchShownMessages(shown, 'removed later', { authorLabel }), []);
  assert.deepEqual(searchShownMessages(shown, 'internal progress', { authorLabel }).map(message => message.id), [3]);
  assert.deepEqual(searchShownMessages(
    shownPanelMessages({ ...snapshot, showAgentInteractions: false }, { dayKey: () => 'same-day' }),
    'internal progress',
    { authorLabel }
  ), []);
});

test('markdown export includes visible history and omits secrets and attachment paths', () => {
  const shown = shownPanelMessages(snapshot, { dayKey: () => 'same-day' });
  const markdown = exportGroupMarkdown({
    groupName: 'Release Notes',
    exportedAt: new Date('2026-12-22T17:32:00'),
    messages: shown,
    allMessages: snapshot.messages,
    authorLabel: author => author === '你' ? 'You' : author === '系统' ? 'System' : author,
    labels: {
      exportedAt: 'Exported',
      replyTo: 'Reply to',
      quoteUnavailable: 'Quoted message is unavailable',
      message: 'Message',
      attachments: 'Attachments'
    }
  });
  assert.match(markdown, /^# Release Notes\n/);
  assert.match(markdown, /Exported: 2026-12-22 17:32/);
  assert.match(markdown, /## You · 2026-12-22 09:00/);
  assert.match(markdown, /Please review the Draft/);
  assert.match(markdown, /Attachments: Notes\.PDF/);
  assert.match(markdown, /> Reply to You · Please review the Draft/);
  assert.match(markdown, /## Ada · 2026-12-22 09:01/);
  assert.equal(markdown.includes('/tmp/secret'), false);
  assert.equal(markdown.includes('Notes.PDF'.replace('Notes.PDF', '/tmp/secret/Notes.PDF')), false);
  assert.equal(markdown.includes('removed later'), false);
  assert.equal(markdown.includes('Bearer '), false);
  assert.equal(markdown.includes('a'.repeat(64)), false);
  assert.deepEqual(attachmentDisplayNames(snapshot.messages[0]), ['Notes.PDF']);
});

test('quoting a hidden interaction cannot bring it back into an export', () => {
  const hidden = {id: 1, interaction: true, text: 'hidden handoff'};
  const reply = {id: 2, replyTo: 1, text: 'public conclusion'};
  const markdown = exportGroupMarkdown({
    messages: [reply], allMessages: [hidden, reply],
    labels: {quoteUnavailable: 'Unavailable'}
  });
  assert.match(markdown, /Unavailable/);
  assert.doesNotMatch(markdown, /hidden handoff/);
});

test('markdown filename sanitizes the group name', () => {
  assert.equal(
    markdownFilename('Release / Notes?', new Date('2026-12-22T17:32:00')),
    'rallumi-Release---Notes--2026-12-22-17-32.md'
  );
});

test('download helper uses the download attribute when the browser supports it', () => {
  const clicks = [];
  const link = {
    download: '',
    click() { clicks.push(this.download); },
    remove() {}
  };
  const documentRef = {
    body: { append() {} },
    createElement() { return link; }
  };
  const urlApi = {
    createObjectURL() { return 'blob:markdown'; },
    revokeObjectURL() {}
  };
  assert.equal(downloadTextFile('history.md', '# hi', { documentRef, urlApi }), true);
  assert.deepEqual(clicks, ['history.md']);
  assert.equal(downloadTextFile('history.md', '# hi', { documentRef: {}, urlApi }), false);
});
