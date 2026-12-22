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
    confirmWindowMinutes: 10,
    changeWindowMinutes: 120,
    reviewDelayHours: 3,
    reviewLookbackHours: 48,
    siteUrl: 'https://angel-nails.test',
    verifyLimit: 25,
    dryRun: false,
    ...overrides
  };
}

function makeFakeDb({ appointments = [], users = {}, moved = [], cancelled = [], past = [] } = {}) {
  const calls = { marked: [], userUpdates: [] };
  return {
    calls,
    async getAppointmentsOnDates() { return appointments; },
    async getUser(uid) { return users[uid] || null; },
    async getUsersPendingVkVerification() {
      return Object.values(users).filter(user => user.vkId && !user.vkVerifiedAt);
    },
    async markAppointmentReminder(id, patch) { calls.marked.push({ id, patch }); },
    async getRecentBookedAppointments() { return appointments; },
    async markAppointmentConfirmation(id, patch) { calls.marked.push({ id, patch }); },
    async getRecentMovedAppointments() { return moved; },
    async getRecentCancelledAppointments() { return cancelled; },
    async getBookedAppointmentsBetween() { return past; },
    async updateAppointmentFields(id, patch) { calls.marked.push({ id, patch }); },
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

test('свежая запись получает подтверждение «Вы записаны»', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointments = [{
    id: 'a1', uid: 'u1', date: '2026-12-22', time: '12:00', status: 'booked',
    serviceName: 'Маникюр без покрытия', clientName: 'Анна Соколова',
    createdAt: new Date(NOW.getTime() - 2 * 60000)
  }];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.confirmationsSent, 1);
  assert.equal(summary.remindersSent, 0);
  assert.match(vk.sent[0].text, /Вы записаны в AngelNails/);
  assert.match(vk.sent[0].text, /Маникюр без покрытия/);
  assert.match(vk.sent[0].text, /22 декабря в 12:00/);
  const mark = db.calls.marked.find(m => m.patch.vkConfirmStatus);
  assert.equal(mark.patch.vkConfirmStatus, 'sent');
  assert.ok(mark.patch.vkConfirmSentAt instanceof Date);
});

test('подтверждение не дублируется и не уходит по старым записям', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointments = [
    {
      id: 'done', uid: 'u1', date: '2026-12-22', time: '12:00', status: 'booked',
      serviceName: 'X', createdAt: new Date(NOW.getTime() - 3 * 60000), vkConfirmSentAt: NOW
    },
    {
      id: 'old', uid: 'u1', date: '2026-12-22', time: '13:00', status: 'booked',
      serviceName: 'X', createdAt: new Date(NOW.getTime() - 60 * 60000)
    }
  ];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.confirmationsSent, 0);
  assert.equal(vk.sent.length, 0);
});

test('подтверждение при 901 помечается no-permission', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointments = [{
    id: 'a1', uid: 'u1', date: '2026-12-22', time: '12:00', status: 'booked',
    serviceName: 'Маникюр', createdAt: new Date(NOW.getTime() - 60000)
  }];
  const db = makeFakeDb({ appointments, users });
  const vk = makeFakeVk(() => ({ ok: false, errorCode: 901, errorMsg: 'disabled' }));
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.confirmationsSent, 0);
  assert.equal(summary.noPermission, 1);
  const mark = db.calls.marked.find(m => m.patch.vkConfirmStatus);
  assert.equal(mark.patch.vkConfirmStatus, 'no-permission');
});

test('перенос записи присылает уведомление с новым временем', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const movedMs = NOW.getTime() - 2 * 60000;
  const appointmentsMoved = [{
    id: 'm1', uid: 'u1', date: '2026-12-22', time: '12:00', status: 'booked',
    serviceName: 'Маникюр без покрытия', clientName: 'Анна Соколова',
    movedAt: new Date(movedMs)
  }];
  const db = makeFakeDb({ users, moved: appointmentsMoved });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.reschedulesSent, 1);
  assert.equal(vk.sent.length, 1);
  assert.match(vk.sent[0].text, /перенесена/);
  assert.match(vk.sent[0].text, /Маникюр без покрытия/);
  assert.match(vk.sent[0].text, /22 декабря в 12:00/);
  const mark = db.calls.marked.find(m => m.patch.vkMoveStatus);
  assert.equal(mark.patch.vkMoveStatus, 'sent');
  assert.equal(mark.patch.vkMoveFor, movedMs);
  assert.ok(mark.patch.vkMoveSentAt instanceof Date);
});

