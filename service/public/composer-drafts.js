export const COMPOSER_DRAFTS_KEY = 'rallumi-composer-drafts';
export const MAX_COMPOSER_DRAFT_LENGTH = 16000;
const MAX_ROOMS = 40;
const MAX_SKILL_ID = 500;
const MAX_SKILL_NAME = 200;
const MAX_SKILL_TARGETS = 32;
const MAX_MEMBER_NAME = 16;

export function browserStorage() {
  try {
    const storage = globalThis.localStorage;
    const probe = COMPOSER_DRAFTS_KEY + ':probe';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

function roomKey(roomId) {
  const id = Number(roomId);
  return Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}

export function normalizeSkill(skill) {
  if (!skill || typeof skill !== 'object' || Array.isArray(skill)) return null;
  if (typeof skill.id !== 'string' || !skill.id || skill.id.length > MAX_SKILL_ID) return null;
  if (typeof skill.name !== 'string' || !skill.name || skill.name.length > MAX_SKILL_NAME) return null;
  const rawTargets = Array.isArray(skill.targets) ? skill.targets
    : typeof skill.target === 'string' ? [skill.target] : [];
  const targets = [...new Set(rawTargets.filter(name =>
    typeof name === 'string' && name && name.length <= MAX_MEMBER_NAME
  ))].slice(0, MAX_SKILL_TARGETS);
  if (!targets.length) return null;
  return { id: skill.id, name: skill.name, targets };
}

export function normalizeDraft(entry) {
  if (typeof entry === 'string') {
    const text = entry.slice(0, MAX_COMPOSER_DRAFT_LENGTH);
    return text ? { text, replyTo: null, skill: null } : null;
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const text = typeof entry.text === 'string' ? entry.text.slice(0, MAX_COMPOSER_DRAFT_LENGTH) : '';
  const replyTo = Number.isSafeInteger(entry.replyTo) && entry.replyTo > 0 ? entry.replyTo : null;
  const skill = normalizeSkill(entry.skill);
  if (!text && replyTo == null && !skill) return null;
  return { text, replyTo, skill };
}

export function parseDraftStore(raw) {
  if (raw == null || raw === '') return {};
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { return {}; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const rooms = parsed.rooms && typeof parsed.rooms === 'object' && !Array.isArray(parsed.rooms)
    ? parsed.rooms : parsed;
  const out = {};
  for (const [key, value] of Object.entries(rooms)) {
    const id = roomKey(key);
    if (!id) continue;
    const draft = normalizeDraft(value);
    if (draft) out[id] = draft;
  }
  return out;
}

function serializeDraftStore(rooms) {
  return JSON.stringify({ v: 1, rooms });
}

export function createComposerDraftStore(storage = browserStorage()) {
  const memory = new Map();
  let backend = storage || null;

  function remember(rooms) {
    memory.clear();
    for (const [id, draft] of Object.entries(rooms)) memory.set(id, draft);
  }

  function readAll() {
    if (!backend) return Object.fromEntries(memory);
    try {
      const rooms = parseDraftStore(backend.getItem(COMPOSER_DRAFTS_KEY));
      remember(rooms);
      return rooms;
    } catch {
      backend = null;
      return Object.fromEntries(memory);
    }
  }

  function writeAll(rooms, keepId) {
    const ids = Object.keys(rooms);
    if (ids.length > MAX_ROOMS) {
      const keep = keepId && rooms[keepId] ? keepId : ids[0];
      const trimmed = {};
      if (keep && rooms[keep]) trimmed[keep] = rooms[keep];
      for (const id of ids) {
        if (Object.keys(trimmed).length >= MAX_ROOMS) break;
        if (!trimmed[id]) trimmed[id] = rooms[id];
      }
      rooms = trimmed;
    }
    remember(rooms);
    if (!backend) return false;
    const payload = Object.keys(rooms).length ? serializeDraftStore(rooms) : null;
    try {
      if (payload == null) backend.removeItem(COMPOSER_DRAFTS_KEY);
      else backend.setItem(COMPOSER_DRAFTS_KEY, payload);
      return true;
    } catch {
      try {
        const current = keepId && rooms[keepId] ? { [keepId]: rooms[keepId] } : {};
        if (Object.keys(current).length) backend.setItem(COMPOSER_DRAFTS_KEY, serializeDraftStore(current));
        else backend.removeItem(COMPOSER_DRAFTS_KEY);
        remember({ ...Object.fromEntries(memory), ...current });
        return true;
      } catch {
        try { backend.removeItem(COMPOSER_DRAFTS_KEY); } catch {}
        backend = null;
        return false;
      }
    }
  }

  return {
    get persistent() { return !!backend; },
    loadAll() { return readAll(); },
    load(roomId) {
      const id = roomKey(roomId);
      if (!id) return null;
      return readAll()[id] || memory.get(id) || null;
    },
    save(roomId, draft) {
      const id = roomKey(roomId);
      if (!id) return false;
      const rooms = readAll();
      const normalized = normalizeDraft(draft);
      if (normalized) rooms[id] = normalized;
      else delete rooms[id];
      return writeAll(rooms, id);
    },
    clear(roomId) {
      return this.save(roomId, null);
    }
  };
}
