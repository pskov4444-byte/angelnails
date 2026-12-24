import {layout} from '../../vk-layout.mjs';
// Основная логика VK-напоминаний AngelNails.
//
// Запуск — GitHub Actions каждые 5 минут (без Firebase Blaze и Cloud Scheduler):
// 1) находит записи booked, до начала которых осталось окно 55–65 минут;
// 2) отправляет клиенту сообщение от имени сообщества VK (messages.send);
// 3) помечает запись vkReminderSentAt, чтобы не было дублей;
// 4) уведомляет о переносе и отмене записи (movedAt/cancelledAt в обеих
//    клиентских и мастерских операциях), после визита приглашает к отзыву;
// 5) попутно проверяет свежеподключённые VK-аккаунты тестовым сообщением:
//    успешная отправка = пользователь реально разрешил сообщения сообщества,
//    ошибка 901/902 = разрешение не выдано (см. docs/VK-REMINDERS-SETUP.md).
//
// Функции адаптеров db/vk передаются извне (firebase.js / vk.js),
// поэтому логика тестируется без сети: scripts/vk-reminders/reminders.test.js

import { classifyVkError } from './vk.js';
import { sendPushToUser, pushTitleForKind } from './push.js';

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

function message(kind,user,a={},config={}) {
  return layout(kind,config.design,{name:firstNameOf(user,a),service:a.serviceName,date:a.date?formatRuDate(a.date):'',time:a.time,price:a.price,site:config.siteUrl});
}
/* ---------- главный проход ---------- */

const VERIFY_THROTTLE_MS = 60 * 60 * 1000; // тестовую проверку одного аккаунта — не чаще раза в час

