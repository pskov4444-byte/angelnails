// Конфигурация раннера VK-напоминаний. Все секреты — только из окружения
// (GitHub Actions Secrets). В коде секретов нет и быть не должно.

export function loadConfig(env = process.env) {
  const firebaseServiceAccount = env.FIREBASE_SERVICE_ACCOUNT || '';
  const vkToken = env.VK_COMMUNITY_TOKEN || '';
  const vkGroupId = String(env.VK_GROUP_ID || '').trim();

  const missing = [];
  if (!firebaseServiceAccount) missing.push('FIREBASE_SERVICE_ACCOUNT');
  if (!vkToken) missing.push('VK_COMMUNITY_TOKEN');
  if (!vkGroupId) missing.push('VK_GROUP_ID');
  if (missing.length) {
    throw new Error(`Не заданы обязательные секреты GitHub Actions: ${missing.join(', ')}`);
  }
  if (!/^\d+$/.test(vkGroupId)) {
    throw new Error('VK_GROUP_ID должен быть числом — числовым ID группы ВКонтакте.');
  }

  const num = (value, fallback) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  return {
    firebaseServiceAccount,
    vkToken,
    vkGroupId,
    timeZone: env.VK_TIME_ZONE || 'Europe/Moscow',
    windowMin: num(env.VK_WINDOW_MIN, 55),
    windowMax: num(env.VK_WINDOW_MAX, 65),
    vkApiVersion: env.VK_API_VERSION || '5.199',
    verifyLimit: num(env.VK_VERIFY_LIMIT, 25),
    confirmWindowMinutes: num(env.VK_CONFIRM_WINDOW_MIN, 10),
    // Окно поиска переносов/отмен (минуты назад от запуска).
    changeWindowMinutes: num(env.VK_CHANGE_WINDOW_MIN, 120),
    // Приглашение к отзыву: через N часов после окончания процедуры
    // и не ищем визиты старше lookback-окна.
    reviewDelayHours: num(env.VK_REVIEW_DELAY_HOURS, 3),
    reviewLookbackHours: num(env.VK_REVIEW_LOOKBACK_HOURS, 48),
    siteUrl: env.VK_SITE_URL || 'https://angel-nails.web.app',
    dryRun: String(env.VK_DRY_RUN || '').toLowerCase() === 'true'
  };
}
