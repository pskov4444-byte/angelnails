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

    async markAppointmentReminder(appointmentId, patch) {
      await db.collection('appointments').doc(appointmentId).update(toPatch(patch));
    },

    async updateUserVk(uid, patch) {
      await db.collection('users').doc(uid).update(toPatch(patch));
    }
  };
}
