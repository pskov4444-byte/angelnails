import {runMail} from './mailing.js';
// Точка входа раннера VK-напоминаний AngelNails (GitHub Actions).
// Секреты берутся только из окружения; в лог попадает лишь сводка без токенов.

import { loadConfig } from './config.js';
import { createDb } from './firebase.js';
import { createVkClient } from './vk.js';
import { runReminders } from './reminders.js';
import { runLoyalty } from './loyalty.js';

try {
  const config = loadConfig(process.env);
  const db = createDb(config.firebaseServiceAccount);
  const vk = createVkClient({ token: config.vkToken, apiVersion: config.vkApiVersion });
  config.design = (await db.raw.doc('vkSettings/main').get()).data() || {};
  const summary = await runReminders({ db, vk, config });
  await runMail(db.raw,vk,config,process.env.VK_TEST_USER_ID);
  const loyaltySummary = await runLoyalty(db, vk, config);
  console.log(JSON.stringify({ ok: true, dryRun: config.dryRun, timeZone: config.timeZone, ...summary, ...loyaltySummary }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: String(error?.message || error).slice(0, 300) }));
  process.exit(1);
}
