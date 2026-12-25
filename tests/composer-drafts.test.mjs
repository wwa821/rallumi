import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPOSER_DRAFTS_KEY,
  MAX_COMPOSER_DRAFT_LENGTH,
  createComposerDraftStore,
  normalizeDraft,
  parseDraftStore
} from '../service/public/composer-drafts.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key) { return Object.hasOwn(data, key) ? data[key] : null; },
    setItem(key, value) { data[key] = String(value); },
    removeItem(key) { delete data[key]; }
  };
}

test('drafts persist by room id and restore after a new store is created', () => {
  const storage = memoryStorage();
  const first = createComposerDraftStore(storage);
  assert.equal(first.save(1, { text: 'hello room 1', replyTo: 4, skill: { id: 'skill-a', name: 'Search', targets: ['Ada'] } }), true);
  assert.equal(first.save(2, { text: 'room 2 draft' }), true);

  const second = createComposerDraftStore(storage);
  assert.deepEqual(second.load(1), {
    text: 'hello room 1',
    replyTo: 4,
    skill: { id: 'skill-a', name: 'Search', targets: ['Ada'] }
  });
  assert.deepEqual(second.load(2), { text: 'room 2 draft', replyTo: null, skill: null });
  assert.equal(second.load(3), null);
});

test('clearing a room removes only that draft after a successful send', () => {
  const storage = memoryStorage();
  const store = createComposerDraftStore(storage);
  store.save(1, { text: 'keep me' });
  store.save(2, { text: 'send me' });
  store.clear(2);
  assert.equal(store.load(2), null);
  assert.equal(store.load(1).text, 'keep me');
  const reloaded = createComposerDraftStore(storage);
  assert.equal(reloaded.load(2), null);
  assert.equal(reloaded.load(1).text, 'keep me');
});

test('corrupted stored data is ignored instead of throwing', () => {
  assert.deepEqual(parseDraftStore('{'), {});
  assert.deepEqual(parseDraftStore('[]'), {});
  assert.deepEqual(parseDraftStore('"nope"'), {});
  assert.deepEqual(parseDraftStore(JSON.stringify({
    rooms: {
      1: { text: 12, replyTo: 'x', skill: { id: 1 } },
      nope: { text: 'bad room' },
      2: { text: 'ok', replyTo: 9, skill: { id: 's', name: 'Skill', targets: ['Ada'] } }
    }
  })), {
    2: { text: 'ok', replyTo: 9, skill: { id: 's', name: 'Skill', targets: ['Ada'] } }
  });
  const storage = memoryStorage({ [COMPOSER_DRAFTS_KEY]: '{broken' });
  const store = createComposerDraftStore(storage);
  assert.equal(store.load(1), null);
  assert.equal(store.save(1, { text: 'recovered' }), true);
  assert.equal(store.load(1).text, 'recovered');
});

test('quota errors drop other rooms, then fall back to memory without throwing', () => {
  const storage = memoryStorage();
  storage.setItem = (key, value) => {
    const parsed = JSON.parse(value);
    if (parsed.rooms?.['1'] && parsed.rooms?.['2']) {
      const error = new Error('quota');
      error.name = 'QuotaExceededError';
      throw error;
    }
    storage.data[key] = String(value);
  };
  const store = createComposerDraftStore(storage);
  store.save(1, { text: 'first' });
  assert.equal(store.save(2, { text: 'second' }), true);
  assert.equal(store.load(2).text, 'second');

  const blocked = {
    getItem() { return null; },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); }
  };
  const memoryOnly = createComposerDraftStore(blocked);
  assert.equal(memoryOnly.save(1, { text: 'in memory' }), false);
  assert.equal(memoryOnly.persistent, false);
  assert.equal(memoryOnly.load(1).text, 'in memory');
});

test('unavailable storage keeps in-memory drafts for the current session', () => {
  const store = createComposerDraftStore(null);
  assert.equal(store.persistent, false);
  assert.equal(store.save(7, { text: 'session draft', replyTo: 3 }), false);
  assert.deepEqual(store.load(7), { text: 'session draft', replyTo: 3, skill: null });
});

test('normalizeDraft caps text length and rejects empty composer state', () => {
  assert.equal(normalizeDraft({ text: '', replyTo: null, skill: null }), null);
  const long = 'a'.repeat(MAX_COMPOSER_DRAFT_LENGTH + 25);
  assert.equal(normalizeDraft({ text: long }).text.length, MAX_COMPOSER_DRAFT_LENGTH);
});