export async function runReminders({ db, vk, config, now = new Date(), log = console.log }) {
  const summary = {
    appointmentsChecked: 0,
    remindersSent: 0,
    confirmationsSent: 0,
    reschedulesSent: 0,
    cancellationsSent: 0,
    reviewInvitesSent: 0,
    testsSent: 0,
    verified: 0,
    noPermission: 0,
    skipped: 0,
    errors: 0,
    pushSent: 0,
    pushErrors: 0
  };
  const deliver = (id,m) => vk.sendMessage(id,m.text,m);
  // Настоящий push на телефон (FCM): дублирует VK и работает без VK,
  // если клиент включил уведомления в приложении (fcmToken в профиле).
  const push = async (user, kind, text, url, id) => {
    if (!user?.fcmToken || user.pushEnabled === false) return null;
    if (config.dryRun) return { ok: true, dryRun: true };
    const result = await sendPushToUser(db, user, {
      kind, title: pushTitleForKind(kind), body: text,
      url: url || config.siteUrl, id: id || '', uid: user.id || user.uid
    });
    if (result.ok) summary.pushSent += 1;
    else if (!result.skipped) summary.pushErrors += 1;
    return result;
  };
  const hasChannel = user => (user?.vkId && user.vkNotificationsEnabled !== false)
    || (user?.fcmToken && user.pushEnabled !== false);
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
    if (!hasChannel(user)) { summary.skipped += 1; continue; }

    const reminderMsg = message('reminder',user,appointment,config);
    const hasVkReminder = !!user.vkId && user.vkNotificationsEnabled !== false;
    const result = (config.dryRun || !hasVkReminder)
      ? { ok: true, messageId: null }
      : await deliver(user.vkId, reminderMsg);

    if (result.ok) {
      summary.remindersSent += 1;
      await push(user, 'reminder', reminderMsg.text, config.siteUrl, appointment.id);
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

  // Подтверждения новых записей: клиент только что записался — присылаем
  // «Вы записаны: услуга, дата, время» в ближайшую проверку (окно — несколько
  // минут после создания записи; дедупликация — vkConfirmSentAt/vkConfirmStatus).
  const confirmSinceMs = nowMs - (config.confirmWindowMinutes || 10) * 60000;
  const recentBookings = await db.getRecentBookedAppointments(confirmSinceMs);
  for (const appointment of recentBookings) {
    if (appointment.vkConfirmSentAt || appointment.vkConfirmStatus) continue;
    const createdMs = toMs(appointment.createdAt);
    if (!createdMs || createdMs < confirmSinceMs) continue;
    const uid = String(appointment.uid || appointment.clientUid || '').trim();
    if (!uid) continue;
    const user = await loadUser(uid);
    if (!hasChannel(user)) continue;

    const confirmMsg = message('confirmation',user,appointment,config);
    const hasVkConfirm = !!user.vkId && user.vkNotificationsEnabled !== false;
    const result = (config.dryRun || !hasVkConfirm)
      ? { ok: true, messageId: null }
      : await deliver(user.vkId, confirmMsg);

    if (result.ok) {
      summary.confirmationsSent += 1;
      await push(user, 'confirmation', confirmMsg.text, config.siteUrl, appointment.id);
      log(`[vk-reminders] booking confirmation sent: appointment=${appointment.id} vk=${user.vkId}`);
      if (!config.dryRun) {
        await db.markAppointmentConfirmation(appointment.id, {
          vkConfirmSentAt: now,
          vkConfirmStatus: 'sent',
          vkConfirmMessageId: result.messageId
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
      log(`[vk-reminders] confirmation no permission: appointment=${appointment.id} vk=${user.vkId} code=${result.errorCode}`);
      if (!config.dryRun) {
        await db.markAppointmentConfirmation(appointment.id, {
          vkConfirmStatus: 'no-permission',
          vkConfirmError: result.errorCode,
          vkConfirmCheckedAt: now
        });
        await db.updateUserVk(user.id, {
          vkMessagesAllowed: false,
          vkPermissionCheckedAt: now,
          vkLastError: result.errorCode
        });
      }
    } else if (kind === 'fatal') {
      summary.errors += 1;
      log(`[vk-reminders] confirmation failed: appointment=${appointment.id} code=${result.errorCode} ${result.errorMsg || ''}`);
      if (!config.dryRun) {
        await db.markAppointmentConfirmation(appointment.id, {
          vkConfirmStatus: 'error',
          vkConfirmError: result.errorCode,
          vkConfirmCheckedAt: now
        });
      }
    } else {
      summary.errors += 1;
      log(`[vk-reminders] confirmation transient error: appointment=${appointment.id} code=${result.errorCode}`);
    }
  }

  // Общие уведомления (отмена, перенос, отзыв): одна отправка + отметки.
  // Успех подтверждает разрешение на сообщения сообщества; 901/902 снимают
  // разрешение; временные ошибки (6/9/10) запись не помечают — повторит след.
  // запуск в пределах окна. extraFailurePatch — доп. поля при ошибке
  // (для переноса запоминаем movedAt, о котором уже пытались уведомить).
  const deliverNotice = async ({ appointment, user, text, counter, label, fields, successPatch, extraFailurePatch = {}, pushKind }) => {
    const hasVkNotice = !!user.vkId && user.vkNotificationsEnabled !== false;
    const result = (config.dryRun || !hasVkNotice)
      ? { ok: true, messageId: null }
      : await deliver(user.vkId, text);

    if (result.ok) {
      summary[counter] += 1;
      if (pushKind) await push(user, pushKind, typeof text === 'string' ? text : text?.text, config.siteUrl, appointment.id);
      log(`[vk-reminders] ${label} sent: appointment=${appointment.id} vk=${user.vkId}`);
      if (!config.dryRun) {
        await db.updateAppointmentFields(appointment.id, successPatch(result));
        if (user.vkMessagesAllowed !== true) {
          await db.updateUserVk(user.id, {
            vkMessagesAllowed: true,
            vkVerifiedAt: now,
            vkPermissionCheckedAt: now
          });
          const uid = String(appointment.uid || appointment.clientUid || '').trim();
          userCache.set(uid, { ...user, vkMessagesAllowed: true, vkVerifiedAt: now });
          summary.verified += 1;
        }
      }
      return true;
    }

    const kind = classifyVkError(result.errorCode);
    if (kind === 'no-permission') {
      summary.noPermission += 1;
      log(`[vk-reminders] ${label} no permission: appointment=${appointment.id} vk=${user.vkId} code=${result.errorCode}`);
      if (!config.dryRun) {
        await db.updateAppointmentFields(appointment.id, {
          [fields.status]: 'no-permission',
          [fields.error]: result.errorCode,
          [fields.checked]: now,
          ...extraFailurePatch
        });
        await db.updateUserVk(user.id, {
          vkMessagesAllowed: false,
          vkPermissionCheckedAt: now,
          vkLastError: result.errorCode
        });
      }
    } else if (kind === 'fatal') {
      summary.errors += 1;
      log(`[vk-reminders] ${label} failed: appointment=${appointment.id} code=${result.errorCode} ${result.errorMsg || ''}`);
      if (!config.dryRun) {
        await db.updateAppointmentFields(appointment.id, {
          [fields.status]: 'error',
          [fields.error]: result.errorCode,
          [fields.checked]: now,
          ...extraFailurePatch
        });
      }
    } else {
      summary.errors += 1;
      log(`[vk-reminders] ${label} transient error: appointment=${appointment.id} code=${result.errorCode}`);
    }
    return false;
  };

  // Отмены и переносы за последние часы. Окно шире окна подтверждения:
  // даже если запуск задержался, клиент всё равно узнает об изменении.
  // Дедупликация — поля vkCancel*/vkMove* на записи (пишет Admin SDK).
  const changeSinceMs = nowMs - (config.changeWindowMinutes || 120) * 60000;

  const recentCancellations = await db.getRecentCancelledAppointments(changeSinceMs);
  for (const appointment of recentCancellations) {
    if (appointment.status !== 'cancelled') continue;
    if (appointment.vkCancelSentAt || appointment.vkCancelStatus) continue;
    const cancelledMs = toMs(appointment.cancelledAt);
    if (!cancelledMs || cancelledMs < changeSinceMs) continue;
    const uid = String(appointment.uid || appointment.clientUid || '').trim();
    if (!uid) continue;
    const user = await loadUser(uid);
    if (!hasChannel(user)) continue;
    await deliverNotice({
      appointment,
      user,
      text: message('cancellation',user,appointment,config),
      counter: 'cancellationsSent',
      pushKind: 'cancellation',
      label: 'cancellation notice',
      fields: { status: 'vkCancelStatus', error: 'vkCancelError', checked: 'vkCancelCheckedAt' },
      successPatch: result => ({
        vkCancelSentAt: now,
        vkCancelStatus: 'sent',
        vkCancelMessageId: result.messageId
      })
    });
  }

  const recentMoves = await db.getRecentMovedAppointments(changeSinceMs);
  for (const appointment of recentMoves) {
    if (appointment.status !== 'booked') continue;
    const movedMs = toMs(appointment.movedAt);
    if (!movedMs || movedMs < changeSinceMs) continue;
    // Об этом (или более новом) переносе уже уведомляли/пытались.
    if (appointment.vkMoveFor && Number(appointment.vkMoveFor) >= movedMs) continue;
    const startMs = zonedTimeToUtcMs(config.timeZone, appointment.date, appointment.time);
    if (!Number.isFinite(startMs) || startMs <= nowMs) continue;
    const uid = String(appointment.uid || appointment.clientUid || '').trim();
    if (!uid) continue;
    const user = await loadUser(uid);
    if (!hasChannel(user)) continue;
    await deliverNotice({
      appointment,
      user,
      text: message('move',user,appointment,config),
      counter: 'reschedulesSent',
      pushKind: 'move',
      label: 'reschedule notice',
      fields: { status: 'vkMoveStatus', error: 'vkMoveError', checked: 'vkMoveCheckedAt' },
      extraFailurePatch: { vkMoveFor: movedMs },
      successPatch: result => ({
        vkMoveSentAt: now,
        vkMoveStatus: 'sent',
        vkMoveMessageId: result.messageId,
        vkMoveFor: movedMs
      })
    });
  }

  // Приглашение оставить отзыв через несколько часов после окончания
  // процедуры (длительность хранится в записи: minutes; нет — считаем 2 ч).
  // Одно приглашение на запись; одному клиенту за запуск — не больше одного.
  const reviewDelayMs = (config.reviewDelayHours ?? 3) * 60 * 60 * 1000;
  const reviewLookbackMs = nowMs - (config.reviewLookbackHours || 48) * 60 * 60 * 1000;
  const reviewFromDate = zonedDateStrings(config.timeZone, reviewLookbackMs)[0];
  const pastAppointments = await db.getBookedAppointmentsBetween(reviewFromDate, dates[0]);
  const reviewUsersNotified = new Set();
  for (const appointment of pastAppointments) {
    if (appointment.status !== 'booked') continue;
    if (appointment.vkReviewSentAt || appointment.vkReviewStatus) continue;
    const uid = String(appointment.uid || appointment.clientUid || '').trim();
    if (!uid) continue;
    const startMs = zonedTimeToUtcMs(config.timeZone, appointment.date, appointment.time);
    if (!Number.isFinite(startMs) || startMs < reviewLookbackMs) continue;
    const durationMin = Number(appointment.minutes) > 0 ? Number(appointment.minutes) : 120;
    if (nowMs < startMs + durationMin * 60000 + reviewDelayMs) continue;
    const user = await loadUser(uid);
    if (!hasChannel(user)) continue;
    if (reviewUsersNotified.has(uid)) {
      if (!config.dryRun) {
        await db.updateAppointmentFields(appointment.id, {
          vkReviewStatus: 'skipped',
          vkReviewCheckedAt: now
        });
      }
      continue;
    }
    reviewUsersNotified.add(uid);
    await deliverNotice({
      appointment,
      user,
      text: message('review',user,appointment,config),
      counter: 'reviewInvitesSent',
      pushKind: 'review',
      label: 'review invite',
      fields: { status: 'vkReviewStatus', error: 'vkReviewError', checked: 'vkReviewCheckedAt' },
      successPatch: result => ({
        vkReviewSentAt: now,
        vkReviewStatus: 'sent',
        vkReviewMessageId: result.messageId
      })
    });
  }

  // Проверка свежеподключённых аккаунтов: реальное разрешение на сообщения
  // подтверждает только успешная тестовая отправка от имени сообщества.
  // ВАЖНО (экономия чтений Firestore): полный список пользователей с VK
  // читается НЕ на каждом запуске, а не чаще раза в час, — время последнего
  // полного прохода лежит в runnerState/main (verifySweepAt). Потеря нулевая:
  // одному пользователю тест и так шлётся не чаще раза в час (VERIFY_THROTTLE_MS),
  // а успешная отправка обычного напоминания/подтверждения тоже ставит отметку
  // vkVerifiedAt, поэтому задержка проверки до часа на уведомления не влияет.
  let shouldSweep = true;
  const hasRunnerState = typeof db.getRunnerState === 'function' && typeof db.setRunnerState === 'function';
  if (hasRunnerState && !config.dryRun) {
    try {
      const lastSweepMs = toMs(await db.getRunnerState('verifySweepAt'));
      shouldSweep = !lastSweepMs || nowMs - lastSweepMs >= VERIFY_THROTTLE_MS;
    } catch { shouldSweep = true; }
  }
  if (shouldSweep) {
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
        : await deliver(user.vkId, message('test',user,{},config));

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

    if (hasRunnerState && !config.dryRun) {
      try { await db.setRunnerState('verifySweepAt', now); } catch { /* проход уже выполнен в этом запуске */ }
    }
  }

  return summary;
}

export function composeReminderText(user,a,siteUrl){return message('reminder',user,a,{siteUrl}).text;}

export function composeTestText(user,a,siteUrl){return message('test',user,a,{siteUrl}).text;}

export function composeConfirmationText(user,a,siteUrl){return message('confirmation',user,a,{siteUrl}).text;}

export function composeCancellationText(user,a,siteUrl){return message('cancellation',user,a,{siteUrl}).text;}

export function composeMoveText(user,a,siteUrl){return message('move',user,a,{siteUrl}).text;}

export function composeReviewText(user,a,siteUrl){return message('review',user,a,{siteUrl}).text;}
