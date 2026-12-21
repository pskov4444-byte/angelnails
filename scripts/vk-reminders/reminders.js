// Основная логика VK-напоминаний AngelNails.
//
// Запуск — GitHub Actions каждые 5 минут (без Firebase Blaze и Cloud Scheduler):
// 1) находит записи booked, до начала которых осталось окно 55–65 минут;
// 2) отправляет клиенту сообщение от имени сообщества VK (messages.send);
// 3) помечает запись vkReminderSentAt, чтобы не было дублей;
// 4) попутно проверяет свежеподключённые VK-аккаунты тестовым сообщением:
//    успешная отправка = пользователь реально разрешил сообщения сообщества,
//    ошибка 901/902 = разрешение не выдано (см. docs/VK-REMINDERS-SETUP.md).
//
// Функции адаптеров db/vk передаются извне (firebase.js / vk.js),
// поэтому логика тестируется без сети: scripts/vk-reminders/reminders.test.js

import { classifyVkError } from './vk.js';

const MONTHS_GENITIVE_RU = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

/* ---------- время в заданном часовом поясе (по умолчанию Europe/Moscow) ---------- */

function zoneParts(timeZone, date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false
  }).formatToParts(date);
  const map = {};
  for (const part of parts) map[part.type] = part.value;
  return map;
}