test('уже уведомлённый и старый переносы не дублируются', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointmentsMoved = [
    {
      id: 'done', uid: 'u1', date: '2026-12-22', time: '12:00', status: 'booked',
      serviceName: 'X', movedAt: new Date(NOW.getTime() - 2 * 60000),
      vkMoveFor: NOW.getTime() - 2 * 60000, vkMoveSentAt: NOW
    },
    {
      id: 'old', uid: 'u1', date: '2026-12-22', time: '13:00', status: 'booked',
      serviceName: 'X', movedAt: new Date(NOW.getTime() - 5 * 60 * 60000)
    }
  ];
  const db = makeFakeDb({ users, moved: appointmentsMoved });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.reschedulesSent, 0);
  assert.equal(vk.sent.length, 0);
});

test('отмена записи присылает уведомление об отмене, а не о переносе', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointment = {
    id: 'c1', uid: 'u1', date: '2026-12-22', time: '12:00', status: 'cancelled',
    serviceName: 'Маникюр без покрытия', clientName: 'Анна Соколова',
    cancelledAt: new Date(NOW.getTime() - 60000),
    movedAt: new Date(NOW.getTime() - 120000)
  };
  const db = makeFakeDb({ users, moved: [appointment], cancelled: [appointment] });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.cancellationsSent, 1);
  assert.equal(summary.reschedulesSent, 0);
  assert.equal(vk.sent.length, 1);
  assert.match(vk.sent[0].text, /отменена/);
  assert.match(vk.sent[0].text, /22 декабря в 12:00/);
  const mark = db.calls.marked.find(m => m.patch.vkCancelStatus);
  assert.equal(mark.patch.vkCancelStatus, 'sent');
  assert.ok(mark.patch.vkCancelSentAt instanceof Date);
});

test('отмена при 901 помечается no-permission', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const appointment = {
    id: 'c1', uid: 'u1', date: '2026-12-22', time: '12:00', status: 'cancelled',
    serviceName: 'Маникюр', cancelledAt: new Date(NOW.getTime() - 60000)
  };
  const db = makeFakeDb({ users, cancelled: [appointment] });
  const vk = makeFakeVk(() => ({ ok: false, errorCode: 901, errorMsg: 'disabled' }));
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.cancellationsSent, 0);
  assert.equal(summary.noPermission, 1);
  const mark = db.calls.marked.find(m => m.patch.vkCancelStatus);
  assert.equal(mark.patch.vkCancelStatus, 'no-permission');
});

test('после визита приходит приглашение оставить отзыв со ссылкой', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  // NOW = 17:00 МСК; визит сегодня 10:00, длительность 60 мин -> конец в 11:00, +3 ч = 14:00 <= 17:00.
  const pastAppointments = [{
    id: 'p1', uid: 'u1', date: '2026-12-21', time: '10:00', minutes: 60,
    status: 'booked', serviceName: 'Маникюр с покрытием', clientName: 'Анна Соколова'
  }];
  const db = makeFakeDb({ users, past: pastAppointments });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.reviewInvitesSent, 1);
  assert.equal(vk.sent.length, 1);
  assert.match(vk.sent[0].text, /Поделитесь впечатлением/);
  assert.match(vk.sent[0].text, /21 декабря/);
  assert.ok(!vk.sent[0].text.includes('https://angel-nails.test'));
  const mark = db.calls.marked.find(m => m.patch.vkReviewStatus);
  assert.equal(mark.patch.vkReviewStatus, 'sent');
  assert.ok(mark.patch.vkReviewSentAt instanceof Date);
});

test('приглашение к отзыву не уходит сразу после процедуры и не дублируется', async () => {
  const users = { u1: { id: 'u1', uid: 'u1', vkId: 123, vkMessagesAllowed: true, vkVerifiedAt: NOW } };
  const pastAppointments = [
    {
      // Визит сегодня 15:00 (60 мин) -> конец 16:00, +3 ч = 19:00 > 17:00: ещё рано.
      id: 'recent', uid: 'u1', date: '2026-12-21', time: '15:00', minutes: 60,
      status: 'booked', serviceName: 'X'
    },
    {
      id: 'done', uid: 'u1', date: '2026-12-21', time: '10:00', minutes: 60,
      status: 'booked', serviceName: 'X', vkReviewSentAt: NOW
    }
  ];
  const db = makeFakeDb({ users, past: pastAppointments });
  const vk = makeFakeVk();
  const summary = await runReminders({ db, vk, config: makeConfig(), now: NOW, log: () => {} });

  assert.equal(summary.reviewInvitesSent, 0);
  assert.equal(vk.sent.length, 0);
});
