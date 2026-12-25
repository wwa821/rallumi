const LOCK_NOTICE_PATTERN = /^(.+?) · (?:原 Codex 会话(?:正被其他窗口使用|仍有写入者|被占用)|Codex 后台拒绝续接|thread [\w-]+ already has an active writer)/i;

export function isPanelVisibleMessage(snapshot, message) {
  if (!message || message.removed) return false;
  return snapshot?.showAgentInteractions !== false || !(message.interaction || message.kind === 'question');
}

export function lockNoticeWriter(message) {
  if (message?.author !== '系统') return null;
  const match = LOCK_NOTICE_PATTERN.exec(message.text || '');
  return match ? match[1] : null;
}

function messageDayKey(message, dayKey) {
  const date = new Date(message?.time);
  if (message?.time == null || !Number.isFinite(date.getTime())) return '';
  return dayKey ? dayKey(date, message) : date.toISOString().slice(0, 10);
}

export function shownPanelMessages(snapshot, { dayKey } = {}) {
  const retries = new Set(snapshot?.retries || []);
  const shown = [];
  let lastDay = '';
  for (const message of snapshot?.messages || []) {
    if (!isPanelVisibleMessage(snapshot, message)) continue;
    const day = messageDayKey(message, dayKey);
    const dayChanged = Boolean(day && day !== lastDay);
    const writer = lockNoticeWriter(message);
    if (writer && shown.length && !dayChanged) {
      const previous = shown[shown.length - 1];
      if (lockNoticeWriter(previous) === writer && !(previous.retryId && retries.has(previous.retryId))) {
        shown.pop();
      }
    }
    shown.push(message);
    if (day) lastDay = day;
  }
  return shown;
}

export function attachmentDisplayNames(message) {
  return (message?.attachments || [])
    .map(file => typeof file?.name === 'string' ? file.name.trim() : '')
    .filter(Boolean);
}

function normalizeSearch(value) {
  return String(value ?? '').toLocaleLowerCase();
}

export function messageSearchFields(message, { authorLabel } = {}) {
  const author = message?.author || '';
  const displayed = authorLabel ? authorLabel(author) : author;
  return [message?.text, author, displayed, ...attachmentDisplayNames(message)].map(value => String(value ?? ''));
}

export function messageMatchesQuery(message, query, options) {
  const needle = normalizeSearch(query).trim();
  if (!needle) return false;
  return messageSearchFields(message, options).some(field => normalizeSearch(field).includes(needle));
}

export function searchShownMessages(messages, query, options) {
  return (messages || []).filter(message => messageMatchesQuery(message, query, options));
}

export function formatExportTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = number => String(number).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function defaultAuthorLabel(author) {
  return author || '';
}

function quoteNote(message, messagesById, labels, authorLabel) {
  if (message?.replyTo == null) return '';
  const source = messagesById.get(message.replyTo);
  if (!source || source.removed) return labels.quoteUnavailable;
  const text = String(source.text || '').replace(/\s+/g, ' ').trim() ||
    attachmentDisplayNames(source).join(', ') || labels.message;
  return labels.replyTo + ' ' + authorLabel(source.author) + ' · ' + text.slice(0, 180);
}

export function exportGroupMarkdown({
  groupName,
  exportedAt = Date.now(),
  messages = [],
  allMessages,
  labels,
  authorLabel = defaultAuthorLabel,
  formatTime
} = {}) {
  const copy = {
    group: '群聊',
    exportedAt: '导出时间',
    replyTo: '引用',
    quoteUnavailable: '引用消息已不可用',
    message: '消息',
    attachments: '附件',
    ...labels
  };
  const byId = new Map((allMessages || messages).map(message => [message.id, message]));
  const lines = [
    '# ' + (groupName || copy.group),
    '',
    copy.exportedAt + ': ' + formatExportTime(exportedAt),
    ''
  ];
  for (const message of messages) {
    const time = formatTime ? formatTime(message) : formatExportTime(message.time);
    lines.push('## ' + authorLabel(message.author) + (time ? ' · ' + time : ''));
    lines.push('');
    const quote = quoteNote(message, byId, copy, authorLabel);
    if (quote) {
      lines.push('> ' + quote);
      lines.push('');
    }
    if (message.text) {
      lines.push(String(message.text));
      lines.push('');
    }
    const names = attachmentDisplayNames(message);
    if (names.length) {
      lines.push(copy.attachments + ': ' + names.join(', '));
      lines.push('');
    }
  }
  return lines.join('\n').replace(/\n+$/, '\n');
}

export function markdownFilename(groupName, exportedAt = Date.now()) {
  const stamp = formatExportTime(exportedAt).replace(/[: ]/g, '-') || 'export';
  const safe = String(groupName || 'group').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').slice(0, 60) || 'group';
  return 'rallumi-' + safe + '-' + stamp + '.md';
}

export function downloadTextFile(filename, text, {
  documentRef = globalThis.document,
  urlApi = globalThis.URL,
  mime = 'text/markdown;charset=utf-8'
} = {}) {
  if (!documentRef?.createElement || !urlApi?.createObjectURL) return false;
  try {
    const blob = new Blob([text], { type: mime });
    const href = urlApi.createObjectURL(blob);
    const link = documentRef.createElement('a');
    if (!('download' in link)) {
      urlApi.revokeObjectURL?.(href);
      return false;
    }
    link.href = href;
    link.download = filename;
    link.rel = 'noopener';
    documentRef.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => urlApi.revokeObjectURL?.(href), 1000);
    return true;
  } catch {
    return false;
  }
}
