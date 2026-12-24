// Тесты push-модуля (FCM): без сети, через подменённый sendFn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendPushToUser, pushTitleForKind } from './push.js';

test('сообщение строится с токеном, каналом и data-полями', async () => {
  let sent = null;
  const result = await sendPushToUser(null, { fcmToken: 'tok-1' }, {
    kind: 'accrual', body: 'Вам начислено 12 бонусов', url: 'https://angel-nails.web.app', id: 'x1'
  }, async message => { sent = message; });
  assert.equal(result.ok, true);
  assert.equal(sent.token, 'tok-1');
  assert.equal(sent.data.title, 'AngelNails Club: бонусы начислены');
  assert.equal(sent.data.body, 'Вам начислено 12 бонусов');
  assert.equal(sent.data.kind, 'accrual');
  assert.equal(sent.data.url, 'https://angel-nails.web.app');
  assert.equal(sent.android.priority, 'high');
  assert.equal(sent.android.notification.channelId, 'angel_nails');
});

test('без токена или с выключенными уведомлениями — безопасный пропуск', async () => {
  let calls = 0;
  const sendFn = async () => { calls += 1; };
  assert.deepEqual(await sendPushToUser(null, {}, { kind: 'accrual', body: 'x' }, sendFn), { ok: false, skipped: true });
  assert.deepEqual(await sendPushToUser(null, { fcmToken: 't', pushEnabled: false }, { kind: 'accrual', body: 'x' }, sendFn), { ok: false, skipped: true });
  assert.equal(calls, 0);
});

test('мёртвый токен (UNREGISTERED) чистится из профиля пользователя', async () => {
  const updates = [];
  const db = {
    raw: {
      doc: path => ({
        update: async fields => { updates.push({ path, fields }); }
      })
    }
  };
  const sendFn = async () => {
    const error = new Error('token not registered');
    error.code = 'messaging/registration-token-not-registered';
    throw error;
  };
  const result = await sendPushToUser(db, { fcmToken: 'dead', id: 'u1' }, { kind: 'reminder', body: 'x', uid: 'u1' }, sendFn);
  assert.equal(result.ok, false);
  assert.equal(result.pruned, true);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].path, 'users/u1');
  assert.equal('fcmToken' in updates[0].fields, true);
});

test('заголовки пушей по видам событий', () => {
  assert.equal(pushTitleForKind('accrual'), 'AngelNails Club: бонусы начислены');
  assert.equal(pushTitleForKind('reminder'), 'Напоминание о визите в AngelNails');
  assert.equal(pushTitleForKind('unknown'), 'AngelNails');
});