function tzOffsetMs(timeZone, utcMs) {
  const p = zoneParts(timeZone, new Date(utcMs));
  const asUtc = Date.UTC(
    Number(p.year), Number(p.month) - 1, Number(p.day),
    Number(p.hour) % 24, Number(p.minute), Number(p.second)
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

// 'YYYY-MM-DD' + 'HH:MM' в часовом поясе timeZone -> миллисекунды UTC.
export function zonedTimeToUtcMs(timeZone, dateStr, timeStr) {
  const [year, month, day] = String(dateStr).split('-').map(Number);
  const [hour, minute] = String(timeStr).split(':').map(Number);
  if (!year || !month || !day || !Number.isFinite(hour) || !Number.isFinite(minute)) return NaN;
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let utc = guess - tzOffsetMs(timeZone, guess);
  utc = guess - tzOffsetMs(timeZone, utc);
  return utc;
}

// Строки дат «сегодня» и «завтра» в часовом поясе (для запроса по полю date).
export function zonedDateStrings(timeZone, nowMs) {
  const toStr = ms => {
    const p = zoneParts(timeZone, new Date(ms));
    return `${p.year}-${p.month}-${p.day}`;
  };
  return [toStr(nowMs), toStr(nowMs + 24 * 60 * 60 * 1000)];
}

export function formatRuDate(dateStr) {
  const [, month, day] = String(dateStr).split('-').map(Number);
  if (!month || !day || !MONTHS_GENITIVE_RU[month - 1]) return String(dateStr || '');
  return `${day} ${MONTHS_GENITIVE_RU[month - 1]}`;
}

export function toMs(value) {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (Number.isFinite(value.seconds)) return value.seconds * 1000;
  return 0;
}

/* ---------- тексты сообщений ---------- */

function firstNameOf(user, appointment) {
  const source = String(user?.vkName || user?.name || appointment?.clientName || '').trim();
  return source.split(/\s+/)[0] || '';
}

export function composeReminderText(user, appointment) {
  const name = firstNameOf(user, appointment);
  const greeting = name ? `Здравствуйте, ${name}!` : 'Здравствуйте!';
  const service = String(appointment?.serviceName || 'ваша процедура').trim() || 'ваша процедура';
  return `${greeting} Напоминаем о вашем визите в AngelNails ${formatRuDate(appointment?.date)} в ${appointment?.time || ''} — ${service}. Будем вас ждать! Если планы изменились, пожалуйста, напишите нам заранее.`;
}

export function composeTestText(user) {
  const name = firstNameOf(user, null);
  const greeting = name ? `Здравствуйте, ${name}!` : 'Здравствуйте!';
  return `${greeting} Вы подключили уведомления AngelNails ВКонтакте: за час до визита мы пришлём напоминание с датой, временем и услугой. Если это сообщение пришло неожиданно, откройте сайт AngelNails и отключите уведомления в своём профиле.`;
}

/* ---------- главный проход ---------- */

const VERIFY_THROTTLE_MS = 60 * 60 * 1000; // тестовую проверку одного аккаунта — не чаще раза в час

export async function runReminders({ db, vk, config, now = new Date(), log = console.log }) {
  const summary = {
    appointmentsChecked: 0,
    remindersSent: 0,
    testsSent: 0,
    verified: 0,
    noPermission: 0,
    skipped: 0,
    errors: 0
  };
  const nowMs = now.getTime();
  const dates = zonedDateStrings(config.timeZone, nowMs);
  const appointments = await db.getAppointmentsOnDates(dates);

  const userCache = new Map();
  const loadUser = async uid => {
    if (!userCache.has(uid)) userCache.set(uid, await db.getUser(uid));
    return userCache.get(uid);
  };

  for (const appointment of appointments) {
    summary.appointmentsChecked += 1;
    if (appointment.vkReminderSentAt || appointment.vkReminderStatus) { summary.skipped += 1; continue; }

    const uid = String(appointment.uid || appointment.clientUid || '').trim();
    if (!uid) { summary.skipped += 1; continue; }

    const startMs = zonedTimeToUtcMs(config.timeZone, appointment.date, appointment.time);
    if (!Number.isFinite(startMs)) { summary.skipped += 1; continue; }
    const diffMinutes = (startMs - nowMs) / 60000;
    if (diffMinutes < config.windowMin || diffMinutes > config.windowMax) { summary.skipped += 1; continue; }

    const user = await loadUser(uid);
    if (!user?.vkId || user.vkNotificationsEnabled === false) { summary.skipped += 1; continue; }

    const result = config.dryRun
      ? { ok: true, messageId: null }
      : await vk.sendMessage(user.vkId, composeReminderText(user, appointment));

    if (result.ok) {
      summary.remindersSent += 1;
      log(`[vk-reminders] reminder sent: appointment=${appointment.id} vk=${user.vkId}`);
      if (!config.dryRun) {
        await db.markAppointmentReminder(appointment.id, {
          vkReminderSentAt: now,
          vkReminderStatus: 'sent',
          vkReminderMessageId: result.messageId
        });
        if (user.vkMessagesAllowed !== true) {
          await db.updateUserVk(user.id, {
            vkMessagesAllowed: true,
            vkVerifiedAt: now,
            vkPermissionCheckedAt: now
          });
          userCache.set(uid, { ...user, vkMessagesAllowed: true, vkVerifiedAt: now });
          summary.verified += 1;
        }
      }
      continue;
    }

    const kind = classifyVkError(result.errorCode);
    if (kind === 'no-permission') {
      summary.noPermission += 1;
      log(`[vk-reminders] no permission: appointment=${appointment.id} vk=${user.vkId} code=${result.errorCode}`);
      if (!config.dryRun) {
        await db.markAppointmentReminder(appointment.id, {
          vkReminderStatus: 'no-permission',
          vkReminderError: result.errorCode,
          vkReminderCheckedAt: now
        });
        await db.updateUserVk(user.id, {
          vkMessagesAllowed: false,
          vkPermissionCheckedAt: now,
          vkLastError: result.errorCode
        });
      }
    } else if (kind === 'fatal') {
      summary.errors += 1;
      log(`[vk-reminders] send failed: appointment=${appointment.id} code=${result.errorCode} ${result.errorMsg || ''}`);
      if (!config.dryRun) {
        await db.markAppointmentReminder(appointment.id, {
          vkReminderStatus: 'error',
          vkReminderError: result.errorCode,
          vkReminderCheckedAt: now
        });
      }
    } else {
      // Временная ошибка VK (лимиты): запись не помечаем, следующий запуск повторит.
      summary.errors += 1;
      log(`[vk-reminders] transient error: appointment=${appointment.id} code=${result.errorCode}`);
    }
  }

  // Проверка свежеподключённых аккаунтов: реальное разрешение на сообщения
  // подтверждает только успешная тестовая отправка от имени сообщества.
  const pending = await db.getUsersPendingVkVerification(config.verifyLimit);
  for (const candidate of pending) {
    const uid = candidate.uid || candidate.id;
    const user = userCache.get(uid) || candidate;
    if (!user?.vkId) continue;
    if (user.vkVerifiedAt) continue;
    if (user.vkNotificationsEnabled === false) continue;
    const checkedMs = toMs(user.vkPermissionCheckedAt);
    if (checkedMs && nowMs - checkedMs < VERIFY_THROTTLE_MS) continue;

    const result = config.dryRun
      ? { ok: true, messageId: null }
      : await vk.sendMessage(user.vkId, composeTestText(user));

    if (result.ok) {
      summary.testsSent += 1;
      log(`[vk-reminders] permission verified: user=${uid} vk=${user.vkId}`);
      if (!config.dryRun) {
        await db.updateUserVk(user.id, {
          vkMessagesAllowed: true,
          vkVerifiedAt: now,
          vkPermissionCheckedAt: now
        });
        userCache.set(uid, { ...user, vkMessagesAllowed: true, vkVerifiedAt: now });
        summary.verified += 1;
      }
      continue;
    }

    const kind = classifyVkError(result.errorCode);
    if (kind === 'no-permission') {
      summary.noPermission += 1;
      log(`[vk-reminders] permission not granted yet: user=${uid} vk=${user.vkId} code=${result.errorCode}`);
      if (!config.dryRun) {
        await db.updateUserVk(user.id, {
          vkMessagesAllowed: false,
          vkPermissionCheckedAt: now,
          vkLastError: result.errorCode
        });
      }
    } else {
      summary.errors += 1;
      log(`[vk-reminders] verify failed: user=${uid} code=${result.errorCode}`);
    }
  }

  return summary;
}
