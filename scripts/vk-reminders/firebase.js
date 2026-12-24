// Адаптер Firestore для раннера VK-напоминаний (Firebase Admin SDK).
// Используется ТОЛЬКО в GitHub Actions: сервисный аккаунт живёт в секрете
// FIREBASE_SERVICE_ACCOUNT и никогда не попадает в браузер или в репозиторий.

import admin from 'firebase-admin';

function parseServiceAccount(json) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT должен быть JSON сервисного аккаунта одной строкой (без переносов и обёрток).');
  }
  if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error('В FIREBASE_SERVICE_ACCOUNT не хватает полей project_id / client_email / private_key.');
  }
  return parsed;
}

export function createDb(serviceAccountJson) {
  const serviceAccount = parseServiceAccount(serviceAccountJson);
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  }
  const db = admin.firestore();

  // Date -> Firestore Timestamp; остальные значения — как есть.
  const toPatch = patch => Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [
      key,
      value instanceof Date ? admin.firestore.Timestamp.fromDate(value) : value
    ])
  );

  return {
    raw: db,
    // Записи booked на указанные даты (даты — строки YYYY-MM-DD в Europe/Moscow).
    async getAppointmentsOnDates(dates) {
      const result = [];
      for (const date of dates) {
        const snapshot = await db.collection('appointments')
          .where('date', '==', date)
          .where('status', '==', 'booked')
          .get();
        snapshot.forEach(doc => result.push({ id: doc.id, ...doc.data() }));
      }
      return result;
    },

    // Свежие записи за последние минуты (только индекс по createdAt,
    // статусность фильтруем в коде — отдельный составной индекс не нужен).
    async getRecentBookedAppointments(sinceMs) {
      const snapshot = await db.collection('appointments')
        .where('createdAt', '>=', admin.firestore.Timestamp.fromMillis(sinceMs))
        .limit(100)
        .get();
      const result = [];
      snapshot.forEach(doc => {
        const data = { id: doc.id, ...doc.data() };
        if (data.status === 'booked') result.push(data);
      });
      return result;
    },

    // Недавние отмены: cancelledAt ставят и клиентская, и мастерская отмена.
    async getRecentCancelledAppointments(sinceMs) {
      const snapshot = await db.collection('appointments')
        .where('cancelledAt', '>=', admin.firestore.Timestamp.fromMillis(sinceMs))
        .limit(100)
        .get();
      const result = [];
      snapshot.forEach(doc => {
        const data = { id: doc.id, ...doc.data() };
        if (data.status === 'cancelled') result.push(data);
      });
      return result;
    },

    // Недавние переносы: movedAt ставят перенос у клиента и у мастера.
    async getRecentMovedAppointments(sinceMs) {
      const snapshot = await db.collection('appointments')
        .where('movedAt', '>=', admin.firestore.Timestamp.fromMillis(sinceMs))
        .limit(100)
        .get();
      const result = [];
      snapshot.forEach(doc => {
        const data = { id: doc.id, ...doc.data() };
        if (data.status === 'booked') result.push(data);
      });
      return result;
    },

    // Записи booked за период по полю date (для приглашений к отзыву).
    async getBookedAppointmentsBetween(fromDate, toDate) {
      const snapshot = await db.collection('appointments')
        .where('date', '>=', fromDate)
        .where('date', '<=', toDate)
        .limit(200)
        .get();
      const result = [];
      snapshot.forEach(doc => {
        const data = { id: doc.id, ...doc.data() };
        if (data.status === 'booked') result.push(data);
      });
      return result;
    },

    async getUser(uid) {
      const snapshot = await db.collection('users').doc(uid).get();
      return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
    },

    // Пользователи с подключённым vkId, у которых ещё нет vkVerifiedAt.
    // Фильтрация «нет поля» делается в коде: таких документов немного (студия).
    async getUsersPendingVkVerification(limit = 25) {
      const snapshot = await db.collection('users')
        .where('vkId', '>', 0)
        .limit(500)
        .get();
      const pending = [];
      snapshot.forEach(doc => {
        const data = { id: doc.id, ...doc.data() };
        if (data.vkId && !data.vkVerifiedAt) pending.push(data);
        if (pending.length >= limit) return;
      });
      return pending;
    },

    async markAppointmentConfirmation(appointmentId, patch) {
      await db.collection('appointments').doc(appointmentId).update(toPatch(patch));
    },

    async updateAppointmentFields(appointmentId, patch) {
      await db.collection('appointments').doc(appointmentId).update(toPatch(patch));
    },

    async markAppointmentReminder(appointmentId, patch) {
      await db.collection('appointments').doc(appointmentId).update(toPatch(patch));
    },

    async updateUserVk(uid, patch) {
      await db.collection('users').doc(uid).update(toPatch(patch));
    },

    // Служебное состояние раннера (например, время последней проверки VK).
    // Один документ runnerState/main вместо повторных полных сканирований.
    async getRunnerState(field) {
      const snapshot = await db.collection('runnerState').doc('main').get();
      return snapshot.exists ? (snapshot.data()?.[field] ?? null) : null;
    },

    async setRunnerState(field, value) {
      const ts = value instanceof Date ? admin.firestore.Timestamp.fromDate(value) : value;
      await db.collection('runnerState').doc('main').set({ [field]: ts }, { merge: true });
    }
  };
}
