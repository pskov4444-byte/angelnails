// AngelNails Club (v61): отправка бонусных уведомлений из loyaltyOutbox.
// Уведомление уходит ТОЛЬКО после успешной транзакции в приложении:
// приложение ставит документ в очередь (status=queued) уже внутри той же
// транзакции. Повторная отправка одного документа невозможна: после
// успешной отправки статус становится sent, random_id детерминированно
// выводится из ID документа.

import { loyaltyLayout } from '../../vk-layout.mjs';
import { sendPushToUser, pushTitleForKind } from './push.js';

// Дефолты совпадают с приложением (CLUB_DEFAULTS): если документ настроек
// ещё не сохранён мастером или в нём нет отдельного тумблера, уведомления
// о начислении/списании/подарке/возврате/сгорании включены, о создании карты — нет.
const DEFAULT_NOTIFICATIONS = {
  accrual: true, spend: true, expiry: true, gift: true, return: true, cardCreated: false
};

function hashId(text) {
  let h = 2166136261;
  for (const ch of String(text)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (Math.abs(h) % 2147483646) + 1;
}

async function resolveExpiryDate(rawDb, outbox) {
  if (outbox.expiryDate) return outbox.expiryDate;
  if (!outbox.opId) return '';
  try {
    const snap = await rawDb.doc(`loyaltyTransactions/${outbox.opId}`).get();
    if (!snap.exists) return '';
    const lots = (snap.data().lotBreakdown || []).filter(b => Number(b.expiresAtMs || 0) > 0);
    if (!lots.length) return '';
    const min = Math.min(...lots.map(b => Number(b.expiresAtMs)));
    return new Date(min).toLocaleDateString('ru-RU');
  } catch { return ''; }
}

export async function runLoyalty(db, vk, config) {
  const summary = { loyaltySent: 0, loyaltyFailed: 0, loyaltySkipped: 0, pushSent: 0, pushErrors: 0 };
  const rawDb = db.raw || db;
  let settings = {};
  try {
    const snap = await rawDb.doc('loyaltySettings/main').get();
    settings = snap.exists ? (snap.data() || {}) : {};
  } catch { return summary; }
  if (settings.enabled === false) return summary;
  const notifications = { ...DEFAULT_NOTIFICATIONS, ...(settings.notifications || {}) };

  let snap;
  try {
    snap = await rawDb.collection('loyaltyOutbox')
      .where('status', '==', 'queued')
      .limit(50)
      .get();
  } catch { return summary; }
  if (snap.empty) return summary;

  for (const docSnap of snap.docs) {
    const o = docSnap.data();
    const ref = docSnap.ref;
    const attempts = Number(o.attempts || 0) + 1;
    try {
      if (notifications[o.kind] !== true) {
        await ref.update({ status: 'skipped', reason: 'disabled-in-settings', attempts, updatedAt: new Date() });
        summary.loyaltySkipped += 1;
        continue;
      }
      const userSnap = await rawDb.doc(`users/${o.clientUid}`).get();
      const user = userSnap.exists ? userSnap.data() : null;
      const vkId = Number(user?.vkId || 0);
      const allowed = user?.vkMessagesAllowed === true && user?.vkNotificationsEnabled !== false;
      const hasVk = !!vkId && allowed;
      const hasPush = !!user?.fcmToken && user?.pushEnabled !== false;
      if (!user || (!hasVk && !hasPush)) {
        await ref.update({ status: 'skipped', reason: 'no-vk', attempts, updatedAt: new Date() });
        summary.loyaltySkipped += 1;
        continue;
      }
      const expiryDate = await resolveExpiryDate(rawDb, o);
      const text = loyaltyLayout(o.kind, settings, {
        name: String(user.name || '').trim(),
        visit: o.visitLabel || '',
        amount: o.amount,
        balanceAfter: o.balanceAfter,
        discountRub: o.discountRub,
        expiryDate,
        daysLeft: o.daysLeft,
        cardNumber: o.cardNumber || ''
      });
      if (!text) {
        await ref.update({ status: 'skipped', reason: 'empty-template', attempts, updatedAt: new Date() });
        summary.loyaltySkipped += 1;
        continue;
      }
      if (config.dryRun) { summary.loyaltySkipped += 1; continue; }
      // Push дублирует VK; клиенту только с пушем VK пропускаем,
      // а статус sent ставим по успешной доставке пуша.
      let pushOk = false;
      if (hasPush) {
        const pushResult = await sendPushToUser(db, { ...user, id: o.clientUid }, {
          kind: o.kind, title: pushTitleForKind(o.kind), body: text,
          url: config.siteUrl, id: docSnap.id, uid: o.clientUid
        });
        pushOk = !!pushResult.ok;
        if (pushOk) summary.pushSent += 1;
        else if (!pushResult.skipped) summary.pushErrors += 1;
      }
      const res = hasVk
        ? await vk.sendMessage(vkId, text, { randomId: hashId(docSnap.id) })
        : { ok: pushOk, messageId: null, errorCode: pushOk ? null : 'push-only-failed', errorMsg: 'push failed' };
      if (res.ok || pushOk) {
        await ref.update({ status: 'sent', sentAt: new Date(), messageId: res.messageId ?? null, attempts, updatedAt: new Date() });
        summary.loyaltySent += 1;
      } else {
        const noPermission = res.errorCode === 901 || res.errorCode === 902;
        const failed = noPermission || attempts >= 5;
        await ref.update({
          status: failed ? 'failed' : 'queued', attempts,
          lastError: String(res.errorMsg || res.errorCode).slice(0, 200),
          errorCode: res.errorCode ?? null, updatedAt: new Date()
        });
        summary.loyaltyFailed += 1;
      }
    } catch (error) {
      try {
        await ref.update({
          status: attempts >= 5 ? 'failed' : 'queued', attempts,
          lastError: String(error?.message || error).slice(0, 200), updatedAt: new Date()
        });
      } catch { /* документ мог быть удалён — не падаем */ }
      summary.loyaltyFailed += 1;
    }
  }
  return summary;
}
