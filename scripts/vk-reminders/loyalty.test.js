import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loyaltyLayout } from '../../vk-layout.mjs';
import { runLoyalty } from './loyalty.js';

test('loyaltyLayout: начисление по шаблону из настроек', () => {
  const settings = { templates: { accrual: '🌸 {name}, +{amount} Б за {visit}. Баланс {balance} Б до {expiryDate}' } };
  const text = loyaltyLayout('accrual', settings, { name: 'Мария', visit: 'Маникюр 22.12', amount: 27, balanceAfter: 240, expiryDate: '20.06.2027' });
  assert.equal(text, '🌸 Мария, +27 Б за Маникюр 22.12. Баланс 240 Б до 20.06.2027');
});

test('loyaltyLayout: пустая переменная удаляет строку, номер карты группируется', () => {
  const text = loyaltyLayout('cardCreated', {}, { name: 'Анна', cardNumber: '100000000001' });
  assert.ok(text.includes('1000 0000 0001'));
});

function fakeDb({ settings, user, outbox }) {
  const updates = [];
  const docSnap = (exists, data, ref) => ({ exists, data: () => data, id: ref?.__id, ref });
  const makeRef = (path) => ({
    __id: path.split('/').pop(),
    async get() { return docSnap(true, path === 'loyaltySettings/main' ? settings : (path.startsWith('users/') ? user : {}), this); },
    async update(patch) { updates.push({ path, patch }); }
  });
  const outboxDocs = outbox.map(o => ({
    id: o.__id,
    data: () => o,
    ref: { async update(patch) { updates.push({ id: o.__id, patch }); } }
  }));
  const raw = {
    doc(path) { return makeRef(path); },
    collection() {
      return { where() { return this; }, limit() { return this; },
        async get() { return { empty: outboxDocs.length === 0, docs: outboxDocs }; } };
    }
  };
  return { db: { raw }, updates };
}

test('runLoyalty: отправляет начисление один раз и помечает sent', async () => {
  const { db, updates } = fakeDb({
    settings: { enabled: true, notifications: { accrual: true }, templates: {} },
    user: { name: 'Мария', vkId: 12345, vkMessagesAllowed: true, vkNotificationsEnabled: true },
    outbox: [{ __id: 'accrual_op1', kind: 'accrual', clientUid: 'u1', opId: 'op1', amount: 27, balanceAfter: 240, visitLabel: 'Маникюр', expiryDate: '20.06.2027', cardNumber: '100000000001', attempts: 0 }]
  });
  const sent = [];
  const vk = { async sendMessage(userId, text, opts) { sent.push({ userId, text, opts }); return { ok: true, messageId: 777 }; } };
  const summary = await runLoyalty(db, vk, { dryRun: false });
  assert.equal(summary.loyaltySent, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].userId, 12345);
  assert.ok(sent[0].text.includes('+27'));
  assert.equal(updates[0].patch.status, 'sent');
  assert.equal(updates[0].patch.messageId, 777);
});

test('runLoyalty: без VK помечает skipped и не шлёт', async () => {
  const { db, updates } = fakeDb({
    settings: { enabled: true, notifications: { accrual: true }, templates: {} },
    user: { name: 'Мария' },
    outbox: [{ __id: 'accrual_op2', kind: 'accrual', clientUid: 'u1', opId: 'op2', amount: 10, balanceAfter: 10, visitLabel: '', expiryDate: '', cardNumber: '', attempts: 0 }]
  });
  let called = 0;
  const vk = { async sendMessage() { called += 1; return { ok: true }; } };
  const summary = await runLoyalty(db, vk, { dryRun: false });
  assert.equal(called, 0);
  assert.equal(summary.loyaltySkipped, 1);
  assert.equal(updates[0].patch.status, 'skipped');
});

test('runLoyalty: без документа настроек начисление уходит по дефолту приложения', async () => {
  const { db, updates } = fakeDb({
    settings: {},
    user: { name: 'Мария', vkId: 12345, vkMessagesAllowed: true },
    outbox: [{ __id: 'accrual_op3', kind: 'accrual', clientUid: 'u1', opId: 'op3', amount: 12, balanceAfter: 12, visitLabel: 'Френч', expiryDate: '20.06.2027', cardNumber: '', attempts: 0 }]
  });
  const sent = [];
  const vk = { async sendMessage(userId, text) { sent.push({ userId, text }); return { ok: true, messageId: 778 }; } };
  const summary = await runLoyalty(db, vk, { dryRun: false });
  assert.equal(summary.loyaltySent, 1);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].text.includes('+12'));
  assert.equal(updates[0].patch.status, 'sent');
});
