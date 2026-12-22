import test from 'node:test';
import assert from 'node:assert/strict';
import { checkI18n, collectIssues, hasEnglish } from './check-i18n.mjs';
import { english } from '../service/public/translations.js';

test('every t() key and mapped diagnostic string has an English translation', () => {
  assert.deepEqual(collectIssues(), []);
  assert.equal(checkI18n().keys, Object.keys(english).length);
});

test('known UI and diagnostic strings resolve to English', () => {
  assert.equal(english['从左侧新建群聊，或恢复已归档的群聊。'], 'Create a group from the sidebar, or restore an archived group.');
  assert.equal(hasEnglish('正在更新群聊会话，请稍候再试'), true);
  assert.equal(hasEnglish('无法核对 Codex 选项：model/list failed'), true);
  assert.equal(hasEnglish('Codex 连接已关闭（1）'), true);
  assert.equal(hasEnglish('Codex 插件连接超时'), true);
  assert.equal(hasEnglish('未找到成员 @Ada。请在成员名后加空格'), true);
  assert.equal(hasEnglish('讨论已暂停，未投递派工'), true);
  assert.equal(hasEnglish('不能向自己派工：Coordinator'), true);
  assert.equal(hasEnglish('群里没有成员「Ada」'), true);
  assert.equal(hasEnglish('「Ada」已在本次派工链中，未重复投递'), true);
  assert.equal(hasEnglish('本轮已经向「Ada」提问过'), true);
  assert.equal(hasEnglish('Coordinator · 群里没有成员「Ada」'), true);
});
