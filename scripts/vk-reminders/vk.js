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

  async function sendOnce(userId, text, options) {
    const params = new URLSearchParams({
      user_id: String(userId),
      message: text,
      random_id: String(options.randomId),
      access_token: token,
      v: apiVersion
    });
    if(options.attachment) params.set('attachment',options.attachment);
    const response = await fetchImpl('https://api.vk.com/method/messages.send',{method:'POST',body:params,signal:AbortSignal.timeout(15000)});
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
    async sendMessage(userId, text, extras={}) {
      const options={randomId:randomInt(1,2 ** 31),...extras};
      let result = await sendOnce(userId, text, options);
      for (let attempt = 0; attempt < retries && !result.ok && RETRYABLE_CODES.has(result.errorCode); attempt += 1) {
        await sleep(1200 * (attempt + 1));
        result = await sendOnce(userId, text, options);
      }
      return result;
    }
  };
}
