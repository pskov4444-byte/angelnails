// Клиент VK API для отправки сообщений от имени сообщества (messages.send).
// Токен сообщества берётся только из секрета окружения и никуда не логируется.

import { randomInt } from 'node:crypto';

const RETRYABLE_CODES = new Set([6, 9, 10]); // Too many requests / Flood control / Internal error

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function classifyVkError(errorCode) {
  // 901 — пользователь не разрешил сообщения сообщества (или запретил потом);
  // 902 — личные сообщения закрыты настройками приватности.
  if (errorCode === 901 || errorCode === 902) return 'no-permission';
  if (RETRYABLE_CODES.has(errorCode)) return 'retryable';
  return 'fatal';
}

export function createVkClient({ token, apiVersion = '5.199', fetchImpl = fetch, retries = 1 } = {}) {
  if (!token) throw new Error('VK_COMMUNITY_TOKEN не задан.');

  async function sendOnce(userId, text) {
    const params = new URLSearchParams({
      user_id: String(userId),
      message: text,
      random_id: String(randomInt(1, 2 ** 31)),
      access_token: token,
      v: apiVersion
    });
    const response = await fetchImpl(`https://api.vk.com/method/messages.send?${params.toString()}`);
    const data = await response.json().catch(() => ({}));
    if (!data.error && data.response !== undefined) {
      return { ok: true, messageId: Number(data.response) || null };
    }
    return {
      ok: false,
      errorCode: Number(data.error?.error_code ?? response.status ?? 0),
      errorMsg: String(data.error?.error_msg || 'VK API error').slice(0, 200)
    };
  }

  return {
    async sendMessage(userId, text) {
      let result = await sendOnce(userId, text);
      for (let attempt = 0; attempt < retries && !result.ok && RETRYABLE_CODES.has(result.errorCode); attempt += 1) {
        await sleep(1200 * (attempt + 1));
        result = await sendOnce(userId, text);
      }
      return result;
    }
  };
}
