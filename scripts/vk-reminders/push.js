// AngelNails: настоящие push-уведомления на телефон (Firebase Cloud Messaging).
// Раннер уже авторизован в Firebase через FIREBASE_SERVICE_ACCOUNT, поэтому
// отдельный серверный ключ не нужен: messaging() работает тем же приложением.
// Сообщение уходит data-only: нативное приложение само показывает уведомление
// (проверяет разрешение Android и открывает нужный URL по тапу).

export const PUSH_TITLES = {
  accrual: 'AngelNails Club: бонусы начислены',
  spend: 'AngelNails Club: бонусы списаны',
  gift: 'AngelNails Club: подарок от студии',
  return: 'AngelNails Club: бонусы возвращены',
  expiry: 'AngelNails Club: бонусы скоро сгорят',
  cardCreated: 'AngelNails Club: карта готова',
  confirmation: 'Вы записаны в AngelNails',
  reminder: 'Напоминание о визите в AngelNails',
  cancellation: 'Запись в AngelNails отменена',
  move: 'Запись в AngelNails перенесена',
  review: 'Как прошёл ваш визит?'
};

export function pushTitleForKind(kind) {
  return PUSH_TITLES[kind] || 'AngelNails';
}

function isInvalidTokenError(error) {
  const code = String(error?.code || '');
  return code === 'messaging/registration-token-not-registered'
    || code === 'messaging/invalid-registration-token'
    || code === 'messaging/invalid-argument';
}

// Отправка одного пуша пользователю. Без fcmToken — безопасный no-op,
// поэтому существующие тесты и VK-сценарии без токенов не меняют поведение.
// sendFn можно передать в тестах вместо реального admin.messaging().send.
export async function sendPushToUser(db, user, payload = {}, sendFn = null) {
  const token = String(user?.fcmToken || '').trim();
  if (!token || user?.pushEnabled === false) {
    return { ok: false, skipped: true };
  }

  const data = {
    title: String(payload.title || pushTitleForKind(payload.kind || '')),
    body: String(payload.body || '').slice(0, 900),
    kind: String(payload.kind || ''),
    url: String(payload.url || ''),
    id: String(payload.id || '')
  };

  let admin = null;
  try {
    let send = sendFn;
    if (!send) {
      admin = (await import('firebase-admin')).default;
      const messaging = admin.messaging();
      send = message => messaging.send(message);
    }
    await send({
      token,
      data,
      // Только data-only: блок android.notification превращает сообщение
      // в системное уведомление без текста и обходит AngelMessagingService.
      android: { priority: 'high' }
    });
    return { ok: true };
  } catch (error) {
    const pruned = isInvalidTokenError(error);
    if (pruned) {
      try {
        if (!admin) admin = (await import('firebase-admin')).default;
        const rawDb = db?.raw || db?.db || null;
        const uid = payload.uid || user.id || user.uid || '';
        if (rawDb && uid) {
          await rawDb.doc(`users/${uid}`).update({
            fcmToken: admin.firestore.FieldValue.delete(),
            fcmUpdatedAt: new Date()
          });
        }
      } catch { /* чистка токена не должна ломать основной поток */ }
    }
    return {
      ok: false,
      pruned,
      code: String(error?.code || ''),
      error: String(error?.message || error).slice(0, 200)
    };
  }
}
