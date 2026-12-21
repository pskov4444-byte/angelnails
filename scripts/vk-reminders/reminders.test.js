// Тесты логики напоминаний без сети и без настоящих ключей:
// node --test (в этой папке) или npm test.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  zonedTimeToUtcMs,
  zonedDateStrings,
  formatRuDate,
  composeReminderText,
  runReminders
} from './reminders.js';

const TZ = 'Europe/Moscow';
// 21 декабря 2026, 17:00 по Москве = 14:00 UTC.
const NOW = new Date(Date.UTC(2026, 11, 21, 14, 0));

function makeConfig(overrides = {}) {
  return {
    timeZone: TZ,
    windowMin: 55,
    windowMax: 65,
    verifyLimit: 25,
    dryRun: false,
    ...overrides
  };
}

function makeFakeDb({ appointments = [], users = {} } = {}) {
  const calls = { marked: [], userUpdates: [] };
  return {
    calls,
    async getAppointmentsOnDates() { return appointments; },
    async getUser(uid) { return users[uid] || null; },
    async getUsersPendingVkVerification() {
      return Object.values(users).filter(user => user.vkId && !user.vkVerifiedAt);
    },
    async markAppointmentReminder(id, patch) { calls.marked.push({ id, patch }); },
    async updateUserVk(uid, patch) {
      calls.userUpdates.push({ uid, patch });
      if (users[uid]) Object.assign(users[uid], patch);
    }
  };
}

function makeFakeVk(handler) {
  const sent = [];
  return {
    sent,
    async sendMessage(userId, text) {
      sent.push({ userId, text });
      return handler ? handler(userId, text) : { ok: true, messageId: 777 };
    }
  };
}

test('zonedTimeToUtcMs: Москва зимой — UTC+3', () => {
  assert.equal(
    zonedTimeToUtcMs(TZ, '2026-12-21', '18:00'),
    Date.UTC(2026, 11, 21, 15, 0)
  );
  assert.equal(
    zonedTimeToUtcMs(TZ, '2026-12-21', '00:30'),
    Date.UTC(2026, 11, 20, 21, 30)
  );
});

test('zonedDateStrings: сегодня и завтра в Москве', () => {
  assert.deepEqual(zonedDateStrings(TZ, NOW.getTime()), ['2026-12-21', '2026-12-22']);
});

test('formatRuDate', () => {
  assert.equal(formatRuDate('2026-12-21'), '21 декабря');
  assert.equal(formatRuDate('2027-01-03'), '3 января');
});

test('напоминание уходит за 60 минут и помечает запись', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', name: 'Анна', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointments = [{
    id: 'a1', uid: 'u1', date: '2026-12-21', time: '18:00',
    status: 'booked', serviceName: 'Маникюр с покрытием', clientName: 'Анна Соколова'
  }];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.remindersSent, 1);
  assert.equal(vk.sent.length, 1);
  assert.equal(vk.sent[0].userId, 123);
  assert.match(vk.sent[0].text, /21 декабря/);
  assert.match(vk.sent[0].text, /18:00/);
  assert.match(vk.sent[0].text, /Маникюр с покрытием/);
  assert.equal(db.calls.marked.length, 1);
  assert.equal(db.calls.marked[0].patch.vkReminderStatus, 'sent');
  assert.ok(db.calls.marked[0].patch.vkReminderSentAt instanceof Date);
});

test('вне окна 55–65 минут отправки нет', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointments = [
    { id: 'soon', uid: 'u1', date: '2026-12-21', time: '17:30', status: 'booked', serviceName: 'X' },
    { id: 'far', uid: 'u1', date: '2026-12-21', time: '19:00', status: 'booked', serviceName: 'X' }
  ];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });
  assert.equal(summary.remindersSent, 0);
  assert.equal(vk.sent.length, 0);
});

test('уже отправленное напоминание не шлётся повторно', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointments = [{
    id: 'a1', uid: 'u1', date: '2026-12-21', time: '18:00', status: 'booked',
    serviceName: 'X', vkReminderSentAt: NOW
  }];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });
  assert.equal(summary.remindersSent, 0);
  assert.equal(vk.sent.length, 0);
});

test('без VK или с отключёнными уведомлениями — пропуск', async () => {
  const users = {
    u1: { id: 'u1', uid: 'u1', name: 'Без VK' },
    u2: { id: 'u2', uid: 'u2', vkId: 5, vkNotificationsEnabled: false, vkMessagesAllowed: true, vkVerifiedAt: NOW }
  };
  const appointments = [
    { id: 'a1', uid: 'u1', date: '2026-12-21', time: '18:00', status: 'booked', serviceName: 'X' },
    { id: 'a2', uid: 'u2', date: '2026-12-21', time: '18:00', status: 'booked', serviceName: 'X' }
  ];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });
  assert.equal(summary.remindersSent, 0);
  assert.equal(vk.sent.length, 0);
});

test('ошибка 901: запись помечается no-permission, у пользователя снимается разрешение', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointments = [{
    id: 'a1', uid: 'u1', date: '2026-12-21', time: '18:00', status: 'booked', serviceName: 'X'
  }];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk(() => ({ ok: false, errorCode: 901, errorMsg: 'User disabled' }));
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.noPermission, 1);
  assert.equal(db.calls.marked[0].patch.vkReminderStatus, 'no-permission');
  assert.equal(db.calls.marked[0].patch.vkReminderError, 901);
  assert.equal(users.u1.vkMessagesAllowed, false);
});

test('тестовая верификация подключает разрешение при успешной отправке', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkName: 'Анна Соколова', vkMessagesAllowed: false } };
  const db = makeFakeDb({ appointments: [], users });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.testsSent, 1);
  assert.equal(summary.verified, 1);
  assert.match(vk.sent[0].text, /Вы подключили уведомления/);
  assert.equal(users.u1.vkMessagesAllowed, true);
  assert.ok(users.u1.vkVerifiedAt instanceof Date);
});

test('верификация при 901 не ставит разрешение и соблюдает часовой троттлинг', async () => {
  const users = {
    u1: { id: 'u1', uid: 'u1', vkId: 123 },
    u2: { id: 'u2', uid: 'u2', vkId: 456, vkPermissionCheckedAt: new Date(NOW.getTime() - 10 * 60000) }
  };
  const db = makeFakeDb({ appointments: [], users });
  const vk = makeFakeVk(() => ({ ok: false, errorCode: 901, errorMsg: 'disabled' }));
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(vk.sent.length, 1); // только u1: u2 проверялся 10 минут назад
  assert.equal(users.u1.vkMessagesAllowed, false);
  assert.ok(users.u1.vkPermissionCheckedAt instanceof Date);
});

test('dry-run ничего не пишет', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123 } };
  const appointments = [{
    id: 'a1', uid: 'u1', date: '2026-12-21', time: '18:00', status: 'booked', serviceName: 'X'
  }];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig({ dryRun: true }), now: NOW, log: () => {} });

  assert.equal(summary.remindersSent, 1);
  assert.equal(vk.sent.length, 0);
  assert.equal(db.calls.marked.length, 0);
  assert.equal(db.calls.userUpdates.length, 0);
});

test('текст напоминания персонализирован', () => {
  const text = composeReminderText(
    { vkName: 'Мария Петрова' },
    { date: '2026-12-21', time: '18:00', serviceName: 'Педикюр без покрытия', clientName: 'Мария' }
  );
  assert.match(text, /Здравствуйте, Мария!/);
  assert.match(text, /21 декабря в 18:00/);
});
