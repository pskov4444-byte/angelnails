import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  updateProfile,
  reload
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  getFirestore,
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
  runTransaction,
  deleteField,
  writeBatch,
  deleteDoc
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';
/* ---------- VK-уведомления: VK ID OAuth 2.1 + PKCE (публичный клиент, без секретов) ---------- */
const VK_CONFIG_RAW = { ...(vkConfig || {}), ...(window.__VK_CONFIG__ || {}) };
const VK_CONFIG = {
  appId: String(VK_CONFIG_RAW.appId || ''),
  groupId: String(VK_CONFIG_RAW.groupId || ''),
  groupScreenName: String(VK_CONFIG_RAW.groupScreenName || '')
};
const vkIsConfigured = () => /^\d+$/.test(VK_CONFIG.appId);
const vkGroupUrl = () => VK_CONFIG.groupScreenName
  ? `https://vk.com/${VK_CONFIG.groupScreenName}`
  : (VK_CONFIG.groupId ? `https://vk.com/club${VK_CONFIG.groupId}` : 'https://vk.com');
const vkRedirectUri = () => `${location.origin}${location.pathname}`;
// VK возвращает code/state/device_id в redirect URL: сразу сохраняем их и чистим адресную строку.
// Актуальный веб-флоу VK ID возвращает {code,state,device_id} внутри параметра
// payload (JSON, иногда в base64url); справочная схема возвращает их обычными
// query-параметрами. Поддерживаем оба формата.
function parseVkPayload(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { /* не JSON — пробуем base64url */ }
  try {
    const b64 = String(raw).replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; }
}
const pendingVkCallback = (() => {
  try {
    const params = new URLSearchParams(location.search);
    const payloadData = parseVkPayload(params.get('payload'));
    const code = params.get('code') || payloadData?.code || '';
    if (!code) return null;
    const data = {
      code: String(code),
      state: String(params.get('state') || payloadData?.state || ''),
      deviceId: String(params.get('device_id') || payloadData?.device_id || '')
    };
    params.delete('code'); params.delete('state'); params.delete('device_id'); params.delete('payload');
    const rest = params.toString();
    history.replaceState({}, document.title, `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
    return data;
  } catch { return null; }
})();
let vkCallbackHandled = false;
import { firebaseConfig, vkConfig } from './firebase-config.js';

const appEl = document.querySelector('#app');
const configured = Boolean(firebaseConfig.apiKey) && !String(firebaseConfig.apiKey).startsWith('PASTE_');
let fb = null;
let auth = null;
let db = null;

if (configured) {
  fb = initializeApp(firebaseConfig);
  auth = getAuth(fb);
  db = getFirestore(fb);
}

const demoServices = [
  { id: 'manicure_without_coating', name: 'Маникюр без покрытия', minutes: 0, price: 600, cat: 'Маникюр' },
  { id: 'manicure_with_coating', name: 'Маникюр с покрытием', minutes: 0, price: 1500, cat: 'Маникюр' },
  { id: 'nail_extensions', name: 'Наращивание ногтей', minutes: 0, price: 1700, cat: 'Дополнительные услуги' },
  { id: 'french', name: 'Френч', minutes: 0, price: 300, cat: 'Дополнительные услуги' },
  { id: 'pedicure_without_coating', name: 'Педикюр без покрытия', minutes: 0, price: 1000, cat: 'Педикюр' },
  { id: 'pedicure_with_coating', name: 'Педикюр с покрытием', minutes: 0, price: 1600, cat: 'Педикюр' },
  { id: 'lash_lamination', name: 'Ламинирование ресниц', minutes: 0, price: 800, cat: 'Дополнительные услуги' }
];

const RETIRED_SERVICE_IDS = new Set(['spa_hands', 'spa_feet']);
const MASTER_UID = 'Xi8jYSruj5SlBu64MOdJt4N4I8Z2';
const CLIENT_PAGES = new Set(['profile', 'booking', 'myBookings', 'price', 'promos']);
const NAV_ITEMS = [
  ['profile', 'user', 'Профиль'],
  ['booking', 'polish', 'Запись'],
  ['myBookings', 'calendarCheck', 'Записи'],
  ['price', 'tag', 'Прайс'],
  ['promos', 'gift', 'Акции']
];
const MASTER_NAV_ITEMS = [
  ['home', 'home', 'Главная'],
  ['calendar', 'calendar', 'Календарь'],
  ['clients', 'users', 'Клиенты'],
  ['finances', 'wallet', 'Финансы'],
  ['analytics', 'chart', 'Аналитика'],
  ['price', 'tag', 'Услуги'],
  ['promos', 'gift', 'Акции'],
  ['schedule', 'clock', 'Расписание'],
  ['reviews', 'star', 'Отзывы'],
  ['settings', 'settings', 'Настройки']
];

/* ---------- Master Dashboard settings core (локальные настройки устройства, без изменений Firestore) ---------- */
const MD_SETTINGS_KEY = 'an-md-settings-v1';
const MD_UI_VERSION = 'Master Dashboard 2.0 · Client Experience · SW v21';
const MD_SETTINGS_DEFAULTS = {
  density: 'standard',
  motion: 'full',
  startSection: 'home',
  weekStart: 'mon',
  calView: 'day',
  compare: true,
  bulkConfirm: true,
  homeBlocks: { chart: true, upcoming: true, popular: true, load: true, clientsDyn: true, events: true },
  sched: { start: '09:00', end: '18:00', step: 30, break: 0 },
  notifCats: { booking: true, cancel: true, change: true, registration: true, schedule: true, system: true, review: true }
};
let mdSettingsCache = null;

function mdSettingsMerge(stored) {
  const result = JSON.parse(JSON.stringify(MD_SETTINGS_DEFAULTS));
  if (!stored || typeof stored !== 'object') return result;
  Object.keys(result).forEach(key => {
    if (stored[key] === undefined) return;
    if (result[key] && typeof result[key] === 'object' && !Array.isArray(result[key])) {
      result[key] = { ...result[key], ...stored[key] };
    } else {
      result[key] = stored[key];
    }
  });
  return result;
}

function mdSettings() {
  if (mdSettingsCache) return mdSettingsCache;
  let stored = null;
  try { stored = JSON.parse(mdLocalGet(MD_SETTINGS_KEY) || 'null'); } catch { stored = null; }
  mdSettingsCache = mdSettingsMerge(stored);
  return mdSettingsCache;
}

function mdPatchSettings(mutator) {
  const next = JSON.parse(JSON.stringify(mdSettings()));
  mutator(next);
  mdSettingsCache = next;
  try { mdLocalSet(MD_SETTINGS_KEY, JSON.stringify(next)); } catch { /* localStorage может быть недоступна */ }
  mdApplySettingsClasses();
  return next;
}

function mdApplySettingsClasses() {
  if (!document.body) return;
  const settings = mdSettings();
  document.body.classList.toggle('md-compact', settings.density === 'compact');
  document.body.classList.toggle('md-reduced-motion', settings.motion === 'reduced');
  document.body.classList.toggle('md-no-compare', settings.compare === false);
}

function mdFirstDow() {
  return mdSettings().weekStart === 'sun' ? 0 : 1;
}

function mdDowOffset(date) {
  return (date.getDay() - mdFirstDow() + 7) % 7;
}

function mdStartSection() {
  const sections = ['home', 'calendar', 'clients', 'finances', 'analytics', 'price', 'promos', 'schedule', 'settings'];
  const value = mdSettings().startSection;
  return sections.includes(value) ? value : 'home';
}

function mdResetLocalSettings() {
  mdSettingsCache = null;
  try { localStorage.removeItem(MD_SETTINGS_KEY); } catch { /* noop */ }
  mdApplySettingsClasses();
  return mdSettings();
}
mdApplySettingsClasses();
let state = {
  page: 'welcome',
  authMode: 'login',
  user: null,
  profile: null,
  services: [],
  promotions: [],
  appointments: [],
  selectedService: 'manicure_without_coating',
  selectedDate: '',
  slots: [],
  slotsLoading: false,
  selectedTime: '',
  bookingConfirmationOpen: false,
  bookingPaymentMethod: '',
  bookingWishes: '',
  bookingConfirmError: '',
  bookingSubmitting: false,
  loading: false,
  sessionLoading: false,
  authError: '',
  authNotice: '',
  pendingEmail: '',
  masterMode: false,
  masterSection: mdStartSection(),
  masterAppointments: [],
  masterSlots: [],
  masterServices: [],
  masterPromotions: [],
  masterScheduleDate: '',
  masterScheduleDates: null,
  masterLoading: false,
  masterAllAppointments: [],
  masterAnalyticsLoadedAt: 0,
  masterAnalyticsTruncated: false,
  masterUsers: [],
  masterUsersLoaded: false,
  masterUsersError: '',
  masterSlotsRange: { key: '', items: [] },
  masterSlotsOverviewItems: [],
  mdPeriod: mdLocalGet('an-master-period') || 'month',
  anPeriod: mdLocalGet('an-master-period') || 'month',
  mdFinPeriod: 'month',
  calMode: 'day',
  calDate: '',
  calMonth: '',
  clientQuery: '',
  clientSort: 'total',
  clientStatusFilter: 'all',
  mdBulkStart: mdSettings().sched.start,
  mdBulkEnd: mdSettings().sched.end,
  mdBulkStep: mdSettings().sched.step,
  mdBulkBreak: mdSettings().sched.break,
  mdBulkDates: [],
  mdBulkMonth: '',
  mdBulkBusy: false,
  clientModalKey: '',
  mdServiceQuery: '',
  mdServiceSort: 'name',
  mdServiceOnlyActive: false,
  masterMoveAppointmentId: '',
  masterMoveDate: '',
  masterMoveSlots: [],
  masterMoveTime: '',
  masterMoveLoading: false,
  masterMoveError: '',
  mdNotifOpen: false,
  masterReviews: [],
  masterReviewsLoadedAt: 0,
  masterReviewsError: '',
  reviewSort: 'new',
  reviewStarFilter: 'all',
  reviewStatusFilter: 'all',
  reviewFocusId: '',
  publicReviews: [],
  publicReviewsLoaded: false,
  myReviews: {},
  myReviewsLoaded: false,
  mdLastSyncAt: 0,
  mdNotifEnabled: mdLocalGet('an-notif') !== 'off',
  sidebarCollapsed: mdLocalGet('an-master-sidebar') === 'collapsed',
  themeMode: 'system',
  masterError: '',
  masterAuthError: '',
  masterServiceEditor: null,
  masterPromotionEditor: null,
  masterTapCount: 0,
  masterLastTapAt: 0,
  transferAppointmentId: '',
  transferDate: '',
  transferSlots: [],
  transferTime: '',
  transferLoading: false,
  transferError: '',
  theme: localStorage.getItem('an-theme') || 'light'
};

if (state.theme === 'dark') document.body.classList.add('dark');
const initialThemeMeta = document.querySelector('meta[name="theme-color"]');
if (initialThemeMeta) initialThemeMeta.setAttribute('content', state.theme === 'dark' ? '#140e13' : '#f7f0f3');
mdInitThemeMode();

const money = value => Number(value || 0).toLocaleString('ru-RU') + ' ₽';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const localDate = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const today = () => localDate();
const currentTime = () => new Date().toTimeString().slice(0, 5);
const isFutureSlot = (date, time) => date > today() || (date === today() && time > currentTime());
const toast = (message, type) => showToast(message, type);
const $ = selector => document.querySelector(selector);
const isVerifiedClient = () => Boolean(state.user && state.user.emailVerified && state.profile?.role === 'client');
const isMasterSignedIn = () => Boolean(state.masterMode && state.user?.uid === MASTER_UID);
const normalizeSlotTime = value => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return '';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};
const slotDocumentId = (date, time) => `${date}_${time.replace(/:/g, '')}`;

/* =====================================================================
   Liquid Glass UI layer — presentation only.
   Icons, formatting helpers, notifications, dialogs and motion helpers.
   No Firebase access and no business rules live here.
   ===================================================================== */

const ICONS = {
  user: '<circle cx="12" cy="8.2" r="3.7"/><path d="M4.6 20.2c.8-3.7 3.8-5.9 7.4-5.9s6.6 2.2 7.4 5.9"/>',
  polish: '<rect x="9.6" y="2.8" width="4.8" height="5.4" rx="1.1"/><path d="M8.6 8.2h6.8"/><path d="M6.8 13a4.8 4.8 0 0 1 4.8-4.8h.8a4.8 4.8 0 0 1 4.8 4.8v5.4a2.6 2.6 0 0 1-2.6 2.6H9.4a2.6 2.6 0 0 1-2.6-2.6Z"/><path d="M9.7 13.2v3.6"/>',
  lotus: '<path d="M12 16.6c-2.3-2.1-2.9-5.9 0-10.3 2.9 4.4 2.3 8.2 0 10.3Z"/><path d="M12 19.8c-4 0-7.2-2.3-8.6-5.7 3.1-.6 6.1.3 8.6 2.5 2.5-2.2 5.5-3.1 8.6-2.5-1.4 3.4-4.6 5.7-8.6 5.7Z"/>',
  nail: '<path d="M7 20.5V10a5 5 0 0 1 10 0v10.5"/><path d="M7 12.2c1.5-1.4 3.2-2.1 5-2.1s3.5.7 5 2.1"/>',
  lash: '<path d="M2.8 12.6C5.3 9.6 8.4 8 12 8s6.7 1.6 9.2 4.6C18.7 15.6 15.6 17 12 17s-6.7-1.4-9.2-4.4Z"/><circle cx="12" cy="12.5" r="2.3"/><path d="M12 8V5.2M8 8.8 6.6 6.3M16 8.8l1.4-2.5M4.9 10.5 3.1 8.6M19.1 10.5l1.8-1.9"/>',
  sparkle: '<path d="M12 3.2c.7 4.4 2.6 6.3 7 7-4.4.7-6.3 2.6-7 7-.7-4.4-2.6-6.3-7-7 4.4-.7 6.3-2.6 7-7Z"/><path d="M18.6 16.2c.3 1.5 1 2.2 2.4 2.4-1.5.3-2.1 1-2.4 2.4-.3-1.4-1-2.1-2.4-2.4 1.4-.2 2.1-.9 2.4-2.4Z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="4"/><path d="M3.5 10h17M8.2 3v4M15.8 3v4"/>',
  calendarPlus: '<rect x="3.5" y="5" width="17" height="15.5" rx="4"/><path d="M3.5 10h17M8.2 3v4M15.8 3v4M12 12.8v4.6M9.7 15.1h4.6"/>',
  calendarCheck: '<rect x="3.5" y="5" width="17" height="15.5" rx="4"/><path d="M3.5 10h17M8.2 3v4M15.8 3v4"/><path d="m9 15.1 2.1 2.1 3.9-4.1"/>',
  tag: '<path d="M3.8 12.6V5.3a1.5 1.5 0 0 1 1.5-1.5h7.3c.5 0 1 .2 1.4.6l6.6 6.6a2 2 0 0 1 0 2.8l-7.1 7.1a2 2 0 0 1-2.8 0l-6.3-6.5a2 2 0 0 1-.6-1.4Z"/><circle cx="8.4" cy="8.4" r="1.4"/>',
  gift: '<rect x="3.5" y="8.2" width="17" height="4.3" rx="1.4"/><path d="M5 12.5v6.3a1.7 1.7 0 0 0 1.7 1.7h10.6a1.7 1.7 0 0 0 1.7-1.7v-6.3M12 8.2v12.3"/><path d="M12 8.2S10.9 4 8.3 4C6.9 4 6 4.9 6 6.1c0 1.6 2 2.1 6 2.1Zm0 0S13.1 4 15.7 4C17.1 4 18 4.9 18 6.1c0 1.6-2 2.1-6 2.1Z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.6V12l2.9 1.9"/>',
  phone: '<path d="M7.1 3.6h2l1.7 4.1-2.2 1.4a11 11 0 0 0 6.3 6.3l1.4-2.2 4.1 1.7v2a2.2 2.2 0 0 1-2.4 2.2A16.7 16.7 0 0 1 4.9 6a2.2 2.2 0 0 1 2.2-2.4Z"/>',
  chevronLeft: '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
  chevronRight: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
  check: '<path d="m5.2 12.6 4.3 4.3L18.8 7.6"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3.6"/><path d="m4.6 7.6 7.4 5.6 7.4-5.6"/>',
  lock: '<rect x="4.6" y="10.4" width="14.8" height="10.1" rx="3.2"/><path d="M8.2 10.4V7.9a3.8 3.8 0 0 1 7.6 0v2.5M12 14.6v1.8"/>',
  eye: '<path d="M2.8 12S6.2 5.6 12 5.6 21.2 12 21.2 12 17.8 18.4 12 18.4 2.8 12 2.8 12Z"/><circle cx="12" cy="12" r="2.9"/>',
  eyeOff: '<path d="M3.5 3.5l17 17"/><path d="M10.4 5.8c.5-.1 1-.2 1.6-.2 5.8 0 9.2 6.4 9.2 6.4a16.4 16.4 0 0 1-2.7 3.6M6.6 7.3A16 16 0 0 0 2.8 12s3.4 6.4 9.2 6.4c1.6 0 3-.5 4.3-1.2"/><path d="M9.9 9.9a2.9 2.9 0 0 0 4.2 4.2"/>',
  sun: '<circle cx="12" cy="12" r="3.7"/><path d="M12 2v2.1M12 19.9V22M4.93 4.93l1.48 1.48m11.18 11.18 1.48 1.48M2 12h2.1m15.8 0H22M4.93 19.07l1.48-1.48M17.59 6.41l1.48-1.48"/>',
  moon: '<path d="M20.8 14.1A8.6 8.6 0 0 1 9.9 3.2 8.8 8.8 0 1 0 20.8 14.1Z"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1"/><path d="M17.8 3.6v3.6h-3.6M6.2 20.4v-3.6h3.6"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  edit: '<path d="M4.5 19.5h3.8L19 8.8a2.2 2.2 0 0 0 0-3.1l-.7-.7a2.2 2.2 0 0 0-3.1 0L4.5 15.7Z"/><path d="m13.6 6.6 3.8 3.8"/>',
  cash: '<rect x="2.8" y="6.2" width="18.4" height="11.6" rx="2.6"/><circle cx="12" cy="12" r="2.6"/><path d="M6.2 9.6v4.8M17.8 9.6v4.8"/>',
  transfer: '<path d="M4 8.5h14.5M15 5l3.5 3.5L15 12M20 15.5H5.5M9 12l-3.5 3.5L9 19"/>',
  message: '<path d="M5 4.8h14a2 2 0 0 1 2 2v8.4a2 2 0 0 1-2 2h-7.6l-4.8 3.4v-3.4H5a2 2 0 0 1-2-2V6.8a2 2 0 0 1 2-2Z"/>',
  alert: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.8v5.1M12 16.2v.01"/>',
  info: '<circle cx="12" cy="12" r="8.6"/><path d="M12 11.2v5M12 7.9v.01"/>',
  logout: '<path d="M14.2 4.5h3.3a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5h-3.3"/><path d="M10.2 8 6.2 12l4 4M6.4 12h9.4"/>',
  repeat: '<path d="M16.5 3.8 19.7 7l-3.2 3.2"/><path d="M4.3 11.2V10a3 3 0 0 1 3-3h12.4M7.5 20.2 4.3 17l3.2-3.2"/><path d="M19.7 12.8V14a3 3 0 0 1-3 3H4.3"/>',
  chart: '<path d="M4 20h16"/><path d="M7 16.5v-5M12 16.5V7.5M17 16.5v-8"/>',
  ban: '<circle cx="12" cy="12" r="8.6"/><path d="m6 6 12 12"/>',
  home: '<path d="M4.2 10.8 12 4l7.8 6.8"/><path d="M6.2 9.4v10.4h11.6V9.4"/><path d="M9.6 19.8v-4.8h4.8v4.8"/>',
  users: '<circle cx="9" cy="8.4" r="3.4"/><path d="M3.6 19.6c.7-3.2 2.8-5 5.4-5s4.7 1.8 5.4 5"/><path d="M16 5.4a3.4 3.4 0 0 1 0 6"/><path d="M17.8 14.9c1.9.8 3.1 2.4 3.5 4.7"/>',
  settings: '<path d="M5 7h8.5M17.5 7H19M5 12h2.5M11.5 12H19M5 17h11M20 17h-1"/><circle cx="15.5" cy="7" r="2"/><circle cx="9.5" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
  bell: '<path d="M6 16.5v-5.2a6 6 0 0 1 12 0v5.2l1.6 2.8H4.4L6 16.5Z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 5 5"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  download: '<path d="M12 4v11"/><path d="m7.5 11 4.5 4.5L16.5 11"/><path d="M5 20h14"/>',
  trash: '<path d="M4.5 6.5h15"/><path d="M9.5 6.5v-2h5v2"/><path d="M6.5 6.5l1 13h9l1-13"/><path d="M10 10.5v5M14 10.5v5"/>',
  pie: '<circle cx="12" cy="12" r="8.2"/><path d="M12 3.8V12l8.2 0"/>',
  wallet: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5Z"/><path d="M15.5 12h4.5"/>',
  star: '<path d="M12 3.4l2.7 5.5 6 .9-4.4 4.2 1.1 6-5.4-2.9-5.4 2.9 1.1-6L3.2 9.8l6-.9Z"/>'
};

const icon = (name, className = '') => `<svg class="ico${className ? ` ${className}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;

const THEME_COLORS = { light: '#f7f0f3', dark: '#140e13' };
const WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MONTHS_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const PROMO_THEMES = new Set(['rose', 'mint', 'gift', 'evening', 'lavender', 'blue', 'peach', 'red', 'lilac', 'orange', 'sky', 'graphite']);

function parseIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}
function isoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function formatDateLong(value) {
  const date = parseIsoDate(value);
  if (!date) return String(value || '');
  return `${date.getDate()} ${MONTHS_GENITIVE[date.getMonth()]}, ${WEEKDAYS_SHORT[date.getDay()]}`;
}
function formatDateShort(value) {
  const date = parseIsoDate(value);
  return date ? `${date.getDate()} ${MONTHS_GENITIVE[date.getMonth()]}` : String(value || '');
}
function weekdayShort(value) {
  const date = parseIsoDate(value);
  return date ? WEEKDAYS_SHORT[date.getDay()] : '';
}
function upcomingDates(count) {
  const start = parseIsoDate(today());
  return Array.from({ length: count }, (_, offset) => {
    const date = new Date(start);
    date.setDate(start.getDate() + offset);
    return isoDate(date);
  });
}
function relativeDayLabel(value) {
  const dates = upcomingDates(2);
  if (value === dates[0]) return 'Сегодня';
  if (value === dates[1]) return 'Завтра';
  return '';
}
function plural(count, forms) {
  const n = Math.abs(Number(count)) % 100;
  const last = n % 10;
  if (n > 10 && n < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}
function promoTheme(template) {
  return PROMO_THEMES.has(template) ? template : 'rose';
}

/* ---------- motion & interface state ---------- */
const motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const finePointerQuery = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;
const prefersReducedMotion = () => Boolean(motionQuery && motionQuery.matches);

const ui = {
  firstPaint: true,
  lastScreenKey: '',
  lastRenderLoading: false,
  dock: { key: '', index: -1 },
  bookingProgress: -1,
  renderedTime: '',
  renderedTransferTime: '',
  slotsArrive: false,
  transferSlotsArrive: false,
  sheets: { booking: false, transfer: false },
  revealObserver: null,
  priceObserver: null,
  parallax: [],
  toastRegion: null,
  introDone: false
};

/* ---------- notifications ---------- */
function ensureToastRegion() {
  if (!ui.toastRegion) {
    ui.toastRegion = document.createElement('div');
    ui.toastRegion.className = 'toast-region';
    ui.toastRegion.setAttribute('role', 'status');
    ui.toastRegion.setAttribute('aria-live', 'polite');
  }
  if (!ui.toastRegion.isConnected) document.body.appendChild(ui.toastRegion);
  return ui.toastRegion;
}

function dismissToast(element) {
  if (!element || element.classList.contains('is-leaving')) return;
  element.classList.add('is-leaving');
  const remove = () => element.remove();
  if (prefersReducedMotion()) { remove(); return; }
  element.addEventListener('animationend', remove, { once: true });
  window.setTimeout(remove, 700);
}

function showToast(message, type = 'info') {
  const region = ensureToastRegion();
  const kind = type === 'error' || type === 'success' ? type : 'info';
  const element = document.createElement('div');
  element.className = `toast toast--${kind}`;
  element.innerHTML = `<span class="toast-icon" aria-hidden="true">${icon(kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'sparkle')}</span><span class="toast-text"></span>`;
  element.querySelector('.toast-text').textContent = String(message ?? '');
  region.prepend(element);
  [...region.querySelectorAll('.toast:not(.is-leaving)')].slice(3).forEach(dismissToast);
  const timer = window.setTimeout(() => dismissToast(element), kind === 'error' ? 5600 : 3600);
  element.addEventListener('click', () => { window.clearTimeout(timer); dismissToast(element); });
  let startY = null;
  element.addEventListener('pointerdown', event => { startY = event.clientY; }, { passive: true });
  element.addEventListener('pointerup', event => {
    if (startY !== null && startY - event.clientY > 24) { window.clearTimeout(timer); dismissToast(element); }
    startY = null;
  }, { passive: true });
  return element;
}

/* ---------- premium confirmation dialog (replaces window.confirm) ---------- */
function confirmDialog({ title, message = '', confirmText = 'Подтвердить', cancelText = 'Отмена', tone = 'danger', iconName = 'alert' } = {}) {
  return new Promise(resolve => {
    const previousFocus = document.activeElement;
    const root = document.createElement('div');
    root.className = 'dialog-backdrop';
    root.innerHTML = `
      <div class="dialog dialog--${tone}" role="alertdialog" aria-modal="true" aria-labelledby="an-dialog-title" aria-describedby="an-dialog-text">
        <span class="dialog-icon" aria-hidden="true">${icon(iconName)}</span>
        <h2 class="dialog-title" id="an-dialog-title"></h2>
        <p class="dialog-text" id="an-dialog-text"></p>
        <div class="dialog-actions">
          <button type="button" class="btn ghost" data-dialog="cancel"></button>
          <button type="button" class="btn ${tone === 'danger' ? 'btn-danger' : ''}" data-dialog="confirm"></button>
        </div>
      </div>`;
    root.querySelector('.dialog-title').textContent = title || 'Подтвердите действие';
    root.querySelector('.dialog-text').textContent = message;
    if (!message) root.querySelector('.dialog-text').remove();
    const cancelButton = root.querySelector('[data-dialog="cancel"]');
    const confirmButton = root.querySelector('[data-dialog="confirm"]');
    cancelButton.textContent = cancelText;
    confirmButton.textContent = confirmText;
    document.body.appendChild(root);
    document.body.classList.add('dialog-open');

    let settled = false;
    const close = result => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      root.classList.add('is-leaving');
      const finish = () => {
        root.remove();
        if (!document.querySelector('.dialog-backdrop')) document.body.classList.remove('dialog-open');
        if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus({ preventScroll: true });
      };
      if (prefersReducedMotion()) finish();
      else window.setTimeout(finish, 200);
      resolve(result);
    };
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(false);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        (document.activeElement === cancelButton ? confirmButton : cancelButton).focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    cancelButton.addEventListener('click', () => close(false));
    confirmButton.addEventListener('click', () => close(true));
    root.addEventListener('click', event => { if (event.target === root) close(false); });
    window.requestAnimationFrame(() => cancelButton.focus({ preventScroll: true }));
  });
}

/* ---------- theme switching with a circular liquid reveal ---------- */
function themeOrigin(event, element) {
  if (event && (event.clientX || event.clientY)) return { x: event.clientX, y: event.clientY };
  const rect = element?.getBoundingClientRect?.();
  return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
}

function runThemeTransition(apply, origin) {
  const root = document.documentElement;
  if (prefersReducedMotion() || typeof document.startViewTransition !== 'function') {
    if (!prefersReducedMotion()) {
      root.classList.add('theme-fade');
      window.setTimeout(() => root.classList.remove('theme-fade'), 600);
    }
    apply();
    return;
  }
  const x = origin?.x ?? window.innerWidth - 40;
  const y = origin?.y ?? 40;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  root.classList.add('theme-vt');
  const transition = document.startViewTransition(apply);
  transition.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 640, easing: 'cubic-bezier(.22,1,.36,1)', pseudoElement: '::view-transition-new(root)' }
    );
  }).catch(() => {});
  transition.finished.finally(() => root.classList.remove('theme-vt'));
  return transition.finished;
}

function syncThemeToggle() {
  const toggle = document.getElementById('theme');
  if (!toggle) return;
  const dark = state.theme === 'dark';
  const suffix = state.themeMode === 'system' ? ' (сейчас автоматически по системе)' : '';
  toggle.setAttribute('aria-label', `${dark ? 'Включить светлую тему' : 'Включить тёмную тему'}${suffix}`);
  toggle.setAttribute('title', `${dark ? 'Светлая тема' : 'Тёмная тема'}${suffix}`);
}

/* ---------- render lifecycle helpers ---------- */
function screenKey() {
  if (state.sessionLoading || (state.masterLoading && !isMasterSignedIn())) return 'loading:session';
  if (state.page === 'masterAuth' && !isMasterSignedIn()) return 'guest:masterAuth';
  if (isMasterSignedIn()) return `master:${state.masterSection || 'home'}`;
  if (!isVerifiedClient()) return `guest:${state.page === 'auth' || state.page === 'verify' ? state.page : 'welcome'}`;
  return `client:${CLIENT_PAGES.has(state.page) ? state.page : 'profile'}`;
}

function captureFocus() {
  const element = document.activeElement;
  if (!element || element === document.body || element.tagName !== 'BUTTON') return null;
  if (!appEl.contains(element) && !element.closest('.sheet-backdrop')) return null;
  if (element.id) return `#${CSS.escape(element.id)}`;
  for (const name of element.getAttributeNames()) {
    if (name.startsWith('data-')) {
      const value = element.getAttribute(name);
      return value ? `[${name}="${CSS.escape(value)}"]` : `[${name}]`;
    }
  }
  return null;
}

function restoreFocus(selector) {
  if (!selector) return;
  const element = document.querySelector(selector);
  if (element && !element.disabled) element.focus({ preventScroll: true });
}

function captureSheetScroll() {
  const scroller = document.querySelector('.sheet-backdrop .sheet-scroll');
  return scroller && scroller.id ? { id: scroller.id, top: scroller.scrollTop } : null;
}

function focusScreenHeading() {
  const heading = appEl.querySelector('h1');
  if (!heading) return;
  heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

function splashActive() {
  const splash = document.getElementById('app-splash');
  return Boolean(splash && !splash.classList.contains('is-hiding'));
}

function playIntro() {
  if (ui.introDone) return;
  ui.introDone = true;
  if (prefersReducedMotion()) return;
  document.body.classList.add('is-intro');
  window.setTimeout(() => document.body.classList.remove('is-intro'), 1400);
}

function revealNow(elements, step = 55, cap = 9) {
  elements.forEach((element, index) => {
    element.style.setProperty('--d', `${Math.min(index, cap) * step}ms`);
    element.classList.remove('reveal-pending');
    element.classList.add('reveal-in');
  });
}

function setupReveal(mode) {
  ui.revealObserver?.disconnect();
  ui.revealObserver = null;
  if (mode === 'none' || prefersReducedMotion()) return;
  const scope = mode === 'region' ? [...appEl.querySelectorAll('.load-region .reveal')] : [...appEl.querySelectorAll('.reveal')];
  if (!scope.length) return;
  const viewport = window.innerHeight || 800;
  const visible = [];
  const later = [];
  for (const element of scope) {
    const rect = element.getBoundingClientRect();
    (rect.top < viewport * 0.96 ? visible : later).push(element);
  }
  if (splashActive()) {
    visible.forEach(element => element.classList.add('reveal-pending'));
    const splash = document.getElementById('app-splash');
    const observer = new MutationObserver(() => {
      if (splash.isConnected && !splash.classList.contains('is-hiding')) return;
      observer.disconnect();
      playIntro();
      revealNow(visible.filter(element => element.isConnected), 70);
    });
    observer.observe(splash, { attributes: true, attributeFilter: ['class'] });
    observer.observe(document.body, { childList: true });
  } else {
    playIntro();
    revealNow(visible);
  }
  if (!later.length) return;
  if (!('IntersectionObserver' in window)) return;
  later.forEach(element => element.classList.add('reveal-pending'));
  ui.revealObserver = new IntersectionObserver(entries => {
    const entering = entries.filter(entry => entry.isIntersecting).map(entry => entry.target);
    entering.forEach(element => ui.revealObserver?.unobserve(element));
    revealNow(entering, 60, 5);
  }, { rootMargin: '0px 0px -4% 0px', threshold: 0.06 });
  later.forEach(element => ui.revealObserver.observe(element));
}

function runCountUps(scope) {
  if (prefersReducedMotion() || splashActive()) return;
  scope.querySelectorAll('[data-count]').forEach(element => {
    const target = Number(element.dataset.count);
    if (!Number.isFinite(target) || target <= 0 || target > 9999) return;
    const start = performance.now() + 120;
    const duration = 760;
    element.textContent = '0';
    const step = now => {
      if (!element.isConnected) return;
      const progress = Math.max(0, Math.min(1, (now - start) / duration));
      element.textContent = String(Math.round(target * (1 - Math.pow(1 - progress, 3))));
      if (progress < 1) window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
  });
}

function collectParallax() {
  ui.parallax = [...document.querySelectorAll('[data-parallax]')];
  applyParallax();
}

function applyParallax() {
  if (prefersReducedMotion()) return;
  const y = window.scrollY || 0;
  for (const element of ui.parallax) {
    const factor = Number(element.dataset.parallax) || 0;
    element.style.translate = `0 ${(y * factor).toFixed(1)}px`;
  }
}

function syncTopbar() {
  document.querySelector('[data-topbar]')?.classList.toggle('is-scrolled', (window.scrollY || 0) > 6);
}

function afterRender({ changed, arrivedFromLoading, focusSelector }) {
  if (changed && !ui.firstPaint) window.scrollTo(0, 0);
  if (isVerifiedClient() && !state.sessionLoading && state.myReviewsLoaded) {
    window.setTimeout(() => maybeShowReviewPrompt(), 450);
  }
  syncTopbar();
  collectParallax();
  setupReveal(changed || splashActive() ? 'all' : arrivedFromLoading ? 'region' : 'none');
  if (changed || arrivedFromLoading) runCountUps(appEl);
  if (focusSelector) restoreFocus(focusSelector);
  else if (changed && !ui.firstPaint && !splashActive()) focusScreenHeading();
}

function syncBookingSummary() {
  const service = state.services.find(item => item.id === state.selectedService);
  const targets = [
    [document.querySelector('[data-summary-service]'), service?.name || '—'],
    [document.querySelector('[data-summary-price]'), money(service?.price)]
  ];
  for (const [element, text] of targets) {
    if (!element) continue;
    element.textContent = text;
    element.classList.remove('is-bumped');
    void element.offsetWidth;
    element.classList.add('is-bumped');
  }
}

function syncPromoPreview() {
  const form = document.getElementById('master-promo-form');
  if (!form) return;
  const theme = promoTheme(form.querySelector('#master-promo-template')?.value);
  form.querySelector('[data-template-swatch]')?.setAttribute('class', `template-swatch promo--${theme}`);
  const preview = form.querySelector('[data-promo-preview]');
  if (!preview) return;
  preview.className = `promo promo--${theme} promo-preview`;
  const title = form.querySelector('#master-promo-title')?.value.trim();
  const description = form.querySelector('#master-promo-description')?.value.trim();
  const condition = form.querySelector('#master-promo-condition')?.value.trim();
  const end = form.querySelector('#master-promo-end')?.value;
  preview.querySelector('[data-preview-title]').textContent = title || 'Название акции';
  preview.querySelector('[data-preview-text]').textContent = description || 'Описание появится здесь — так клиенты увидят акцию.';
  const conditionNode = preview.querySelector('[data-preview-condition]');
  conditionNode.hidden = !condition;
  conditionNode.querySelector('span').textContent = condition || '';
  preview.querySelector('[data-preview-until]').textContent = end ? `до ${formatDateShort(end)}` : '';
}

/* ---------- one-time interface wiring (delegated, survives re-renders) ---------- */
function initInterface() {
  ensureToastRegion();

  // Ripple feedback for pressable surfaces.
  const pressable = '.btn, .chip-btn, .slot, .select-service, .service, .dock-item, .payment-option, .date-chip, .segmented-item, .icon-btn, .theme-toggle';
  document.addEventListener('pointerdown', event => {
    if (event.button !== 0 || prefersReducedMotion()) return;
    const target = event.target.closest?.(pressable);
    if (!target || target.disabled) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.1;
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    ripple.setAttribute('aria-hidden', 'true');
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
    target.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
    window.setTimeout(() => ripple.remove(), 900);
  }, { passive: true });

  // Specular glare + gentle tilt following the pointer on desktop.
  const glassy = '.service, .select-service, .promo, .appointment-card, .stat-tile, .welcome-auth-card, .hero, .master-appointment, .card';
  let lit = null;
  let frame = 0;
  let lastEvent = null;
  const clearLit = element => {
    if (!element) return;
    element.classList.remove('is-lit');
    element.style.removeProperty('--rx');
    element.style.removeProperty('--ry');
  };
  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !finePointerQuery?.matches || prefersReducedMotion()) return;
    lastEvent = event;
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      const target = lastEvent.target.closest?.(glassy);
      if (lit && lit !== target) clearLit(lit);
      lit = target;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (lastEvent.clientX - rect.left) / rect.width));
      const y = Math.min(1, Math.max(0, (lastEvent.clientY - rect.top) / rect.height));
      target.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
      target.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      target.style.setProperty('--nx', x.toFixed(3));
      target.style.setProperty('--ny', y.toFixed(3));
      if (target.matches('.promo, .service')) {
        target.style.setProperty('--rx', `${((0.5 - y) * 4).toFixed(2)}deg`);
        target.style.setProperty('--ry', `${((x - 0.5) * 5).toFixed(2)}deg`);
      }
      target.classList.add('is-lit');
    });
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { clearLit(lit); lit = null; });

  // Scroll: header state + soft parallax.
  let scrollFrame = 0;
  window.addEventListener('scroll', () => {
    if (scrollFrame) return;
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      syncTopbar();
      applyParallax();
    });
  }, { passive: true });

  // Busy state for buttons that switch to "…" labels while an async action runs.
  if ('MutationObserver' in window) {
    const busyObserver = new MutationObserver(records => {
      for (const record of records) {
        const button = record.target;
        if (!(button instanceof HTMLButtonElement)) continue;
        const busy = button.disabled && (/…\s*$/.test(button.textContent || '') || button.matches('.master-mini-action, [data-master-slot-toggle]'));
        button.classList.toggle('is-busy', busy);
        if (busy) button.setAttribute('aria-busy', 'true');
        else button.removeAttribute('aria-busy');
      }
    });
    busyObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['disabled'] });
  }

  // Password visibility, refresh spin, live promo preview.
  document.addEventListener('click', event => {
    const toggle = event.target.closest?.('[data-toggle-password]');
    if (toggle) {
      const input = document.getElementById(toggle.dataset.togglePassword);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.classList.toggle('is-on', show);
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
      input.focus({ preventScroll: true });
      return;
    }
    const refresh = event.target.closest?.('.refresh-btn');
    if (refresh) {
      refresh.classList.remove('is-spinning');
      void refresh.offsetWidth;
      refresh.classList.add('is-spinning');
    }
  });
  document.addEventListener('input', event => { if (event.target.closest?.('#master-promo-form')) syncPromoPreview(); });
  document.addEventListener('change', event => { if (event.target.closest?.('#master-promo-form')) syncPromoPreview(); });

  // Keyboard: Enter submits auth forms, Escape closes sheets, Tab stays inside open sheets.
  document.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement) {
      const container = event.target.closest('[data-enter-submit]');
      const button = container ? document.querySelector(container.dataset.enterSubmit) : null;
      if (button && !button.disabled) {
        event.preventDefault();
        button.click();
      }
      return;
    }
    if (document.querySelector('.dialog-backdrop')) return;
    const clientModal = document.querySelector('#md-client-modal .md-modal, #md-bulk-modal .md-modal');
    if (clientModal) {
      if (event.key === 'Escape') {
        event.preventDefault();
        (document.querySelector('#md-bulk-modal:not([hidden]) [data-md-bulk-close]') || document.querySelector('#md-client-close'))?.click();
      } else if (event.key === 'Tab') {
        const focusable = [...clientModal.querySelectorAll('button:not([disabled]), a[href]')];
        if (focusable.length) {
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (!clientModal.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
          else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      }
      return;
    }
    const sheet = document.querySelector('.sheet-backdrop .sheet');
    if (!sheet) return;
    if (event.key === 'Escape') {
      const close = sheet.querySelector('#booking-confirm-close, #move-close');
      if (close && !close.disabled) {
        event.preventDefault();
        close.click();
      }
    } else if (event.key === 'Tab') {
      const focusable = [...sheet.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]')];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!sheet.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  // If the splash is skipped (no splash in the DOM), play the intro on first paint.
  if (!document.getElementById('app-splash')) ui.introDone = false;
}

initInterface();

function setTheme(theme, origin) {
  runThemeTransition(() => {
    state.theme = theme;
    state.themeMode = theme;
    document.body.classList.toggle('dark', theme === 'dark');
    try { localStorage.setItem('an-theme', theme); localStorage.setItem('an-theme-mode', theme); } catch {}
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.setAttribute('content', THEME_COLORS[theme] || THEME_COLORS.light);
    syncThemeToggle();
  }, origin);
}

function navigate(page) {
  if (CLIENT_PAGES.has(page) && !isVerifiedClient()) {
    state.page = 'welcome';
    state.authError = '';
    render();
    toast('Сначала войдите в аккаунт AngelNails 💗');
    return;
  }
  state.page = CLIENT_PAGES.has(page) ? page : 'welcome';
  state.authError = '';
  if (page === 'price') state.selectedService = state.selectedService || state.services[0]?.id || '';
  render();
}

function shell(content) {
  const clientReady = isVerifiedClient() && state.page !== 'masterAuth';
  const masterReady = isMasterSignedIn();
  document.body.classList.toggle('md-sidebar-collapsed', Boolean(masterReady && state.sidebarCollapsed));
  const dark = state.theme === 'dark';
  const header = `
    <header class="topbar" data-topbar>
      <div class="topbar-inner">
        <button class="brand" type="button" data-master-trigger aria-label="AngelNails">
          <span class="brand-mark" aria-hidden="true"><span>AN</span></span>
          <span class="brand-text"><span class="brand-name">AngelNails</span><span class="brand-caption">${masterReady ? 'Кабинет мастера' : 'Beauty Studio'}</span></span>
        </button>
        <button class="theme-toggle" id="theme" type="button"
          aria-label="${dark ? 'Включить светлую тему' : 'Включить тёмную тему'}"
          title="${dark ? 'Светлая тема' : 'Тёмная тема'}">
          <span class="theme-icons" aria-hidden="true">${icon('moon', 'ico-moon')}${icon('sun', 'ico-sun')}</span>
        </button>
      </div>
    </header>`;
  const navItems = masterReady ? MASTER_NAV_ITEMS : clientReady ? NAV_ITEMS : [];
  let nav = '';
  if (navItems.length) {
    const current = masterReady ? state.masterSection : state.page;
    const dockKey = masterReady ? 'master' : 'client';
    const index = navItems.findIndex(([page]) => page === current);
    const from = ui.dock.key === dockKey && ui.dock.index >= 0 && index >= 0 ? ui.dock.index : index;
    ui.dock = { key: dockKey, index };
    nav = `
      <nav class="dock ${masterReady ? 'master-nav' : ''} ${from !== index ? 'is-moving' : ''} ${index < 0 ? 'no-active' : ''}" aria-label="Основная навигация" style="--count:${navItems.length};--index:${Math.max(index, 0)};--from:${Math.max(from, 0)}">
        <span class="dock-indicator" aria-hidden="true"></span>
        ${masterReady ? `<span class="sidebar-head"><span class="brand-mark" aria-hidden="true"><span>AN</span></span><span class="sidebar-head-text"><b>AngelNails</b><small>Master Dashboard 2.0</small></span></span>` : '' }
        ${navItems.map(([page, iconName, label]) => {
          const active = current === page;
          return `<button class="dock-item navitem ${active ? 'active' : ''}" type="button" ${masterReady ? `data-master-section="${page}"` : `data-nav="${page}"`} aria-current="${active ? 'page' : 'false'}">
            <span class="dock-icon">${icon(iconName)}</span><span class="dock-label">${label}</span>
          </button>`;
        }).join('')}
      </nav>`;
  } else {
    ui.dock = { key: '', index: -1 };
  }
  const appClass = masterReady ? 'master-app' : clientReady ? 'client-app' : 'guest-app';
  return `<div class="app ${appClass}">${header}${content}</div>${nav}`;
}

function render() {
  const key = screenKey();
  const changed = key !== ui.lastScreenKey;
  const loading = Boolean(state.masterLoading);
  const arrivedFromLoading = (!changed && ui.lastRenderLoading && !loading) || Boolean(ui.pendingRegionReveal);
  ui.pendingRegionReveal = false;
  const focusSelector = changed ? null : captureFocus();
  const sheetScroll = captureSheetScroll();
  let content;
  if (state.sessionLoading || (state.masterLoading && !isMasterSignedIn())) {
    content = sessionLoadingView();
  } else if (state.page === 'masterAuth' && !isMasterSignedIn()) {
    content = masterLoginPage();
  } else if (isMasterSignedIn()) {
    content = masterDashboardPage();
  } else if (!isVerifiedClient()) {
    if (state.page === 'auth') content = authPage();
    else if (state.page === 'verify') content = verifyPage();
    else content = welcomePage();
  } else {
    switch (state.page) {
      case 'booking': content = bookingPage(); break;
      case 'myBookings': content = myBookingsPage(); break;
      case 'price': content = pricePage(); break;
      case 'promos': content = promotionsPage(); break;
      case 'profile':
      default: content = profilePage(); break;
    }
  }
  appEl.innerHTML = shell(content);

  // Keep dialogs outside the animated app shell. Transformed/filtered ancestors
  // and the fixed bottom navigation can otherwise clip or cover a fixed-position
  // dialog on mobile browsers.
  renderSheets(sheetScroll);

  bind();
  afterRender({ changed, arrivedFromLoading, focusSelector });
  ui.lastScreenKey = key;
  ui.lastRenderLoading = loading;
  ui.firstPaint = false;
  window.dispatchEvent(new Event('angelnails:app-ready'));
}

function renderSheets(sheetScroll) {
  ['md-client-modal', 'md-bulk-modal'].forEach(id => {
    const inApp = appEl ? appEl.querySelector(`#${id}`) : null;
    document.querySelectorAll(`body > #${id}`).forEach(node => node.remove());
    if (inApp) document.body.appendChild(inApp);
  });
  const bookingOpen = Boolean(state.bookingConfirmationOpen && state.page === 'booking' && isVerifiedClient());
  const transferOpen = Boolean(state.transferAppointmentId && state.page === 'myBookings' && isVerifiedClient()
    && state.appointments.some(item => item.id === state.transferAppointmentId));
  document.getElementById('booking-confirm-backdrop')?.remove();
  document.getElementById('transfer-backdrop')?.remove();
  document.body.classList.remove('booking-confirm-open', 'sheet-open');
  if (bookingOpen) {
    document.body.insertAdjacentHTML('beforeend', bookingConfirmationModal(!ui.sheets.booking));
    document.body.classList.add('booking-confirm-open', 'sheet-open');
  }
  if (transferOpen) {
    document.body.insertAdjacentHTML('beforeend', transferSheet(!ui.sheets.transfer));
    document.body.classList.add('sheet-open');
  }
  if (sheetScroll) {
    const scroller = document.getElementById(sheetScroll.id);
    if (scroller) scroller.scrollTop = sheetScroll.top;
  }
  const opened = (bookingOpen && !ui.sheets.booking) || (transferOpen && !ui.sheets.transfer);
  ui.sheets = { booking: bookingOpen, transfer: transferOpen };
  if (opened) {
    window.requestAnimationFrame(() => {
      document.querySelector('.sheet-backdrop .sheet')?.focus({ preventScroll: true });
    });
  }
}

/* ---------- shared view helpers ---------- */
function field({ id, label, type = 'text', iconName = '', value = '', autocomplete = '', required = true, attrs = '', password = false, hint = '' }) {
  return `
    <div class="field">
      <label class="field-label" for="${id}">${label}</label>
      <div class="field-control${iconName ? ' has-icon' : ''}${password ? ' has-action' : ''}">
        ${iconName ? `<span class="field-icon" aria-hidden="true">${icon(iconName)}</span>` : ''}
        <input class="input" id="${id}" type="${type}"${autocomplete ? ` autocomplete="${autocomplete}"` : ''}${value !== '' ? ` value="${esc(value)}"` : ''}${required ? ' required' : ''}${attrs ? ` ${attrs}` : ''}>
        ${password ? `<button class="field-action" type="button" data-toggle-password="${id}" aria-label="Показать пароль" aria-pressed="false">${icon('eye', 'ico-show')}${icon('eyeOff', 'ico-hide')}</button>` : ''}
      </div>
      ${hint ? `<p class="field-hint">${hint}</p>` : ''}
    </div>`;
}

function fieldWrap(id, label, control, { iconName = '', select = false, extraClass = '' } = {}) {
  return `
    <div class="field ${extraClass}">
      <label class="field-label" for="${id}">${label}</label>
      <div class="field-control${iconName ? ' has-icon' : ''}${select ? ' is-select' : ''}">
        ${iconName ? `<span class="field-icon" aria-hidden="true">${icon(iconName)}</span>` : ''}
        ${control}
      </div>
    </div>`;
}

function emptyState({ iconName = 'sparkle', title, text = '', action = '', compact = false }) {
  return `
    <div class="empty-state ${compact ? 'empty-state--compact' : ''} reveal">
      <div class="empty-art" aria-hidden="true"><span class="empty-orb">${icon(iconName)}</span><i class="empty-spark empty-spark--a"></i><i class="empty-spark empty-spark--b"></i></div>
      <h3 class="empty-title">${title}</h3>
      ${text ? `<p class="empty-text">${text}</p>` : ''}
      ${action}
    </div>`;
}

function skeletonList(count, variant, label = 'Загружаем данные…') {
  return `<div class="skeleton-list skeleton-list--${variant}" aria-hidden="true">${Array.from({ length: count }, (_, index) => `<div class="skeleton sk-${variant}" style="--i:${index}"></div>`).join('')}</div><span class="sr-only" role="status">${label}</span>`;
}

function slotSkeleton(count = 6) {
  return `<div class="slots is-loading" aria-hidden="true">${Array.from({ length: count }, (_, index) => `<span class="skeleton sk-slot" style="--i:${index}"></span>`).join('')}</div><span class="sr-only" role="status">Ищем свободные окна…</span>`;
}

function inlineEmpty(text, iconName = 'clock') {
  return `<div class="empty inline-empty">${icon(iconName)}<span>${text}</span></div>`;
}

function dateStrip(selected, attribute, disabled = false, selectedDates = null) {
  return `
    <div class="date-strip" role="group" aria-label="Ближайшие даты">
      ${upcomingDates(14).map(value => {
        const date = parseIsoDate(value);
        const isSelected = selectedDates ? selectedDates.includes(value) : value === selected;
        const relative = relativeDayLabel(value);
        const weekend = date.getDay() === 0 || date.getDay() === 6;
        return `<button type="button" class="date-chip${isSelected ? ' selected' : ''}${value === today() ? ' is-today' : ''}${weekend ? ' is-weekend' : ''}" ${attribute}="${value}" aria-pressed="${isSelected}" aria-label="${relative ? `${relative}, ` : ''}${formatDateLong(value)}"${disabled ? ' disabled' : ''}>
          <span class="date-chip-wd">${WEEKDAYS_SHORT[date.getDay()]}</span><span class="date-chip-day">${date.getDate()}</span>
        </button>`;
      }).join('')}
    </div>`;
}

function statTile(label, value, iconName, tone = '') {
  return `<div class="stat-tile${tone ? ` stat-tile--${tone}` : ''} reveal"><span class="stat-icon" aria-hidden="true">${icon(iconName)}</span><b class="stat-value" data-count="${Number(value) || 0}">${value}</b><span class="stat-label">${label}</span></div>`;
}

function pageHead(title, lead = '', kicker = '') {
  return `<header class="page-head reveal">${kicker ? `<p class="page-kicker">${kicker}</p>` : ''}<h1 class="page-title">${title}</h1>${lead ? `<p class="page-lead">${lead}</p>` : ''}</header>`;
}

/* ---------- loading ---------- */
function sessionLoadingView() {
  return `
    <main class="screen loading-screen session-loading" aria-busy="true">
      <section class="card loader-card reveal" role="status">
        <div class="loader-emblem" aria-hidden="true"><span class="loader-ring"></span><span class="loader-mark">AN</span></div>
        <h1 class="loader-title">Открываем ваш кабинет</h1>
        <p class="loader-text">Проверяем аккаунт и загружаем ваши данные…</p>
        <div class="progress-line" aria-hidden="true"><span></span></div>
      </section>
      <div class="skeleton-list" aria-hidden="true">
        <div class="skeleton sk-card reveal" style="--i:0"></div>
        <div class="skeleton sk-appt reveal" style="--i:1"></div>
      </div>
    </main>`;
}

/* ---------- guest ---------- */
function masterLoginPage() {
  return `
    <main class="screen screen--narrow auth-screen master-login-page">
      <button class="back-link" type="button" data-action="back-welcome">${icon('chevronLeft')}<span>На главную</span></button>
      <header class="page-head reveal">
        <span class="page-badge" aria-hidden="true">${icon('lock')}</span>
        <h1 class="page-title">Кабинет мастера</h1>
        <p class="page-lead">Вход для управляющего аккаунта AngelNails.</p>
      </header>
      <section class="card form-card auth-card reveal" data-enter-submit="#master-login">
        ${field({ id: 'master-email', label: 'Электронная почта', type: 'email', iconName: 'mail', autocomplete: 'username' })}
        ${field({ id: 'master-password', label: 'Пароль', type: 'password', iconName: 'lock', autocomplete: 'current-password', password: true })}
        <div class="form-error" id="master-auth-error" aria-live="polite">${esc(state.masterAuthError)}</div>
        <button class="btn wide" id="master-login" type="button" ${!configured ? 'disabled' : ''}>Войти в кабинет мастера</button>
      </section>
      ${!configured ? '<p class="form-error standalone-error">Firebase не подключён. Проверь firebase-config.js.</p>' : ''}
    </main>`;
}

function welcomePage() {
  return `
    <main class="screen welcome-page">
      <section class="hero reveal" aria-labelledby="hero-title">
        <div class="hero-art" aria-hidden="true">
          <span class="aurora aurora-a"></span>
          <span class="aurora aurora-b"></span>
          <span class="aurora aurora-c"></span>
          <span class="droplet" data-parallax="-0.06"><span class="droplet-glint"></span></span>
          <span class="droplet droplet--small" data-parallax="-0.12"></span>
        </div>
        <div class="hero-copy">
          <h1 class="hero-title" id="hero-title">Красота в&nbsp;деталях.</h1>
          <p class="hero-lead">Забота о себе начинается с маленьких приятных моментов.</p>
        </div>
        <ul class="hero-chips" aria-label="Услуги студии"><li>Маникюр</li><li>Педикюр</li><li>Уход</li></ul>
      </section>

      <div class="welcome-side">
        <section class="card welcome-auth-card reveal" aria-labelledby="welcome-auth-title">
          <h2 class="welcome-auth-title" id="welcome-auth-title">Твой личный кабинет красоты</h2>
          <p class="welcome-auth-text">Войди или создай аккаунт — записи, визиты и акции будут собраны в одном месте.</p>
          <div class="welcome-actions">
            <button class="btn wide" type="button" data-auth="login">Войти в аккаунт</button>
            <button class="btn ghost wide" type="button" data-auth="register">Создать аккаунт</button>
          </div>
          ${state.authNotice ? `<div class="form-note">${esc(state.authNotice)}</div>` : ''}
        </section>

        <ul class="feature-list reveal" aria-label="Возможности кабинета">
          <li><span class="feature-icon" aria-hidden="true">${icon('calendarPlus')}</span><span><b>Онлайн-запись</b><small>Свободные окна мастера в пару касаний</small></span></li>
          <li><span class="feature-icon" aria-hidden="true">${icon('calendarCheck')}</span><span><b>История визитов</b><small>Перенос и отмена записи без звонков</small></span></li>
          <li><span class="feature-icon" aria-hidden="true">${icon('gift')}</span><span><b>Акции и подарки</b><small>Предложения студии — первой</small></span></li>
        </ul>
        <footer class="welcome-footer">С любовью к деталям</footer>
      </div>
    </main>`;
}

function authPage() {
  const registering = state.authMode === 'register';
  const index = registering ? 1 : 0;
  const from = ui.lastScreenKey === 'guest:auth' ? (ui.authTab ?? index) : index;
  ui.authTab = index;
  const swapped = from !== index;
  return `
    <main class="auth-page screen screen--narrow">
      <button class="back-link" type="button" data-action="back-welcome">${icon('chevronLeft')}<span>На главную</span></button>
      <header class="page-head reveal">
        <h1 class="page-title">${registering ? 'Создать аккаунт' : 'С возвращением'}</h1>
        <p class="page-lead">${registering ? 'Зарегистрируйся, чтобы пользоваться всеми возможностями AngelNails.' : 'Войди, чтобы открыть свой личный кабинет.'}</p>
      </header>
      <div class="segmented auth-tabs reveal${swapped ? ' is-moving' : ''}" role="tablist" aria-label="Вход или регистрация" style="--count:2;--index:${index};--from:${from}">
        <span class="segmented-thumb" aria-hidden="true"></span>
        <button class="segmented-item tab ${!registering ? 'active' : ''}" type="button" role="tab" aria-selected="${!registering}" data-auth="login">Войти</button>
        <button class="segmented-item tab ${registering ? 'active' : ''}" type="button" role="tab" aria-selected="${registering}" data-auth="register">Регистрация</button>
      </div>
      <section class="card form-card auth-card reveal${swapped ? ' is-swapping' : ''}" id="authbox" data-enter-submit="${registering ? '#register' : '#login'}">
        ${registering ? registerForm() : loginForm()}
      </section>
      ${!configured ? '<p class="form-error standalone-error">Firebase не подключён. Проверь firebase-config.js.</p>' : ''}
    </main>`;
}

function loginForm() {
  return `
    ${field({ id: 'email', label: 'Электронная почта', type: 'email', iconName: 'mail', autocomplete: 'email' })}
    ${field({ id: 'password', label: 'Пароль', type: 'password', iconName: 'lock', autocomplete: 'current-password', password: true })}
    <div class="form-error" id="auth-error" aria-live="polite">${esc(state.authError)}</div>
    <button class="btn wide" id="login" type="button" ${!configured ? 'disabled' : ''}>Войти</button>
    <button class="link" id="reset" type="button">Забыли пароль?</button>`;
}

function registerForm() {
  return `
    ${field({ id: 'rname', label: 'Имя', iconName: 'user', autocomplete: 'name' })}
    ${field({ id: 'rphone', label: 'Номер телефона', type: 'tel', iconName: 'phone', autocomplete: 'tel' })}
    ${field({ id: 'remail', label: 'Электронная почта', type: 'email', iconName: 'mail', autocomplete: 'email' })}
    ${field({ id: 'rpassword', label: 'Пароль', type: 'password', iconName: 'lock', autocomplete: 'new-password', password: true, attrs: 'minlength="6"', hint: 'Не менее 6 символов' })}
    <div class="form-error" id="auth-error" aria-live="polite">${esc(state.authError)}</div>
    <button class="btn wide" id="register" type="button" ${!configured ? 'disabled' : ''}>Создать аккаунт</button>
    <p class="muted form-footnote">После регистрации на почту придёт письмо со ссылкой для подтверждения.</p>`;
}

function verifyPage() {
  return `
    <main class="screen screen--narrow verify-page">
      <header class="page-head reveal">
        <div class="verify-art" aria-hidden="true"><span class="verify-orb">${icon('mail')}</span><span class="verify-spark">${icon('sparkle')}</span></div>
        <h1 class="page-title">Подтверди свою почту</h1>
        <p class="page-lead">Ещё один шаг — и личный кабинет готов.</p>
      </header>
      <section class="card form-card auth-card reveal">
        <p>Мы отправили письмо со ссылкой подтверждения на адрес:</p>
        <strong class="verify-email">${esc(state.pendingEmail || state.user?.email || '')}</strong>
        <p class="muted">Открой письмо от AngelNails и нажми на ссылку. Если письма нет, проверь папку «Спам».</p>
        <div class="form-error" id="auth-error" aria-live="polite">${esc(state.authError)}</div>
        <button class="btn wide" id="check-verification" type="button">Я подтвердил почту</button>
        <button class="btn ghost wide" id="resend-verification" type="button">Отправить письмо повторно</button>
        <button class="link" id="verify-logout" type="button">Вернуться ко входу</button>
      </section>
    </main>`;
}

/* ---------- services ---------- */
function serviceCategory(service) {
  if (service.cat) return service.cat;
  if (service.id.startsWith('pedicure')) return 'Педикюр';
  if (service.id.startsWith('manicure') || service.id === 'nail_extensions' || service.id === 'french') return service.id.startsWith('manicure') ? 'Маникюр' : 'Дополнительные услуги';
  return 'Дополнительные услуги';
}

const SERVICE_DESCRIPTIONS = {
  manicure_without_coating: 'Аккуратный уход за ногтями и кутикулой без цветного покрытия.',
  manicure_with_coating: 'Маникюр с покрытием для ухоженного вида и любимого оттенка.',
  nail_extensions: 'Наращивание ногтей с подбором подходящей длины и формы.',
  french: 'Френч — элегантный дизайн с выразительной линией улыбки.',
  pedicure_without_coating: 'Уход за ногтями и стопами без цветного покрытия.',
  pedicure_with_coating: 'Педикюр с покрытием для аккуратного и завершённого образа.',
  lash_lamination: 'Ламинирование ресниц для выразительного и ухоженного взгляда.'
};

function serviceDescription(service) {
  return SERVICE_DESCRIPTIONS[service.id] || 'Подробности процедуры можно уточнить у мастера перед записью.';
}

function serviceIconName(service) {
  const id = String(service?.id || service?.serviceId || '');
  if (id.includes('lash')) return 'lash';
  if (id === 'french' || id.includes('extension')) return 'nail';
  const category = service?.cat || (id ? serviceCategory({ id, cat: '' }) : '');
  if (category === 'Педикюр') return 'lotus';
  if (category === 'Маникюр') return 'polish';
  return 'sparkle';
}

function serviceCard(service) {
  return `
    <button class="service reveal" type="button" data-service="${esc(service.id)}">
      <span class="service-grid">
        <span class="svc-icon" aria-hidden="true">${icon(serviceIconName(service))}</span>
        <b class="service-name">${esc(service.name)}</b>
        <strong class="service-price">${money(service.price)}</strong>
        <small class="service-description">${esc(serviceDescription(service))}</small>
        <span class="service-foot"><span class="service-duration">${icon('clock')}${service.minutes > 0 ? `${esc(service.minutes)} мин.` : 'Длительность уточняется'}</span><span class="service-go">Записаться<span class="service-go-arrow">${icon('chevronRight')}</span></span></span>
        ${rvServiceReviewsHTML(service)}
      </span>
    </button>`;
}

/* ---------- booking ---------- */
function bookingSlotsBlock() {
  if (!state.selectedDate) return inlineEmpty('Выбери дату — покажем доступные окна.', 'clock');
  if (state.slotsLoading) return slotSkeleton();
  if (!state.slots.length) return inlineEmpty('На эту дату свободных окон нет. Выбери другой день.', 'calendar');
  const arrive = ui.slotsArrive;
  ui.slotsArrive = false;
  const popTime = state.selectedTime && state.selectedTime !== ui.renderedTime ? state.selectedTime : '';
  ui.renderedTime = state.selectedTime;
  return `<div class="slots${arrive ? ' is-arriving' : ''}" role="group" aria-label="Свободное время">${state.slots.map((time, index) => `<button type="button" class="slot${state.selectedTime === time ? ' selected' : ''}${popTime === time ? ' is-new' : ''}" data-time="${esc(time)}" aria-pressed="${state.selectedTime === time}" style="--i:${index}">${esc(time)}</button>`).join('')}</div>`;
}

function bookingPage() {
  if (!state.services.length) {
    return `<section class="screen booking-page">${pageHead('Запись', 'Онлайн-запись к мастеру AngelNails.')}${emptyState({ iconName: 'polish', title: 'Сейчас нет доступных услуг', text: 'Попробуй зайти позже — мастер обновит прайс.' })}</section>`;
  }
  if (!state.selectedService || !state.services.some(service => service.id === state.selectedService)) state.selectedService = state.services[0].id;
  const service = state.services.find(item => item.id === state.selectedService);
  const steps = [
    ['Услуга', Boolean(service)],
    ['Дата', Boolean(state.selectedDate)],
    ['Время', Boolean(state.selectedTime)],
    ['Итог', false]
  ];
  const currentIndex = steps.findIndex(([, done]) => !done);
  const progress = currentIndex / (steps.length - 1);
  const from = ui.lastScreenKey === 'client:booking' && ui.bookingProgress >= 0 ? ui.bookingProgress : progress;
  ui.bookingProgress = progress;
  if (ui.lastScreenKey !== 'client:booking') ui.renderedTime = state.selectedTime;
  const when = state.selectedDate
    ? `${esc(formatDateLong(state.selectedDate))}${state.selectedTime ? `, ${esc(state.selectedTime)}` : ''}`
    : 'Не выбраны';
  return `
    <section class="screen booking-page">
      ${pageHead('Запись', 'Выбери услугу, дату и свободное время — подтверждение займёт минуту.')}
      <div class="stepper reveal" style="--progress:${progress.toFixed(3)};--progress-from:${from.toFixed(3)}">
        <div class="stepper-track" aria-hidden="true"><span class="stepper-fill"></span></div>
        <ol class="stepper-steps" aria-label="Шаги записи">
          ${steps.map(([label, done], index) => `<li class="stepper-step${done ? ' is-done' : ''}${index === currentIndex ? ' is-current' : ''}"${index === currentIndex ? ' aria-current="step"' : ''}><span class="stepper-dot">${done ? icon('check') : index + 1}</span><span class="stepper-label">${label}</span></li>`).join('')}
        </ol>
      </div>
      <div class="booking-layout">
        <section class="booking-block" aria-labelledby="booking-step-service">
          <h2 class="block-title" id="booking-step-service"><span class="block-num" aria-hidden="true">1</span>Услуга</h2>
          <div class="service-list">
            ${state.services.map(item => `
              <button class="select-service reveal ${state.selectedService === item.id ? 'selected' : ''}" type="button" data-select-service="${esc(item.id)}" aria-pressed="${state.selectedService === item.id}">
                <span class="svc-icon" aria-hidden="true">${icon(serviceIconName(item))}</span>
                <span class="select-service-copy"><b>${esc(item.name)}</b><small>${item.minutes ? `${item.minutes} мин.` : 'Продолжительность уточняется'}</small></span>
                <strong class="svc-price">${money(item.price)}</strong>
                <span class="svc-check" aria-hidden="true">${icon('check')}</span>
              </button>`).join('')}
          </div>
        </section>
        <div class="booking-side">
          <section class="card booking-card reveal" aria-labelledby="booking-step-date">
            <h2 class="block-title" id="booking-step-date"><span class="block-num" aria-hidden="true">2</span>Дата</h2>
            ${dateStrip(state.selectedDate, 'data-date-chip')}
            ${fieldWrap('date', 'Другая дата', `<input class="input" id="date" type="date" min="${today()}" value="${esc(state.selectedDate)}">`, { iconName: 'calendar', extraClass: 'field--compact' })}
            <h2 class="block-title" id="booking-step-time"><span class="block-num" aria-hidden="true">3</span>Свободное время</h2>
            ${bookingSlotsBlock()}
          </section>
          <section class="card booking-summary reveal" aria-label="Итог записи">
            <dl class="summary-list">
              <div><dt>Услуга</dt><dd data-summary-service>${esc(service?.name || '—')}</dd></div>
              <div><dt>Дата и время</dt><dd>${when}</dd></div>
              <div class="summary-total"><dt>Стоимость</dt><dd data-summary-price>${money(service?.price)}</dd></div>
            </dl>
            <button class="btn wide ${state.selectedTime ? '' : 'disabled'}" id="book" type="button" ${state.selectedTime ? '' : 'disabled'}>Продолжить</button>
          </section>
        </div>
      </div>
    </section>`;
}

function bookingConfirmationModal(entering = true) {
  const service = state.services.find(item => item.id === state.selectedService);
  const disabled = state.bookingSubmitting ? 'disabled' : '';
  const option = (value, iconName, title, caption) => {
    const selected = state.bookingPaymentMethod === value;
    return `<button type="button" class="payment-option ${selected ? 'selected' : ''}" data-booking-payment="${value}" aria-pressed="${selected}" ${disabled}>
      <span class="payment-option-icon" aria-hidden="true">${icon(iconName)}</span>
      <span class="payment-option-copy"><b>${title}</b><small>${caption}</small></span>
      <span class="payment-option-check" aria-hidden="true">${icon('check')}</span>
    </button>`;
  };
  return `
    <div class="sheet-backdrop booking-confirm-backdrop${entering ? ' is-entering' : ''}" id="booking-confirm-backdrop">
      <section class="sheet booking-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="booking-confirm-title" tabindex="-1">
        <span class="sheet-grabber" aria-hidden="true"></span>
        <div class="sheet-scroll booking-confirm-scroll" id="booking-confirm-scroll">
          <div class="sheet-topline booking-confirm-topline"><span class="sheet-step">Шаг 4 из 4</span><button class="icon-btn booking-confirm-close" id="booking-confirm-close" type="button" aria-label="Закрыть" ${disabled}>${icon('x')}</button></div>
          <h2 class="sheet-title" id="booking-confirm-title">Подтверждение записи</h2>
          <p class="sheet-subtitle booking-confirm-subtitle">Проверь детали визита и укажи удобный способ оплаты.</p>
          <div class="ticket booking-confirm-summary">
            <div class="ticket-part ticket-part--top">
              <span class="ticket-icon" aria-hidden="true">${icon(serviceIconName(service || {}))}</span>
              <div class="ticket-main"><span class="ticket-label">Услуга</span><b>${esc(service?.name || 'AngelNails')}</b>${service?.minutes ? `<small>${service.minutes} мин.</small>` : ''}</div>
              <strong class="ticket-price">${money(service?.price || 0)}</strong>
            </div>
            <div class="ticket-part ticket-part--bottom booking-confirm-date">
              <span class="ticket-icon" aria-hidden="true">${icon('calendar')}</span>
              <div class="ticket-main"><span class="ticket-label">Дата и время</span><b>${esc(formatDateLong(state.selectedDate))}, ${esc(state.selectedTime)}</b></div>
            </div>
          </div>
          <div class="booking-confirm-field">
            <div class="booking-confirm-label" id="payment-label">Способ оплаты <span>Обязательно</span></div>
            <div class="payment-options" role="group" aria-labelledby="payment-label">
              ${option('cash', 'cash', 'Наличными', 'Оплата при визите')}
              ${option('transfer', 'transfer', 'Переводом', 'По реквизитам мастера')}
            </div>
          </div>
          <div class="booking-confirm-field">
            <label class="booking-confirm-label" for="booking-wishes">Пожелания к процедуре <span>Необязательно</span></label>
            <textarea class="input booking-wishes" id="booking-wishes" rows="3" maxlength="500" placeholder="Например: нюдовый цвет, френч, короткая длина…" ${disabled}>${esc(state.bookingWishes)}</textarea>
            <div class="booking-wishes-footer"><small>Мастер увидит пожелания в кабинете</small><small id="booking-wishes-count">${state.bookingWishes.length}/500</small></div>
          </div>
          ${state.bookingConfirmError ? `<div class="form-error booking-confirm-error" role="alert">${esc(state.bookingConfirmError)}</div>` : ''}
          <p class="booking-confirm-note">${icon('info')}<span>Оплата в приложении не списывается. Выбранный способ оплаты будет виден мастеру.</span></p>
        </div>
        <div class="sheet-actions booking-confirm-actions">
          <button type="button" class="btn ghost" id="booking-confirm-back" ${disabled}>Назад</button>
          <button type="button" class="btn${state.bookingSubmitting ? ' is-busy' : ''}" id="booking-confirm-submit" ${!state.bookingPaymentMethod || state.bookingSubmitting ? 'disabled' : ''}>${state.bookingSubmitting ? 'Оформляем…' : 'Подтвердить запись'}</button>
        </div>
      </section>
    </div>`;
}

function appointmentDateParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return { day: '—', month: '', formatted: String(value || '') };
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const monthIndex = Number(match[2]) - 1;
  return {
    day: match[3],
    month: months[monthIndex] || '',
    formatted: `${match[3]}.${match[2]}.${match[1]}`
  };
}

/* ---------- my bookings ---------- */
function myBookingsPage() {
  const entries = [...state.appointments].sort((a, b) => `${a.date || ''} ${a.time || ''}`.localeCompare(`${b.date || ''} ${b.time || ''}`));
  const upcoming = entries.filter(item => item.status === 'booked' && isFutureSlot(item.date || '', item.time || ''));
  const other = entries.filter(item => !upcoming.includes(item));
  const cancelledCount = entries.filter(item => item.status === 'cancelled').length;
  const appointmentCard = item => {
    const canManage = item.status === 'booked' && isFutureSlot(item.date || '', item.time || '');
    const statusLabel = item.status === 'cancelled' ? 'Отменена' : item.status === 'booked' ? (canManage ? 'Подтверждена' : 'Завершена') : 'Статус уточняется';
    const tone = item.status === 'cancelled' ? 'danger' : canManage ? 'ok' : 'muted';
    const date = appointmentDateParts(item.date);
    return `
      <article class="appointment-card reveal ${item.status === 'cancelled' ? 'is-cancelled' : ''}">
        <div class="date-tile" aria-hidden="true"><b>${esc(date.day)}</b><small>${esc(date.month)}</small></div>
        <div class="appointment-details">
          <div class="appointment-topline"><span class="pill pill--${tone} appointment-status">${esc(statusLabel)}</span><strong class="appointment-price">${money(item.price)}</strong></div>
          <h3 class="appointment-title">${esc(item.serviceName || 'Запись AngelNails')}</h3>
          <div class="appointment-meta"><span>${icon('calendar')}${esc(formatDateLong(item.date) || date.formatted)}</span><span>${icon('clock')}${esc(item.time || '')}</span></div>
        </div>
        ${canManage ? `<div class="appointment-actions"><button class="chip-btn move-btn" type="button" data-move="${esc(item.id)}">${icon('repeat')}<span>Перенести</span></button><button class="chip-btn danger cancel-btn" type="button" data-cancel="${esc(item.id)}">Отменить запись</button></div>` : ''}
        ${rvIsReviewable(item) && !state.myReviews[item.id] ? `<div class="appointment-actions"><button class="chip-btn" type="button" data-rv-open="${esc(item.id)}">${icon('star')}<span>Оставить отзыв</span></button></div>` : ''}
        ${state.myReviews[item.id] ? `<div class="appointment-actions"><span class="pill pill--ok">${icon('star')}Отзыв оставлен</span></div>` : ''}
      </article>`;
  };
  return `
    <section class="screen my-bookings-page">
      ${pageHead('Мои записи', 'Все планы на красоту — в одном месте.')}
      ${entries.length ? `<section class="visits-summary reveal" aria-label="Сводка по визитам">
        <div class="visits-stats">
          <div class="visits-stat"><b data-count="${upcoming.length}">${upcoming.length}</b><span>Предстоят</span></div>
          <div class="visits-stat"><b data-count="${entries.length}">${entries.length}</b><span>Всего в списке</span></div>
          <div class="visits-stat"><b data-count="${cancelledCount}">${cancelledCount}</b><span>Отменены</span></div>
        </div>
      </section>` : ''}

      <div class="booking-list-section">
        <div class="section-head"><h2 class="section-title">Предстоящие</h2>${upcoming.length ? `<span class="count-badge">${upcoming.length}</span>` : ''}</div>
        ${upcoming.length
          ? `<div class="appointment-list">${upcoming.map(appointmentCard).join('')}</div>`
          : emptyState({ iconName: 'calendarCheck', title: 'Предстоящих записей пока нет', text: 'Самое время запланировать приятный уход.', action: '<button class="btn" type="button" data-go="booking">Записаться на услугу</button>' })}
      </div>

      <section class="card master-contact reveal" aria-label="Связь с мастером">
        <div class="master-contact-heading">
          <span class="master-contact-icon" aria-hidden="true">${icon('phone')}</span>
          <div class="master-contact-copy"><h2>Связь с мастером</h2><p>Вопрос по записи? Я на связи</p></div>
        </div>
        <div class="master-contact-actions">
          <a class="master-phone" href="tel:+79922990933">${icon('phone')}<span>+7 992 299-09-33</span></a>
          <a class="master-vk" href="https://vk.ru/angelina_perevertkina" target="_blank" rel="noopener noreferrer" aria-label="Открыть страницу мастера ВКонтакте">vk</a>
        </div>
        <p class="master-contact-note">Нажми на номер, чтобы позвонить, или на значок VK, чтобы открыть страницу мастера.</p>
      </section>

      ${other.length ? `<div class="booking-list-section"><div class="section-head"><h2 class="section-title">История визитов</h2><span class="count-badge">${other.length}</span></div><div class="appointment-list">${other.map(appointmentCard).join('')}</div></div>` : ''}
      ${upcoming.length ? '<button class="btn wide reveal" type="button" data-go="booking">Записаться на услугу</button>' : ''}
    </section>`;
}

function transferSheet(entering = true) {
  const appointment = state.appointments.find(item => item.id === state.transferAppointmentId);
  if (!appointment) return '';
  const arrive = state.transferSlots.length && ui.transferSlotsArrive;
  ui.transferSlotsArrive = false;
  const popTime = state.transferTime && state.transferTime !== ui.renderedTransferTime ? state.transferTime : '';
  ui.renderedTransferTime = state.transferTime;
  const slots = state.transferLoading
    ? slotSkeleton()
    : state.transferSlots.length
      ? `<div class="slots${arrive ? ' is-arriving' : ''}" role="group" aria-label="Свободное время">${state.transferSlots.map((time, index) => `<button type="button" class="slot${state.transferTime === time ? ' selected' : ''}${popTime === time ? ' is-new' : ''}" data-transfer-time="${esc(time)}" aria-pressed="${state.transferTime === time}" style="--i:${index}">${esc(time)}</button>`).join('')}</div>`
      : inlineEmpty('На эту дату свободных окон нет. Выбери другой день.', 'calendar');
  const selectedDate = state.transferDate || appointment.date || today();
  return `
    <div class="sheet-backdrop transfer-backdrop${entering ? ' is-entering' : ''}" id="transfer-backdrop">
      <section class="sheet transfer-panel" role="dialog" aria-modal="true" aria-labelledby="transfer-title" tabindex="-1">
        <span class="sheet-grabber" aria-hidden="true"></span>
        <div class="sheet-scroll" id="transfer-scroll">
          <div class="sheet-topline"><span class="sheet-step">Изменение визита</span><button class="icon-btn transfer-close" id="move-close" type="button" aria-label="Закрыть">${icon('x')}</button></div>
          <h2 class="sheet-title" id="transfer-title">Перенести запись</h2>
          <div class="ticket ticket--single">
            <div class="ticket-part">
              <span class="ticket-icon" aria-hidden="true">${icon(serviceIconName({ id: appointment.serviceId || '' }))}</span>
              <div class="ticket-main"><span class="ticket-label">Сейчас</span><b>${esc(appointment.serviceName || 'Запись AngelNails')}</b><small>${esc(formatDateLong(appointment.date))}, ${esc(appointment.time || '')}</small></div>
            </div>
          </div>
          <div class="sheet-block">
            <div class="block-title">Новая дата</div>
            ${dateStrip(selectedDate, 'data-move-date-chip', state.transferLoading)}
            ${fieldWrap('move-date', 'Другая дата', `<input class="input" id="move-date" type="date" min="${today()}" value="${esc(selectedDate)}" ${state.transferLoading ? 'disabled' : ''}>`, { iconName: 'calendar', extraClass: 'field--compact' })}
          </div>
          <div class="sheet-block">
            <div class="block-title">Свободное время</div>
            ${slots}
          </div>
          ${state.transferError ? `<div class="form-error" role="alert">${esc(state.transferError)}</div>` : ''}
          <p class="transfer-note">${icon('info')}<span>Старое время освободится только после успешного переноса. Если выбранное окно займут, запись останется без изменений.</span></p>
        </div>
        <div class="sheet-actions transfer-actions">
          <button class="btn ghost" type="button" id="move-close-secondary">Оставить как есть</button>
          <button class="btn" type="button" id="move-confirm" ${!state.transferTime || state.transferLoading ? 'disabled' : ''}>Перенести запись</button>
        </div>
      </section>
    </div>`;
}

/* ---------- price & promotions ---------- */
function pricePage() {
  const categories = [...new Set(state.services.map(serviceCategory))];
  const publishedReviews = (state.publicReviews || []).filter(review => review.published === true).length;
  const stats = state.services.length ? `<div class="price-hero-stats" aria-label="Кратко о каталоге">
      <span class="price-stat">${icon('sparkle')}<b>${state.services.length}</b><span>${plural(state.services.length, ['услуга', 'услуги', 'услуг'])}</span></span>
      <span class="price-stat">${icon('tag')}<b>${categories.length}</b><span>${plural(categories.length, ['категория', 'категории', 'категорий'])}</span></span>
      ${publishedReviews ? `<span class="price-stat">${icon('star')}<b>${publishedReviews}</b><span>${plural(publishedReviews, ['отзыв', 'отзыва', 'отзывов'])} клиентов</span></span>` : ''}
    </div>` : '';
  const catsNav = categories.length > 1 ? `<nav class="price-cats reveal" aria-label="Категории услуг">${categories.map((category, index) => {
    const count = state.services.filter(service => serviceCategory(service) === category).length;
    return `<a class="price-cat${index === 0 ? ' is-active' : ''}" href="#price-cat-${index}" data-price-cat="${index}"${index === 0 ? ' aria-current="true"' : ''}>${esc(category)}<span>${count}</span></a>`;
  }).join('')}</nav>` : '';
  return `
    <section class="screen price-page">
      <header class="price-hero reveal">
        <span class="page-badge" aria-hidden="true">${icon('tag')}</span>
        <p class="page-kicker">Каталог услуг</p>
        <h1 class="page-title">Прайс</h1>
        <p class="page-lead">Услуги, стоимость и отзывы клиентов. Нажми на услугу, чтобы сразу перейти к записи.</p>
        ${stats}
      </header>
      ${catsNav}
      ${categories.length ? categories.map((category, index) => {
        const items = state.services.filter(service => serviceCategory(service) === category);
        return `
        <section class="price-group" data-price-index="${index}" aria-labelledby="price-cat-${index}">
          <div class="section-head price-group-head"><span class="price-group-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span><h2 class="section-title" id="price-cat-${index}">${esc(category)}</h2><span class="count-badge">${items.length}</span><span class="price-group-line" aria-hidden="true"></span></div>
          <div class="services">${items.map(serviceCard).join('')}</div>
        </section>`;
      }).join('') : emptyState({ iconName: 'tag', title: 'Прайс пока пуст', text: 'Мастер скоро добавит услуги — загляни позже.' })}
    </section>`;
}

function promoCard(promotion, master = false) {
  const theme = promoTheme(promotion.template);
  const legacyTag = promotion.template && !PROMO_THEMES.has(promotion.template) ? promotion.template : '';
  const tag = master ? (promotion.active ? 'Опубликована' : 'Скрыта') : (legacyTag || 'Спецпредложение');
  const until = promotion.endDate ? `до ${formatDateShort(promotion.endDate)}` : '';
  return `
    <article class="promo promo--${theme} reveal${master && !promotion.active ? ' is-unpublished' : ''}${master ? ' master-promo' : ''}">
      <span class="promo-sheen" aria-hidden="true"></span>
      <div class="promo-top"><span class="promo-tag">${icon(master ? (promotion.active ? 'eye' : 'eyeOff') : 'gift')}${esc(tag)}</span>${until ? `<span class="promo-until">${esc(until)}</span>` : ''}</div>
      <h2 class="promo-title">${esc(promotion.title || 'Специальное предложение')}</h2>
      ${promotion.description ? `<p class="promo-text">${esc(promotion.description)}</p>` : ''}
      ${promotion.condition ? `<div class="promo-condition">${icon('info')}<span>${esc(promotion.condition)}</span></div>` : ''}
      ${master ? `
        <div class="master-promo-meta">${icon('calendar')}<span>${esc(promotion.startDate ? formatDateShort(promotion.startDate) : '—')} — ${esc(promotion.endDate ? formatDateShort(promotion.endDate) : '—')}</span></div>
        <div class="promo-actions master-service-actions">
          <button class="chip-btn master-mini-action" type="button" data-master-promo-edit="${esc(promotion.id)}">${icon('edit')}<span>Изменить</span></button>
          <button class="chip-btn master-mini-action ${promotion.active ? 'danger' : ''}" type="button" data-master-promo-toggle="${esc(promotion.id)}" data-active="${promotion.active ? 'true' : 'false'}">${icon(promotion.active ? 'eyeOff' : 'eye')}<span>${promotion.active ? 'Скрыть' : 'Опубликовать'}</span></button>
        </div>` : ''}
    </article>`;
}

function promotionsPage() {
  return `
    <section class="screen promos-page">
      ${pageHead('Акции и подарки', 'Специальные предложения студии — только для тебя.')}
      ${state.promotions.length
        ? `<div class="promo-grid">${state.promotions.map(promotion => promoCard(promotion)).join('')}</div>`
        : emptyState({ iconName: 'gift', title: 'Сейчас активных предложений нет', text: 'Загляни сюда позже — новые акции появляются первыми здесь.' })}
    </section>`;
}

/* ---------- master cabinet ---------- */
const MASTER_SECTION_META = {
  home: { title: 'Главная панель', lead: 'Обзор студии: выручка, записи, клиенты и ближайшие визиты', refresh: 'master-refresh' },
  calendar: { title: 'Записи и календарь', lead: 'День, неделя, месяц и список записей клиентов', refresh: 'master-refresh' },
  clients: { title: 'Клиентская база', lead: 'Поиск, сортировка и карточки клиентов из записей студии', refresh: 'master-refresh' },
  finances: { title: 'Финансы', lead: 'Выручка по состоявшимся записям, услуги и история операций', refresh: 'master-refresh' },
  analytics: { title: 'Аналитика', lead: 'Финансы, записи, клиенты и услуги за выбранный период', refresh: 'master-refresh' },
  schedule: { title: 'Рабочее расписание', lead: 'Открывай и закрывай время для записи', refresh: 'master-schedule-refresh' },
  price: { title: 'Услуги и цены', lead: 'Управляй названиями, ценами, длительностью и доступностью услуг', refresh: 'master-price-refresh' },
  promos: { title: 'Акции', lead: 'Создавай предложения и управляй публикацией', refresh: 'master-promos-refresh' },
  reviews: { title: 'Отзывы', lead: 'Оценки и впечатления клиентов после визитов', refresh: 'master-reviews-refresh' },
  settings: { title: 'Настройки', lead: 'Профиль мастера, тема и отображение статистики', refresh: 'master-refresh' },
  profile: { title: 'Главная панель', lead: 'Обзор студии', refresh: 'master-refresh' },
  appointments: { title: 'Записи и календарь', lead: 'Ближайшие и отменённые визиты', refresh: 'master-refresh' }
};

function masterDashboardPage() {
  const section = mdNormalizeMasterSection(state.masterSection || 'home');
  const loading = Boolean(state.masterLoading);
  const meta = MASTER_SECTION_META[section] || MASTER_SECTION_META.home;
  let body = '';
  if (section === 'home') body = mdHomeSection(loading);
  else if (section === 'calendar') body = mdCalendarSection(loading);
  else if (section === 'clients') body = mdClientsSection(loading);
  else if (section === 'finances') body = mdFinancesSection(loading);
  else if (section === 'analytics') body = mdAnalyticsSection(loading);
  else if (section === 'schedule') body = mdScheduleSection(loading);
  else if (section === 'price') body = masterPriceSection(loading);
  else if (section === 'promos') body = masterPromotionsSection(loading);
  else if (section === 'reviews') body = mdReviewsSection(loading);
  else if (section === 'settings') body = mdSettingsSection(loading);
  else body = mdHomeSection(loading);
  const notifCount = state.mdNotifEnabled ? mdNotifUnread() : 0;
  return `
    <main class="screen master-dashboard"${loading ? ' aria-busy="true"' : ''}>
      <header class="page-head master-dashboard-heading reveal">
        <div class="master-head-top">
          <p class="page-kicker">Сегодня ${esc(formatDateShort(today()))}</p>
          <div class="master-head-actions">
            <button class="icon-btn md-side-toggle" id="master-sidebar-toggle" type="button" aria-label="${state.sidebarCollapsed ? 'Развернуть меню' : 'Свернуть меню'}" title="Меню">${icon('menu')}</button>
            ${state.mdNotifEnabled ? `<button class="icon-btn md-icon-btn md-bell-btn${ui.mdNotifPulse ? ' is-pulse' : ''}" id="md-notif-toggle" type="button" aria-label="Уведомления" aria-expanded="${Boolean(state.mdNotifOpen)}" title="Уведомления">${icon('bell')}${notifCount ? `<span class="md-badge">${notifCount}</span>` : ''}</button>` : ''}
            ${meta.refresh ? `<button class="icon-btn refresh-btn" id="${meta.refresh}" type="button" aria-label="Обновить" title="Обновить">${icon('refresh')}</button>` : ''}
            <button class="chip-btn master-logout" id="master-logout" type="button">${icon('logout')}<span>Выйти</span></button>
          </div>
        </div>
        <h1 class="page-title">${meta.title}</h1>
        <p class="page-lead">${meta.lead}</p>
      </header>
      ${state.mdNotifOpen && state.mdNotifEnabled ? mdNotificationsPanelHTML() : ''}
      ${state.masterError ? `<div class="notice notice--error master-error" role="alert">${icon('alert')}<span>${esc(state.masterError)}</span></div>` : ''}
      ${body}
    </main>`;
}

function masterProfileSection(loading) {
  if (loading) {
    return `<section class="master-overview">${skeletonList(1, 'hero')}<div class="stat-grid">${Array.from({ length: 4 }, (_, index) => `<div class="skeleton sk-stat" style="--i:${index}" aria-hidden="true"></div>`).join('')}</div>${skeletonList(1, 'chart')}</section>`;
  }
  const items = state.masterAppointments;
  const activeItems = items.filter(item => item.status === 'booked' && isFutureSlot(item.date || '', item.time || ''));
  const booked = activeItems.length;
  const cancelled = items.filter(item => item.status === 'cancelled').length;
  const todayCount = activeItems.filter(item => item.date === today()).length;
  const revenue = activeItems.reduce((sum, item) => sum + Number(item.price || 0), 0);
  const days = upcomingDates(7).map(date => ({ date, count: activeItems.filter(item => item.date === date).length }));
  const weekTotal = days.reduce((sum, day) => sum + day.count, 0);
  const max = Math.max(1, ...days.map(day => day.count));
  const cash = activeItems.filter(item => item.paymentMethod === 'cash').length;
  const transfer = activeItems.filter(item => item.paymentMethod === 'transfer').length;
  const unspecified = booked - cash - transfer;
  const parts = [['cash', 'Наличными', cash], ['transfer', 'Переводом', transfer], ['none', 'Не указан', unspecified]].filter(([, , count]) => count > 0);
  return `
    <section class="master-overview load-region">
      <article class="card master-welcome-card reveal">
        <div class="master-mark" aria-hidden="true"><span>AN</span></div>
        <div class="master-welcome-copy"><p class="page-kicker">Доступ администратора</p><h2>Добро пожаловать</h2><p>${esc(state.user?.email || 'Аккаунт мастера')}</p></div>
      </article>
      <div class="stat-grid master-stats">
        ${statTile('Активные записи', booked, 'calendarCheck', 'accent')}
        ${statTile('Сегодня', todayCount, 'clock')}
        ${statTile('В списке', items.length, 'chart')}
        ${statTile('Отменены', cancelled, 'ban')}
      </div>
      <div class="overview-grid">
        <section class="card week-card reveal" aria-labelledby="week-title">
          <div class="card-head"><h2 class="card-title" id="week-title">Записи на 7 дней</h2><span class="card-meta">${weekTotal} ${plural(weekTotal, ['запись', 'записи', 'записей'])}</span></div>
          <div class="week-chart" role="img" aria-label="${days.map(day => `${formatDateLong(day.date)}: ${day.count}`).join('; ')}">
            ${days.map((day, index) => `<div class="week-col${day.date === today() ? ' is-today' : ''}" style="--h:${(day.count / max).toFixed(3)};--i:${index}" title="${esc(formatDateLong(day.date))}: ${day.count} ${plural(day.count, ['запись', 'записи', 'записей'])}">
              <span class="week-value">${day.count || ''}</span>
              <span class="week-track"><span class="week-fill${day.count ? '' : ' is-zero'}"></span></span>
              <span class="week-label">${weekdayShort(day.date)}</span>
            </div>`).join('')}
          </div>
        </section>
        <section class="card revenue-card reveal" aria-labelledby="revenue-title">
          <div class="card-head"><h2 class="card-title" id="revenue-title">Ожидаемая сумма</h2><span class="stat-icon" aria-hidden="true">${icon('wallet')}</span></div>
          <p class="revenue-value">${money(revenue)}</p>
          <p class="revenue-caption">По активным будущим записям</p>
          ${booked ? `
            <div class="split-bar" aria-hidden="true">${parts.map(([kind, , count]) => `<span class="split-seg split-seg--${kind}" style="--w:${count}"></span>`).join('')}</div>
            <ul class="split-legend">${parts.map(([kind, label, count]) => `<li><span class="swatch swatch--${kind}" aria-hidden="true"></span>${label}<b>${count}</b></li>`).join('')}</ul>` : ''}
        </section>
      </div>
      <button class="btn wide reveal" type="button" data-master-section="appointments">Открыть записи клиентов</button>
    </section>`;
}

function masterAppointmentsSection(loading) {
  if (loading) return `<section class="master-section">${skeletonList(3, 'appt')}</section>`;
  const items = [...state.masterAppointments].sort((a, b) => `${a.date || ''} ${a.time || ''}`.localeCompare(`${b.date || ''} ${b.time || ''}`));
  const active = items.filter(item => item.status === 'booked');
  const cancelled = items.filter(item => item.status === 'cancelled');
  const card = item => {
    const date = appointmentDateParts(item.date);
    const canCancel = item.status === 'booked' && isFutureSlot(item.date || '', item.time || '');
    const paymentLabel = item.paymentMethod === 'cash' ? 'Оплата наличными' : item.paymentMethod === 'transfer' ? 'Оплата переводом' : `Оплата: ${esc(item.paymentMethod)}`;
    const name = String(item.clientName || 'Клиент');
    return `<article class="card master-appointment reveal ${item.status === 'cancelled' ? 'is-cancelled' : ''}">
      <div class="master-appointment-top">
        <div class="date-tile" aria-hidden="true"><b>${esc(date.day)}</b><small>${esc(date.month)}</small></div>
        <div class="master-appointment-main">
          <span class="pill pill--${item.status === 'cancelled' ? 'danger' : 'ok'} appointment-status">${item.status === 'cancelled' ? 'Отменена' : 'Подтверждена'}</span>
          <h3>${esc(item.serviceName || 'Запись AngelNails')}</h3>
          <div class="appointment-meta"><span>${icon('calendar')}${esc(formatDateLong(item.date) || date.formatted)}</span><span>${icon('clock')}${esc(item.time || '')}</span></div>
        </div>
        <strong class="appointment-price">${money(item.price)}</strong>
      </div>
      <div class="master-client-info">
        <span class="client-avatar" aria-hidden="true">${esc(name.trim().slice(0, 1).toUpperCase() || 'К')}</span>
        <b>${esc(name)}</b>
        ${item.clientPhone ? `<a class="client-phone" href="tel:${esc(String(item.clientPhone).replace(/[^+\d]/g, ''))}">${icon('phone')}${esc(item.clientPhone)}</a>` : ''}
      </div>
      ${item.paymentMethod ? `<div class="master-booking-extra"><span class="pill pill--neutral master-payment-pill">${icon(item.paymentMethod === 'transfer' ? 'transfer' : 'cash')}${paymentLabel}</span></div>` : ''}
      ${item.wishes ? `<div class="master-booking-wishes"><b>${icon('message')}Пожелания клиента</b><p>${esc(item.wishes)}</p></div>` : ''}
      ${canCancel ? `<div class="master-appointment-actions"><button class="chip-btn danger cancel-btn" type="button" data-master-cancel="${esc(item.id)}">Отменить запись</button></div>` : ''}
    </article>`;
  };
  return `<section class="master-section load-region">
    <div class="section-head"><h2 class="section-title">Ближайшие</h2>${active.length ? `<span class="count-badge">${active.length}</span>` : ''}</div>
    ${active.length ? `<div class="master-appointments-list">${active.map(card).join('')}</div>` : emptyState({ iconName: 'calendarCheck', title: 'На ближайшее время записей нет', text: 'Открой свободные окна в расписании — клиенты увидят их сразу.', action: '<button class="btn ghost" type="button" data-master-section="schedule">Открыть расписание</button>' })}
    ${cancelled.length ? `<div class="booking-list-section"><div class="section-head"><h2 class="section-title">Отменённые</h2><span class="count-badge">${cancelled.length}</span></div><div class="master-appointments-list">${cancelled.map(card).join('')}</div></div>` : ''}
  </section>`;
}

function masterScheduleSection(loading) {
  const date = state.masterScheduleDate || today();
  const selectedDates = state.masterScheduleDates == null
    ? (date >= today() ? [date] : [])
    : [...new Set(state.masterScheduleDates.filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= today()))].sort();
  state.masterScheduleDates = selectedDates;
  const slots = [...state.masterSlots].sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  const counts = { available: 0, booked: 0, blocked: 0 };
  slots.forEach(slot => { counts[slot.status === 'booked' ? 'booked' : slot.status === 'blocked' ? 'blocked' : 'available'] += 1; });
  const rows = slots.map(slot => {
    const kind = slot.status === 'booked' ? 'booked' : slot.status === 'blocked' ? 'blocked' : 'available';
    const status = kind === 'booked' ? 'Занято' : kind === 'blocked' ? 'Закрыто' : 'Свободно';
    const action = slot.status === 'available'
      ? `<button type="button" class="chip-btn master-mini-action danger" data-master-slot-toggle="${esc(slot.id)}" data-next-state="blocked">Закрыть</button>`
      : slot.status === 'blocked'
        ? `<button type="button" class="chip-btn master-mini-action" data-master-slot-toggle="${esc(slot.id)}" data-next-state="available">Открыть</button>`
        : '';
    return `<div class="master-slot-row reveal is-${kind}"><b class="slot-time">${esc(slot.time || '—')}</b><span class="pill master-slot-status ${kind}">${status}</span>${slot.appointmentId ? `<small class="slot-ref">Запись ${esc(slot.appointmentId.slice(0, 8))}</small>` : ''}${action}</div>`;
  }).join('');
  return `<section class="master-section">
    <div class="card master-schedule-card reveal">
      <div class="block-title">Дата расписания</div>
      ${dateStrip(date, 'data-master-date-chip', loading, selectedDates)}
      ${fieldWrap('master-date', 'Другая дата', `<input class="input" id="master-date" type="date" min="${today()}" value="${esc(date)}"${loading ? ' disabled' : ''}>`, { iconName: 'calendar', extraClass: 'field--compact' })}
      <div class="master-multi-dates" aria-live="polite">
        ${selectedDates.length ? `<span class="master-multi-count">${icon('calendarCheck')}<span>Выбрано: <b>${selectedDates.length}</b> ${plural(selectedDates.length, ['дата', 'даты', 'дат'])}</span></span>${selectedDates.map(value => `<span class="pill pill--accent md-bulk-date-chip master-multi-pill">${icon('calendar')}${esc(formatDateShort(value))}<button type="button" data-master-date-remove="${esc(value)}" aria-label="Убрать ${esc(formatDateLong(value))}"${loading ? ' disabled' : ''}>${icon('x')}</button></span>`).join('')}${selectedDates.length > 1 ? `<button class="chip-btn danger" type="button" data-master-dates-clear${loading ? ' disabled' : ''}>Очистить</button>` : ''}` : `<span class="master-multi-count">${icon('calendar')}<span>Даты не выбраны — нажми на даты выше</span></span>`}
      </div>
      <form class="master-editor-form master-slot-form" id="master-slot-form">
        <div class="master-form-heading"><span class="editor-icon" aria-hidden="true">${icon('plus')}</span><div><b>Добавить свободное время</b><small>Например, 09:00 или 14:30 — откроется на всех выбранных датах</small></div></div>
        <div class="master-form-inline">
          ${fieldWrap('master-slot-time', 'Время', '<input class="input" id="master-slot-time" type="time" value="09:00" required>', { iconName: 'clock', extraClass: 'field--compact' })}
          <button class="btn" type="submit" id="master-slot-add"${loading || !selectedDates.length ? ' disabled' : ''}>${selectedDates.length > 1 ? `Открыть окно · ${selectedDates.length} ${plural(selectedDates.length, ['дата', 'даты', 'дат'])}` : 'Открыть окно'}</button>
        </div>
      </form>
      <p class="master-form-note">${icon('info')}<span>Уже занятое время нельзя закрыть или перезаписать. Сначала нужно отменить соответствующую запись.</span></p>
    </div>
    <div class="section-head schedule-head"><h2 class="section-title">${esc(formatDateLong(date))}</h2>
      ${!loading && slots.length ? `<div class="day-summary"><span class="pill master-slot-status available">${counts.available} свободно</span>${counts.booked ? `<span class="pill master-slot-status booked">${counts.booked} занято</span>` : ''}${counts.blocked ? `<span class="pill master-slot-status blocked">${counts.blocked} закрыто</span>` : ''}</div>` : ''}
    </div>
    <div class="load-region">
      ${loading
        ? skeletonList(4, 'row', 'Загружаем расписание…')
        : slots.length
          ? `<div class="master-slot-list">${rows}</div>`
          : emptyState({ iconName: 'clock', title: 'На выбранную дату окон пока нет', text: 'Добавь первое время выше — клиенты сразу смогут записаться.', compact: true })}
    </div>
  </section>`;
}

function masterServiceEditorForm() {
  const editor = state.masterServiceEditor;
  if (!editor) return '';
  return `<form class="card master-editor-form editor-card reveal" id="master-service-form">
    <div class="master-form-heading"><span class="editor-icon" aria-hidden="true">${icon(editor.id ? 'edit' : 'plus')}</span><div><b>${editor.id ? 'Редактирование услуги' : 'Новая услуга'}</b><small>Изменения сразу сохраняются в прайсе сайта и Android-приложении</small></div></div>
    ${fieldWrap('master-service-name', 'Название услуги', `<input class="input" id="master-service-name" maxlength="80" required value="${esc(editor.name || '')}" placeholder="Например, Дизайн ногтей">`)}
    <div class="master-form-two">
      ${fieldWrap('master-service-price', 'Цена, ₽', `<input class="input" id="master-service-price" type="number" inputmode="numeric" min="1" max="1000000" step="1" required value="${esc(editor.price ?? '')}">`)}
      ${fieldWrap('master-service-minutes', 'Длительность, мин', `<input class="input" id="master-service-minutes" type="number" inputmode="numeric" min="0" max="600" step="5" value="${esc(editor.minutes ?? 0)}">`)}
    </div>
    ${fieldWrap('master-service-category', 'Категория', `<select class="input" id="master-service-category"><option ${editor.cat === 'Маникюр' ? 'selected' : ''}>Маникюр</option><option ${editor.cat === 'Педикюр' ? 'selected' : ''}>Педикюр</option><option ${editor.cat === 'Дополнительные услуги' ? 'selected' : ''}>Дополнительные услуги</option></select>`, { select: true })}
    <label class="switch-row master-check"><input class="switch" id="master-service-active" type="checkbox" ${editor.active !== false ? 'checked' : ''}><span>Показывать услугу клиентам</span></label>
    ${editor.id ? '<label class="switch-row master-check"><input class="switch" id="master-service-sync" type="checkbox" checked><span>Обновить цену, название и длительность в будущих активных записях</span></label>' : ''}
    <div class="master-form-actions"><button class="btn" type="submit">Сохранить услугу</button><button class="btn ghost" type="button" id="master-service-close">Отмена</button></div>
  </form>`;
}

function masterPriceSection(loading) {
  return `<section class="master-section">
    <button class="btn wide add-btn" id="master-service-new" type="button">${icon('plus')}<span>Добавить услугу</span></button>
    ${masterServiceEditorForm()}
    <div class="card md-toolbar reveal">
      <div class="md-toolbar-row">
        <div class="field field--compact md-search">
          <label class="field-label" for="md-service-search">Поиск услуги</label>
          ${icon('search')}
          <div class="field-control"><input class="input" id="md-service-search" type="search" value="${esc(state.mdServiceQuery || '')}" placeholder="Название или категория" autocomplete="off"></div>
        </div>
        <div class="field field--compact">
          <label class="field-label" for="md-service-sort">Сортировка</label>
          <div class="field-control is-select"><select class="input" id="md-service-sort">
            <option value="name" ${state.mdServiceSort === 'name' ? 'selected' : ''}>По названию</option>
            <option value="priceAsc" ${state.mdServiceSort === 'priceAsc' ? 'selected' : ''}>Сначала дешевле</option>
            <option value="priceDesc" ${state.mdServiceSort === 'priceDesc' ? 'selected' : ''}>Сначала дороже</option>
            <option value="minutes" ${state.mdServiceSort === 'minutes' ? 'selected' : ''}>По длительности</option>
          </select></div>
        </div>
      </div>
      <label class="switch-row"><input class="switch" id="md-service-active-only" type="checkbox" ${state.mdServiceOnlyActive ? 'checked' : ''}><span>Только активные услуги</span></label>
    </div>
    <div class="load-region" id="md-services-results">
    ${loading ? skeletonList(4, 'row', 'Загружаем прайс…') : mdServicesResultsHTML()}
    </div>
  </section>`;
}

function masterPromotionEditorForm() {
  const editor = state.masterPromotionEditor;
  if (!editor) return '';
  const templates = [
    ['rose', 'Розовый'], ['mint', 'Мятный'], ['gift', 'Золотой'], ['evening', 'Тёмный'],
    ['lavender', 'Лаванда'], ['blue', 'Голубой'], ['peach', 'Персик'], ['red', 'Красный'],
    ['lilac', 'Сиреневый'], ['orange', 'Оранжевый'], ['sky', 'Небесный'], ['graphite', 'Графит']
  ];
  const theme = promoTheme(editor.template || 'rose');
  return `<form class="card master-editor-form editor-card reveal" id="master-promo-form">
    <div class="master-form-heading"><span class="editor-icon" aria-hidden="true">${icon(editor.id ? 'edit' : 'gift')}</span><div><b>${editor.id ? 'Редактирование акции' : 'Новая акция'}</b><small>Акция появится у клиентов в разделе «Акции и подарки» в заданный период</small></div></div>
    ${fieldWrap('master-promo-title', 'Название', `<input class="input" id="master-promo-title" maxlength="80" required value="${esc(editor.title || '')}" placeholder="Например, Подарок к маникюру">`)}
    ${fieldWrap('master-promo-description', 'Описание', `<textarea class="input" id="master-promo-description" rows="3" maxlength="600" required placeholder="Расскажи об акции">${esc(editor.description || '')}</textarea>`)}
    ${fieldWrap('master-promo-condition', 'Условия', `<textarea class="input" id="master-promo-condition" rows="2" maxlength="250" placeholder="Например, при записи до конца месяца">${esc(editor.condition || '')}</textarea>`)}
    <div class="master-form-two">
      ${fieldWrap('master-promo-start', 'Начало', `<input class="input" id="master-promo-start" type="date" required value="${esc(editor.startDate || today())}">`)}
      ${fieldWrap('master-promo-end', 'Окончание', `<input class="input" id="master-promo-end" type="date" required min="${esc(editor.startDate || today())}" value="${esc(editor.endDate || today())}">`)}
    </div>
    <div class="field">
      <label class="field-label" for="master-promo-template">Оформление</label>
      <div class="field-control is-select has-swatch"><span class="template-swatch promo--${theme}" data-template-swatch aria-hidden="true"></span><select class="input" id="master-promo-template">${templates.map(([id, name]) => `<option value="${id}" ${(editor.template || 'rose') === id ? 'selected' : ''}>${name}</option>`).join('')}</select></div>
    </div>
    <div class="promo-preview-wrap">
      <span class="field-label">Предпросмотр</span>
      <article class="promo promo--${theme} promo-preview" data-promo-preview aria-hidden="true">
        <div class="promo-top"><span class="promo-tag">${icon('gift')}Спецпредложение</span><span class="promo-until" data-preview-until>${editor.endDate ? `до ${esc(formatDateShort(editor.endDate))}` : ''}</span></div>
        <h2 class="promo-title" data-preview-title>${esc(editor.title || 'Название акции')}</h2>
        <p class="promo-text" data-preview-text>${esc(editor.description || 'Описание появится здесь — так клиенты увидят акцию.')}</p>
        <div class="promo-condition" data-preview-condition${editor.condition ? '' : ' hidden'}>${icon('info')}<span>${esc(editor.condition || '')}</span></div>
      </article>
    </div>
    <label class="switch-row master-check"><input class="switch" id="master-promo-active" type="checkbox" ${editor.active !== false ? 'checked' : ''}><span>Опубликовать акцию</span></label>
    <div class="master-form-actions"><button class="btn" type="submit">Сохранить акцию</button><button class="btn ghost" type="button" id="master-promo-close">Отмена</button></div>
  </form>`;
}

function masterPromotionsSection(loading) {
  return `<section class="master-section">
    <button class="btn wide add-btn" id="master-promo-new" type="button">${icon('plus')}<span>Создать акцию</span></button>
    ${masterPromotionEditorForm()}
    <div class="load-region">
    ${loading ? skeletonList(2, 'promo', 'Загружаем акции…') : state.masterPromotions.length ? `<div class="promo-grid">${state.masterPromotions.map(promotion => promoCard(promotion, true)).join('')}</div>` : emptyState({ iconName: 'gift', title: 'Акций пока нет', text: 'Создай первое предложение — клиенты увидят его в разделе «Акции и подарки».' })}
    </div>
  </section>`;
}

/* ---------- client profile ---------- */
function vkRandomToken(length) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return [...bytes].map(value => alphabet[value % alphabet.length]).join('');
}

async function startVkLink() {
  if (!vkIsConfigured()) return toast('Подключение ВКонтакте ещё настраивается студией.', 'error');
  const verifier = vkRandomToken(64);
  const stateValue = vkRandomToken(48);
  sessionStorage.setItem('an-vk-verifier', verifier);
  sessionStorage.setItem('an-vk-state', stateValue);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: VK_CONFIG.appId,
    redirect_uri: vkRedirectUri(),
    state: stateValue,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  });
  location.assign(`https://id.vk.ru/authorize?${params}`);
}

async function exchangeVkCode({ code, deviceId, state }) {
  const verifier = sessionStorage.getItem('an-vk-verifier') || '';
  const savedState = sessionStorage.getItem('an-vk-state') || '';
  sessionStorage.removeItem('an-vk-verifier');
  sessionStorage.removeItem('an-vk-state');
  if (!verifier) throw new Error('Подключение ВКонтакте устарело. Нажми «Подключить ВКонтакте» ещё раз.');
  if (savedState && state && savedState !== state) throw new Error('Некорректный ответ ВКонтакте. Подключение отменено.');
  const tokenBody = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: vkRedirectUri(),
    client_id: VK_CONFIG.appId,
    device_id: deviceId || '',
    state: state || ''
  });
  const tokenRes = await fetch('https://id.vk.ru/oauth2/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody
  });
  const tokenData = await tokenRes.json().catch(() => ({}));
  const accessToken = String(tokenData.access_token || '');
  if (!accessToken) throw new Error('ВКонтакте не выдал доступ. Попробуй подключить ещё раз.');
  let vkId = Number(tokenData.user_id || 0);
  let vkName = '';
  try {
    const infoBody = new URLSearchParams({ access_token: accessToken, client_id: VK_CONFIG.appId });
    const infoRes = await fetch('https://id.vk.ru/oauth2/user_info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: infoBody
    });
    const info = await infoRes.json().catch(() => ({}));
    const user = info.user || info.response?.user || info.response || info;
    vkId = Number(user.user_id || user.id || vkId || 0);
    vkName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  } catch { /* пробуем users.get ниже */ }
  if (!vkId) {
    const res = await fetch(`https://api.vk.com/method/users.get?access_token=${encodeURIComponent(accessToken)}&v=5.199`);
    const data = await res.json().catch(() => ({}));
    const user = data.response?.[0];
    if (user) {
      vkId = Number(user.id || 0);
      vkName = `${user.first_name || ''} ${user.last_name || ''}`.trim();
    }
  }
  if (!vkId) throw new Error('Не удалось получить VK ID. Попробуй ещё раз.');
  return { vkId, vkName: vkName.slice(0, 80) };
}

async function handleVkCallbackIfNeeded() {
  if (vkCallbackHandled || !pendingVkCallback || !isVerifiedClient() || !state.profile) return false;
  vkCallbackHandled = true;
  try {
    const { vkId, vkName } = await exchangeVkCode(pendingVkCallback);
    await updateDoc(doc(db, 'users', state.profile.uid), {
      vkId,
      vkName,
      vkLinkedAt: serverTimestamp(),
      vkMessagesAllowed: false,
      vkNotificationsEnabled: true,
      updatedAt: serverTimestamp()
    });
    await loadProfile();
    state.page = 'profile';
    toast('ВКонтакте подключён! Осталось разрешить сообщения от группы — инструкция в профиле.', 'success');
    return true;
  } catch (error) {
    toast(error.message || 'Не удалось подключить ВКонтакте.', 'error');
    return false;
  }
}

async function saveVkProfileFields(fields, successText) {
  if (!isVerifiedClient() || !state.profile) return;
  await updateDoc(doc(db, 'users', state.profile.uid), { ...fields, updatedAt: serverTimestamp() });
  await loadProfile();
  render();
  if (successText) toast(successText, 'success');
}

async function disconnectVk() {
  await saveVkProfileFields({
    vkId: deleteField(),
    vkName: deleteField(),
    vkLinkedAt: deleteField(),
    vkMessagesAllowed: deleteField(),
    vkNotificationsEnabled: false
  }, 'ВКонтакте отключён. Напоминания в VK больше не придут.');
}

async function setVkNotificationsEnabled(enabled) {
  await saveVkProfileFields(
    { vkNotificationsEnabled: enabled },
    enabled ? 'Напоминания ВКонтакте включены.' : 'Напоминания ВКонтакте приостановлены.'
  );
}

function vkProfileSection() {
  const profile = state.profile || {};
  const vkId = Number(profile.vkId || 0);
  const allowed = profile.vkMessagesAllowed === true;
  const enabled = profile.vkNotificationsEnabled !== false;
  const pill = !vkIsConfigured()
    ? '<span class="vk-status is-wait">Настраивается</span>'
    : !vkId
      ? '<span class="vk-status">Не подключён</span>'
      : allowed
        ? `<span class="vk-status is-on">${enabled ? 'Включены' : 'Пауза'}</span>`
        : '<span class="vk-status is-wait">Остался 1 шаг</span>';
  let body = '';
  if (!vkIsConfigured()) {
    body = '<p class="vk-text">Студия подключает уведомления ВКонтакте. Как только настройка будет завершена, здесь появится кнопка «Подключить ВКонтакте» — после этого за час до визита группа AngelNails пришлёт напоминание в VK.</p>';
  } else if (!vkId) {
    body = `<p class="vk-text">Подключи ВКонтакте, и за час до визита группа AngelNails пришлёт напоминание с датой, временем и услугой. Без рекламы — только про твою запись.</p>
      <div class="vk-actions"><button class="btn btn--vk" type="button" id="vk-connect">${icon('message')}<span>Подключить ВКонтакте</span></button></div>`;
  } else if (!allowed) {
    body = `<p class="vk-text">Аккаунт «${esc(profile.vkName || `VK id ${vkId}`)}» подключён. ВКонтакте не даст группе написать первой — нужно твоё разрешение:</p>
      <ol class="vk-steps">
        <li>Открой группу AngelNails и нажми «Написать сообщение» (или «Разрешить сообщения»).</li>
        <li>Отправь группе любое сообщение, например «Привет».</li>
        <li>Проверка произойдёт автоматически в течение 5 минут.</li>
      </ol>
      <div class="vk-actions">
        <a class="btn btn--vk" href="${esc(vkGroupUrl())}" target="_blank" rel="noopener">${icon('message')}<span>Открыть группу</span></a>
        <button class="btn ghost" type="button" id="vk-recheck">${icon('refresh')}<span>Я разрешил — обновить статус</span></button>
        <button class="btn ghost" type="button" id="vk-disconnect">Отключить</button>
      </div>`;
  } else {
    body = `<p class="vk-text">Напоминания приходят за час до визита в сообщения группы AngelNails ВКонтакте: дата, время и услуга. Подключённый аккаунт: <a href="https://vk.com/id${vkId}" target="_blank" rel="noopener">${esc(profile.vkName || `vk.com/id${vkId}`)}</a>.</p>
      <div class="vk-actions">
        <button class="btn ghost" type="button" id="vk-toggle">${icon('bell')}<span>${enabled ? 'Приостановить напоминания' : 'Возобновить напоминания'}</span></button>
        <button class="btn ghost" type="button" id="vk-disconnect">Отключить ВКонтакте</button>
      </div>`;
  }
  return `<section class="card vk-card reveal" aria-labelledby="vk-title">
    <div class="card-head"><h2 class="card-title" id="vk-title">${icon('message')}<span>Уведомления ВКонтакте</span></h2>${pill}</div>
    ${body}
  </section>`;
}

function profilePage() {
  const profile = state.profile || {};
  const next = state.appointments.find(item => item.status === 'booked' && isFutureSlot(item.date || '', item.time || ''));
  const upcomingCount = state.appointments.filter(item => item.status === 'booked' && isFutureSlot(item.date || '', item.time || '')).length;
  const nextDate = next ? appointmentDateParts(next.date) : null;
  return `
    <section class="screen profile-page">
      <header class="profile-head reveal">
        <div class="avatar" aria-hidden="true"><span>${esc((profile.name || state.user?.email || 'A').slice(0, 1).toUpperCase())}</span></div>
        <div class="profile-id"><p class="page-kicker">Личный кабинет</p><h1 class="profile-name">${esc(profile.name || 'AngelNails')}</h1><p class="profile-email">${esc(profile.email || state.user?.email || '')}</p></div>
      </header>
      <div class="profile-grid">
        <section class="card next-appointment-card reveal" aria-labelledby="next-visit-title">
          <div class="card-head"><h2 class="card-title" id="next-visit-title">Ближайший визит</h2>${upcomingCount > 1 ? `<span class="count-badge">ещё ${upcomingCount - 1}</span>` : ''}</div>
          ${next ? `<div class="next-appointment">
              <div class="date-tile date-tile--lg" aria-hidden="true"><b>${esc(nextDate.day)}</b><small>${esc(nextDate.month)}</small></div>
              <div class="next-appointment-copy"><span class="next-date">${esc(formatDateLong(next.date))}, ${esc(next.time)}</span><b>${esc(next.serviceName || 'Запись')}</b><strong>${money(next.price)}</strong></div>
            </div>`
            : emptyState({ iconName: 'calendarPlus', title: 'Пока нет предстоящих визитов', text: 'Выбери удобное время — мастер будет ждать.', compact: true })}
          <div class="btn-row">
            <button class="btn ghost" type="button" data-go="myBookings">Все мои записи</button>
            <button class="btn" type="button" data-go="booking">Новая запись</button>
          </div>
        </section>
        <section class="card profile-card form-card reveal" aria-labelledby="profile-data-title">
          <h2 class="card-title" id="profile-data-title">Мои данные</h2>
          ${fieldWrap('pname', 'Имя', `<input class="input" id="pname" value="${esc(profile.name || '')}" maxlength="80" autocomplete="name">`, { iconName: 'user' })}
          ${fieldWrap('pphone', 'Телефон', `<input class="input" id="pphone" type="tel" value="${esc(profile.phone || '')}" maxlength="30" autocomplete="tel">`, { iconName: 'phone' })}
          ${fieldWrap('pbirth', 'Дата рождения', `<input class="input" id="pbirth" type="date" value="${esc(profile.birthDate || '')}">`, { iconName: 'gift' })}
          ${fieldWrap('pabout', 'О себе', `<textarea class="input" id="pabout" rows="3" maxlength="500" placeholder="Любимые оттенки, форма, пожелания">${esc(profile.about || '')}</textarea>`)}
          <button class="btn wide" id="saveprofile" type="button">Сохранить изменения</button>
        </section>
      </div>
      ${vkProfileSection()}
      <button class="logout-link logout" id="logout" type="button">${icon('logout')}<span>Выйти из аккаунта</span></button>
    </section>`;
}

async function loadMasterAppointments() {
  if (!db || !isMasterSignedIn()) throw new Error('Нет доступа к кабинету мастера.');
  const snapshot = await getDocs(query(
    collection(db, 'appointments'),
    where('date', '>=', today()),
    limit(100)
  ));
  state.masterAppointments = snapshot.docs
    .map(document => ({ id: document.id, ...document.data() }))
    .filter(item => item.status === 'booked' || item.status === 'cancelled')
    .sort((a, b) => `${a.date || ''} ${a.time || ''}`.localeCompare(`${b.date || ''} ${b.time || ''}`));
}

async function loadMasterSlots(date) {
  if (!db || !isMasterSignedIn()) throw new Error('Нет доступа к расписанию мастера.');
  const snapshot = await getDocs(query(collection(db, 'bookingSlots'), where('date', '==', date)));
  state.masterSlots = snapshot.docs.map(document => ({ id: document.id, ...document.data() }));
}

async function loadMasterServices() {
  if (!db || !isMasterSignedIn()) throw new Error('Нет доступа к прайсу мастера.');
  const snapshot = await getDocs(collection(db, 'services'));
  state.masterServices = snapshot.docs
    .filter(document => !RETIRED_SERVICE_IDS.has(document.id))
    .map(document => ({ id: document.id, ...document.data(), active: document.get('active') !== false, cat: document.get('cat') || categoryForServiceId(document.id) }))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru'));
}

async function loadMasterPromotions() {
  if (!db || !isMasterSignedIn()) throw new Error('Нет доступа к акциям мастера.');
  const snapshot = await getDocs(collection(db, 'promotions'));
  state.masterPromotions = snapshot.docs.map(document => ({ id: document.id, ...document.data(), active: document.get('active') !== false }))
    .sort((a, b) => String(b.updatedAt?.seconds || b.createdAt?.seconds || 0).localeCompare(String(a.updatedAt?.seconds || a.createdAt?.seconds || 0)));
}


async function setMasterSlotAvailability(date, time, makeAvailable) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может менять расписание.');
  if (!date || date < today()) throw new Error('Нельзя менять расписание прошедшей даты.');
  const normalizedTime = normalizeSlotTime(time);
  if (!normalizedTime) throw new Error('Укажи корректное время.');
  if (date === today() && normalizedTime <= currentTime()) throw new Error('Нельзя открыть прошедшее время.');
  const slotId = slotDocumentId(date, normalizedTime);
  const slotRef = doc(db, 'bookingSlots', slotId);
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(slotRef);
    const currentStatus = snapshot.exists() ? snapshot.get('status') : null;
    if (makeAvailable) {
      if (currentStatus === 'booked') throw new Error('Это время уже занято. Сначала отмени запись клиента.');
      const startMinutes = Number(normalizedTime.slice(0, 2)) * 60 + Number(normalizedTime.slice(3, 5));
      transaction.set(slotRef, {
        slotId, date, time: normalizedTime, startMinutes, status: 'available',
        createdBy: state.user.uid,
        createdAt: snapshot.exists() ? (snapshot.get('createdAt') || serverTimestamp()) : serverTimestamp(),
        updatedAt: serverTimestamp()
      }, { merge: true });
    } else if (snapshot.exists()) {
      if (currentStatus === 'booked') throw new Error('Нельзя закрыть занятое время. Сначала отмени запись.');
      transaction.update(slotRef, { status: 'blocked', updatedAt: serverTimestamp() });
    }
  });
}

async function saveMasterService({ id, name, price, minutes, cat, active, syncUpcoming }) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может редактировать прайс.');
  const cleanName = String(name || '').trim();
  const numericPrice = Number(price);
  const numericMinutes = Number(minutes || 0);
  if (!cleanName || cleanName.length > 80) throw new Error('Название должно содержать от 1 до 80 символов.');
  if (!Number.isInteger(numericPrice) || numericPrice < 1 || numericPrice > 1000000) throw new Error('Цена должна быть от 1 до 1 000 000 ₽.');
  if (!Number.isInteger(numericMinutes) || numericMinutes < 0 || numericMinutes > 600) throw new Error('Длительность должна быть от 0 до 600 минут.');
  if (!['Маникюр', 'Педикюр', 'Дополнительные услуги'].includes(cat)) throw new Error('Выбери категорию услуги.');
  if (id && RETIRED_SERVICE_IDS.has(id)) throw new Error('Эта услуга больше не используется.');

  const serviceRef = id ? doc(db, 'services', id) : doc(collection(db, 'services'));
  const serviceData = { name: cleanName, price: numericPrice, minutes: numericMinutes, cat, active: Boolean(active), updatedAt: serverTimestamp() };
  let upcoming = [];
  if (id && syncUpcoming) {
    const upcomingSnapshot = await getDocs(query(collection(db, 'appointments'), where('date', '>=', today())));
    upcoming = upcomingSnapshot.docs.filter(item => item.get('serviceId') === id && item.get('status') === 'booked');
  }
  const chunks = [];
  for (let i = 0; i < upcoming.length; i += 499) chunks.push(upcoming.slice(i, i + 499));
  if (!chunks.length) {
    await setDoc(serviceRef, serviceData, { merge: true });
  } else {
    for (let index = 0; index < chunks.length; index += 1) {
      const batch = writeBatch(db);
      if (index === 0) batch.set(serviceRef, serviceData, { merge: true });
      for (const appointment of chunks[index]) batch.update(appointment.ref, { serviceName: cleanName, price: numericPrice, minutes: numericMinutes });
      await batch.commit();
    }
  }
  return upcoming.length;
}

async function setMasterServiceActive(serviceId, active) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может менять прайс.');
  if (RETIRED_SERVICE_IDS.has(serviceId)) throw new Error('Эта услуга снята с публикации окончательно.');
  await updateDoc(doc(db, 'services', serviceId), { active: Boolean(active), updatedAt: serverTimestamp() });
}

async function saveMasterPromotion({ id, title, description, condition, startDate, endDate, template, active }) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может редактировать акции.');
  const cleanTitle = String(title || '').trim();
  const cleanDescription = String(description || '').trim();
  const cleanCondition = String(condition || '').trim();
  if (!cleanTitle || cleanTitle.length > 80) throw new Error('Название акции должно содержать от 1 до 80 символов.');
  if (!cleanDescription || cleanDescription.length > 600) throw new Error('Добавь описание (до 600 символов).');
  if (cleanCondition.length > 250) throw new Error('Условие не должно превышать 250 символов.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) throw new Error('Проверь даты начала и окончания акции.');
  const validTemplates = new Set(['rose','mint','gift','evening','lavender','blue','peach','red','lilac','orange','sky','graphite']);
  if (!validTemplates.has(template)) throw new Error('Выбери оформление акции.');
  const promotionRef = id ? doc(db, 'promotions', id) : doc(collection(db, 'promotions'));
  const data = {
    title: cleanTitle, description: cleanDescription, condition: cleanCondition,
    startDate, endDate, template, active: Boolean(active), updatedAt: serverTimestamp()
  };
  if (!id) data.createdAt = serverTimestamp();
  await setDoc(promotionRef, data, { merge: true });
}

async function setMasterPromotionActive(promotionId, active) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может менять акции.');
  await updateDoc(doc(db, 'promotions', promotionId), { active: Boolean(active), updatedAt: serverTimestamp() });
}

async function loadMasterSection(section, force = false) {
  if (!isMasterSignedIn()) throw new Error('Войдите в аккаунт мастера.');
  const normalized = mdNormalizeMasterSection(section);
  state.masterLoading = true;
  state.masterError = '';
  state.masterSection = normalized;
  if (normalized === 'calendar') {
    state.calDate = state.calDate || today();
    state.calMonth = state.calMonth || String(state.calDate).slice(0, 7);
    if (!ui.mdCalViewApplied) {
      ui.mdCalViewApplied = true;
      const preferredView = mdSettings().calView;
      if (['day', 'week', 'month', 'list'].includes(preferredView)) state.calMode = preferredView;
    }
  }
  render();
  try {
    if (['home', 'calendar', 'clients', 'finances', 'analytics', 'reviews', 'settings'].includes(normalized)) {
      await loadMasterAnalyticsData(force);
      if (normalized === 'home') {
        try { state.masterSlotsOverviewItems = await mdFetchSlotsRange(today(), mdAddDays(today(), 13)); } catch { /* overview is optional */ }
      }
      if (normalized === 'calendar') await mdEnsureCalSlots();
      if (normalized === 'clients') await loadMasterUsers(force);
      if (normalized === 'reviews') await loadMasterReviews(force);
    } else if (normalized === 'schedule') {
      state.masterScheduleDate = state.masterScheduleDate || today();
      await loadMasterSlots(state.masterScheduleDate);
      try { state.masterSlotsOverviewItems = await mdFetchSlotsRange(today(), mdAddDays(today(), 13)); } catch { /* overview is optional */ }
    } else if (normalized === 'price') await loadMasterServices();
    else if (normalized === 'promos') await loadMasterPromotions();
    state.masterError = '';
    state.mdLastSyncAt = Date.now();
    mdSyncNotifications();
  } catch (error) {
    mdPushNotification('sync', 'Не удалось загрузить данные', 'Кабинет не получил свежие данные: ' + (error.message || 'ошибка сети') + '. Попробуй обновить раздел.', { section: normalized });
    state.masterError = error.message || 'Не удалось загрузить данные мастера.';
  } finally {
    state.masterLoading = false;
    render();
  }
}

async function cancelMasterAppointment(appointmentId) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может отменить запись.');
  const appointmentRef = doc(db, 'appointments', appointmentId);
  await runTransaction(db, async transaction => {
    const appointmentSnapshot = await transaction.get(appointmentRef);
    if (!appointmentSnapshot.exists() || appointmentSnapshot.get('status') !== 'booked') {
      throw new Error('Запись уже отменена или не найдена.');
    }
    const slotId = appointmentSnapshot.get('slotId');
    const slotRef = slotId ? doc(db, 'bookingSlots', slotId) : null;
    const slotSnapshot = slotRef ? await transaction.get(slotRef) : null;
    transaction.update(appointmentRef, { status: 'cancelled', cancelledAt: serverTimestamp() });
    if (slotRef && slotSnapshot?.exists() && slotSnapshot.get('appointmentId') === appointmentId) {
      transaction.update(slotRef, {
        status: 'available',
        bookedBy: deleteField(),
        appointmentId: deleteField(),
        bookedAt: deleteField(),
        updatedAt: serverTimestamp()
      });
    }
  });
}

async function moveClientAppointmentDirect(appointmentId, targetDate, targetTime) {
  if (!db || !isVerifiedClient()) throw new Error('Сначала войдите в подтверждённый клиентский аккаунт.');
  const time = normalizeSlotTime(targetTime);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate || '') || !time) throw new Error('Выберите корректные дату и время.');
  if (!isFutureSlot(targetDate, time)) throw new Error('Нельзя перенести запись на прошедшее время.');

  const appointmentRef = doc(db, 'appointments', appointmentId);
  await runTransaction(db, async transaction => {
    const appointmentSnapshot = await transaction.get(appointmentRef);
    if (!appointmentSnapshot.exists()) throw new Error('Запись не найдена.');
    const appointment = appointmentSnapshot.data();
    if (appointment.uid !== state.user.uid) throw new Error('Можно переносить только собственную запись.');
    if (appointment.status !== 'booked') throw new Error('Перенести можно только активную запись.');

    const oldDate = String(appointment.date || '');
    const oldTime = normalizeSlotTime(appointment.time || '');
    if (!oldTime) throw new Error('У записи некорректно указано старое время. Свяжись с мастером.');
    if (!isFutureSlot(oldDate, oldTime)) throw new Error('Прошедшую запись перенести нельзя. Свяжись с мастером.');

    const oldSlotId = String(appointment.slotId || slotDocumentId(oldDate, oldTime));
    const newSlotId = slotDocumentId(targetDate, time);
    if (oldSlotId === newSlotId) throw new Error('Выбери другое время — эта запись уже стоит на нём.');

    const oldSlotRef = doc(db, 'bookingSlots', oldSlotId);
    const newSlotRef = doc(db, 'bookingSlots', newSlotId);
    const oldSlot = await transaction.get(oldSlotRef);
    const newSlot = await transaction.get(newSlotRef);

    if (!oldSlot.exists() || oldSlot.get('status') !== 'booked' ||
        oldSlot.get('bookedBy') !== state.user.uid || oldSlot.get('appointmentId') !== appointmentId) {
      throw new Error('Не удалось проверить текущее окно записи. Изменения не внесены — свяжись с мастером.');
    }
    if (!newSlot.exists() || newSlot.get('status') !== 'available' ||
        newSlot.get('date') !== targetDate || normalizeSlotTime(newSlot.get('time')) !== time) {
      throw new Error('Это время уже заняли или оно больше недоступно. Выбери другое.');
    }

    const now = serverTimestamp();
    transaction.update(oldSlotRef, {
      status: 'available', bookedBy: deleteField(), appointmentId: deleteField(),
      bookedAt: deleteField(), updatedAt: now
    });
    transaction.update(newSlotRef, {
      status: 'booked', bookedBy: state.user.uid, appointmentId,
      bookedAt: now, updatedAt: now
    });
    transaction.update(appointmentRef, {
      date: targetDate, time, slotId: newSlotId, movedAt: now
    });
  });
}

/* =====================================================================
   Master Dashboard 2.0 — data layer, periods and chart components.
   Presentation + aggregation over the EXISTING Firestore collections
   (appointments / services / promotions / bookingSlots / users).
   No new collections, no fake numbers: every metric below is computed
   from real appointment documents. Revenue always means the sum of
   `price` over appointments with status 'booked' whose date/time has
   already passed (no payment status exists in the data model).
   ===================================================================== */

const MD_MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MD_PERIODS = [
  ['week', '7 дней'],
  ['month', 'Месяц'],
  ['3m', '3 мес'],
  ['6m', 'Полгода'],
  ['year', 'Год']
];

function mdLocalGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function mdLocalSet(key, value) { try { localStorage.setItem(key, value); } catch {} }

function mdEffectiveTheme() {
  if (state.themeMode === 'system') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return state.themeMode === 'dark' ? 'dark' : 'light';
}

function mdInitThemeMode() {
  const savedMode = mdLocalGet('an-theme-mode');
  const legacy = mdLocalGet('an-theme');
  state.themeMode = ['system', 'light', 'dark'].includes(savedMode)
    ? savedMode
    : (legacy === 'dark' || legacy === 'light' ? legacy : 'system');
  state.theme = mdEffectiveTheme();
  document.body.classList.toggle('dark', state.theme === 'dark');
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', state.theme === 'dark' ? '#140e13' : '#f7f0f3');
  const onSystemChange = () => {
    if (state.themeMode !== 'system') return;
    state.theme = mdEffectiveTheme();
    document.body.classList.toggle('dark', state.theme === 'dark');
    if (themeMeta) themeMeta.setAttribute('content', state.theme === 'dark' ? '#140e13' : '#f7f0f3');
    syncThemeToggle();
  };
  const query = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  if (query) {
    if (query.addEventListener) query.addEventListener('change', onSystemChange);
    else if (query.addListener) query.addListener(onSystemChange);
  }
}

function setThemeMode(mode, origin) {
  const next = ['system', 'light', 'dark'].includes(mode) ? mode : 'system';
  const transitionResult = runThemeTransition(() => {
    state.themeMode = next;
    state.theme = mdEffectiveTheme();
    document.body.classList.toggle('dark', state.theme === 'dark');
    mdLocalSet('an-theme', state.theme);
    mdLocalSet('an-theme-mode', next);
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.setAttribute('content', THEME_COLORS[state.theme] || THEME_COLORS.light);
    syncThemeToggle();
  }, origin);
  if (transitionResult && typeof transitionResult.then === 'function') transitionResult.finally(() => render());
  else render();
}

function mdNormalizeMasterSection(section) {
  const aliases = { profile: 'home', appointments: 'calendar', services: 'price' };
  const normalized = aliases[section] || section;
  return ['home', 'calendar', 'clients', 'finances', 'analytics', 'price', 'promos', 'schedule', 'reviews', 'settings'].includes(normalized)
    ? normalized
    : 'home';
}

function mdAddDays(value, days) {
  const date = parseIsoDate(value);
  if (!date) return String(value || '');
  date.setDate(date.getDate() + Number(days || 0));
  return isoDate(date);
}

function mdDaysBetween(from, to) {
  const a = parseIsoDate(from);
  const b = parseIsoDate(to);
  if (!a || !b) return 0;
  return Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
}

function mdTsTime(value) {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function mdPeriodRange(period) {
  const end = today();
  const daysMap = { week: 7, month: 30, '3m': 91, '6m': 182, year: 365 };
  const days = daysMap[period] || 30;
  const start = mdAddDays(end, -(days - 1));
  const granularity = period === 'week' || period === 'month' ? 'day' : period === 'year' ? 'month' : 'week';
  return {
    period: daysMap[period] ? period : 'month',
    days,
    start,
    end,
    prevStart: mdAddDays(start, -days),
    prevEnd: mdAddDays(start, -1),
    granularity
  };
}

function mdBuckets(start, end, granularity) {
  const buckets = [];
  if (granularity === 'month') {
    const startDate = parseIsoDate(start);
    const endDate = parseIsoDate(end);
    if (!startDate || !endDate) return buckets;
    const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
    while (cursor <= endDate) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
      buckets.push({ key, label: MD_MONTHS_SHORT[cursor.getMonth()], start: isoDate(cursor), end: isoDate(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0)) });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return buckets;
  }
  const step = granularity === 'week' ? 7 : 1;
  let cursor = start;
  while (cursor <= end) {
    const chunkEnd = granularity === 'week' ? mdAddDays(cursor, Math.min(6, mdDaysBetween(cursor, end))) : cursor;
    const date = parseIsoDate(cursor);
    buckets.push({
      key: cursor,
      label: granularity === 'week'
        ? (date ? `${date.getDate()} ${MD_MONTHS_SHORT[date.getMonth()]}` : cursor)
        : (date ? `${date.getDate()} ${weekdayShort(cursor)}` : cursor),
      shortLabel: date ? `${date.getDate()}` : cursor,
      start: cursor,
      end: chunkEnd
    });
    cursor = mdAddDays(chunkEnd, 1);
    if (step === 1 && buckets.length > 400) break;
  }
  return buckets;
}

function mdBucketIndex(item, buckets, granularity, rangeStart) {
  if (!item || !item.date) return -1;
  if (granularity === 'month') return buckets.findIndex(bucket => bucket.key === String(item.date).slice(0, 7));
  const offset = mdDaysBetween(rangeStart, item.date);
  if (offset < 0) return -1;
  const index = granularity === 'week' ? Math.floor(offset / 7) : offset;
  return index < buckets.length ? index : -1;
}

function mdIsBooked(item) { return item && item.status === 'booked'; }
function mdIsCancelled(item) { return item && item.status === 'cancelled'; }
function mdIsCompleted(item) {
  if (!mdIsBooked(item) || !item.date) return false;
  if (item.date < today()) return true;
  if (item.date === today()) return item.time ? String(item.time) <= currentTime() : true;
  return false;
}
function mdIsFutureBooked(item) { return mdIsBooked(item) && isFutureSlot(item.date || '', item.time || ''); }
function mdInRange(item, start, end) { return item && item.date && item.date >= start && item.date <= end; }
function mdSumPrice(items) { return (items || []).reduce((sum, item) => sum + Number(item.price || 0), 0); }
function mdClientKey(item) {
  if (item && item.uid) return `uid:${item.uid}`;
  return `contact:${String(item && item.clientPhone || '').replace(/\s+/g, '') || String(item && item.clientName || 'client').trim().toLowerCase()}`;
}

function mdDeltaData(current, previous) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (!prev) return { kind: cur ? 'up' : 'flat', text: cur ? 'нет базы сравнения' : 'нет данных' };
  const pct = Math.round(((cur - prev) / Math.abs(prev)) * 100);
  if (!pct) return { kind: 'flat', text: 'без изменений' };
  return { kind: pct > 0 ? 'up' : 'down', text: `${pct > 0 ? '+' : ''}${pct}%` };
}

function mdDeltaHTML(current, previous, invert = false) {
  const delta = mdDeltaData(current, previous);
  const kind = invert && delta.kind !== 'flat' ? (delta.kind === 'up' ? 'down' : 'up') : delta.kind;
  const arrow = kind === 'up' ? '↑' : kind === 'down' ? '↓' : '→';
  return `<span class="md-delta is-${kind}"><span aria-hidden="true">${arrow}</span>${esc(delta.text)}</span>`;
}

function mdRevenueNote() {
  return `<p class="md-note">Выручка считается по записям со статусом «записана», дата и время которых уже наступили, по сохранённой цене услуги. Отменённые записи не учитываются. Отдельного подтверждения оплаты в данных нет, поэтому это выручка по состоявшимся визитам, а не банковские поступления.</p>`;
}

function mdSparkline(values) {
  const nums = (values || []).map(value => Number(value || 0)).filter(value => Number.isFinite(value));
  if (nums.length < 2) return '';
  const width = 120;
  const height = 36;
  const pad = 3;
  const max = Math.max(...nums);
  const min = Math.min(...nums);
  const span = max - min;
  const points = nums.map((value, index) => {
    const x = pad + (index * (width - pad * 2)) / (nums.length - 1);
    const y = span ? (height - pad) - ((value - min) / span) * (height - pad * 2) : height / 2;
    return [x, y];
  });
  const line = mdSmoothPath(points);
  if (!line) return '';
  mdSparkline._seq = (mdSparkline._seq || 0) + 1;
  const gradId = `md-spark-${mdSparkline._seq}`;
  const last = points[points.length - 1];
  const area = `${line} L${last[0].toFixed(1)},${(height - pad).toFixed(1)} L${points[0][0].toFixed(1)},${(height - pad).toFixed(1)} Z`;
  return `<svg class="md-spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--chart-1)" stop-opacity=".32"/><stop offset="100%" stop-color="var(--chart-1)" stop-opacity=".03"/></linearGradient></defs><path d="${area}" fill="url(#${gradId})"/><path d="${line}" fill="none" stroke="var(--chart-1)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.6" fill="var(--chart-1)"/></svg>`;
}

function mdKpiCard(label, value, deltaHTML, sub, iconName, sparkValues) {
  return `<article class="card md-kpi reveal">
    <span class="md-kpi-label">${icon(iconName)}${esc(label)}</span>
    <span class="md-kpi-value">${esc(value)}</span>
    ${deltaHTML || ''}
    <span class="md-kpi-sub">${esc(sub || '')}</span>
    ${sparkValues ? mdSparkline(sparkValues) : ''}
  </article>`;
}

function mdPeriodControl(scope, current) {
  const index = Math.max(0, MD_PERIODS.findIndex(([id]) => id === current));
  ui.mdSegmentFrom = ui.mdSegmentFrom || {};
  const from = Number.isInteger(ui.mdSegmentFrom[scope]) ? ui.mdSegmentFrom[scope] : index;
  ui.mdSegmentFrom[scope] = index;
  return `<div class="segmented md-periods${from !== index ? ' is-moving' : ''}" role="tablist" aria-label="Период" style="--count:${MD_PERIODS.length};--index:${index};--from:${from}">
    <span class="segmented-thumb" aria-hidden="true"></span>
    ${MD_PERIODS.map(([id, label]) => `<button class="segmented-item ${id === current ? 'active' : ''}" type="button" role="tab" aria-selected="${id === current}" data-md-period="${id}" data-md-period-scope="${esc(scope)}">${esc(label)}</button>`).join('')}
  </div>`;
}

function mdSmoothPath(points) {
  if (points.length < 2) return points.length ? `M${points[0][0]},${points[0][1]}` : '';
  let path = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    path += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return path;
}

function mdAreaChart({ buckets, values, prevValues = [], formatValue = money, emptyText = 'За выбранный период данных пока нет.' }) {
  const width = 720;
  const height = 248;
  const padL = 10;
  const padR = 10;
  const padT = 20;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const all = [...values, ...prevValues];
  const total = values.reduce((sum, value) => sum + Number(value || 0), 0);
  const max = Math.max(0, ...all) || 1;
  const n = values.length || 1;
  const xAt = index => n === 1 ? padL + innerW / 2 : padL + (index * innerW) / (n - 1);
  const yAt = value => padT + innerH - (Number(value || 0) / max) * innerH;
  const points = values.map((value, index) => [xAt(index), yAt(value)]);
  const prevPoints = prevValues.map((value, index) => [xAt(index), yAt(value)]);
  const line = mdSmoothPath(points);
  const area = points.length ? `${line} L${points[points.length - 1][0].toFixed(1)},${(padT + innerH).toFixed(1)} L${points[0][0].toFixed(1)},${(padT + innerH).toFixed(1)} Z` : '';
  const prevLine = prevPoints.length > 1 ? mdSmoothPath(prevPoints) : '';
  mdAreaChart._seq = (mdAreaChart._seq || 0) + 1;
  const gradId = `md-grad-${mdAreaChart._seq}`;
  const grid = [0, .25, .5, .75, 1].map(frac => {
    const y = padT + innerH - frac * innerH;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--hairline)" stroke-width="1"/><text x="${padL + 2}" y="${(y - 5).toFixed(1)}" font-size="11" fill="var(--muted)">${esc(formatValue(max * frac))}</text>`;
  }).join('');
  const labelStep = Math.max(1, Math.ceil(n / 8));
  const labels = buckets.map((bucket, index) => spacing_hack(index, bucket)).join('');
  function spacing_hack(index, bucket) {
    return index % labelStep === 0 || index === n - 1
      ? `<text x="${xAt(index).toFixed(1)}" y="${height - 10}" font-size="11.5" fill="var(--muted)" text-anchor="middle">${esc(bucket.shortLabel || bucket.label)}</text>`
      : '';
  }
  const dots = values.map((value, index) => {
    const prev = prevValues[index];
    const tipLabel = `${buckets[index] ? buckets[index].label : ''}: ${formatValue(value)}${prev !== undefined ? ` · прошлый период ${formatValue(prev)}` : ''}`;
    return `<circle class="md-point" style="animation-delay:calc(var(--d, 0ms) + ${Math.min(index, 14) * 28}ms)" tabindex="0" role="img" aria-label="${esc(tipLabel)}" data-md-tip-label="${esc(buckets[index] ? buckets[index].label : '')}" data-md-tip-value="${esc(formatValue(value))}" data-md-tip-prev="${prev !== undefined ? esc(formatValue(prev)) : ''}" cx="${xAt(index).toFixed(1)}" cy="${yAt(value).toFixed(1)}" r="${index === n - 1 ? 5 : 4}" fill="var(--glass-fill-strong)" stroke="var(--chart-1)" stroke-width="2.5"><title>${esc(tipLabel)}</title></circle>`;
  }).join('');
  return `<div class="md-chart-wrap" data-md-chart>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="График: ${esc(emptyText)}">
      <defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--chart-1)" stop-opacity=".38"/><stop offset="100%" stop-color="var(--chart-2)" stop-opacity=".04"/></linearGradient></defs>
      ${grid}
      ${area ? `<path class="md-area-fill" d="${area}" fill="url(#${gradId})"/>` : ''}
      ${prevLine ? `<path class="md-area-prev" d="${prevLine}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 5" stroke-linecap="round" opacity=".75"/>` : ''}
      ${line ? `<path class="md-area-line" pathLength="100" d="${line}" fill="none" stroke="var(--chart-1)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
      ${labels}
      ${dots}
    </svg>
    <div class="md-chart-tip" hidden></div>
  </div>
  ${total ? '' : `<div style="margin-top:8px">${emptyState({ iconName: 'chart', title: 'Данных за период нет', text: emptyText, compact: true })}</div>`}`;
}

function mdBarChart(rows, { formatValue = value => String(value), emptyText = 'Данных пока нет.' } = {}) {
  const max = Math.max(0, ...rows.map(row => Number(row.value || 0))) || 1;
  if (!rows.length || rows.every(row => !Number(row.value || 0))) {
    return emptyState({ iconName: 'chart', title: 'Данных пока нет', text: emptyText, compact: true });
  }
  return `<div class="md-bars" role="img" aria-label="${esc(rows.map(row => `${row.label}: ${formatValue(Number(row.value || 0))}`).join('; '))}">
    ${rows.map((row, index) => {
      const value = Number(row.value || 0);
      return `<div class="md-bar-col${value ? '' : ' is-zero'}${row.today ? ' is-today' : ''}" title="${esc(`${row.label}: ${formatValue(value)}${row.sub ? ` · ${row.sub}` : ''}`)}">
        <span class="md-bar-value">${value ? esc(formatValue(value)) : ''}</span>
        <span class="md-bar-track"><span class="md-bar-fill" style="--h:${(value / max).toFixed(3)};animation-delay:calc(var(--d, 0ms) + ${Math.min(index, 16) * 35}ms)"></span></span>
        <span class="md-bar-label">${esc(row.label)}</span>
      </div>`;
    }).join('')}
  </div>`;
}

function mdDonut(parts, centerValue, centerLabel) {
  const clean = parts.filter(part => Number(part.value || 0) > 0);
  const total = clean.reduce((sum, part) => sum + Number(part.value), 0);
  if (!total) return emptyState({ iconName: 'pie', title: 'Данных пока нет', text: 'После первых записей здесь появится структура.', compact: true });
  const radius = 62;
  const circumference = 2 * Math.PI * radius;
  let offset = circumference * 0.25;
  const colors = ['var(--chart-1)', 'var(--chart-2)', 'var(--gold)', 'var(--success)', 'var(--danger)', 'var(--muted)'];
  const segments = clean.map((part, index) => {
    const length = (Number(part.value) / total) * circumference;
    const segment = `<circle class="md-donut-seg" style="animation-delay:${index * 90}ms" cx="80" cy="80" r="${radius}" fill="none" stroke="${part.color || colors[index % colors.length]}" stroke-width="17" stroke-dasharray="${Math.max(0, length - 2).toFixed(1)} ${Math.max(0, circumference - length + 2).toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"/>`;
    offset -= length;
    return segment;
  }).join('');
  const legend = clean.map((part, index) => `<li><span class="swatch" aria-hidden="true" style="background:${part.color || colors[index % colors.length]}"></span>${esc(part.label)}<b>${esc(part.display || String(part.value))}</b></li>`).join('');
  return `<div class="md-donut-layout">
    <svg class="md-donut" viewBox="0 0 160 160" role="img" aria-label="${esc(clean.map(part => `${part.label}: ${part.display || part.value}`).join('; '))}">
      <circle cx="80" cy="80" r="${radius}" fill="none" stroke="var(--hairline)" stroke-width="17"/>
      ${segments}
      <text class="md-donut-center" x="80" y="79" text-anchor="middle">${esc(centerValue)}</text>
      <text class="md-donut-center-sub" x="80" y="98" text-anchor="middle">${esc(centerLabel)}</text>
    </svg>
    <ul class="split-legend">${legend}</ul>
  </div>`;
}

function mdPieChart(parts, formatValue = value => String(value)) {
  const clean = (parts || []).filter(part => Number(part.value || 0) > 0);
  const total = clean.reduce((sum, part) => sum + Number(part.value), 0);
  if (!total) return emptyState({ iconName: 'pie', title: 'Данных пока нет', text: 'После первых состоявшихся записей здесь появится круговая структура выручки по услугам.', compact: true });
  const colors = ['var(--chart-1)', 'var(--chart-2)', 'var(--gold)', 'var(--success)', 'var(--danger)', 'var(--muted)'];
  const cx = 80;
  const cy = 80;
  const radius = 68;
  const polar = angleDeg => {
    const rad = (angleDeg * Math.PI) / 180;
    return [cx + radius * Math.cos(rad), cy + radius * Math.sin(rad)];
  };
  let angle = -90;
  const slices = clean.map((part, index) => {
    const value = Number(part.value);
    const share = value / total;
    const color = part.color || colors[index % colors.length];
    const sharePct = share * 100;
    const label = `${part.label}: ${part.display || formatValue(value)} (${Number.isInteger(Math.round(sharePct * 10) / 10) ? Math.round(sharePct) : sharePct.toFixed(1)}%)`;
    if (clean.length === 1) return `<circle style="animation-delay:${index * 80}ms" cx="${cx}" cy="${cy}" r="${radius}" fill="${color}"><title>${esc(label)}</title></circle>`;
    const startAngle = angle;
    angle += share * 360;
    const [x1, y1] = polar(startAngle);
    const [x2, y2] = polar(angle);
    const largeArc = share > 0.5 ? 1 : 0;
    return `<path style="animation-delay:${index * 80}ms" d="M${cx},${cy} L${x1.toFixed(1)},${y1.toFixed(1)} A${radius},${radius} 0 ${largeArc} 1 ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="${color}" stroke="var(--glass-fill-strong)" stroke-width="2" stroke-linejoin="round"><title>${esc(label)}</title></path>`;
  }).join('');
  const legend = clean.map((part, index) => {
    const value = Number(part.value);
    const pctValue = (value / total) * 100;
    const pct = Number.isInteger(Math.round(pctValue * 10) / 10) ? String(Math.round(pctValue)) : pctValue.toFixed(1);
    return `<li><span class="swatch" aria-hidden="true" style="background:${part.color || colors[index % colors.length]}"></span>${esc(part.label)}<b>${esc(part.display || formatValue(value))} · ${pct}%</b></li>`;
  }).join('');
  return `<div class="md-donut-layout md-pie-layout"><svg class="md-pie" viewBox="0 0 160 160" role="img" aria-label="${esc(clean.map(part => `${part.label}: ${part.display || formatValue(Number(part.value))}`).join('; '))}">${slices}</svg><ul class="split-legend">${legend}</ul></div>`;
}

function mdChartValues(items, range, valueFn) {
  const buckets = mdBuckets(range.start, range.end, range.granularity);
  const prevBuckets = mdBuckets(range.prevStart, range.prevEnd, range.granularity);
  const values = buckets.map(() => 0);
  const prevValues = buckets.map(() => 0);
  (items || []).forEach(item => {
    const currentIndex = mdBucketIndex(item, buckets, range.granularity, range.start);
    if (currentIndex >= 0) { values[currentIndex] += valueFn(item); return; }
    const prevIndex = mdBucketIndex(item, prevBuckets, range.granularity, range.prevStart);
    if (prevIndex >= 0 && prevIndex < prevValues.length) prevValues[prevIndex] += valueFn(item);
  });
  return { buckets, values, prevValues };
}

function mdBindChartTips() {
  document.querySelectorAll('[data-md-chart]').forEach(wrap => {
    const tip = wrap.querySelector('.md-chart-tip');
    if (!tip) return;
    const show = point => {
      const label = point.getAttribute('data-md-tip-label') || '';
      const value = point.getAttribute('data-md-tip-value') || '';
      const prev = point.getAttribute('data-md-tip-prev') || '';
      tip.innerHTML = `<b>${esc(label)}</b>${esc(value)}${prev ? `<br><span style="color:var(--muted)">прошлый период: ${esc(prev)}</span>` : ''}`;
      const wrapRect = wrap.getBoundingClientRect();
      const rect = point.getBoundingClientRect();
      const x = Math.min(Math.max(rect.left + rect.width / 2 - wrapRect.left, 70), Math.max(70, wrapRect.width - 70));
      tip.style.left = `${x}px`;
      tip.style.top = `${rect.top - wrapRect.top}px`;
      tip.hidden = false;
    };
    const hide = () => { tip.hidden = true; };
    wrap.querySelectorAll('.md-point').forEach(point => {
      point.addEventListener('pointerenter', () => show(point));
      point.addEventListener('focus', () => show(point));
      point.addEventListener('pointerleave', hide);
      point.addEventListener('blur', hide);
    });
  });
}

/* ---------- Master Dashboard 2.0 data loaders (existing collections only) ---------- */

async function loadMasterAnalyticsData(force = false) {
  if (!db || !isMasterSignedIn()) throw new Error('Нет доступа к кабинету мастера.');
  const now = Date.now();
  const cachedFor = 5 * 60 * 1000;
  if (!force && state.masterAnalyticsLoadedAt && now - state.masterAnalyticsLoadedAt < cachedFor && state.masterAllAppointments.length) return;
  const start = mdAddDays(today(), -730);
  const end = mdAddDays(today(), 180);
  const snapshot = await getDocs(query(
    collection(db, 'appointments'),
    where('date', '>=', start),
    where('date', '<=', end),
    limit(2000)
  ));
  state.masterAllAppointments = snapshot.docs
    .map(document => ({ id: document.id, ...document.data() }))
    .sort((a, b) => `${a.date || ''} ${a.time || ''}`.localeCompare(`${b.date || ''} ${b.time || ''}`));
  state.masterAnalyticsTruncated = snapshot.docs.length >= 2000;
  state.masterAnalyticsLoadedAt = Date.now();
  state.mdLastSyncAt = Date.now();
  try { await loadMasterReviews(false); } catch { /* отзывы не должны ломать аналитику */ }
  mdSyncNotifications();
  // Keep the legacy future-list used by older markup in sync with the same real data.
  state.masterAppointments = state.masterAllAppointments
    .filter(item => item.date >= today() && (item.status === 'booked' || item.status === 'cancelled'))
    .slice(0, 500);
  if (!state.masterServices.length) {
    try { await loadMasterServices(); } catch { /* services have their own section loader */ }
  }
}

async function loadMasterUsers(force = false) {
  if (!db || !isMasterSignedIn()) return;
  if (state.masterUsersLoaded && !force) return;
  try {
    const snapshot = await getDocs(collection(db, 'users'));
    state.masterUsers = snapshot.docs
      .map(document => ({ id: document.id, ...document.data() }))
      .filter(user => !user.role || user.role === 'client');
    state.masterUsersLoaded = true;
    state.masterUsersError = '';
  } catch (error) {
    state.masterUsers = [];
    state.masterUsersLoaded = true;
    state.masterUsersError = error.message || 'Не удалось загрузить профили пользователей.';
    mdPushNotification('sync', 'Профили пользователей не загрузились', 'Клиентская база временно работает только по данным записей: ' + (error.message || 'ошибка сети') + '.', { section: 'clients' });
  }
}

async function mdFetchSlotsRange(start, end, limitValue = 1000) {
  if (!db || !isMasterSignedIn()) return [];
  const snapshot = await getDocs(query(
    collection(db, 'bookingSlots'),
    where('date', '>=', start),
    where('date', '<=', end),
    limit(Math.max(1, Number(limitValue) || 1000))
  ));
  return snapshot.docs.map(document => ({ id: document.id, ...document.data() }));
}

async function loadMasterSlotsRange(start, end) {
  const key = `${start}|${end}`;
  if (state.masterSlotsRange && state.masterSlotsRange.key === key && state.masterSlotsRange.items.length) return state.masterSlotsRange.items;
  const items = await mdFetchSlotsRange(start, end);
  state.masterSlotsRange = { key, items };
  return items;
}

function mdWeekStart(value) {
  const date = parseIsoDate(value) || parseIsoDate(today());
  const offset = mdDowOffset(date);
  date.setDate(date.getDate() - offset);
  return isoDate(date);
}

function mdMonthGridRange(monthValue) {
  const match = /^(\d{4})-(\d{2})$/.exec(monthValue || '');
  const base = match ? new Date(Number(match[1]), Number(match[2]) - 1, 1) : new Date(parseIsoDate(today()));
  const first = new Date(base.getFullYear(), base.getMonth(), 1);
  const offset = mdDowOffset(first);
  const start = new Date(first);
  start.setDate(first.getDate() - offset);
  const end = new Date(start);
  end.setDate(start.getDate() + 41);
  return { start: isoDate(start), end: isoDate(end), firstOfMonth: isoDate(first) };
}

async function mdEnsureCalSlots() {
  state.calDate = state.calDate || today();
  state.calMonth = state.calMonth || String(state.calDate).slice(0, 7);
  let range = null;
  if (state.calMode === 'day') range = { start: state.calDate, end: state.calDate };
  else if (state.calMode === 'week') range = { start: mdWeekStart(state.calDate), end: mdAddDays(mdWeekStart(state.calDate), 6) };
  else if (state.calMode === 'month') range = mdMonthGridRange(state.calMonth);
  if (range) await loadMasterSlotsRange(range.start, range.end);
}

async function mdRefreshCalendar() {
  state.masterLoading = true;
  state.masterError = '';
  render();
  try {
    await mdEnsureCalSlots();
  } catch (error) {
    state.masterError = error.message || 'Не удалось загрузить календарь.';
  } finally {
    state.masterLoading = false;
    render();
  }
}

async function loadMasterAvailableSlots(date) {
  if (!db || !isMasterSignedIn()) throw new Error('Нет доступа к расписанию мастера.');
  const snapshot = await getDocs(query(
    collection(db, 'bookingSlots'),
    where('date', '==', date),
    where('status', '==', 'available')
  ));
  return snapshot.docs
    .map(document => document.get('time'))
    .filter(time => typeof time === 'string' && isFutureSlot(date, time))
    .filter((time, index, values) => values.indexOf(time) === index)
    .sort();
}

async function moveMasterAppointmentDirect(appointmentId, targetDate, targetTime) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может переносить записи.');
  const time = normalizeSlotTime(targetTime);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate || '') || !time) throw new Error('Выберите корректные дату и время.');
  if (!isFutureSlot(targetDate, time)) throw new Error('Нельзя перенести запись на прошедшее время.');
  const appointmentRef = doc(db, 'appointments', appointmentId);
  await runTransaction(db, async transaction => {
    const appointmentSnapshot = await transaction.get(appointmentRef);
    if (!appointmentSnapshot.exists()) throw new Error('Запись не найдена.');
    const appointment = appointmentSnapshot.data();
    if (appointment.status !== 'booked') throw new Error('Перенести можно только активную запись.');
    const oldDate = String(appointment.date || '');
    const oldTime = normalizeSlotTime(appointment.time || '');
    if (!oldTime) throw new Error('У записи некорректно указано текущее время.');
    if (!isFutureSlot(oldDate, oldTime)) throw new Error('Прошедшую запись перенести нельзя.');
    const oldSlotId = String(appointment.slotId || slotDocumentId(oldDate, oldTime));
    const newSlotId = slotDocumentId(targetDate, time);
    if (oldSlotId === newSlotId) throw new Error('Эта запись уже стоит на выбранном времени.');
    const oldSlotRef = doc(db, 'bookingSlots', oldSlotId);
    const newSlotRef = doc(db, 'bookingSlots', newSlotId);
    const oldSlot = await transaction.get(oldSlotRef);
    const newSlot = await transaction.get(newSlotRef);
    if (!oldSlot.exists() || oldSlot.get('status') !== 'booked' || oldSlot.get('appointmentId') !== appointmentId) {
      throw new Error('Не удалось проверить текущее окно записи. Изменения не внесены.');
    }
    if (!newSlot.exists() || newSlot.get('status') !== 'available' || newSlot.get('date') !== targetDate || normalizeSlotTime(newSlot.get('time')) !== time) {
      throw new Error('Это время уже занято или больше недоступно. Выберите другое.');
    }
    const now = serverTimestamp();
    transaction.update(oldSlotRef, { status: 'available', bookedBy: deleteField(), appointmentId: deleteField(), bookedAt: deleteField(), updatedAt: now });
    transaction.update(newSlotRef, { status: 'booked', bookedBy: appointment.uid || null, appointmentId, bookedAt: now, updatedAt: now });
    transaction.update(appointmentRef, { date: targetDate, time, slotId: newSlotId, movedAt: now });
  });
}

async function mdLoadMoveSlots(date) {
  state.masterMoveDate = date || today();
  state.masterMoveTime = '';
  state.masterMoveLoading = true;
  state.masterMoveError = '';
  render();
  try {
    state.masterMoveSlots = await loadMasterAvailableSlots(state.masterMoveDate);
  } catch (error) {
    state.masterMoveSlots = [];
    state.masterMoveError = error.message || 'Не удалось загрузить свободное время.';
  } finally {
    state.masterMoveLoading = false;
    render();
  }
}

function mdInvalidateAnalytics() {
  state.masterAnalyticsLoadedAt = 0;
}

/* ---------- aggregations over real appointments ---------- */

function mdServiceStats(items) {
  const byKey = new Map();
  (items || []).forEach(item => {
    const key = item.serviceId || `name:${item.serviceName || 'Услуга'}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        serviceId: item.serviceId || '',
        name: item.serviceName || 'Услуга',
        count: 0,
        revenue: 0,
        prices: []
      });
    }
    const stat = byKey.get(key);
    stat.count += 1;
    stat.revenue += Number(item.price || 0);
    if (item.price) stat.prices.push(Number(item.price));
    if (item.serviceName) stat.name = item.serviceName;
  });
  return [...byKey.values()]
    .map(stat => ({ ...stat, avgPrice: stat.count ? stat.revenue / stat.count : 0 }))
    .sort((a, b) => b.revenue - a.revenue || b.count - a.count);
}

function mdCatalogPrice(serviceId, serviceName) {
  const services = state.masterServices || [];
  const found = services.find(service => service.id === serviceId)
    || services.find(service => String(service.name || '').toLowerCase() === String(serviceName || '').toLowerCase());
  return found ? Number(found.price || 0) : 0;
}

function mdClientsAggregate() {
  // Корень старой проблемы «10 из ~30»: раньше карта собиралась ТОЛЬКО из записей,
  // а профили пользователей лишь дополняли её по uid. Пользователи без записей
  // в загруженном окне аналитики вообще не попадали в клиентскую базу.
  // Теперь основа — все профили пользователей, записи поверх них.
  const byKey = new Map();
  const usersByPhone = new Map();
  const excludedUids = new Set([MASTER_UID]);
  const normalizePhone = value => String(value || '').replace(/[^\d]/g, '');
  const blankClient = key => ({
    key,
    uid: '',
    name: 'Клиент',
    phone: '',
    email: '',
    visits: 0,
    completed: 0,
    cancelled: 0,
    upcoming: 0,
    revenueCompleted: 0,
    totalBookedAmount: 0,
    firstDate: '',
    registeredAt: 0,
    lastCompletedDate: '',
    nextDate: '',
    services: new Map(),
    appointments: []
  });
  (state.masterUsers || []).forEach(user => {
    const uid = user.uid || user.id || '';
    if (!uid) return;
    if (user.role && user.role !== 'client') { excludedUids.add(uid); return; }
    if (uid === MASTER_UID) return;
    const client = blankClient(`uid:${uid}`);
    client.uid = uid;
    client.name = user.name || 'Клиент';
    client.phone = user.phone || '';
    client.email = user.email || '';
    client.registeredAt = mdTsTime(user.createdAt);
    client.birthDate = user.birthDate || '';
    client.about = user.about || '';
    client.vkId = Number(user.vkId || 0);
    client.vkName = user.vkName || '';
    client.vkMessagesAllowed = user.vkMessagesAllowed === true;
    client.vkNotificationsEnabled = user.vkNotificationsEnabled !== false;
    byKey.set(client.key, client);
    const digits = normalizePhone(client.phone);
    if (digits && !usersByPhone.has(digits)) usersByPhone.set(digits, client);
  });
  const sorted = [...(state.masterAllAppointments || [])].sort((a, b) => `${a.date || ''} ${a.time || ''}`.localeCompare(`${b.date || ''} ${b.time || ''}`));
  sorted.forEach(item => {
    if (item.uid && excludedUids.has(item.uid)) return;
    let client = null;
    if (item.uid) client = byKey.get(`uid:${item.uid}`) || null;
    if (!client && item.clientPhone) client = usersByPhone.get(normalizePhone(item.clientPhone)) || null;
    if (!client) {
      const key = mdClientKey(item);
      client = byKey.get(key);
      if (!client) {
        client = blankClient(key);
        client.uid = item.uid || '';
        byKey.set(key, client);
      }
    }
    client.appointments.push(item);
    if (item.clientName) client.name = item.clientName;
    if (item.clientPhone) client.phone = item.clientPhone;
    if (mdIsBooked(item)) {
      client.visits += 1;
      client.totalBookedAmount += Number(item.price || 0);
      if (!client.firstDate || item.date < client.firstDate) client.firstDate = item.date;
      const serviceName = item.serviceName || 'Услуга';
      client.services.set(serviceName, (client.services.get(serviceName) || 0) + 1);
    }
    if (mdIsCompleted(item)) {
      client.completed += 1;
      client.revenueCompleted += Number(item.price || 0);
      if (!client.lastCompletedDate || item.date > client.lastCompletedDate) client.lastCompletedDate = item.date;
    }
    if (mdIsFutureBooked(item)) {
      client.upcoming += 1;
      if (!client.nextDate || item.date < client.nextDate) client.nextDate = item.date;
    }
    if (mdIsCancelled(item)) client.cancelled += 1;
  });
  byKey.forEach(client => {
    client.favoriteServices = [...client.services.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, count]) => ({ name, count }));
    client.avgCheck = client.completed ? client.revenueCompleted / client.completed : 0;
  });
  return [...byKey.values()];
}

function mdNewClientsInRange(clients, start, end) {
  return clients.filter(client => client.firstDate && client.firstDate >= start && client.firstDate <= end).length;
}

/* ---------- Notification Center (внутренние события кабинета, без push) ---------- */
const MD_NOTIF_KEY = 'an-md-notifications-v1';
const MD_NOTIF_TYPES = {
  booking: { label: 'Новая запись', iconName: 'calendarPlus' },
  cancel: { label: 'Отмена записи', iconName: 'ban' },
  change: { label: 'Изменение записи', iconName: 'repeat' },
  registration: { label: 'Новая регистрация', iconName: 'users' },
  review: { label: 'Отзыв', iconName: 'star' },
  schedule: { label: 'Расписание', iconName: 'clock' },
  system: { label: 'Система', iconName: 'info' },
  sync: { label: 'Синхронизация', iconName: 'alert' }
};
let mdNotifStoreCache = null;

function mdNotifLoad() {
  if (mdNotifStoreCache) return mdNotifStoreCache;
  let data = null;
  try { data = JSON.parse(mdLocalGet(MD_NOTIF_KEY) || 'null'); } catch { data = null; }
  if (!data || !Array.isArray(data.items) || !Array.isArray(data.seen)) data = { items: [], seen: [], seeded: false };
  mdNotifStoreCache = data;
  return data;
}

function mdNotifSave() {
  if (!mdNotifStoreCache) return;
  try {
    mdLocalSet(MD_NOTIF_KEY, JSON.stringify({
      items: mdNotifStoreCache.items.slice(0, 200),
      seen: mdNotifStoreCache.seen.slice(-3000),
      seeded: Boolean(mdNotifStoreCache.seeded)
    }));
  } catch { /* localStorage может быть недоступна */ }
}

function mdNotifUnread() {
  return mdNotifLoad().items.filter(item => !item.read).length;
}

function mdPushNotification(type, title, text, extra = {}) {
  const store = mdNotifLoad();
  const key = extra.key || `push:${type}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  if (store.seen.includes(key) || store.items.some(item => item.key === key)) return null;
  const item = {
    key,
    type,
    title,
    text,
    ts: Number(extra.ts || Date.now()),
    read: false,
    section: extra.section || '',
    clientKey: extra.clientKey || '',
    apptId: extra.apptId || '',
    date: extra.date || ''
  };
  store.items.unshift(item);
  store.items.sort((a, b) => b.ts - a.ts);
  store.items = store.items.slice(0, 200);
  store.seen.push(key);
  mdNotifSave();
  ui.mdNotifPulse = true;
  return item;
}

function mdSyncNotifications() {
  try {
    const store = mdNotifLoad();
    const cats = mdSettings().notifCats;
    const seen = new Set(store.seen);
    const now = Date.now();
    const window45 = now - 45 * 86400000;
    const window7 = now - 7 * 86400000;
    const fresh = [];
    (state.masterAllAppointments || []).forEach(item => {
      if (item.uid && item.uid === MASTER_UID) return;
      const clientKey = mdClientKey(item);
      const service = item.serviceName || 'Услуга';
      const when = `${formatDateLong(item.date) || item.date || ''} в ${item.time || ''}`;
      const created = mdTsTime(item.createdAt);
      if (created >= window45) {
        fresh.push({ key: `bk:${item.id}:${created}`, type: 'booking', ts: created, title: 'Новая запись', text: `${service} · ${when} — ${item.clientName || 'клиент'}`, section: 'calendar', clientKey, apptId: item.id, date: item.date || '' });
      }
      const cancelled = mdTsTime(item.cancelledAt);
      if (mdIsCancelled(item) && cancelled >= window45) {
        fresh.push({ key: `cx:${item.id}:${cancelled}`, type: 'cancel', ts: cancelled, title: 'Запись отменена', text: `${service} · ${when} — ${item.clientName || 'клиент'}`, section: 'calendar', clientKey, apptId: item.id, date: item.date || '' });
      }
      const moved = mdTsTime(item.movedAt);
      if (moved >= window45) {
        fresh.push({ key: `mv:${item.id}:${moved}`, type: 'change', ts: moved, title: 'Запись перенесена', text: `${item.clientName || 'Клиент'}: теперь ${when} (${service})`, section: 'calendar', clientKey, apptId: item.id, date: item.date || '' });
      }
    });
    (state.masterUsers || []).forEach(user => {
      const uid = user.uid || user.id || '';
      if (!uid || uid === MASTER_UID) return;
      const ts = mdTsTime(user.createdAt);
      if (ts >= window45) {
        fresh.push({ key: `rg:${uid}:${ts}`, type: 'registration', ts, title: 'Новая регистрация', text: `${user.name || user.email || 'Клиент'}${user.email ? ` · ${user.email}` : ''}`, section: 'clients', clientKey: `uid:${uid}`, apptId: '', date: '' });
      }
    });
    (state.masterReviews || []).forEach(review => {
      const ts = rvTs(review);
      if (!ts || ts < window45) return;
      const reviewId = review.id || review.reviewId || review.appointmentId || '';
      if (!reviewId) return;
      const firstName = String(review.clientName || 'Клиент').trim().split(/\s+/)[0] || 'Клиент';
      fresh.push({
        key: `rv:${reviewId}`, type: 'review', ts,
        title: `Новый отзыв от ${firstName}`,
        text: `Оценка: ${Number(review.rating || 0)} из 5${review.serviceName ? ` · ${review.serviceName}` : ''}${review.comment ? ` · ${String(review.comment).slice(0, 80)}` : ''}`,
        section: 'reviews', clientKey: '', apptId: review.appointmentId || '', date: '', reviewId
      });
    });
    const slotMap = new Map();
    [...(state.masterSlotsOverviewItems || []), ...((state.masterSlotsRange && state.masterSlotsRange.items) || []), ...(state.masterSlots || [])].forEach(slot => {
      if (!slot) return;
      const key = slot.slotId || `${slot.date || ''}_${slot.time || ''}`;
      if (key && !slotMap.has(key)) slotMap.set(key, slot);
    });
    const byDate = new Map();
    slotMap.forEach(slot => {
      const ts = mdTsTime(slot.createdAt);
      if (ts < window7 || !slot.date || slot.date < today()) return;
      if (!byDate.has(slot.date)) byDate.set(slot.date, { ts: 0, available: 0 });
      const group = byDate.get(slot.date);
      group.ts = Math.max(group.ts, ts);
      if (slot.status === 'available') group.available += 1;
    });
    byDate.forEach((group, date) => {
      fresh.push({ key: `sc:${date}`, type: 'schedule', ts: group.ts, title: 'Изменилось расписание', text: `На ${formatDateLong(date)} открыто свободное время: ${group.available} ${plural(group.available, ['окно', 'окна', 'окон'])}`, section: 'schedule', clientKey: '', apptId: '', date });
    });
    let added = 0;
    fresh.forEach(candidate => {
      const isNew = !seen.has(candidate.key);
      seen.add(candidate.key);
      if (isNew && cats[candidate.type] !== false) {
        store.items.unshift({ ...candidate, read: false });
        added += 1;
      }
    });
    if (!store.seeded) {
      store.seeded = true;
      store.items.unshift({
        key: 'sys:welcome',
        type: 'system',
        ts: now,
        title: 'Центр уведомлений включён',
        text: 'Здесь появятся новые записи, отмены, переносы, регистрации и изменения расписания. Это внутренние уведомления кабинета, а не push.',
        read: false,
        section: '',
        clientKey: '',
        apptId: '',
        date: ''
      });
      added += 1;
    }
    store.items.sort((a, b) => b.ts - a.ts);
    store.items = store.items.slice(0, 200);
    store.seen = [...seen];
    mdNotifSave();
    if (added > 0) ui.mdNotifPulse = true;
  } catch { /* синхронизация центра уведомлений не должна ломать кабинет */ }
}

function mdOpenNotification(key) {
  const store = mdNotifLoad();
  const item = store.items.find(entry => entry.key === key);
  if (!item) return;
  if (!item.read) {
    item.read = true;
    mdNotifSave();
  }
  state.mdNotifOpen = false;
  ui.mdNotifPulse = false;
  let section = item.section || '';
  if (item.type === 'review') {
    state.reviewFocusId = item.reviewId || String(item.key || '').replace(/^rv:/, '');
    section = 'reviews';
  }
  if (item.date && ['booking', 'cancel', 'change'].includes(item.type)) {
    state.calDate = item.date;
    state.calMonth = String(item.date).slice(0, 7);
    state.calMode = 'day';
    section = 'calendar';
  }
  if (item.type === 'schedule' && item.date) {
    state.masterScheduleDate = item.date;
    state.masterScheduleDates = [item.date];
    state.mdBulkMonth = String(item.date).slice(0, 7);
  } else if (item.clientKey && section !== 'calendar') {
    section = 'clients';
    ui.pendingClientKey = item.clientKey;
  }
  if (section) loadMasterSection(section);
  else render();
}
function mdNotificationsList() {
  const notes = [];
  const all = state.masterAllAppointments || [];
  const todayItems = all.filter(item => item.date === today() && mdIsBooked(item)).sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  if (todayItems.length) {
    notes.push({
      iconName: 'calendarCheck',
      title: `Сегодня: ${todayItems.length} ${plural(todayItems.length, ['запись', 'записи', 'записей'])}`,
      text: `Следующая — ${esc(todayItems[0].serviceName || 'запись')} в ${esc(todayItems[0].time || '')}, клиент ${esc(todayItems[0].clientName || '')}.`,
      section: 'calendar'
    });
  }
  const cancelledRecent = all.filter(item => mdIsCancelled(item) && mdTsTime(item.cancelledAt) && Date.now() - mdTsTime(item.cancelledAt) < 7 * 86400000);
  if (cancelledRecent.length) {
    notes.push({
      iconName: 'ban',
      title: `За 7 дней отменено: ${cancelledRecent.length}`,
      text: 'Отменённые записи не попадают в выручку и отображаются в календаре серым статусом.',
      section: 'analytics'
    });
  }
  const clients = mdClientsAggregate();
  const newWeek = mdNewClientsInRange(clients, mdAddDays(today(), -6), today());
  if (newWeek) {
    notes.push({
      iconName: 'users',
      title: `Новые клиенты за 7 дней: ${newWeek}`,
      text: 'Новые клиенты определяются по дате первой записи в данных студии.',
      section: 'clients'
    });
  }
  const overview = state.masterSlotsOverviewItems || [];
  if (overview.length) {
    const weekStart = today();
    const weekEnd = mdAddDays(today(), 6);
    const days = upcomingDates(7).filter(date => date >= weekStart && date <= weekEnd);
    const closedDays = days.filter(date => !overview.some(slot => slot.date === date && slot.status === 'available'));
    if (closedDays.length) {
      notes.push({
        iconName: 'clock',
        title: `Ближайшие 7 дней без свободного времени: ${closedDays.length}`,
        text: 'Открой расписание и добавь окна — клиенты увидят их в онлайн-записи сразу.',
        section: 'schedule'
      });
    }
  }
  return notes;
}

function mdNotificationsPanelHTML() {
  const store = mdNotifLoad();
  const unread = store.items.filter(item => !item.read).length;
  const filter = ui.mdNotifFilter || 'all';
  const typeOrder = ['booking', 'cancel', 'change', 'registration', 'review', 'schedule', 'system', 'sync'];
  const typeCounts = {};
  store.items.forEach(item => { typeCounts[item.type] = (typeCounts[item.type] || 0) + 1; });
  const insights = state.mdNotifEnabled ? mdNotificationsList().slice(0, 3) : [];
  const visible = store.items.filter(item => filter === 'all' || item.type === filter);
  const formatTs = ts => {
    const date = new Date(Number(ts || 0));
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const chip = (value, label) => `<button class="chip-btn md-notif-filter ${filter === value ? 'is-selected' : ''}" type="button" data-md-notif-filter="${value}" aria-pressed="${filter === value}">${label}</button>`;
  const filters = [
    chip('all', `Все · ${store.items.length}`),
    ...typeOrder.filter(type => typeCounts[type]).map(type => chip(type, `${MD_NOTIF_TYPES[type].label} · ${typeCounts[type]}`))
  ].join('');
  const insightsHTML = insights.length ? `<div class="md-notif-insights">
      <p class="md-notif-subtitle">Сводка сейчас</p>
      ${insights.map(note => `<button class="md-notif-item" type="button" data-master-section="${esc(note.section)}">
        <span class="stat-icon" aria-hidden="true">${icon(note.iconName)}</span>
        <span><b>${note.title}</b><small>${note.text}</small></span>
      </button>`).join('')}
    </div>` : '';
  const listHTML = visible.length ? `<div class="md-notif-list">${visible.map(item => {
    const meta = MD_NOTIF_TYPES[item.type] || MD_NOTIF_TYPES.system;
    return `<div class="md-notif-row${item.read ? '' : ' is-unread'}">
      <button class="md-notif-main" type="button" data-md-notif-open="${esc(item.key)}" aria-label="${esc(item.title)}">
        <span class="stat-icon${item.read ? '' : ' is-hot'}" aria-hidden="true">${icon(meta.iconName)}</span>
        <span class="md-notif-text"><b>${esc(item.title)}</b><small>${esc(item.text)}</small><small class="md-notif-meta">${esc(meta.label)} · ${esc(formatTs(item.ts))}</small></span>
        ${item.read ? '' : '<span class="md-notif-dot" aria-hidden="true"></span>'}
      </button>
      <button class="icon-btn md-notif-del" type="button" data-md-notif-delete="${esc(item.key)}" aria-label="Удалить уведомление">${icon('trash')}</button>
    </div>`;
  }).join('')}</div>` : '';
  const emptyHTML = visible.length ? '' : emptyState({
    iconName: 'bell',
    title: 'Пока нет уведомлений',
    text: filter === 'all'
      ? 'Здесь появятся новые записи, отмены, переносы, регистрации клиентов и изменения расписания. Это внутренний центр кабинета — не push-уведомления.'
      : 'В этой категории пока пусто. Новые события появятся здесь автоматически.',
    compact: true
  });
  return `<section class="card md-notif-panel reveal" aria-label="Центр уведомлений">
    <div class="md-card-head">
      <div><h3>Уведомления</h3><small>${unread ? `Непрочитанных: ${unread}` : 'Всё прочитано'} · хранятся на этом устройстве</small></div>
      <div class="md-notif-head-actions">
        <button class="chip-btn" type="button" data-md-notif-readall ${unread ? '' : 'disabled'}>${icon('check')}<span>Прочитать все</span></button>
        <button class="icon-btn" type="button" data-master-section="settings" aria-label="Настройки уведомлений">${icon('settings')}</button>
        <button class="icon-btn" type="button" data-md-notif-close aria-label="Закрыть уведомления">${icon('x')}</button>
      </div>
    </div>
    ${insightsHTML}
    <div class="md-notif-filters" role="group" aria-label="Фильтр уведомлений по типу">${filters}</div>
    ${listHTML}${emptyHTML}
    ${store.items.length ? `<div class="md-notif-footer"><button class="chip-btn danger" type="button" data-md-notif-clear>${icon('trash')}<span>Очистить историю</span></button></div>` : ''}
  </section>`;
}

/* ---------- SMS клиенту (sms: URI, без автоматической отправки) ---------- */
function smsCleanPhone(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  return raw.startsWith('+') ? `+${digits}` : digits;
}

function smsBuildUri(phone, text) {
  const clean = smsCleanPhone(phone);
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const separator = isIOS ? '?&' : '?';
  return `sms:${clean}${separator}body=${encodeURIComponent(String(text || ''))}`;
}

function smsBuildText(kind, context = {}) {
  const appointment = context.appointment || null;
  if (!appointment && kind !== 'thanks') kind = 'thanks';
  const firstName = String(context.name || appointment?.clientName || '').trim().split(/\s+/).filter(Boolean)[0] || '';
  const greeting = firstName ? `Здравствуйте, ${firstName}!` : 'Здравствуйте!';
  const dateText = appointment?.date ? formatDateLong(appointment.date) : '';
  const timeText = appointment?.time ? String(appointment.time) : '';
  const when = [dateText, timeText ? `в ${timeText}` : ''].filter(Boolean).join(' ').trim();
  const serviceText = appointment?.serviceName ? ` на услугу «${appointment.serviceName}»` : '';
  if (kind === 'reminder') {
    return `${greeting} Напоминаем о Вашей записи в AngelNails${when ? ` ${when}` : ''}${serviceText}. Будем Вас ждать!`;
  }
  if (kind === 'confirm') {
    return `${greeting} Ваша запись в AngelNails подтверждена. Ждём Вас${when ? ` ${when}` : ''}${serviceText}!`;
  }
  if (kind === 'change') {
    return `${greeting} Информируем Вас об изменении времени записи в AngelNails. Новое время: ${when || 'уточняется'}.`;
  }
  return `${greeting} Спасибо, что выбрали AngelNails! Будем рады видеть Вас снова!`;
}

function mdSmsButtonHTML(appointmentId) {
  return `<button class="chip-btn" type="button" data-sms-open="${esc(appointmentId)}" aria-label="Написать SMS клиенту">${icon('message')}<span>Написать SMS</span></button>`;
}

function mdOpenSmsForAppointment(appointmentId) {
  const item = (state.masterAllAppointments || []).find(entry => entry.id === appointmentId);
  if (!item) return toast('Запись не найдена. Обнови раздел.', 'error');
  openSmsComposer({ name: item.clientName || '', phone: item.clientPhone || '', appointment: item });
}

function mdOpenSmsForClient(clientKey) {
  const client = mdClientsAggregate().find(entry => entry.key === clientKey);
  if (!client) return toast('Клиент не найден. Обнови список.', 'error');
  const items = [...(client.appointments || [])].sort((a, b) => `${a.date || ''} ${a.time || ''}`.localeCompare(`${b.date || ''} ${b.time || ''}`));
  const next = items.find(item => mdIsFutureBooked(item)) || null;
  const lastCompleted = [...items].reverse().find(item => mdIsCompleted(item)) || null;
  openSmsComposer({ name: client.name || '', phone: client.phone || '', appointment: next || lastCompleted });
}

function openSmsComposer(context = {}) {
  document.getElementById('sms-backdrop')?.remove();
  const phone = smsCleanPhone(context.phone);
  const hasAppointment = Boolean(context.appointment);
  const defaultKind = hasAppointment ? 'reminder' : 'thanks';
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop sms-backdrop';
  backdrop.id = 'sms-backdrop';
  backdrop.innerHTML = `<div class="sheet card sms-sheet" role="dialog" aria-modal="true" aria-labelledby="sms-title">
    <div class="sms-head">
      <span class="stat-icon" aria-hidden="true">${icon('message')}</span>
      <div class="sms-head-text">
        <h3 id="sms-title">Написать SMS</h3>
        <p>${esc(context.name || 'Клиент')}${phone ? ` · ${esc(context.phone)}` : ''}</p>
      </div>
      <button class="icon-btn" type="button" id="sms-close" aria-label="Закрыть">${icon('x')}</button>
    </div>
    ${phone ? '' : `<div class="notice notice--error sms-notice" role="alert">${icon('alert')}<span>У клиента не указан телефон — SMS открыть не получится. Номер можно попросить при следующем визите.</span></div>`}
    <label class="sms-label" for="sms-template">Шаблон сообщения</label>
    <div class="field-control is-select sms-select">
      <span class="field-icon" aria-hidden="true">${icon('edit')}</span>
      <select class="input" id="sms-template">
        <option value="reminder" ${defaultKind === 'reminder' ? 'selected' : ''} ${hasAppointment ? '' : 'disabled'}>Напоминание о записи</option>
        <option value="confirm" ${hasAppointment ? '' : 'disabled'}>Подтверждение записи</option>
        <option value="change" ${hasAppointment ? '' : 'disabled'}>Изменение записи</option>
        <option value="thanks" ${defaultKind === 'thanks' ? 'selected' : ''}>Благодарность за посещение</option>
      </select>
    </div>
    <label class="sms-label" for="sms-text">Текст сообщения</label>
    <textarea class="input sms-text" id="sms-text" rows="5" maxlength="480">${esc(smsBuildText(defaultKind, context))}</textarea>
    <p class="sms-note">Откроется стандартное приложение SMS с уже заполненным текстом — отправку Вы подтверждаете сами. На компьютере нужно установленное приложение сообщений.</p>
    <div class="sheet-actions sms-actions">
      <a class="btn sms-open-link" id="sms-open-link" href="#">${icon('message')}<span>Открыть SMS</span></a>
      <button class="btn ghost no-grow" type="button" id="sms-cancel">Отмена</button>
    </div>
  </div>`;
  document.body.appendChild(backdrop);
  document.body.classList.add('sheet-open');
  const templateSelect = backdrop.querySelector('#sms-template');
  const textArea = backdrop.querySelector('#sms-text');
  const openLink = backdrop.querySelector('#sms-open-link');
  const refreshLink = () => {
    const text = String(textArea.value || '').trim();
    const enabled = Boolean(phone) && Boolean(text);
    openLink.href = enabled ? smsBuildUri(phone, text) : '#';
    openLink.classList.toggle('is-disabled', !enabled);
    openLink.setAttribute('aria-disabled', enabled ? 'false' : 'true');
    if (!enabled) openLink.setAttribute('disabled', '');
    else openLink.removeAttribute('disabled');
  };
  const close = () => {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    document.body.classList.remove('sheet-open');
  };
  const onKey = event => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  templateSelect.addEventListener('change', () => {
    textArea.value = smsBuildText(templateSelect.value, context);
    refreshLink();
  });
  textArea.addEventListener('input', refreshLink);
  openLink.addEventListener('click', event => {
    if (openLink.classList.contains('is-disabled')) {
      event.preventDefault();
      toast(phone ? 'Добавьте текст сообщения.' : 'У клиента не указан номер телефона.', 'error');
    }
  });
  backdrop.querySelector('#sms-close').addEventListener('click', close);
  backdrop.querySelector('#sms-cancel').addEventListener('click', close);
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
  refreshLink();
  window.requestAnimationFrame(() => textArea.focus({ preventScroll: true }));
}

/* ---------- Отзывы: данные, доступность окна, загрузка ---------- */
const REVIEW_SNOOZE_KEY = 'an-review-snooze-v1';
const REVIEW_AUTO_DELAY_MS = 45 * 60 * 1000;
const REVIEW_MANUAL_MIN_MS = REVIEW_AUTO_DELAY_MS;
let reviewModalEl = null;
const rvSessionDismissed = new Set();
let rvAutoPromptShown = false;

function rvLogError(operation, error) {
  try { console.warn('[AngelNails][reviews]', { operation, path: 'reviews', code: error?.code || '', name: error?.name || '' }); } catch { /* noop */ }
}

function rvFriendlyError(error) {
  if (error?.code === 'permission-denied' || /missing or insufficient permissions/i.test(String(error?.message || ''))) {
    return 'Нет доступа к отзывам. Проверьте, что правила Firestore для коллекции reviews опубликованы (firebase deploy --only firestore:rules) и вход выполнен под аккаунтом мастера.';
  }
  return 'Не удалось загрузить отзывы. Попробуйте обновить раздел чуть позже.';
}

function rvTs(review) {
  return review ? mdTsTime(review.createdAt) : 0;
}

function rvLocalIso(ts) {
  const date = new Date(Number(ts || 0));
  if (Number.isNaN(date.getTime())) return '';
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function rvAppointmentStart(item) {
  if (!item?.date || !/^\d{4}-\d{2}-\d{2}$/.test(String(item.date))) return 0;
  const [year, month, day] = String(item.date).split('-').map(Number);
  const timeParts = String(item.time || '12:00').split(':').map(Number);
  const hours = Number.isFinite(timeParts[0]) ? timeParts[0] : 12;
  const minutes = Number.isFinite(timeParts[1]) ? timeParts[1] : 0;
  return new Date(year, month - 1, day, hours, minutes).getTime();
}

function rvIsReviewable(item, now = Date.now()) {
  if (!isVerifiedClient() || !item || !state.user?.uid) return false;
  if (item.uid !== state.user.uid) return false;
  if (!mdIsBooked(item)) return false;
  const start = rvAppointmentStart(item);
  if (!start) return false;
  if (now < start + REVIEW_AUTO_DELAY_MS) return false;
  return mdIsCompleted(item);
}

function rvSnoozeMap() {
  try { return JSON.parse(mdLocalGet(REVIEW_SNOOZE_KEY) || '{}') || {}; } catch { return {}; }
}

function rvIsSnoozed(appointmentId) {
  const info = rvSnoozeMap()[appointmentId];
  if (!info) return false;
  if (Number(info.count || 0) >= 3) return true;
  return Date.now() < Number(info.until || 0);
}

function rvSnooze(appointmentId) {
  try {
    const map = rvSnoozeMap();
    const previous = map[appointmentId] || { count: 0 };
    map[appointmentId] = { until: Date.now() + 24 * 60 * 60 * 1000, count: Number(previous.count || 0) + 1 };
    mdLocalSet(REVIEW_SNOOZE_KEY, JSON.stringify(map));
  } catch { /* напоминание можно просто не отложить */ }
}

function rvStarsHTML(rating, extraClass = '') {
  const value = Math.max(0, Math.min(5, Math.round(Number(rating || 0))));
  return `<span class="rv-stars-view ${extraClass}" role="img" aria-label="Оценка ${value} из 5">${[1, 2, 3, 4, 5].map(star => `<span class="rv-star-view${star <= value ? ' is-on' : ''}">${icon('star')}</span>`).join('')}</span>`;
}

function rvSafeName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Клиент';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1].slice(0, 1).toUpperCase()}.`;
}

async function loadMyReviews() {
  if (!db || !isVerifiedClient() || !state.user?.uid) return;
  try {
    const snapshot = await getDocs(query(collection(db, 'reviews'), where('clientUid', '==', state.user.uid), limit(100)));
    state.myReviews = {};
    snapshot.docs.forEach(document => {
      const data = { id: document.id, ...document.data() };
      const key = data.appointmentId || document.id;
      if (key) state.myReviews[key] = data;
    });
    state.myReviewsLoaded = true;
  } catch (error) {
    rvLogError('loadMyReviews', error);
    state.myReviews = {};
    state.myReviewsLoaded = false;
  }
}

async function loadPublicReviews() {
  if (!db || state.publicReviewsLoaded) return;
  try {
    const snapshot = await getDocs(query(collection(db, 'reviews'), where('published', '==', true), limit(100)));
    state.publicReviews = snapshot.docs
      .map(document => ({ id: document.id, ...document.data() }))
      .filter(review => review.published === true)
      .sort((a, b) => rvTs(b) - rvTs(a));
  } catch (error) {
    rvLogError('loadPublicReviews', error);
    state.publicReviews = [];
  }
  state.publicReviewsLoaded = true;
}

async function loadMasterReviews(force = false) {
  if (!db || !isMasterSignedIn()) return;
  if (!force && state.masterReviewsLoadedAt && Date.now() - state.masterReviewsLoadedAt < 60000) return;
  try {
    const snapshot = await getDocs(query(collection(db, 'reviews'), limit(500)));
    state.masterReviews = snapshot.docs
      .map(document => ({ id: document.id, ...document.data() }))
      .sort((a, b) => rvTs(b) - rvTs(a));
    state.masterReviewsLoadedAt = Date.now();
    state.masterReviewsError = '';
    state.publicReviewsLoaded = false;
  } catch (error) {
    rvLogError('loadMasterReviews', error);
    state.masterReviews = [];
    state.masterReviewsError = rvFriendlyError(error);
  }
}

/* ---------- Окно оценки для клиента ---------- */
function rvEligibleAppointments() {
  return (state.appointments || [])
    .filter(item => item?.id && rvIsReviewable(item) && rvAppointmentStart(item) >= Date.now() - 7 * 86400000 && !state.myReviews[item.id] && !rvSessionDismissed.has(item.id) && !rvIsSnoozed(item.id))
    .sort((a, b) => rvAppointmentStart(b) - rvAppointmentStart(a));
}

function maybeShowReviewPrompt() {
  if (rvAutoPromptShown || reviewModalEl || !isVerifiedClient() || state.sessionLoading) return;
  if (state.bookingConfirmationOpen || state.transferAppointmentId) return;
  if (splashActive()) {
    if (!ui.rvPromptRetry) {
      ui.rvPromptRetry = true;
      window.setTimeout(() => { ui.rvPromptRetry = false; maybeShowReviewPrompt(); }, 900);
    }
    return;
  }
  if (!state.myReviewsLoaded) return;
  const [item] = rvEligibleAppointments();
  if (item) {
    rvAutoPromptShown = true;
    openReviewModal(item);
  }
}

function openReviewModal(item) {
  if (!item?.id || reviewModalEl) return;
  document.getElementById('review-backdrop')?.remove();
  const labels = ['', 'Очень плохо', 'Плохо', 'Нормально', 'Хорошо', 'Отлично!'];
  let rating = 0;
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop review-backdrop';
  backdrop.id = 'review-backdrop';
  backdrop.innerHTML = `<div class="sheet card review-sheet" role="dialog" aria-modal="true" aria-labelledby="review-title">
    <button class="icon-btn review-close" type="button" id="rv-close" aria-label="Закрыть">${icon('x')}</button>
    <div class="review-art" aria-hidden="true">${rvStarsHTML(5, 'is-hero')}</div>
    <h3 class="review-title" id="review-title">Как прошёл Ваш визит?</h3>
    <p class="review-sub">Будем благодарны, если Вы поделитесь впечатлениями о посещении AngelNails</p>
    <p class="review-visit"><b>${esc(item.serviceName || 'Запись AngelNails')}</b><span>${esc(formatDateLong(item.date) || item.date || '')}${item.time ? ` · ${esc(item.time)}` : ''}</span></p>
    <div class="rv-input-stars" role="radiogroup" aria-label="Оценка от 1 до 5 звёзд">
      ${[1, 2, 3, 4, 5].map(star => `<button class="rv-input-star" type="button" data-rv-star="${star}" role="radio" aria-checked="false" aria-label="${star} ${star === 1 ? 'звезда' : star < 5 ? 'звезды' : 'звёзд'} — ${labels[star]}">${icon('star')}</button>`).join('')}
    </div>
    <p class="rv-rating-label" id="rv-rating-label" aria-live="polite">Нажмите на звезду, чтобы оценить визит</p>
    <label class="sms-label" for="rv-comment">Расскажите о своих впечатлениях <span>(необязательно)</span></label>
    <textarea class="input rv-comment-input" id="rv-comment" rows="4" maxlength="500" placeholder="Что понравилось или что стоит улучшить?"></textarea>
    <div class="rv-comment-foot">
      <span class="rv-error" id="rv-error" role="alert"></span>
      <span class="rv-counter" id="rv-counter">0 / 500</span>
    </div>
    <div class="sheet-actions review-actions">
      <button class="btn" type="button" id="rv-submit" disabled>Отправить отзыв</button>
      <button class="btn ghost no-grow" type="button" id="rv-later">Напомнить позже</button>
    </div>
  </div>`;
  document.body.appendChild(backdrop);
  document.body.classList.add('sheet-open');
  reviewModalEl = backdrop;
  const sheet = backdrop.querySelector('.review-sheet');
  const submitButton = backdrop.querySelector('#rv-submit');
  const labelEl = backdrop.querySelector('#rv-rating-label');
  const errorEl = backdrop.querySelector('#rv-error');
  const commentEl = backdrop.querySelector('#rv-comment');
  const counterEl = backdrop.querySelector('#rv-counter');
  const starButtons = [...backdrop.querySelectorAll('[data-rv-star]')];
  let submitting = false;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (reviewModalEl === backdrop) reviewModalEl = null;
    document.body.classList.remove('sheet-open');
  };
  const dismissSession = () => { rvSessionDismissed.add(item.id); close(); };
  const markCardReviewed = () => {
    const btn = document.querySelector(`[data-rv-open="${item.id}"]`);
    const actions = btn?.closest('.appointment-actions');
    if (actions) actions.innerHTML = `<span class="pill pill--ok">${icon('star')}Отзыв оставлен</span>`;
  };
  const onKey = event => { if (event.key === 'Escape' && !submitting) dismissSession(); };
  document.addEventListener('keydown', onKey);
  starButtons.forEach(button => {
    button.addEventListener('click', () => {
      rating = Number(button.dataset.rvStar || 0);
      starButtons.forEach(entry => {
        const value = Number(entry.dataset.rvStar || 0);
        entry.classList.toggle('is-on', value <= rating);
        entry.classList.toggle('is-picked', value === rating);
        entry.setAttribute('aria-checked', value === rating ? 'true' : 'false');
      });
      labelEl.textContent = labels[rating] || 'Нажмите на звезду, чтобы оценить визит';
      errorEl.textContent = '';
      submitButton.disabled = false;
    });
  });
  commentEl.addEventListener('input', () => {
    counterEl.textContent = `${commentEl.value.length} / 500`;
  });
  const showThanks = () => {
    sheet.innerHTML = `<div class="rv-thanks">
      <span class="rv-thanks-icon" aria-hidden="true">${icon('check')}</span>
      <h3>Спасибо за Ваш отзыв!</h3>
      <p>Нам очень приятно!</p>
    </div>`;
    window.setTimeout(close, 2000);
  };
  submitButton.addEventListener('click', async () => {
    if (submitting) return;
    if (!rating) {
      errorEl.textContent = 'Сначала поставьте оценку от 1 до 5 звёзд.';
      return;
    }
    if (!db || !state.user?.uid || !isVerifiedClient()) {
      errorEl.textContent = 'Войдите в аккаунт клиента, чтобы отправить отзыв.';
      return;
    }
    submitting = true;
    submitButton.disabled = true;
    const originalText = submitButton.textContent;
    submitButton.textContent = 'Отправляем…';
    errorEl.textContent = '';
    try {
      const reviewRef = doc(db, 'reviews', item.id);
      // Сначала проверяем, не отправлен ли отзыв по этой записи: собственный отзыв
      // клиент может прочитать по правилам, а отсутствующий документ rules могут
      // отклонить как permission-denied — это не ошибка, просто идём дальше к созданию.
      try {
        const existing = await getDoc(reviewRef);
        if (existing.exists()) {
          state.myReviews[item.id] = { id: existing.id, ...existing.data() };
          state.myReviewsLoaded = true;
          markCardReviewed();
          submitting = false;
          submitButton.disabled = false;
          submitButton.textContent = originalText;
          errorEl.textContent = 'Этот отзыв уже отправлен.';
          return;
        }
      } catch { /* отзыва ещё нет или он недоступен для чтения — пробуем создать */ }
      const payload = {
        reviewId: item.id,
        appointmentId: item.id,
        clientUid: state.user.uid,
        clientName: String(item.clientName || state.profile?.name || 'Клиент').slice(0, 80),
        serviceName: String(item.serviceName || 'Услуга').slice(0, 120),
        appointmentDate: String(item.date || ''),
        appointmentTime: String(item.time || ''),
        rating,
        comment: String(commentEl.value || '').trim().slice(0, 500),
        published: false,
        createdAt: serverTimestamp()
      };
      if (item.serviceId) payload.serviceId = String(item.serviceId);
      await setDoc(reviewRef, payload);
      state.myReviews[item.id] = { ...payload, createdAt: Date.now() };
      state.publicReviewsLoaded = false;
      markCardReviewed();
      showThanks();
    } catch (error) {
      rvLogError('createReview', error);
      submitting = false;
      submitButton.disabled = false;
      submitButton.textContent = originalText;
      if (error?.code === 'already-exists') {
        errorEl.textContent = 'Этот отзыв уже отправлен.';
      } else if (error?.code === 'permission-denied' || /missing or insufficient permissions/i.test(String(error?.message || ''))) {
        // Не маскируем отказ в доступе под дубль: документа может не существовать,
        // а сервер отклонил запись (не опубликованы правила или не совпали поля записи).
        errorEl.textContent = 'Сервер отклонил отправку отзыва (нет доступа к сохранению). Попробуйте позже; если вы владелец сайта — проверьте публикацию правил Firestore.';
      } else {
        errorEl.textContent = 'Не удалось отправить отзыв. Попробуйте ещё раз чуть позже.';
      }
    }
  });
  backdrop.querySelector('#rv-later').addEventListener('click', () => {
    rvSnooze(item.id);
    dismissSession();
  });
  backdrop.querySelector('#rv-close').addEventListener('click', dismissSession);
  backdrop.addEventListener('click', event => { if (event.target === backdrop && !submitting) dismissSession(); });
  window.requestAnimationFrame(() => backdrop.querySelector('[data-rv-star="5"]')?.focus({ preventScroll: true }));
}

/* ---------- Публичная витрина отзывов ---------- */
/* ---------- Публичные отзывы у услуг (раздел «Прайс») ---------- */
function rvReviewsForService(service) {
  return (state.publicReviews || [])
    .filter(review => review.published === true && (review.serviceId ? review.serviceId === service.id : review.serviceName === service.name))
    .sort((a, b) => rvTs(b) - rvTs(a));
}

function rvServiceReviewsHTML(service) {
  const list = rvReviewsForService(service);
  if (!list.length) return '';
  const average = list.reduce((sum, review) => sum + Number(review.rating || 0), 0) / list.length;
  const shown = list.slice(0, 2);
  const more = list.length - shown.length;
  const fmtDate = ts => ts ? new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const fmtRating = review => {
    const value = Number(review.rating || 0);
    return Number.isFinite(value) && value > 0 ? value.toFixed(1).replace('.', ',') : '';
  };
  return `<span class="service-reviews">
    <span class="svc-reviews-head">${rvStarsHTML(Math.round(average))}<b>${esc(average.toFixed(1).replace('.', ','))}</b><span>· ${list.length} ${plural(list.length, ['отзыв', 'отзыва', 'отзывов'])}</span></span>
    ${shown.map(review => `<span class="svc-review"><span class="svc-review-top">${rvStarsHTML(review.rating)}${fmtRating(review) ? `<b class="svc-review-rating">${esc(fmtRating(review))}</b>` : ''}</span><span class="svc-review-text${review.comment ? '' : ' is-empty'}">${review.comment ? esc(review.comment) : 'Клиент оставил только оценку'}</span><span class="svc-review-meta"><span class="svc-avatar" aria-hidden="true">${esc(rvSafeName(review.clientName).slice(0, 1).toUpperCase())}</span><span class="svc-review-author">${esc(rvSafeName(review.clientName))}</span><span class="svc-review-date">${esc(fmtDate(rvTs(review)))}</span></span></span>`).join('')}
    ${more ? `<span class="svc-reviews-more">+ ещё ${more} ${plural(more, ['отзыв', 'отзыва', 'отзывов'])}</span>` : ''}
  </span>`;
}

/* ---------- Кабинет мастера: раздел «Отзывы» ---------- */
function rvFilteredMasterReviews() {
  let list = [...(state.masterReviews || [])];
  if (state.reviewStarFilter !== 'all') list = list.filter(review => Number(review.rating || 0) === Number(state.reviewStarFilter));
  if (state.reviewStatusFilter === 'published') list = list.filter(review => review.published === true);
  if (state.reviewStatusFilter === 'hidden') list = list.filter(review => review.published !== true);
  const byDate = (a, b) => rvTs(b) - rvTs(a);
  if (state.reviewSort === 'old') list.sort((a, b) => rvTs(a) - rvTs(b));
  else if (state.reviewSort === 'positive') list.sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0) || byDate(a, b));
  else if (state.reviewSort === 'negative') list.sort((a, b) => Number(a.rating || 0) - Number(b.rating || 0) || byDate(a, b));
  else list.sort(byDate);
  return list;
}

function mdReviewsSection(loading) {
  if (loading) return `<section class="master-section">${skeletonList(3, 'row')}</section>`;
  const all = state.masterReviews || [];
  const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let noComment = 0;
  all.forEach(review => {
    const rating = Math.max(1, Math.min(5, Number(review.rating || 0)));
    if (counts[rating] !== undefined) counts[rating] += 1;
    if (!String(review.comment || '').trim()) noComment += 1;
  });
  const average = all.length ? all.reduce((sum, review) => sum + Number(review.rating || 0), 0) / all.length : 0;
  const maxCount = Math.max(1, ...Object.values(counts));
  const dynamics = Array.from({ length: 14 }, (_, index) => {
    const date = mdAddDays(today(), index - 13);
    const value = all.filter(review => rvLocalIso(rvTs(review)) === date).length;
    return { label: formatDateShort(date), value, today: index === 13, sub: `${value} ${plural(value, ['отзыв', 'отзыва', 'отзывов'])}` };
  });
  const formatTs = ts => {
    const date = new Date(Number(ts || 0));
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const starChip = (value, label) => `<button class="chip-btn md-notif-filter ${state.reviewStarFilter === value ? 'is-selected' : ''}" type="button" data-rv-star-filter="${value}" aria-pressed="${state.reviewStarFilter === value}">${label}</button>`;
  const statusChip = (value, label) => `<button class="chip-btn md-notif-filter ${state.reviewStatusFilter === value ? 'is-selected' : ''}" type="button" data-rv-status-filter="${value}" aria-pressed="${state.reviewStatusFilter === value}">${label}</button>`;
  const filtered = rvFilteredMasterReviews();
  const cardHTML = review => {
    const comment = String(review.comment || '').trim();
    const isLong = comment.length > 180;
    const isFocus = state.reviewFocusId === review.id;
    return `<article class="card rv-master-card${isFocus ? ' is-focus' : ''}" data-rv-card="${esc(review.id)}">
      <div class="rv-master-head">
        <span class="client-avatar" aria-hidden="true">${esc(String(review.clientName || 'К').trim().slice(0, 1).toUpperCase() || 'К')}</span>
        <div class="rv-master-main">
          <b>${esc(review.clientName || 'Клиент')}</b>
          <small>${esc(formatTs(rvTs(review)))}</small>
        </div>
        ${rvStarsHTML(review.rating)}
        <span class="pill ${review.published === true ? 'pill--ok' : 'pill--neutral'}">${review.published === true ? 'На витрине' : 'Скрыт'}</span>
      </div>
      <p class="rv-master-meta">${esc(review.serviceName || 'Услуга')}${review.appointmentDate ? ` · визит ${esc(formatDateLong(review.appointmentDate) || review.appointmentDate)}${review.appointmentTime ? ` в ${esc(review.appointmentTime)}` : ''}` : ''}</p>
      ${comment
        ? (isLong
          ? `<p class="rv-master-comment">${esc(comment.slice(0, 180))}…</p><details class="rv-master-details"><summary>Показать полный отзыв</summary><p>${esc(comment)}</p></details>`
          : `<p class="rv-master-comment">${esc(comment)}</p>`)
        : '<p class="rv-master-comment is-empty">Без комментария — клиент оставил только оценку</p>'}
      <div class="master-appointment-actions rv-master-actions">
        <button class="chip-btn" type="button" data-rv-toggle="${esc(review.id)}" data-published="${review.published === true ? 'true' : 'false'}">${icon(review.published === true ? 'eyeOff' : 'eye')}<span>${review.published === true ? 'Скрыть с витрины' : 'Опубликовать на витрине'}</span></button>
      </div>
    </article>`;
  };
  return `<section class="master-section">
    ${state.masterReviewsError ? `<div class="notice notice--error" role="alert">${icon('alert')}<span>${esc(state.masterReviewsError)}</span></div>` : ''}
    ${all.length ? `
    <div class="stat-grid rv-stats">
      ${statTile('Всего отзывов', String(all.length), 'star')}
      ${statTile('Средняя оценка', all.length ? average.toFixed(1).replace('.', ',') : '—', 'star', 'accent')}
      ${statTile('Оценок 5 звёзд', String(counts[5]), 'star')}
      ${statTile('Без комментария', String(noComment), 'message')}
    </div>
    <section class="card reveal" aria-labelledby="md-rv-distribution-title">
      <div class="md-card-head"><div><h3 id="md-rv-distribution-title">Распределение оценок</h3><small>Реальные оценки клиентов после визитов</small></div><span class="stat-icon" aria-hidden="true">${icon('star')}</span></div>
      <div class="rv-distribution">
        ${[5, 4, 3, 2, 1].map(star => `<div class="rv-dist-row">
          <span class="rv-dist-label">${star} ${plural(star, ['звезда', 'звезды', 'звёзд'])}</span>
          <span class="rv-dist-track" aria-hidden="true"><span class="rv-dist-fill" style="width:${Math.round((counts[star] / maxCount) * 100)}%"></span></span>
          <b>${counts[star]}</b>
        </div>`).join('')}
      </div>
    </section>
    <section class="card reveal" aria-labelledby="md-rv-dynamics-title">
      <div class="md-card-head"><div><h3 id="md-rv-dynamics-title">Динамика отзывов</h3><small>Количество новых оценок за последние 14 дней</small></div><span class="stat-icon" aria-hidden="true">${icon('chart')}</span></div>
      ${mdBarChart(dynamics, { emptyText: 'За последние 14 дней отзывов пока не поступало.' })}
    </section>
    <section class="card reveal" aria-labelledby="md-rv-list-title">
      <div class="md-card-head"><div><h3 id="md-rv-list-title">Все отзывы</h3><small>Показано: ${filtered.length} из ${all.length}</small></div></div>
      <div class="md-notif-filters" role="group" aria-label="Фильтр по количеству звёзд">
        ${starChip('all', `Все · ${all.length}`)}${starChip('5', `5 звёзд · ${counts[5]}`)}${starChip('4', `4 звезды · ${counts[4]}`)}${starChip('3', `3 звезды · ${counts[3]}`)}${starChip('2', `2 звезды · ${counts[2]}`)}${starChip('1', `1 звезда · ${counts[1]}`)}
      </div>
      <div class="md-notif-filters" role="group" aria-label="Фильтр по публикации">
        ${statusChip('all', 'Все статусы')}${statusChip('published', 'На витрине')}${statusChip('hidden', 'Скрытые')}
      </div>
      <label class="sms-label" for="md-rv-sort">Сортировка</label>
      <div class="field-control is-select rv-sort-select">
        <span class="field-icon" aria-hidden="true">${icon('chart')}</span>
        <select class="input" id="md-rv-sort">
          <option value="new" ${state.reviewSort === 'new' ? 'selected' : ''}>Сначала новые</option>
          <option value="old" ${state.reviewSort === 'old' ? 'selected' : ''}>Сначала старые</option>
          <option value="positive" ${state.reviewSort === 'positive' ? 'selected' : ''}>Сначала положительные</option>
          <option value="negative" ${state.reviewSort === 'negative' ? 'selected' : ''}>Сначала отрицательные</option>
        </select>
      </div>
      ${filtered.length ? `<div class="rv-master-list">${filtered.map(cardHTML).join('')}</div>` : `<p class="md-note">По выбранным фильтрам отзывов нет.</p>`}
    </section>` : emptyState({ iconName: 'star', title: 'Отзывов пока нет', text: 'После завершённых визитов клиенты получат приглашение оценить услугу от 1 до 5 звёзд — отзывы появятся здесь.', action: '<button class="btn ghost" type="button" data-master-section="calendar">Открыть календарь</button>' })}
  </section>`;
}

function mdStatusPill(item) {
  if (mdIsCancelled(item)) return `<span class="pill pill--danger appointment-status"><span class="md-status-dot cancelled" aria-hidden="true"></span>Отменена</span>`;
  if (mdIsCompleted(item)) return `<span class="pill pill--ok appointment-status"><span class="md-status-dot ok" aria-hidden="true"></span>Состоялась</span>`;
  return `<span class="pill pill--ok appointment-status"><span class="md-status-dot future" aria-hidden="true"></span>Предстоящая</span>`;
}

function mdAppointmentCard(item) {
  const date = appointmentDateParts(item.date);
  const canAct = mdIsFutureBooked(item);
  const name = String(item.clientName || 'Клиент');
  const paymentLabel = item.paymentMethod === 'cash' ? 'Наличными' : item.paymentMethod === 'transfer' ? 'Переводом' : '';
  return `<article class="card master-appointment reveal ${mdIsCancelled(item) ? 'is-cancelled' : ''}">
    <div class="master-appointment-top">
      <div class="date-tile" aria-hidden="true"><b>${esc(date.day)}</b><small>${esc(date.month)}</small></div>
      <div class="master-appointment-main">
        ${mdStatusPill(item)}
        <h3>${esc(item.serviceName || 'Запись AngelNails')}</h3>
        <div class="appointment-meta"><span>${icon('calendar')}${esc(formatDateLong(item.date) || date.formatted)}</span><span>${icon('clock')}${esc(item.time || '')}</span></div>
      </div>
      <strong class="appointment-price">${money(item.price)}</strong>
    </div>
    <div class="master-client-info">
      <span class="client-avatar" aria-hidden="true">${esc(name.trim().slice(0, 1).toUpperCase() || 'К')}</span>
      <b>${esc(name)}</b>
      ${item.clientPhone ? `<a class="client-phone" href="tel:${esc(String(item.clientPhone).replace(/[^+\d]/g, ''))}">${icon('phone')}${esc(item.clientPhone)}</a>` : ''}
    </div>
    ${paymentLabel ? `<div class="master-booking-extra"><span class="pill pill--neutral master-payment-pill">${icon(item.paymentMethod === 'transfer' ? 'transfer' : 'cash')}${paymentLabel}</span></div>` : ''}
    ${item.wishes ? `<div class="master-booking-wishes"><b>${icon('message')}Пожелания клиента</b><p>${esc(item.wishes)}</p></div>` : ''}
    <div class="master-appointment-actions">
      ${mdSmsButtonHTML(item.id)}
      ${canAct ? `<button class="chip-btn" type="button" data-master-move="${esc(item.id)}">${icon('repeat')}<span>Перенести</span></button>
      <button class="chip-btn danger cancel-btn" type="button" data-master-cancel="${esc(item.id)}">Отменить запись</button>` : ''}
    </div>
  </article>`;
}

function mdRangeStats(range) {
  const all = state.masterAllAppointments || [];
  const inRange = all.filter(item => mdInRange(item, range.start, range.end));
  const prev = all.filter(item => mdInRange(item, range.prevStart, range.prevEnd));
  const pick = items => ({
    completedItems: items.filter(mdIsCompleted),
    bookedItems: items.filter(mdIsBooked),
    cancelledItems: items.filter(mdIsCancelled),
    revenue: mdSumPrice(items.filter(mdIsCompleted)),
    bookedCount: items.filter(mdIsBooked).length,
    cancelledCount: items.filter(mdIsCancelled).length
  });
  const current = pick(inRange);
  const previous = pick(prev);
  current.avgCheck = current.completedItems.length ? current.revenue / current.completedItems.length : 0;
  previous.avgCheck = previous.completedItems.length ? previous.revenue / previous.completedItems.length : 0;
  current.completedShare = (current.completedItems.length + current.cancelledItems.length)
    ? (current.completedItems.length / (current.completedItems.length + current.cancelledItems.length)) * 100
    : 0;
  previous.completedShare = (previous.completedItems.length + previous.cancelledItems.length)
    ? (previous.completedItems.length / (previous.completedItems.length + previous.cancelledItems.length)) * 100
    : 0;
  const clientKeys = new Set(inRange.filter(mdIsBooked).map(mdClientKey));
  const prevClientKeys = new Set(prev.filter(mdIsBooked).map(mdClientKey));
  current.clients = clientKeys.size;
  previous.clients = prevClientKeys.size;
  const clients = mdClientsAggregate();
  current.newClients = mdNewClientsInRange(clients, range.start, range.end);
  previous.newClients = mdNewClientsInRange(clients, range.prevStart, range.prevEnd);
  current.items = inRange;
  previous.items = prev;
  return { current, previous, clients };
}

/* ---------- Master Dashboard 2.0 sections ---------- */

function mdHomeSection(loading) {
  if (loading) {
    return `<section class="master-overview">${skeletonList(1, 'hero')}<div class="stat-grid">${Array.from({ length: 6 }, (_, index) => `<div class="skeleton sk-stat" style="--i:${index}" aria-hidden="true"></div>`).join('')}</div>${skeletonList(1, 'chart')}</section>`;
  }
  const range = mdPeriodRange(state.mdPeriod || 'month');
  const { current, previous, clients } = mdRangeStats(range);
  const all = state.masterAllAppointments || [];
  const completed = all.filter(mdIsCompleted);
  const chart = mdChartValues(completed, range, item => Number(item.price || 0));
  const upcoming = all.filter(mdIsFutureBooked).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)).slice(0, 5);
  const popular = mdServiceStats(current.completedItems).slice(0, 5);
  const loadDays = upcomingDates(14).map(date => {
    const daySlots = (state.masterSlotsOverviewItems || []).filter(slot => slot.date === date);
    return {
      date,
      label: `${parseIsoDate(date) ? parseIsoDate(date).getDate() : ''} ${weekdayShort(date)}`,
      today: date === today(),
      free: daySlots.filter(slot => slot.status === 'available').length,
      booked: daySlots.filter(slot => slot.status === 'booked').length,
      hasSlots: daySlots.length > 0,
      sub: daySlots.length ? `${daySlots.filter(slot => slot.status === 'booked').length} занято` : 'нет окон'
    };
  });
  const newByBucket = (() => {
    const buckets = mdBuckets(range.start, range.end, range.granularity === 'day' ? 'week' : range.granularity);
    return buckets.map(bucket => ({
      label: bucket.shortLabel || bucket.label,
      today: bucket.start <= today() && bucket.end >= today(),
      value: clients.filter(client => client.firstDate && client.firstDate >= bucket.start && client.firstDate <= bucket.end).length
    }));
  })();
  const events = [];
  all.forEach(item => {
    if (mdTsTime(item.cancelledAt)) events.push({ time: mdTsTime(item.cancelledAt), iconName: 'ban', text: `Отменена запись: ${item.serviceName || 'услуга'} (${item.date || ''} ${item.time || ''})` });
    if (mdTsTime(item.movedAt)) events.push({ time: mdTsTime(item.movedAt), iconName: 'repeat', text: `Перенесена запись клиента ${item.clientName || ''} на ${item.date || ''} ${item.time || ''}` });
    if (mdTsTime(item.createdAt)) events.push({ time: mdTsTime(item.createdAt), iconName: 'calendarPlus', text: `Новая запись: ${item.serviceName || 'услуга'} — ${item.clientName || 'клиент'} (${item.date || ''} ${item.time || ''})` });
  });
  events.sort((a, b) => b.time - a.time);
  const recentEvents = events.slice(0, 6);
  const completedCountSeries = mdChartValues(current.completedItems, range, () => 1).values;
  const bookedCountSeries = mdChartValues(current.bookedItems, range, () => 1).values;
  const avgCheckSeries = chart.values.map((revenue, index) => completedCountSeries[index] ? revenue / completedCountSeries[index] : 0);
  const clientsSparkSeries = chart.buckets.map(bucket => {
    const inBucket = current.items.filter(item => mdIsBooked(item) && mdInRange(item, bucket.start, bucket.end));
    return new Set(inBucket.map(mdClientKey)).size;
  });
  const completedShareSeries = chart.buckets.map(bucket => {
    const items = current.items.filter(item => mdInRange(item, bucket.start, bucket.end));
    const done = items.filter(mdIsCompleted).length;
    const cancelled = items.filter(mdIsCancelled).length;
    return (done + cancelled) ? (done / (done + cancelled)) * 100 : 0;
  });
  const newClientsSparkSeries = newByBucket.map(bucket => bucket.value);
  const shareDelta = `<span class="md-delta is-${current.completedShare === previous.completedShare ? 'flat' : current.completedShare > previous.completedShare ? 'up' : 'down'}"><span aria-hidden="true">${current.completedShare === previous.completedShare ? '→' : current.completedShare > previous.completedShare ? '↑' : '↓'}</span>${previous.completedShare ? `${current.completedShare >= previous.completedShare ? '+' : ''}${Math.round(current.completedShare - previous.completedShare)} п.п.` : 'нет базы сравнения'}</span>`;
  const hb = mdSettings().homeBlocks;
  return `<section class="master-overview load-region">
    <article class="card master-welcome-card reveal">
      <div class="master-mark" aria-hidden="true"><span>AN</span></div>
      <div class="master-welcome-copy">
        <p class="page-kicker">${esc(formatDateLong(today()))}</p>
        <h2>Кабинет мастера</h2>
        <p>${esc(state.user?.email || 'Аккаунт мастера')} · данные обновляются из записей студии</p>
      </div>
    </article>

    <div class="md-toolbar">
      ${mdPeriodControl('home', range.period)}
      ${state.masterAnalyticsTruncated ? `<p class="md-note">Загружено не больше 2000 последних записей диапазона. Для точной статистики за длинную историю увеличь лимит в загрузчике аналитики.</p>` : ''}
    </div>

    <div class="md-kpi-grid">
      ${mdKpiCard('Выручка', money(current.revenue), mdDeltaHTML(current.revenue, previous.revenue), 'по состоявшимся записям', 'wallet', chart.values)}
      ${mdKpiCard('Записи', String(current.bookedCount), mdDeltaHTML(current.bookedCount, previous.bookedCount), 'активных записей за период', 'calendarCheck', bookedCountSeries)}
      ${mdKpiCard('Средний чек', money(Math.round(current.avgCheck)), mdDeltaHTML(current.avgCheck, previous.avgCheck), 'по состоявшимся записям', 'chart', avgCheckSeries)}
      ${mdKpiCard('Клиенты', String(current.clients), mdDeltaHTML(current.clients, previous.clients), 'уникальных клиентов за период', 'users', clientsSparkSeries)}
      ${mdKpiCard('Новые клиенты', String(current.newClients), mdDeltaHTML(current.newClients, previous.newClients), 'первая запись — в этом периоде', 'sparkle', newClientsSparkSeries)}
      ${mdKpiCard('Доля состоявшихся', `${Math.round(current.completedShare)}%`, shareDelta, 'состоявшиеся из завершённых по дате', 'check', completedShareSeries)}
    </div>

    ${hb.chart !== false ? `<section class="card reveal" aria-labelledby="md-home-chart-title">
      <div class="md-card-head">
        <div><h3 id="md-home-chart-title">Выручка по состоявшимся записям</h3><small>Сравнение с предыдущим аналогичным периодом</small></div>
        <span class="count-badge">${money(current.revenue)}</span>
      </div>
      <div class="md-chart-legend"><span><span class="md-swatch-line"></span>Текущий период</span><span><span class="md-swatch-line is-prev"></span>Предыдущий период</span></div>
      ${mdAreaChart({ buckets: chart.buckets, values: chart.values, prevValues: chart.prevValues, emptyText: 'В этом периоде ещё не было состоявшихся записей. Будущие записи попадут в выручку после своей даты.' })}
      ${mdRevenueNote()}
    </section>

    ` : ''}<div class="md-grid-2">
      ${hb.upcoming !== false ? `<section class="card reveal" aria-labelledby="md-home-next-title">
        <div class="md-card-head"><div><h3 id="md-home-next-title">Ближайшие записи</h3><small>Предстоящие визиты клиентов</small></div>
        <button class="chip-btn" type="button" data-master-section="calendar">Календарь</button></div>
        ${upcoming.length ? `<div class="md-row-list">${upcoming.map(item => `<div class="md-row">
          <div class="date-tile" aria-hidden="true"><b>${esc(appointmentDateParts(item.date).day)}</b><small>${esc(appointmentDateParts(item.date).month)}</small></div>
          <span class="md-row-main"><b>${esc(item.serviceName || 'Запись')}</b><small>${esc(item.clientName || 'Клиент')} · ${esc(item.time || '')} · ${esc(formatDateShort(item.date))}</small></span>
          <span class="md-row-value"><b>${money(item.price)}</b><small>${item.paymentMethod === 'cash' ? 'наличные' : item.paymentMethod === 'transfer' ? 'перевод' : ''}</small></span>
        </div>`).join('')}</div>`
        : emptyState({ iconName: 'calendarCheck', title: 'Предстоящих записей нет', text: 'Открой свободное время в расписании — клиенты смогут записаться.', compact: true })}
      </section>

      ` : ''}${hb.popular !== false ? `<section class="card reveal" aria-labelledby="md-home-services-title">
        <div class="md-card-head"><div><h3 id="md-home-services-title">Популярные услуги</h3><small>По состоявшимся записям выбранного периода</small></div>
        <button class="chip-btn" type="button" data-master-section="analytics">Аналитика</button></div>
        ${popular.length ? `<div class="md-row-list">${popular.map((stat, index) => `<div class="md-row">
          <span class="md-rank" aria-hidden="true">${index + 1}</span>
          <span class="md-row-main"><b>${esc(stat.name)}</b><small>${stat.count} ${plural(stat.count, ['выполнение', 'выполнения', 'выполнений'])}</small></span>
          <span class="md-row-value"><b>${money(stat.revenue)}</b><small>средний чек ${money(Math.round(stat.avgPrice))}</small></span>
        </div>`).join('')}</div>`
        : emptyState({ iconName: 'sparkle', title: 'Пока нет состоявшихся визитов', text: 'Статистика услуг появится после первых завершённых по дате записей.', compact: true })}
      </section>

      ` : ''}${hb.load !== false ? `<section class="card reveal" aria-labelledby="md-home-load-title">
        <div class="md-card-head"><div><h3 id="md-home-load-title">Загруженность на 14 дней</h3><small>Свободные окна для записи · подписи — занято</small></div>
        <button class="chip-btn" type="button" data-master-section="schedule">Расписание</button></div>
        ${state.masterSlotsOverviewItems && state.masterSlotsOverviewItems.length
          ? mdBarChart(loadDays.map(day => ({ label: day.label, value: day.free, today: day.today, sub: day.sub })))
          : `<p class="md-note">Свободные окна на ближайшие дни не загружены. Открой раздел «Расписание», чтобы увидеть занятость по дням.</p>`}
      </section>

      ` : ''}${hb.clientsDyn !== false ? `<section class="card reveal" aria-labelledby="md-home-clients-title">
        <div class="md-card-head"><div><h3 id="md-home-clients-title">Динамика клиентской базы</h3><small>Новые клиенты по первой записи</small></div>
        <button class="chip-btn" type="button" data-master-section="clients">Клиенты</button></div>
        ${mdBarChart(newByBucket, { emptyText: 'Новых клиентов за период пока нет.' })}
      </section>` : ''}
    </div>

    ${hb.events !== false ? `<section class="card reveal" aria-labelledby="md-home-events-title">
      <div class="md-card-head"><div><h3 id="md-home-events-title">Последняя активность</h3><small>По времени создания, переноса и отмены записей</small></div></div>
      ${recentEvents.length ? `<div class="md-row-list">${recentEvents.map(event => `<div class="md-row">
        <span class="stat-icon" aria-hidden="true">${icon(event.iconName)}</span>
        <span class="md-row-main"><b>${esc(event.text)}</b><small>${esc(new Date(event.time).toLocaleString('ru-RU'))}</small></span>
      </div>`).join('')}</div>`
      : emptyState({ iconName: 'clock', title: 'Активности пока нет', text: 'Здесь появятся последние создания, переносы и отмены записей.', compact: true })}
    </section>` : ''}
  </section>`;
}

function mdCalRangeLabel() {
  if (state.calMode === 'week') {
    const start = mdWeekStart(state.calDate);
    return `${formatDateShort(start)} — ${formatDateShort(mdAddDays(start, 6))}`;
  }
  if (state.calMode === 'month') {
    const date = parseIsoDate(`${state.calMonth}-01`);
    return date ? `${MONTHS_GENITIVE[date.getMonth()]} ${date.getFullYear()}` : state.calMonth;
  }
  if (state.calMode === 'list') return 'Ближайшие 30 дней';
  return relativeDayLabel(state.calDate) || formatDateLong(state.calDate);
}

function mdMovePanelHTML() {
  const appointmentId = state.masterMoveAppointmentId;
  if (!appointmentId) return '';
  const item = (state.masterAllAppointments || []).find(entry => entry.id === appointmentId);
  if (!item) return '';
  return `<section class="card master-schedule-card reveal" aria-labelledby="md-move-title">
    <div class="master-form-heading"><span class="editor-icon" aria-hidden="true">${icon('repeat')}</span>
      <div><b id="md-move-title">Перенести запись</b><small>${esc(item.serviceName || 'Запись')} · ${esc(item.clientName || 'Клиент')} · сейчас ${esc(formatDateLong(item.date))} в ${esc(item.time || '')}</small></div>
    </div>
    ${state.masterMoveError ? `<div class="notice notice--error" role="alert">${icon('alert')}<span>${esc(state.masterMoveError)}</span></div>` : ''}
    <div class="block-title">Новая дата</div>
    ${dateStrip(state.masterMoveDate, 'data-master-move-date-chip', state.masterMoveLoading)}
    ${fieldWrap('master-move-date', 'Или выбери дату', `<input class="input" id="master-move-date" type="date" min="${today()}" value="${esc(state.masterMoveDate)}">`, { iconName: 'calendar', extraClass: 'field--compact' })}
    <div class="block-title">Свободное время</div>
    ${state.masterMoveLoading
      ? `<p class="md-note">Загружаем свободные окна…</p>`
      : state.masterMoveSlots.length
        ? `<div class="md-slot-grid">${state.masterMoveSlots.map(time => `<button class="md-slot-btn ${state.masterMoveTime === time ? 'is-selected' : ''}" type="button" data-master-move-time="${esc(time)}" aria-pressed="${state.masterMoveTime === time}">${esc(time)}</button>`).join('')}</div>`
        : `<p class="md-note">На эту дату свободных окон нет. Открой время в разделе «Расписание» или выбери другой день.</p>`}
    <div class="md-actions">
      <button class="btn" type="button" id="master-move-confirm" ${state.masterMoveTime && !state.masterMoveLoading ? '' : 'disabled'}>Перенести запись</button>
      <button class="btn ghost no-grow" type="button" id="master-move-close">Отмена</button>
    </div>
  </section>`;
}

function mdCalendarSection(loading) {
  if (loading) return `<section class="master-section">${skeletonList(3, 'appt')}</section>`;
  const all = state.masterAllAppointments || [];
  const modes = [['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц'], ['list', 'Список']];
  const modeIndex = Math.max(0, modes.findIndex(([id]) => id === state.calMode));
  const calModeFrom = Number.isInteger(ui.mdCalModeFrom) ? ui.mdCalModeFrom : modeIndex;
  ui.mdCalModeFrom = modeIndex;
  const slots = state.masterSlotsRange && state.masterSlotsRange.items ? state.masterSlotsRange.items : [];
  let body = '';

  if (state.calMode === 'day') {
    const date = state.calDate || today();
    const dayItems = all.filter(item => item.date === date).sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
    const active = dayItems.filter(mdIsBooked);
    const cancelled = dayItems.filter(mdIsCancelled);
    const freeSlots = slots.filter(slot => slot.date === date && slot.status === 'available').map(slot => slot.time).filter(Boolean).sort();
    body = `
      <div class="card master-schedule-card reveal">
        <div class="block-title">Дата</div>
        ${dateStrip(date, 'data-md-cal-date-chip', false)}
        ${fieldWrap('md-cal-date-input', 'Или выбери дату', `<input class="input" id="md-cal-date-input" type="date" value="${esc(date)}">`, { iconName: 'calendar', extraClass: 'field--compact' })}
        <p class="md-note">${icon('info')} Новую запись мастер не создаёт от имени клиента: по текущим правилам запись оформляет клиент. Чтобы появилось свободное время, открой окна в разделе «Расписание».</p>
        <div class="md-actions"><button class="btn ghost no-grow" type="button" data-master-section="schedule">${icon('clock')}<span>Открыть расписание</span></button></div>
      </div>
      ${freeSlots.length ? `<section class="card reveal"><div class="md-card-head"><div><h3>Свободное время</h3><small>${esc(formatDateLong(date))}</small></div><span class="count-badge">${freeSlots.length}</span></div><div class="md-free-pills">${freeSlots.map(time => `<span class="pill pill--ok">${icon('clock')}${esc(time)}</span>`).join('')}</div></section>` : ''}
      <div class="section-head"><h2 class="section-title">${esc(formatDateLong(date))}</h2>${active.length ? `<span class="count-badge">${active.length}</span>` : ''}</div>
      ${dayItems.length ? `<div class="md-cal-day-list">${[...active, ...cancelled].map(mdAppointmentCard).join('')}</div>`
        : emptyState({ iconName: 'calendarCheck', title: 'На этот день записей нет', text: freeSlots.length ? 'Свободное время открыто — клиенты могут записаться.' : 'Открой свободные окна в расписании, чтобы клиенты видели запись.' })}`;
  } else if (state.calMode === 'week') {
    const start = mdWeekStart(state.calDate || today());
    const days = Array.from({ length: 7 }, (_, index) => mdAddDays(start, index));
    body = `<div class="md-cal-scroll"><div class="md-week">
      ${days.map(date => {
        const items = all.filter(item => item.date === date && mdIsBooked(item)).sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
        const free = slots.filter(slot => slot.date === date && slot.status === 'available').length;
        const parsed = parseIsoDate(date);
        return `<button class="md-week-day ${date === today() ? 'is-today' : ''}" type="button" data-md-cal-day="${esc(date)}" aria-label="${esc(formatDateLong(date))}">
          <span><b>${esc(weekdayShort(date))} · ${parsed ? parsed.getDate() : ''}</b> <small>${free ? `· свободно ${free}` : ''}</small></span>
          ${items.length ? items.slice(0, 4).map(item => `<span class="md-week-entry"><b>${esc(item.time || '')} ${esc(item.serviceName || '')}</b>${esc(item.clientName || '')}</span>`).join('') : '<small>Записей нет</small>'}
          ${items.length > 4 ? `<small>ещё ${items.length - 4}</small>` : ''}
        </button>`;
      }).join('')}
    </div></div>
    <p class="md-note">Нажми на день, чтобы открыть его в режиме «День».</p>`;
  } else if (state.calMode === 'month') {
    const { start, firstOfMonth } = mdMonthGridRange(state.calMonth || String(today()).slice(0, 7));
    const cells = Array.from({ length: 42 }, (_, index) => mdAddDays(start, index));
    const dowAll = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
    const dow = mdFirstDow() === 0 ? [dowAll[6], ...dowAll.slice(0, 6)] : dowAll;
    body = `<div class="md-month-grid" role="grid" aria-label="Календарь месяца">
      ${dow.map(day => `<span class="md-month-dow">${day}</span>`).join('')}
      ${cells.map(date => {
        const booked = all.filter(item => item.date === date && mdIsBooked(item)).length;
        const cancelled = all.filter(item => item.date === date && mdIsCancelled(item)).length;
        const free = slots.filter(slot => slot.date === date && slot.status === 'available').length;
        const parsed = parseIsoDate(date);
        const muted = String(date).slice(0, 7) !== String(firstOfMonth).slice(0, 7);
        return `<button class="md-month-cell ${muted ? 'is-muted' : ''} ${date === today() ? 'is-today' : ''}" type="button" data-md-cal-day="${esc(date)}" aria-label="${esc(formatDateLong(date))}: ${booked} записей">
          <span class="md-month-num">${parsed ? parsed.getDate() : ''}</span>
          ${booked ? `<span class="md-month-meta"><span class="is-booked">${booked} ${plural(booked, ['запись', 'записи', 'записей'])}</span></span>` : ''}
          ${cancelled ? `<span class="md-month-meta">отменено ${cancelled}</span>` : ''}
          ${free ? `<span class="md-month-meta">свободно ${free}</span>` : ''}
        </button>`;
      }).join('')}
    </div>
    <p class="md-note">Нажми на число, чтобы открыть день.</p>`;
  } else {
    const upcoming = all.filter(mdIsFutureBooked).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)).slice(0, 60);
    const cancelledUpcoming = all.filter(item => mdIsCancelled(item) && item.date >= today()).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)).slice(0, 20);
    body = `
      <div class="section-head"><h2 class="section-title">Ближайшие</h2>${upcoming.length ? `<span class="count-badge">${upcoming.length}</span>` : ''}</div>
      ${upcoming.length ? `<div class="master-appointments-list">${upcoming.map(mdAppointmentCard).join('')}</div>`
        : emptyState({ iconName: 'calendarCheck', title: 'На ближайшее время записей нет', text: 'Открой свободные окна в расписании — клиенты увидят их сразу.', action: '<button class="btn ghost" type="button" data-master-section="schedule">Открыть расписание</button>' })}
      ${cancelledUpcoming.length ? `<div class="booking-list-section"><div class="section-head"><h2 class="section-title">Отменённые впереди</h2><span class="count-badge">${cancelledUpcoming.length}</span></div><div class="master-appointments-list">${cancelledUpcoming.map(mdAppointmentCard).join('')}</div></div>` : ''}`;
  }

  return `<section class="master-section load-region">
    ${mdMovePanelHTML()}
    <div class="card reveal">
      <div class="md-mode-row">
        <div class="segmented${calModeFrom !== modeIndex ? ' is-moving' : ''}" role="tablist" aria-label="Режим календаря" style="--count:${modes.length};--index:${modeIndex};--from:${calModeFrom}">
          <span class="segmented-thumb" aria-hidden="true"></span>
          ${modes.map(([id, label]) => `<button class="segmented-item ${state.calMode === id ? 'active' : ''}" type="button" role="tab" aria-selected="${state.calMode === id}" data-md-cal-mode="${id}">${label}</button>`).join('')}
        </div>
        <div class="md-cal-nav">
          <button class="icon-btn" type="button" data-md-cal-nav="-1" aria-label="Назад">${icon('chevronLeft')}</button>
          <span class="md-range-label">${esc(mdCalRangeLabel())}</span>
          <button class="chip-btn" type="button" data-md-cal-nav="today">Сегодня</button>
          <button class="icon-btn" type="button" data-md-cal-nav="1" aria-label="Вперёд">${icon('chevronRight')}</button>
        </div>
      </div>
    </div>
    ${body}
  </section>`;
}

function mdIsRepeatClient(client) {
  return Number(client && client.completed || 0) > 1;
}

function mdFilteredClients() {
  const query = String(state.clientQuery || '').trim().toLowerCase();
  const status = ['all', 'new', 'repeat', 'none'].includes(state.clientStatusFilter) ? state.clientStatusFilter : 'all';
  let clients = mdClientsAggregate().filter(client => {
    if (status === 'repeat' && !mdIsRepeatClient(client)) return false;
    if (status === 'new' && mdIsRepeatClient(client)) return false;
    if (status === 'none' && (client.completed > 0 || client.visits > 0)) return false;
    return !query
      || String(client.name || '').toLowerCase().includes(query)
      || String(client.phone || '').toLowerCase().includes(query)
      || String(client.email || '').toLowerCase().includes(query);
  });
  const newKey = client => client.registeredAt || (client.firstDate ? mdTsTime(client.firstDate) : 0);
  const by = {
    total: (a, b) => b.revenueCompleted - a.revenueCompleted || b.visits - a.visits,
    visits: (a, b) => b.visits - a.visits || b.revenueCompleted - a.revenueCompleted,
    last: (a, b) => String(b.lastCompletedDate || b.firstDate || '').localeCompare(String(a.lastCompletedDate || a.firstDate || '')),
    name: (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru'),
    new: (a, b) => newKey(b) - newKey(a) || String(b.firstDate || '').localeCompare(String(a.firstDate || '')),
    repeat: (a, b) => (mdIsRepeatClient(b) ? 1 : 0) - (mdIsRepeatClient(a) ? 1 : 0) || b.completed - a.completed || b.revenueCompleted - a.revenueCompleted
  };
  clients.sort(by[state.clientSort] || by.total);
  return clients;
}

function mdClientsResultsHTML() {
  const clients = mdFilteredClients();
  if (!clients.length) {
    const emptyText = state.clientQuery
      ? 'Попробуй другое имя, телефон или email.'
      : state.clientStatusFilter === 'repeat'
        ? 'Постоянных клиентов пока нет: здесь появятся клиенты с двумя и более состоявшимися визитами.'
        : state.clientStatusFilter === 'none'
          ? 'Клиентов без посещений нет: у каждого уже есть записи в студии.'
          : state.clientStatusFilter === 'new'
            ? 'Новых клиентов пока нет.'
            : 'Клиенты появятся здесь после первых записей и регистраций.';
    return emptyState({ iconName: 'search', title: 'Клиенты не найдены', text: emptyText });
  }
  const limit = Math.max(1, Number(ui.mdClientsLimit) || 15);
  const visible = clients.slice(0, limit);
  const registeredText = client => (!client.visits && client.registeredAt) ? ` · зарегистрирован ${esc(formatDateShort(isoDate(new Date(client.registeredAt))))}` : '';
  const rows = visible.map(client => `<article class="md-row reveal" style="align-items:flex-start">
    <span class="md-avatar" aria-hidden="true">${esc(String(client.name || 'К').trim().slice(0, 1).toUpperCase())}</span>
    <span class="md-row-main">
      <b>${esc(client.name || 'Клиент')}</b>
      <small>${client.phone ? esc(client.phone) : 'телефон не указан'}${client.email ? ` · ${esc(client.email)}` : ''}</small>
      <small>${client.visits} ${plural(client.visits, ['визит', 'визита', 'визитов'])}${mdIsRepeatClient(client) ? ' · постоянный' : ' · новый'}${client.completed ? ` · ${client.completed} состоявшихся` : ''}${client.cancelled ? ` · отменено ${client.cancelled}` : ''}${client.lastCompletedDate ? ` · последний ${esc(formatDateShort(client.lastCompletedDate))}` : ''}${client.nextDate ? ` · следующий ${esc(formatDateShort(client.nextDate))}` : ''}${registeredText(client)}</small>
      ${client.favoriteServices.length ? `<small>Обычно: ${client.favoriteServices.map(service => `${esc(service.name)} (${service.count})`).join(', ')}</small>` : ''}
    </span>
    <span class="md-row-value"><b>${money(client.revenueCompleted)}</b><small>по состоявшимся</small>
      <button class="chip-btn" type="button" data-md-client="${esc(client.key)}">Карточка</button>
    </span>
  </article>`).join('');
  const footer = clients.length > visible.length
    ? `<div class="md-clients-more"><p class="md-note">Показано ${visible.length} из ${clients.length} клиентов</p><button class="btn ghost" type="button" data-md-clients-more>${icon('plus')}<span>Загрузить ещё</span></button></div>`
    : `<p class="md-note md-clients-more">Показаны все клиенты: ${clients.length}.</p>`;
  return `<div class="md-row-list">${rows}</div>${footer}`;
}

function mdClientModalHTML() {
  const key = state.clientModalKey;
  if (!key) return '';
  const client = mdClientsAggregate().find(entry => entry.key === key);
  if (!client) return '';
  const history = [...client.appointments].sort((a, b) => `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`));
  return `<div class="md-modal-backdrop" id="md-client-modal" data-md-client-backdrop>
    <div class="md-modal card" role="dialog" aria-modal="true" aria-labelledby="md-client-modal-title">
      <div class="md-modal-head">
        <span class="md-avatar" aria-hidden="true">${esc(String(client.name || 'К').trim().slice(0, 1).toUpperCase())}</span>
        <div style="flex:1;min-width:0">
          <h3 id="md-client-modal-title">${esc(client.name || 'Клиент')}</h3>
          <small>${client.phone ? esc(client.phone) : ''}${client.email ? ` · ${esc(client.email)}` : ''}${client.firstDate ? ` · с ${esc(formatDateLong(client.firstDate))}` : ''}</small>
        </div>
        <button class="icon-btn" type="button" id="md-client-close" aria-label="Закрыть">${icon('x')}</button>
      </div>
      ${client.about ? `<p class="md-note" style="margin-bottom:10px">${esc(client.about)}</p>` : ''}
      ${client.vkId ? `<p class="md-note" style="margin-bottom:10px">${icon('message')} <a href="https://vk.com/id${client.vkId}" target="_blank" rel="noopener">ВКонтакте: ${esc(client.vkName || `id${client.vkId}`)}</a> · ${client.vkMessagesAllowed ? (client.vkNotificationsEnabled ? 'VK-напоминания включены' : 'VK-напоминания на паузе') : 'сообщения от группы не разрешены'}</p>` : ''}
      <div class="md-stat-row">
        <span class="md-mini-stat"><b>${client.visits}</b><small>всего записей</small></span>
        <span class="md-mini-stat"><b>${client.completed}</b><small>состоявшихся</small></span>
        <span class="md-mini-stat"><b>${client.cancelled}</b><small>отменённых</small></span>
        <span class="md-mini-stat"><b>${money(client.revenueCompleted)}</b><small>сумма состоявшихся</small></span>
        <span class="md-mini-stat"><b>${money(Math.round(client.avgCheck))}</b><small>средний чек клиента</small></span>
        <span class="md-mini-stat"><b>${client.nextDate ? esc(formatDateShort(client.nextDate)) : '—'}</b><small>следующий визит</small></span>
      </div>
      ${client.favoriteServices.length ? `<div class="block-title">Любимые услуги</div><div class="md-free-pills" style="margin-bottom:12px">${client.favoriteServices.map(service => `<span class="pill pill--accent">${icon('sparkle')}${esc(service.name)} · ${service.count}</span>`).join('')}</div>` : ''}
      <div class="block-title">История посещений</div>
      <div class="md-row-list">${history.map(item => `<div class="md-row">
        <span class="md-row-main"><b>${esc(item.serviceName || 'Запись')}</b><small>${esc(formatDateLong(item.date))} · ${esc(item.time || '')}${item.paymentMethod ? ` · ${item.paymentMethod === 'cash' ? 'наличные' : item.paymentMethod === 'transfer' ? 'перевод' : esc(item.paymentMethod)}` : ''}</small></span>
        <span class="md-row-value"><b>${money(item.price)}</b><small>${mdIsCancelled(item) ? 'отменена' : mdIsCompleted(item) ? 'состоялась' : 'предстоящая'}</small></span>
      </div>`).join('')}</div>
      <div class="md-actions" style="margin-top:14px">
        ${client.phone ? `<a class="btn" href="tel:${esc(String(client.phone).replace(/[^+\d]/g, ''))}">${icon('phone')}<span>Позвонить</span></a>` : ''}
        <button class="btn ghost no-grow" type="button" data-sms-client="${esc(client.key)}">${icon('message')}<span>Написать SMS</span></button>
        <button class="btn ghost no-grow" type="button" id="md-client-close-2">Закрыть</button>
      </div>
    </div>
  </div>`;
}

function mdClientsSection(loading) {
  if (loading) return `<section class="master-section">${skeletonList(3, 'row')}</section>`;
  const clients = mdFilteredClients();
  const allClientsForCounts = mdClientsAggregate();
  const repeat = allClientsForCounts.filter(mdIsRepeatClient).length;
  const newClientsCount = allClientsForCounts.length - repeat;
  const noVisits = allClientsForCounts.filter(client => !client.completed && !client.visits).length;
  const statusFilter = ['all', 'new', 'repeat', 'none'].includes(state.clientStatusFilter) ? state.clientStatusFilter : 'all';
  return `<section class="master-section load-region">
    <div class="card md-toolbar reveal">
      <div class="md-toolbar-row">
        <div class="field field--compact md-search">
          <label class="field-label" for="md-client-search">Поиск клиента</label>
          ${icon('search')}
          <div class="field-control"><input class="input" id="md-client-search" type="search" value="${esc(state.clientQuery || '')}" placeholder="Имя, телефон или email" autocomplete="off"></div>
        </div>
        <div class="field field--compact">
          <label class="field-label" for="md-client-sort">Сортировка</label>
          <div class="field-control is-select"><select class="input" id="md-client-sort">
            <option value="total" ${state.clientSort === 'total' ? 'selected' : ''}>По сумме</option>
            <option value="visits" ${state.clientSort === 'visits' ? 'selected' : ''}>По визитам</option>
            <option value="last" ${state.clientSort === 'last' ? 'selected' : ''}>По последнему визиту</option>
            <option value="new" ${state.clientSort === 'new' ? 'selected' : ''}>Сначала новые</option>
            <option value="repeat" ${state.clientSort === 'repeat' ? 'selected' : ''}>Сначала постоянные</option>
            <option value="name" ${state.clientSort === 'name' ? 'selected' : ''}>По имени</option>
          </select></div>
        </div>
      </div>
      <div class="md-client-filters" role="group" aria-label="Фильтр по статусу клиента">
        <button class="chip-btn md-client-filter-btn ${statusFilter === 'all' ? 'is-selected' : ''}" type="button" data-md-client-filter="all" aria-pressed="${statusFilter === 'all'}">Все · ${allClientsForCounts.length}</button>
        <button class="chip-btn md-client-filter-btn ${statusFilter === 'new' ? 'is-selected' : ''}" type="button" data-md-client-filter="new" aria-pressed="${statusFilter === 'new'}">Новые · ${newClientsCount}</button>
        <button class="chip-btn md-client-filter-btn ${statusFilter === 'repeat' ? 'is-selected' : ''}" type="button" data-md-client-filter="repeat" aria-pressed="${statusFilter === 'repeat'}">Постоянные · ${repeat}</button>
        <button class="chip-btn md-client-filter-btn ${statusFilter === 'none' ? 'is-selected' : ''}" type="button" data-md-client-filter="none" aria-pressed="${statusFilter === 'none'}">Без посещений · ${noVisits}</button>
      </div>
      <p class="md-note"><span id="md-clients-count">${clients.length}</span> ${plural(clients.length, ['клиент', 'клиента', 'клиентов'])} · новых: ${newClientsCount} · постоянных: ${repeat} · без посещений: ${noVisits}. Новые — меньше двух состоявшихся визитов, постоянные — два и больше, без посещений — ещё не записывались.</p>
      ${state.masterUsersError ? `<p class="md-note">Профили пользователей сейчас недоступны (${esc(state.masterUsersError)}), поэтому показаны только данные из записей.</p>` : ''}
    </div>
    <div id="md-clients-results">${mdClientsResultsHTML()}</div>
    <p class="md-note">Клиентская база включает все профили пользователей (включая тех, кто ещё не записывался) и данные из записей студии: записи без профиля также отображаются отдельной карточкой. Отдельной CRM-коллекции в проекте нет. Суммы — по состоявшимся записям, отменённые в выручку не входят.</p>
    ${mdClientModalHTML()}
  </section>`;
}

/* ---------- finances ---------- */

function mdPaymentParts(items) {
  const cash = items.filter(item => item.paymentMethod === 'cash');
  const transfer = items.filter(item => item.paymentMethod === 'transfer');
  const none = items.filter(item => item.paymentMethod !== 'cash' && item.paymentMethod !== 'transfer');
  return [
    { label: 'Наличными', value: mdSumPrice(cash), display: money(mdSumPrice(cash)) },
    { label: 'Переводом', value: mdSumPrice(transfer), display: money(mdSumPrice(transfer)) },
    { label: 'Способ не указан', value: mdSumPrice(none), display: money(mdSumPrice(none)) }
  ].filter(part => part.value > 0);
}

function mdFinancesSection(loading) {
  if (loading) return `<section class="master-section">${skeletonList(2, 'chart')}</section>`;
  const range = mdPeriodRange(state.mdFinPeriod || 'month');
  const { current, previous } = mdRangeStats(range);
  const chart = mdChartValues(current.completedItems, range, item => Number(item.price || 0));
  const finCompletedSeries = mdChartValues(current.completedItems, range, () => 1).values;
  const finAvgCheckSeries = chart.values.map((revenue, index) => finCompletedSeries[index] ? revenue / finCompletedSeries[index] : 0);
  const services = mdServiceStats(current.completedItems);
  const totalRevenue = current.revenue || 1;
  const futureItems = (state.masterAllAppointments || []).filter(mdIsFutureBooked);
  const allCompleted = (state.masterAllAppointments || []).filter(mdIsCompleted);
  const allTimeRevenue = mdSumPrice(allCompleted);
  const allTimeDates = allCompleted.map(item => item.date).filter(Boolean).sort();
  const allTimeRange = allTimeDates.length ? `${formatDateShort(allTimeDates[0])} — ${formatDateShort(allTimeDates[allTimeDates.length - 1])}` : 'данных пока нет';
  const allTimeSub = `${allCompleted.length} ${plural(allCompleted.length, ['состоявшаяся запись', 'состоявшиеся записи', 'состоявшихся записей'])} · ${allTimeRange}${state.masterAnalyticsTruncated ? ' · загружена часть истории (лимит 2000 записей)' : ' · по загруженной истории'}`;
  const operations = [...current.completedItems].sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)).slice(0, 20);
  return `<section class="master-section load-region">
    <div class="md-toolbar">${mdPeriodControl('finances', range.period)}</div>

    <div class="md-alltime-wrap">
      ${mdKpiCard('Общая выручка за всё время', money(allTimeRevenue), '', allTimeSub, 'wallet')}
    </div>

    <div class="md-kpi-grid md-kpi-grid--4">
      ${mdKpiCard('Выручка периода', money(current.revenue), mdDeltaHTML(current.revenue, previous.revenue), 'по состоявшимся записям', 'wallet', chart.values)}
      ${mdKpiCard('Средний чек', money(Math.round(current.avgCheck)), mdDeltaHTML(current.avgCheck, previous.avgCheck), 'по состоявшимся записям', 'chart', finAvgCheckSeries)}
      ${mdKpiCard('Состоявшиеся записи', String(current.completedItems.length), mdDeltaHTML(current.completedItems.length, previous.completedItems.length), 'за выбранный период', 'calendarCheck', finCompletedSeries)}
      ${mdKpiCard('Ожидаемая сумма будущих', money(mdSumPrice(futureItems)), `<span class="md-delta is-flat">все будущие даты</span>`, 'не входит в выручку периода', 'clock')}
    </div>

    <section class="card reveal" aria-labelledby="md-fin-chart-title">
      <div class="md-card-head"><div><h3 id="md-fin-chart-title">Динамика поступлений</h3><small>По состоявшимся записям, с предыдущим периодом</small></div><span class="count-badge">${money(current.revenue)}</span></div>
      <div class="md-chart-legend"><span><span class="md-swatch-line"></span>Текущий период</span><span><span class="md-swatch-line is-prev"></span>Предыдущий период</span></div>
      ${mdAreaChart({ buckets: chart.buckets, values: chart.values, prevValues: chart.prevValues, emptyText: 'За выбранный период состоявшихся записей нет.' })}
      ${mdRevenueNote()}
    </section>

    <div class="md-grid-2">
      <section class="card reveal" aria-labelledby="md-fin-pay-title">
        <div class="md-card-head"><div><h3 id="md-fin-pay-title">Способы оплаты</h3><small>По сумме состоявшихся записей</small></div></div>
        ${mdDonut(mdPaymentParts(current.completedItems), money(current.revenue), 'выручка')}
        <p class="md-note">Способ оплаты выбирает клиент при записи: наличные или перевод. Это не подтверждение фактического поступления денег.</p>
      </section>

      <section class="card reveal" aria-labelledby="md-fin-expenses-title">
        <div class="md-card-head"><div><h3 id="md-fin-expenses-title">Расходы и прибыль</h3><small>Учёт расходов пока не ведётся</small></div><span class="stat-icon" aria-hidden="true">${icon('info')}</span></div>
        <p class="md-note" style="font-size:13.5px;color:var(--ink-2)">В проекте нет коллекции или полей для расходов, аренды, материалов и налогов. Поэтому чистая прибыль не рассчитывается и не показывается, чтобы не выдавать выручку за прибыль.</p>
        <p class="md-note" style="margin-top:8px">Расширение предусмотрено архитектурно: когда появится учёт расходов с датой и суммой, этот блок сможет считать чистую прибыль как «выручка минус расходы за период».</p>
      </section>
    </div>

    <section class="card reveal" aria-labelledby="md-fin-services-title">
      <div class="md-card-head"><div><h3 id="md-fin-services-title">Доход по услугам</h3><small>За выбранный период</small></div></div>
      ${services.length ? `<div class="md-table-wrap"><table class="md-table">
        <thead><tr><th>Услуга</th><th class="num">Выполнений</th><th class="num">Выручка</th><th class="num">Доля</th><th class="num">Средний чек</th></tr></thead>
        <tbody>${services.map(stat => `<tr><td><b>${esc(stat.name)}</b></td><td class="num">${stat.count}</td><td class="num">${money(stat.revenue)}</td><td class="num">${Math.round((stat.revenue / totalRevenue) * 100)}%</td><td class="num">${money(Math.round(stat.avgPrice))}</td></tr>`).join('')}</tbody>
      </table></div>`
      : emptyState({ iconName: 'tag', title: 'Дохода по услугам пока нет', text: 'В этом периоде нет состоявшихся записей.', compact: true })}
    </section>

    <section class="card reveal" aria-labelledby="md-fin-history-title">
      <div class="md-card-head"><div><h3 id="md-fin-history-title">История операций</h3><small>Последние состоявшиеся записи периода</small></div>
      <button class="chip-btn" type="button" id="md-export-csv" ${current.completedItems.length ? '' : 'disabled'}>${icon('download')}<span>CSV</span></button></div>
      ${operations.length ? `<div class="md-row-list">${operations.map(item => `<div class="md-row">
        <span class="md-row-main"><b>${esc(item.serviceName || 'Запись')}</b><small>${esc(formatDateShort(item.date))} · ${esc(item.time || '')} · ${esc(item.clientName || 'Клиент')}</small></span>
        <span class="md-row-value"><b>${money(item.price)}</b><small>${item.paymentMethod === 'cash' ? 'наличные' : item.paymentMethod === 'transfer' ? 'перевод' : 'не указан'}</small></span>
      </div>`).join('')}</div>`
      : emptyState({ iconName: 'wallet', title: 'Операций за период нет', text: 'Состоявшиеся записи появятся здесь после своих дат.', compact: true })}
    </section>
  </section>`;
}

function mdExportCsv() {
  const range = mdPeriodRange(state.mdFinPeriod || 'month');
  const rows = (state.masterAllAppointments || [])
    .filter(item => mdInRange(item, range.start, range.end) && mdIsCompleted(item))
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const escapeCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['Дата', 'Время', 'Клиент', 'Телефон', 'Услуга', 'Цена RUB', 'Способ оплаты', 'Статус'].join(';'),
    ...rows.map(item => [item.date || '', item.time || '', item.clientName || '', item.clientPhone || '', item.serviceName || '', Number(item.price || 0), item.paymentMethod === 'cash' ? 'Наличные' : item.paymentMethod === 'transfer' ? 'Перевод' : '', 'Состоялась'].map(escapeCell).join(';'))
  ];
  const blob = new Blob([`\ufeff${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `angelnails-finances-${range.start}-${range.end}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`Выгружено записей: ${rows.length}`, 'success');
}

/* ---------- analytics ---------- */

function mdAnalyticsSection(loading) {
  if (loading) return `<section class="master-section">${skeletonList(2, 'chart')}</section>`;
  const range = mdPeriodRange(state.anPeriod || state.mdPeriod || 'month');
  const { current, previous, clients } = mdRangeStats(range);
  const revenueChart = mdChartValues(current.completedItems, range, item => Number(item.price || 0));
  const bookingsChart = mdChartValues(current.bookedItems, range, () => 1);
  const cancelDenominator = current.completedItems.length + current.cancelledItems.length;
  const cancelRate = cancelDenominator ? (current.cancelledItems.length / cancelDenominator) * 100 : 0;
  const prevCancelDenominator = previous.completedItems.length + previous.cancelledItems.length;
  const prevCancelRate = prevCancelDenominator ? (previous.cancelledItems.length / prevCancelDenominator) * 100 : 0;
  const repeatClients = new Set(current.bookedItems.filter(item => {
    const key = mdClientKey(item);
    return current.bookedItems.filter(other => mdClientKey(other) === key).length > 1;
  }).map(mdClientKey)).size;
  const avgVisits = current.clients ? current.bookedCount / current.clients : 0;
  const clientValue = current.clients ? current.revenue / current.clients : 0;
  const services = mdServiceStats(current.completedItems);
  const servicesByCount = [...services].sort((a, b) => b.count - a.count || b.revenue - a.revenue);
  const revenuePieParts = (() => {
    const parts = services.slice(0, 5).map(stat => ({ label: stat.name, value: stat.revenue, display: money(stat.revenue) }));
    const restRevenue = services.slice(5).reduce((sum, stat) => sum + Number(stat.revenue || 0), 0);
    if (restRevenue > 0) parts.push({ label: 'Прочие услуги', value: restRevenue, display: money(restRevenue) });
    return parts;
  })();
  const catalogNames = new Map((state.masterServices || []).map(service => [String(service.name || '').toLowerCase(), service]));
  const quietServices = (state.masterServices || []).filter(service => service.active !== false
    && !services.some(stat => String(stat.name || '').toLowerCase() === String(service.name || '').toLowerCase()));
  const newByBucketRows = mdBuckets(range.start, range.end, range.granularity === 'day' ? 'week' : range.granularity).map(bucket => ({
    label: bucket.shortLabel || bucket.label,
    value: clients.filter(client => client.firstDate && client.firstDate >= bucket.start && client.firstDate <= bucket.end).length
  }));
  const statusParts = [
    { label: 'Состоявшиеся', value: current.completedItems.length, display: `${current.completedItems.length}`, color: 'var(--success)' },
    { label: 'Предстоящие', value: current.bookedItems.filter(mdIsFutureBooked).length, display: `${current.bookedItems.filter(mdIsFutureBooked).length}`, color: 'var(--chart-2)' },
    { label: 'Отменённые', value: current.cancelledItems.length, display: `${current.cancelledItems.length}`, color: 'var(--danger)' }
  ];
  return `<section class="master-section load-region">
    <div class="md-toolbar">${mdPeriodControl('analytics', range.period)}</div>

    <div class="md-kpi-grid md-kpi-grid--4">
      ${mdKpiCard('Выручка', money(current.revenue), mdDeltaHTML(current.revenue, previous.revenue), 'состоявшиеся записи', 'wallet')}
      ${mdKpiCard('Средний чек', money(Math.round(current.avgCheck)), mdDeltaHTML(current.avgCheck, previous.avgCheck), 'состоявшиеся записи', 'chart')}
      ${mdKpiCard('Доля отмен', `${cancelRate.toFixed(1)}%`, mdDeltaHTML(cancelRate, prevCancelRate, true), 'отменённые из завершённых по дате', 'ban')}
      ${mdKpiCard('Новые клиенты', String(current.newClients), mdDeltaHTML(current.newClients, previous.newClients), 'первая запись в периоде', 'users')}
    </div>

    <section class="card reveal" aria-labelledby="md-an-revenue-title">
      <div class="md-card-head"><div><h3 id="md-an-revenue-title">Финансовая динамика</h3><small>Выручка по ${range.granularity === 'month' ? 'месяцам' : range.granularity === 'week' ? 'неделям' : 'дням'} с прошлым периодом</small></div></div>
      <div class="md-chart-legend"><span><span class="md-swatch-line"></span>Текущий период</span><span><span class="md-swatch-line is-prev"></span>Предыдущий период</span></div>
      ${mdAreaChart({ buckets: revenueChart.buckets, values: revenueChart.values, prevValues: revenueChart.prevValues, emptyText: 'Выручки за выбранный период пока нет.' })}
      ${mdRevenueNote()}
    </section>

    <div class="md-grid-2">
      <section class="card reveal" aria-labelledby="md-an-bookings-title">
        <div class="md-card-head"><div><h3 id="md-an-bookings-title">Динамика записей</h3><small>Активные записи за период</small></div><span class="count-badge">${current.bookedCount}</span></div>
        ${mdBarChart(bookingsChart.buckets.map((bucket, index) => ({ label: bucket.shortLabel || bucket.label, value: bookingsChart.values[index] })), { emptyText: 'Записей за период нет.' })}
      </section>

      <section class="card reveal" aria-labelledby="md-an-status-title">
        <div class="md-card-head"><div><h3 id="md-an-status-title">Статусы записей</h3><small>Структура выбранного периода</small></div></div>
        ${mdDonut(statusParts, String(current.completedItems.length + current.cancelledItems.length), 'всего завершённых по дате')}
        <p class="md-note">Предстоящие записи ещё не завершены и показаны отдельно от состоявшихся и отменённых.</p>
      </section>
    </div>

    <div class="md-grid-2">
      <section class="card reveal" aria-labelledby="md-an-clients-title">
        <div class="md-card-head"><div><h3 id="md-an-clients-title">Клиентская аналитика</h3><small>По записям выбранного периода</small></div></div>
        <div class="md-stat-row" style="margin-top:0">
          <span class="md-mini-stat"><b>${current.clients}</b><small>клиентов за период</small></span>
          <span class="md-mini-stat"><b>${repeatClients}</b><small>повторных в периоде</small></span>
          <span class="md-mini-stat"><b>${avgVisits.toFixed(1)}</b><small>визитов на клиента</small></span>
          <span class="md-mini-stat"><b>${money(Math.round(clientValue))}</b><small>выручка на клиента</small></span>
          <span class="md-mini-stat"><b>${current.newClients}</b><small>новых клиентов</small></span>
          <span class="md-mini-stat"><b>${Math.max(0, current.clients - current.newClients)}</b><small>вернувшихся</small></span>
        </div>
        <div class="block-title">Новые клиенты по периодам</div>
        ${mdBarChart(newByBucketRows, { emptyText: 'Новых клиентов за период не было.' })}
      </section>

      <section class="card reveal" aria-labelledby="md-an-pay-title">
        <div class="md-card-head"><div><h3 id="md-an-pay-title">Оплата по выручке</h3><small>Выбор клиента при записи</small></div></div>
        ${mdDonut(mdPaymentParts(current.completedItems), money(current.revenue), 'выручка')}
      </section>
    </div>

    <section class="card reveal" aria-labelledby="md-an-revenue-pie-title">
      <div class="md-card-head"><div><h3 id="md-an-revenue-pie-title">Структура выручки по услугам</h3><small>Круговая диаграмма · топ-5 услуг и прочие по состоявшимся записям</small></div></div>
      ${mdPieChart(revenuePieParts, money)}
    </section>

    <section class="card reveal" aria-labelledby="md-an-services-title">
      <div class="md-card-head"><div><h3 id="md-an-services-title">Услуги: популярность и доходность</h3><small>По состоявшимся записям, цена каталога — текущая из прайса</small></div></div>
      ${servicesByCount.length ? `<div class="md-table-wrap"><table class="md-table">
        <thead><tr><th>Услуга</th><th class="num">Выполнений</th><th class="num">Выручка</th><th class="num">Средняя стоимость</th><th class="num">Цена в прайсе</th></tr></thead>
        <tbody>${servicesByCount.map(stat => `<tr><td><b>${esc(stat.name)}</b></td><td class="num">${stat.count}</td><td class="num">${money(stat.revenue)}</td><td class="num">${money(Math.round(stat.avgPrice))}</td><td class="num">${mdCatalogPrice(stat.serviceId, stat.name) ? money(mdCatalogPrice(stat.serviceId, stat.name)) : '—'}</td></tr>`).join('')}</tbody>
      </table></div>`
      : emptyState({ iconName: 'tag', title: 'Услуг с выручкой за период нет', text: 'После состоявшихся визитов здесь появятся самые доходные и популярные услуги.', compact: true })}
      ${quietServices.length ? `<p class="md-note" style="margin-top:10px">Без состоявшихся записей за период: ${quietServices.map(service => esc(service.name)).join(', ')}.</p>` : ''}
      ${catalogNames.size ? '' : ''}
    </section>

    <section class="card reveal" aria-labelledby="md-an-summary-title">
      <div class="md-card-head"><div><h3 id="md-an-summary-title">Сводка записей</h3><small>Выбранный период</small></div></div>
      <div class="md-stat-row" style="margin:0">
        <span class="md-mini-stat"><b>${current.bookedCount + current.cancelledItems.length}</b><small>всего записей</small></span>
        <span class="md-mini-stat"><b>${current.bookedItems.filter(mdIsFutureBooked).length}</b><small>предстоящих</small></span>
        <span class="md-mini-stat"><b>${current.completedItems.length}</b><small>состоявшихся</small></span>
        <span class="md-mini-stat"><b>${current.cancelledItems.length}</b><small>отменённых</small></span>
        <span class="md-mini-stat"><b>${cancelRate.toFixed(1)}%</b><small>доля отмен</small></span>
        <span class="md-mini-stat"><b>${money(current.revenue)}</b><small>выручка периода</small></span>
      </div>
    </section>
  </section>`;
}

/* ---------- schedule: bulk slots & day presets (existing bookingSlots model) ---------- */

const MD_SCHEDULE_STEPS = [15, 20, 30, 45, 60];
const MD_DAY_PRESETS = [
  { id: 'full', label: 'Обычный день · 09:00–18:00', start: '09:00', end: '18:00', step: 60, break: 0 },
  { id: 'long', label: 'Продлённый день · 09:00–20:00', start: '09:00', end: '20:00', step: 60, break: 0 },
  { id: 'short', label: 'Короткий день · 10:00–16:00', start: '10:00', end: '16:00', step: 60, break: 0 },
  { id: 'evening', label: 'Вечер · 16:00–20:00', start: '16:00', end: '20:00', step: 30, break: 0 }

];

function mdTimeToMinutes(value) {
  const normalized = normalizeSlotTime(value);
  if (!normalized) return NaN;
  return Number(normalized.slice(0, 2)) * 60 + Number(normalized.slice(3, 5));
}

function mdMinutesToTime(value) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1439) return '';
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function mdBulkSlotPlan(date, startValue, endValue, stepValue, breakValue, existingSlots) {
  // Совместимость: старые вызовы передавали existingSlots пятым аргументом.
  if (Array.isArray(breakValue)) { existingSlots = breakValue; breakValue = 0; }
  const dateValue = String(date || '');
  const start = mdTimeToMinutes(startValue);
  const end = mdTimeToMinutes(endValue);
  const step = Number(stepValue);
  const breakMinutes = Number(breakValue || 0);
  const plan = {
    date: dateValue,
    startMinutes: start,
    endMinutes: end,
    step,
    breakMinutes,
    interval: step + breakMinutes,
    times: [],
    create: [],
    existingCount: 0,
    pastCount: 0,
    error: ''
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || !parseIsoDate(dateValue)) { plan.error = 'Выбери корректную дату.'; return plan; }
  if (dateValue < today()) { plan.error = 'Нельзя создавать слоты на прошедшую дату.'; return plan; }
  if (!Number.isFinite(start) || !Number.isFinite(end)) { plan.error = 'Укажи корректное время начала и окончания дня.'; return plan; }
  if (end <= start) { plan.error = 'Конец рабочего дня должен быть позже начала.'; return plan; }
  if (!MD_SCHEDULE_STEPS.includes(step)) { plan.error = 'Выбери длительность слота: 15, 20, 30, 45 или 60 минут.'; return plan; }
  if (![0, 10, 15, 30].includes(breakMinutes)) { plan.error = 'Выбери перерыв между слотами: 0, 10, 15 или 30 минут.'; return plan; }
  const existingTimes = new Set((existingSlots || [])
    .filter(slot => !slot.date || slot.date === dateValue)
    .map(slot => normalizeSlotTime(slot.time))
    .filter(Boolean));
  const nowText = currentTime();
  const nowMinutes = dateValue === today() ? Number(nowText.slice(0, 2)) * 60 + Number(nowText.slice(3, 5)) : -1;
  for (let minutes = start; minutes <= end; minutes += plan.interval) {
    const time = mdMinutesToTime(minutes);
    plan.times.push(time);
    if (existingTimes.has(time)) { plan.existingCount += 1; continue; }
    if (minutes <= nowMinutes) { plan.pastCount += 1; continue; }
    plan.create.push(time);
  }
  return plan;
}

function mdBulkPreviewText(plan) {
  if (!plan || plan.error) return (plan && plan.error) || 'Укажи начало и конец рабочего дня.';
  if (!plan.times.length) return 'Укажи начало и конец рабочего дня.';
  if (!plan.create.length) {
    return `Новых слотов нет: все ${plan.times.length} времён уже существуют${plan.pastCount ? `, прошедших сегодня пропущено: ${plan.pastCount}` : ''}.`;
  }
  return `Будет создано: ${plan.create.length} · уже существует: ${plan.existingCount}${plan.pastCount ? ` · пропущено прошедших сегодня: ${plan.pastCount}` : ''} · ${plan.create[0]}–${plan.create[plan.create.length - 1]}`;
}

async function mdCreateBulkSlots(date, startValue, endValue, stepValue, breakValue) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может создавать слоты. Существующие занятые и закрытые слоты не перезаписываются.');
  const dateValue = String(date || today());
  // Свежий список на эту дату защищает занятые и закрытые слоты от перезаписи.
  await loadMasterSlots(dateValue);
  const plan = mdBulkSlotPlan(dateValue, startValue, endValue, stepValue, breakValue || 0, state.masterSlots);
  if (plan.error) throw new Error(plan.error);
  if (!plan.create.length) throw new Error('Новых слотов создавать не нужно: все выбранные времена уже существуют или уже прошли.');
  let created = 0;
  let skippedNow = 0;
  await runTransaction(db, async transaction => {
    created = 0;
    skippedNow = 0;
    const refs = plan.create.map(time => doc(db, 'bookingSlots', slotDocumentId(dateValue, time)));
    const snapshots = [];
    for (const ref of refs) snapshots.push(await transaction.get(ref));
    const nowStamp = serverTimestamp();
    snapshots.forEach((snapshot, index) => {
      if (snapshot.exists()) { skippedNow += 1; return; }
      const time = plan.create[index];
      const slotId = slotDocumentId(dateValue, time);
      transaction.set(refs[index], {
        slotId, date: dateValue, time, startMinutes: mdTimeToMinutes(time), status: 'available',
        createdBy: state.user.uid, createdAt: nowStamp, updatedAt: nowStamp
      });
      created += 1;
    });
  });
  return { created, skipped: plan.existingCount + skippedNow, pastCount: plan.pastCount, plan };
}

/* ---------- multi-date bulk scheduling ---------- */

function mdBulkCandidateTimes(startValue, endValue, stepValue, breakValue) {
  const start = mdTimeToMinutes(startValue);
  const end = mdTimeToMinutes(endValue);
  const step = Number(stepValue);
  const breakMinutes = Number(breakValue || 0);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  if (!MD_SCHEDULE_STEPS.includes(step) || ![0, 10, 15, 30].includes(breakMinutes)) return [];
  const times = [];
  for (let minutes = start; minutes <= end; minutes += step + breakMinutes) times.push(mdMinutesToTime(minutes));
  return times;
}

function mdBulkPlanForDate(date, times, slotsOnDate) {
  const byTime = new Map();
  (slotsOnDate || []).forEach(slot => {
    const normalized = normalizeSlotTime(slot.time);
    if (normalized) byTime.set(normalized, slot);
  });
  const nowText = currentTime();
  const nowMinutes = date === today() ? Number(nowText.slice(0, 2)) * 60 + Number(nowText.slice(3, 5)) : -1;
  const row = { date, create: [], existing: 0, conflict: 0, past: 0, total: times.length };
  times.forEach(time => {
    const slot = byTime.get(time);
    if (slot) {
      if (slot.status === 'available') row.existing += 1;
      else row.conflict += 1;
      return;
    }
    if (mdTimeToMinutes(time) <= nowMinutes) { row.past += 1; return; }
    row.create.push(time);
  });
  return row;
}

function mdBulkPlanMulti(dates, startValue, endValue, stepValue, breakValue, slotsByDate) {
  const validDates = [...new Set((dates || []).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && parseIsoDate(date) && date >= today()))].sort();
  const times = mdBulkCandidateTimes(startValue, endValue, stepValue, breakValue);
  const rows = validDates.map(date => mdBulkPlanForDate(date, times, (slotsByDate && slotsByDate[date]) || []));
  const totals = rows.reduce((sum, row) => ({
    create: sum.create + row.create.length,
    existing: sum.existing + row.existing,
    conflict: sum.conflict + row.conflict,
    past: sum.past + row.past
  }), { create: 0, existing: 0, conflict: 0, past: 0 });
  return { dates: validDates, times, rows, totals, start: startValue, end: endValue, step: Number(stepValue), breakMinutes: Number(breakValue || 0) };
}

async function mdBulkFetchPlan(dates, startValue, endValue, stepValue, breakValue) {
  const validDates = [...new Set((dates || []).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && parseIsoDate(date) && date >= today()))].sort();
  if (!validDates.length) throw new Error('Сначала выбери даты на календаре выше.');
  const fresh = await mdFetchSlotsRange(validDates[0], validDates[validDates.length - 1], Math.min(4000, Math.max(1000, validDates.length * 40)));
  const byDate = {};
  fresh.forEach(slot => {
    if (!byDate[slot.date]) byDate[slot.date] = [];
    byDate[slot.date].push(slot);
  });
  return mdBulkPlanMulti(validDates, startValue, endValue, stepValue, breakValue, byDate);
}

async function mdCreateBulkSlotsMulti(dates, startValue, endValue, stepValue, breakValue) {
  if (!db || !isMasterSignedIn()) throw new Error('Только мастер может создавать слоты. Существующие занятые и закрытые слоты не перезаписываются.');
  // План пересчитывается по свежим данным прямо перед записью: занятые и закрытые
  // интервалы пропускаются и никогда не перезаписываются.
  const plan = await mdBulkFetchPlan(dates, startValue, endValue, stepValue, breakValue);
  if (!plan.times.length) throw new Error('Проверь начало и конец дня, длительность слота и перерыв.');
  if (!plan.totals.create) throw new Error('Новых слотов создавать не нужно: все интервалы уже существуют, заняты или уже прошли.');
  const jobs = [];
  plan.rows.forEach(row => row.create.forEach(time => jobs.push({ date: row.date, time })));
  let created = 0;
  let skippedNow = 0;
  for (let offset = 0; offset < jobs.length; offset += 400) {
    const chunk = jobs.slice(offset, offset + 400);
    await runTransaction(db, async transaction => {
      const refs = chunk.map(job => doc(db, 'bookingSlots', slotDocumentId(job.date, job.time)));
      const snapshots = [];
      for (const ref of refs) snapshots.push(await transaction.get(ref));
      const nowStamp = serverTimestamp();
      snapshots.forEach((snapshot, index) => {
        if (snapshot.exists()) { skippedNow += 1; return; }
        const job = chunk[index];
        const slotId = slotDocumentId(job.date, job.time);
        transaction.set(refs[index], {
          slotId, date: job.date, time: job.time, startMinutes: mdTimeToMinutes(job.time), status: 'available',
          createdBy: state.user.uid, createdAt: nowStamp, updatedAt: nowStamp
        });
        created += 1;
      });
    });
  }
  return {
    created,
    skipped: plan.totals.existing + skippedNow,
    conflict: plan.totals.conflict,
    past: plan.totals.past,
    dates: plan.dates.length,
    plan
  };
}

/* ---------- пользовательские шаблоны расписания (это устройство) ---------- */

function mdTemplates() {
  try {
    const parsed = JSON.parse(mdLocalGet('an-md-templates-v1') || '[]');
    return Array.isArray(parsed) ? parsed.filter(template => template && template.id && template.name).slice(0, 20) : [];
  } catch { return []; }
}

function mdSaveTemplates(list) {
  try { mdLocalSet('an-md-templates-v1', JSON.stringify((list || []).slice(0, 20))); } catch { /* noop */ }
}

/* ---------- schedule overview wrapper ---------- */

function mdScheduleSection(loading) {
  const overviewItems = state.masterSlotsOverviewItems || [];
  const days = upcomingDates(14).map(date => {
    const daySlots = overviewItems.filter(slot => slot.date === date);
    return {
      date,
      label: `${parseIsoDate(date) ? parseIsoDate(date).getDate() : ''} ${weekdayShort(date)}`,
      value: daySlots.filter(slot => slot.status === 'available').length,
      today: date === today(),
      sub: daySlots.length ? `занято ${daySlots.filter(slot => slot.status === 'booked').length}` : 'нет окон'
    };
  });
  const overview = loading || !overviewItems.length ? '' : `<section class="card reveal" aria-labelledby="md-schedule-overview-title">
    <div class="md-card-head"><div><h3 id="md-schedule-overview-title">Свободные окна на 14 дней</h3><small>Нажми на день, чтобы открыть его ниже</small></div>
    <button class="chip-btn" type="button" data-master-section="calendar">Календарь</button></div>
    ${mdBarChart(days, { emptyText: 'Окна на ближайшие дни не открыты.' })}
    <div class="md-free-pills">${days.filter(day => !day.value).slice(0, 7).map(day => `<button class="pill pill--muted" type="button" data-md-schedule-date="${esc(day.date)}">${esc(formatDateShort(day.date))}: нет свободного времени</button>`).join('')}</div>
  </section>`;

  const settings = mdSettings();
  const schedDefaults = settings.sched;
  const bulkStart = state.mdBulkStart || schedDefaults.start;
  const bulkEnd = state.mdBulkEnd || schedDefaults.end;
  const bulkStep = Number(state.mdBulkStep || schedDefaults.step || 30);
  const bulkBreak = Number(state.mdBulkBreak ?? schedDefaults.break ?? 0);
  const bulkBusy = Boolean(state.mdBulkBusy);
  const selectedDates = [...new Set((state.mdBulkDates || []).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && parseIsoDate(date) && date >= today()))].sort();
  const monthValue = state.mdBulkMonth || String(today()).slice(0, 7);
  const { start: gridStart, firstOfMonth } = mdMonthGridRange(monthValue);
  const monthTitleRaw = parseIsoDate(firstOfMonth) ? parseIsoDate(firstOfMonth).toLocaleString('ru-RU', { month: 'long', year: 'numeric' }) : monthValue;
  const monthTitle = monthTitleRaw.charAt(0).toUpperCase() + monthTitleRaw.slice(1);
  const dowAll = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  const dowLabels = mdFirstDow() === 0 ? [dowAll[6], ...dowAll.slice(0, 6)] : dowAll;
  const overviewByDate = {};
  overviewItems.forEach(slot => {
    if (!overviewByDate[slot.date]) overviewByDate[slot.date] = { available: 0, booked: 0 };
    if (slot.status === 'available') overviewByDate[slot.date].available += 1;
    if (slot.status === 'booked') overviewByDate[slot.date].booked += 1;
  });
  const cells = Array.from({ length: 42 }, (_, index) => mdAddDays(gridStart, index)).map(date => {
    const parsed = parseIsoDate(date);
    const muted = String(date).slice(0, 7) !== String(firstOfMonth).slice(0, 7);
    const past = date < today();
    const selected = selectedDates.includes(date);
    const info = overviewByDate[date] || { available: 0, booked: 0 };
    return `<button class="md-bulk-cell${selected ? ' is-selected' : ''}${muted ? ' is-muted' : ''}${date === today() ? ' is-today' : ''}" type="button" data-md-bulk-date="${esc(date)}" ${past ? 'disabled' : ''} aria-pressed="${selected}" aria-label="${esc(formatDateLong(date))}${selected ? ', выбрана' : ''}${info.available ? `, свободно окон: ${info.available}` : ''}${info.booked ? `, занято: ${info.booked}` : ''}">
      <span class="md-bulk-num">${parsed ? parsed.getDate() : ''}</span>
      ${(info.available || info.booked) ? `<span class="md-bulk-dots">${info.available ? '<span class="is-free" aria-hidden="true"></span>' : ''}${info.booked ? '<span class="is-booked" aria-hidden="true"></span>' : ''}</span>` : ''}
    </button>`;
  }).join('');
  const bulkStepOptions = MD_SCHEDULE_STEPS.map(step => `<option value="${step}" ${bulkStep === step ? 'selected' : ''}>${step} мин</option>`).join('');
  const bulkBreakOptions = [[0, 'Без перерыва'], [10, '10 мин'], [15, '15 мин'], [30, '30 мин']].map(([value, label]) => `<option value="${value}" ${bulkBreak === value ? 'selected' : ''}>${label}</option>`).join('');
  const candidateTimes = mdBulkCandidateTimes(bulkStart, bulkEnd, bulkStep, bulkBreak);
  const nowText = currentTime();
  const nowMin = Number(nowText.slice(0, 2)) * 60 + Number(nowText.slice(3, 5));
  const todayPast = selectedDates.includes(today()) ? candidateTimes.filter(time => mdTimeToMinutes(time) <= nowMin).length : 0;
  let bulkPreviewInitial = 'Выбери даты на календаре выше — можно несколько. Затем проверь время и нажми кнопку ниже.';
  if (selectedDates.length && !candidateTimes.length) bulkPreviewInitial = 'Проверь начало и конец дня: конец должен быть позже начала.';
  else if (selectedDates.length) bulkPreviewInitial = `Дат выбрано: ${selectedDates.length} · интервалов в день: ${candidateTimes.length} · всего времён: ${selectedDates.length * candidateTimes.length}${todayPast ? ` · сегодня уже прошло: ${todayPast}` : ''}. Точный подсчёт с учётом существующих окон — на шаге подтверждения.`;
  const templates = mdTemplates();
  const bulkCreateLabel = settings.bulkConfirm ? 'Предварительный просмотр' : 'Создать слоты';
  const bulk = `<section class="card reveal" aria-labelledby="md-bulk-title">
    <div class="md-card-head"><div><h3 id="md-bulk-title">Массовое создание расписания</h3><small>Несколько дат и одинаковые интервалы за один раз</small></div><span class="stat-icon" aria-hidden="true">${icon('calendarPlus')}</span></div>
    <div class="md-bulk-cal" aria-label="Выбор дат">
      <div class="md-bulk-cal-head">
        <button class="icon-btn" type="button" data-md-bulk-month="-1" aria-label="Предыдущий месяц">${icon('chevronLeft')}</button>
        <b>${esc(monthTitle)}</b>
        <button class="icon-btn" type="button" data-md-bulk-month="1" aria-label="Следующий месяц">${icon('chevronRight')}</button>
      </div>
      <div class="md-bulk-cal-grid" role="group" aria-label="Даты для создания слотов">
        ${dowLabels.map(day => `<span class="md-bulk-dow">${day}</span>`).join('')}
        ${cells}
      </div>
      <p class="md-note">Точка — свободные окна на ближайшие дни, вторая точка — есть занятые записи. Прошедшие даты выбрать нельзя.</p>
    </div>
    <div class="md-bulk-selected" aria-live="polite">
      ${selectedDates.length ? selectedDates.map(date => `<span class="pill pill--accent md-bulk-date-chip">${icon('calendar')}${esc(formatDateShort(date))}<button type="button" data-md-bulk-remove="${esc(date)}" aria-label="Убрать ${esc(formatDateShort(date))}">${icon('x')}</button></span>`).join('') : '<p class="md-note" style="margin:0">Даты не выбраны.</p>'}
      ${selectedDates.length ? `<button class="chip-btn danger" type="button" data-md-bulk-clear>Очистить выбор</button>` : ''}
    </div>
    <div class="md-bulk-presets" role="group" aria-label="Шаблоны рабочего дня">
      ${MD_DAY_PRESETS.map(preset => {
        const active = normalizeSlotTime(bulkStart) === preset.start && normalizeSlotTime(bulkEnd) === preset.end && bulkStep === preset.step && bulkBreak === Number(preset.break || 0);
        return `<button class="chip-btn md-preset-btn ${active ? 'is-selected' : ''}" type="button" data-md-day-preset="${esc(preset.id)}" aria-pressed="${active}">${icon('clock')}<span>${esc(preset.label)}</span></button>`;
      }).join('')}
      ${templates.map(template => `<span class="md-template-chip"><button class="chip-btn md-preset-btn" type="button" data-md-template-apply="${esc(template.id)}">${icon('check')}<span>${esc(template.name)}</span></button><button class="icon-btn md-template-del" type="button" data-md-template-delete="${esc(template.id)}" aria-label="Удалить шаблон ${esc(template.name)}">${icon('trash')}</button></span>`).join('')}
    </div>
    <div class="md-bulk-grid">
      ${fieldWrap('md-bulk-start', 'Начало дня', `<input class="input" id="md-bulk-start" type="time" value="${esc(bulkStart)}" ${loading || bulkBusy ? 'disabled' : ''}>`, { iconName: 'clock', extraClass: 'field--compact' })}
      ${fieldWrap('md-bulk-end', 'Конец дня', `<input class="input" id="md-bulk-end" type="time" value="${esc(bulkEnd)}" ${loading || bulkBusy ? 'disabled' : ''}>`, { iconName: 'clock', extraClass: 'field--compact' })}
      ${fieldWrap('md-bulk-step', 'Длительность слота', `<select class="input" id="md-bulk-step" ${loading || bulkBusy ? 'disabled' : ''}>${bulkStepOptions}</select>`, { select: true, extraClass: 'field--compact' })}
      ${fieldWrap('md-bulk-break', 'Перерыв между слотами', `<select class="input" id="md-bulk-break" ${loading || bulkBusy ? 'disabled' : ''}>${bulkBreakOptions}</select>`, { select: true, extraClass: 'field--compact' })}
    </div>
    <div class="md-bulk-template-save">
      ${fieldWrap('md-bulk-template-name', 'Свой шаблон', `<input class="input" id="md-bulk-template-name" type="text" maxlength="40" placeholder="Например, суббота · 10:00–15:00" ${loading || bulkBusy ? 'disabled' : ''}>`, { iconName: 'tag', extraClass: 'field--compact' })}
      <button class="btn ghost no-grow" type="button" id="md-bulk-template-save" ${loading || bulkBusy ? 'disabled' : ''}>${icon('plus')}<span>Сохранить текущее</span></button>
    </div>
    <p class="md-note md-bulk-preview" id="md-bulk-preview" aria-live="polite">${esc(bulkPreviewInitial)}</p>
    <div class="md-actions">
      <button class="btn" type="button" id="md-bulk-create" ${loading || bulkBusy || !selectedDates.length || !candidateTimes.length ? 'disabled' : ''}>${icon('plus')}<span>${bulkBusy ? 'Создаём слоты…' : bulkCreateLabel}</span></button>
    </div>
    <p class="md-note">Будут созданы только отсутствующие времена со статусом «свободно» на каждой выбранной дате. Занятые, закрытые и уже существующие слоты не перезаписываются; если пересечение найдено — оно пропускается с предупреждением на шаге подтверждения. Прошедшее сегодня время пропускается. Последнее время равно концу дня — как у существующих слотов студии.</p>
  </section>`;
  const bulkModal = `<div class="md-modal-backdrop" id="md-bulk-modal" hidden>
    <div class="md-modal card" role="dialog" aria-modal="true" aria-labelledby="md-bulk-modal-title">
      <div class="md-modal-head">
        <span class="stat-icon" aria-hidden="true">${icon('calendarPlus')}</span>
        <div style="flex:1;min-width:0">
          <h3 id="md-bulk-modal-title">Подтвердите создание расписания</h3>
          <small>Даты, интервалы и предупреждения об уже существующих окнах</small>
        </div>
        <button class="icon-btn" type="button" data-md-bulk-close aria-label="Закрыть">${icon('x')}</button>
      </div>
      <div id="md-bulk-modal-body"><p class="md-note">Считаем существующие интервалы…</p></div>
      <div class="md-actions" style="margin-top:14px">
        <button class="btn" type="button" data-md-bulk-confirm>Подтвердить и создать</button>
        <button class="btn ghost no-grow" type="button" data-md-bulk-close>Отмена</button>
      </div>
    </div>
  </div>`;
  const note = `<section class="card reveal">
    <div class="md-card-head"><div><h3>Как устроено расписание</h3><small>Совместимо с онлайн-записью клиентов</small></div><span class="stat-icon" aria-hidden="true">${icon('info')}</span></div>
    <p class="md-note" style="font-size:13.5px;color:var(--ink-2)">Расписание задаётся свободными окнами на конкретные даты — отдельной недельной сетки и коллекции выходных в текущей архитектуре нет. День без открытых окон клиенты просто не видят в записи. Ниже можно открыть или закрыть конкретное время на выбранную дату.</p>
  </section>`;
  return `${overview}${bulk}${bulkModal}${masterScheduleSection(loading)}${note}`;
}

/* ---------- services (price) list with search / sorting / delete ---------- */

function mdFilteredServices() {
  const query = String(state.mdServiceQuery || '').trim().toLowerCase();
  let services = [...(state.masterServices || [])].filter(service => {
    if (state.mdServiceOnlyActive && service.active === false) return false;
    return !query || String(service.name || '').toLowerCase().includes(query) || String(service.cat || '').toLowerCase().includes(query);
  });
  const sorts = {
    name: (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru'),
    priceAsc: (a, b) => Number(a.price || 0) - Number(b.price || 0),
    priceDesc: (a, b) => Number(b.price || 0) - Number(a.price || 0),
    minutes: (a, b) => Number(a.minutes || 0) - Number(b.minutes || 0)
  };
  services.sort(sorts[state.mdServiceSort] || sorts.name);
  return services;
}

function mdServicesResultsHTML() {
  const services = mdFilteredServices();
  if (!services.length) {
    return emptyState({ iconName: 'tag', title: 'Услуги не найдены', text: state.masterServices.length ? 'Попробуй изменить поиск или фильтр активности.' : 'Добавь первую услугу — она сразу появится в прайсе.' });
  }
  return `<div class="master-service-list">${services.map(service => `<article class="card master-service-row reveal${service.active ? '' : ' is-hidden'}">
      <span class="svc-icon" aria-hidden="true">${icon(serviceIconName(service))}</span>
      <span class="service-info"><b>${esc(service.name || service.id)}</b><small><span class="svc-status"><span class="status-dot ${service.active ? 'on' : 'off'}" aria-hidden="true"></span>${service.active ? 'Показывается клиентам' : 'Скрыта от клиентов'}</span><span>${Number(service.minutes || 0) ? `${Number(service.minutes)} мин` : 'длительность не указана'}</span><span>${esc(service.cat || '')}</span></small></span>
      <strong class="svc-price">${money(service.price)}</strong>
      <div class="master-service-actions">
        <button class="chip-btn master-mini-action" type="button" data-master-service-edit="${esc(service.id)}">${icon('edit')}<span>Изменить</span></button>
        <button class="chip-btn master-mini-action ${service.active ? 'danger' : ''}" type="button" data-master-service-toggle="${esc(service.id)}" data-active="${service.active ? 'true' : 'false'}">${icon(service.active ? 'eyeOff' : 'eye')}<span>${service.active ? 'Скрыть' : 'Вернуть'}</span></button>
        <button class="chip-btn master-mini-action danger" type="button" data-master-service-delete="${esc(service.id)}">${icon('trash')}<span>Удалить</span></button>
      </div>
    </article>`).join('')}</div>`;
}

/* ---------- settings ---------- */

function mdSettingsSection(loading) {
  if (loading) return `<section class="master-section">${skeletonList(2, 'row')}</section>`;
  const mode = state.themeMode || 'system';
  const settings = mdSettings();
  const periodOptions = MD_PERIODS.map(([id, label]) => `<option value="${id}" ${state.mdPeriod === id ? 'selected' : ''}>${label}</option>`).join('');
  const sectionOptions = [
    ['home', 'Главная панель'], ['calendar', 'Календарь'], ['clients', 'Клиенты'], ['finances', 'Финансы'],
    ['analytics', 'Аналитика'], ['price', 'Услуги'], ['promos', 'Акции'], ['schedule', 'Расписание'], ['reviews', 'Отзывы'], ['settings', 'Настройки']
  ].map(([id, label]) => `<option value="${id}" ${settings.startSection === id ? 'selected' : ''}>${label}</option>`).join('');
  const calViewOptions = [['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц'], ['list', 'Список']].map(([id, label]) => `<option value="${id}" ${settings.calView === id ? 'selected' : ''}>${label}</option>`).join('');
  const weekStartOptions = [['mon', 'Понедельник'], ['sun', 'Воскресенье']].map(([id, label]) => `<option value="${id}" ${settings.weekStart === id ? 'selected' : ''}>${label}</option>`).join('');
  const slotStepOptions = MD_SCHEDULE_STEPS.map(step => `<option value="${step}" ${Number(settings.sched.step) === step ? 'selected' : ''}>${step} мин</option>`).join('');
  const slotBreakOptions = [[0, 'Без перерыва'], [10, '10 мин'], [15, '15 мин'], [30, '30 мин']].map(([value, label]) => `<option value="${value}" ${Number(settings.sched.break) === value ? 'selected' : ''}>${label}</option>`).join('');
  const homeBlockSwitch = (key, label) => `<label class="switch-row"><input class="switch" type="checkbox" data-md-home-block="${key}" ${settings.homeBlocks[key] ? 'checked' : ''}><span>${label}</span></label>`;
  const notifCatSwitch = (key, label) => `<label class="switch-row"><input class="switch" type="checkbox" data-md-notif-cat="${key}" ${settings.notifCats[key] ? 'checked' : ''}><span>${label}</span></label>`;
  const lastSyncText = state.mdLastSyncAt ? new Date(state.mdLastSyncAt).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'ещё не синхронизировалось в этой сессии';
  return `<section class="master-section load-region">
    <section class="card reveal" aria-labelledby="md-settings-profile-title">
      <div class="md-card-head"><div><h3 id="md-settings-profile-title">Профиль мастера</h3><small>Доступ администратора студии</small></div><span class="master-mark" aria-hidden="true" style="width:42px;height:48px"><span style="font-size:15px">AN</span></span></div>
      <div class="md-row-list">
        <div class="md-row"><span class="md-row-main"><b>Email аккаунта</b><small>${esc(state.user?.email || 'Адрес не указан')}</small></span><span class="md-row-value"><small>вход в кабинет</small></span></div>
        <div class="md-row"><span class="md-row-main"><b>Роль</b><small>Мастер · полный доступ к кабинету по правилам Firestore</small></span></div>
        <div class="md-row"><span class="md-row-main"><b>Состояние авторизации</b><small>${state.user?.emailVerified === false ? 'Email не подтверждён' : 'Активная сессия'} · вход выполнен в этом браузере</small></span><span class="md-row-value"><small>онлайн</small></span></div>
      </div>
      <div class="md-actions" style="margin-top:12px"><button class="btn ghost no-grow" type="button" id="md-settings-logout">${icon('logout')}<span>Выйти из кабинета</span></button></div>
    </section>

    <section class="card reveal" aria-labelledby="md-settings-theme-title">
      <div class="md-card-head"><div><h3 id="md-settings-theme-title">Оформление</h3><small>Сейчас активна тема: ${state.theme === 'dark' ? 'тёмная' : 'светлая'}${mode === 'system' ? ' (автоматически по системе)' : ''}</small></div></div>
      <div class="md-radio-row" role="radiogroup" aria-label="Тема оформления">
        <label class="md-radio-card"><input type="radio" name="md-theme-mode" value="system" ${mode === 'system' ? 'checked' : ''}><span><b>Как в системе</b><small>Тема следует за настройкой устройства и меняется сама.</small></span></label>
        <label class="md-radio-card"><input type="radio" name="md-theme-mode" value="light" ${mode === 'light' ? 'checked' : ''}><span><b>Светлая</b><small>Всегда светлый стеклянный интерфейс.</small></span></label>
        <label class="md-radio-card"><input type="radio" name="md-theme-mode" value="dark" ${mode === 'dark' ? 'checked' : ''}><span><b>Тёмная</b><small>Глубокий графитовый стеклянный интерфейс.</small></span></label>
      </div>
      <p class="md-note" style="margin-top:10px">Выбор сохраняется на этом устройстве и работает также для клиентской части приложения.</p>
    </section>

    <section class="card reveal" aria-labelledby="md-settings-personal-title">
      <div class="md-card-head"><div><h3 id="md-settings-personal-title">Персонализация</h3><small>Настройки этого устройства</small></div></div>
      <div class="md-bulk-grid">
        ${fieldWrap('md-set-density', 'Плотность карточек', `<select class="input" id="md-set-density"><option value="standard" ${settings.density === 'standard' ? 'selected' : ''}>Стандартная</option><option value="compact" ${settings.density === 'compact' ? 'selected' : ''}>Компактная</option></select>`, { select: true, extraClass: 'field--compact' })}
        ${fieldWrap('md-set-motion', 'Анимации', `<select class="input" id="md-set-motion"><option value="full" ${settings.motion === 'full' ? 'selected' : ''}>Полные анимации</option><option value="reduced" ${settings.motion === 'reduced' ? 'selected' : ''}>Уменьшение движения</option></select>`, { select: true, extraClass: 'field--compact' })}
        ${fieldWrap('md-set-start', 'Стартовый раздел кабинета', `<select class="input" id="md-set-start">${sectionOptions}</select>`, { select: true, extraClass: 'field--compact' })}
      </div>
      <div class="block-title" style="margin-top:14px">Блоки главной панели</div>
      ${homeBlockSwitch('chart', 'График выручки по периодам')}
      ${homeBlockSwitch('upcoming', 'Блок «Ближайшие записи»')}
      ${homeBlockSwitch('popular', 'Блок «Популярные услуги»')}
      ${homeBlockSwitch('load', 'Блок «Загруженность на 14 дней»')}
      ${homeBlockSwitch('clientsDyn', 'Блок «Динамика клиентской базы»')}
      ${homeBlockSwitch('events', 'Блок «Последняя активность»')}
      <p class="md-note">Скрытые блоки не удаляются и не влияют на расчёты — меняется только их отображение на главной панели.</p>
    </section>

    <section class="card reveal" aria-labelledby="md-settings-schedule-title">
      <div class="md-card-head"><div><h3 id="md-settings-schedule-title">Расписание по умолчанию</h3><small>Применяется к форме массового создания и календарю</small></div></div>
      <div class="md-bulk-grid">
        ${fieldWrap('md-set-day-start', 'Начало рабочего дня', `<input class="input" id="md-set-day-start" type="time" value="${esc(settings.sched.start)}">`, { iconName: 'clock', extraClass: 'field--compact' })}
        ${fieldWrap('md-set-day-end', 'Конец рабочего дня', `<input class="input" id="md-set-day-end" type="time" value="${esc(settings.sched.end)}">`, { iconName: 'clock', extraClass: 'field--compact' })}
        ${fieldWrap('md-set-slot-step', 'Длительность слота', `<select class="input" id="md-set-slot-step">${slotStepOptions}</select>`, { select: true, extraClass: 'field--compact' })}
        ${fieldWrap('md-set-slot-break', 'Перерыв между слотами', `<select class="input" id="md-set-slot-break">${slotBreakOptions}</select>`, { select: true, extraClass: 'field--compact' })}
        ${fieldWrap('md-set-cal-view', 'Вид календаря по умолчанию', `<select class="input" id="md-set-cal-view">${calViewOptions}</select>`, { select: true, extraClass: 'field--compact' })}
        ${fieldWrap('md-set-week-start', 'Первый день недели', `<select class="input" id="md-set-week-start">${weekStartOptions}</select>`, { select: true, extraClass: 'field--compact' })}
      </div>
      <label class="switch-row"><input class="switch" id="md-set-bulk-confirm" type="checkbox" ${settings.bulkConfirm ? 'checked' : ''}><span>Подтверждать массовое создание расписания</span></label>
      <p class="md-note">Эти значения только подставляются в форму при открытии раздела «Расписание» и не меняют уже созданные дни. Первый день недели действует в кабинете мастера (неделя и месяц).</p>
    </section>

    <section class="card reveal" aria-labelledby="md-settings-analytics-title">
      <div class="md-card-head"><div><h3 id="md-settings-analytics-title">Аналитика</h3><small>Периоды и сравнение</small></div></div>
      ${fieldWrap('md-default-period', 'Период по умолчанию в графиках', `<select class="input" id="md-default-period">${periodOptions}</select>`, { select: true })}
      <label class="switch-row"><input class="switch" id="md-set-compare" type="checkbox" ${settings.compare ? 'checked' : ''}><span>Показывать сравнение с предыдущим периодом</span></label>
      <p class="md-note">При выключенном сравнении скрываются дельты на карточках показателей и линия предыдущего периода на графиках выручки. Сами расчёты не меняются. Видимость блоков главной панели настраивается в группе «Персонализация» выше.</p>
    </section>

    <section class="card reveal" aria-labelledby="md-settings-notif-title">
      <div class="md-card-head"><div><h3 id="md-settings-notif-title">Уведомления центра</h3><small>Внутренние события кабинета на этом устройстве</small></div></div>
      <label class="switch-row"><input class="switch" id="md-notif-enabled" type="checkbox" ${state.mdNotifEnabled ? 'checked' : ''}><span>Показывать колокольчик и счётчик в шапке кабинета</span></label>
      ${notifCatSwitch('booking', 'Новые записи')}
      ${notifCatSwitch('cancel', 'Отмены записей')}
      ${notifCatSwitch('change', 'Изменения и переносы записей')}
      ${notifCatSwitch('registration', 'Новые регистрации клиентов')}
      ${notifCatSwitch('review', 'Новые отзывы клиентов')}
      ${notifCatSwitch('schedule', 'Изменения расписания')}
      ${notifCatSwitch('system', 'Системные события')}
      <p class="md-note">Центр уведомлений формируется из реальных изменений записей, регистраций и расписания и сохраняется на этом устройстве — после повторного входа история и счётчик восстанавливаются. Это не браузерные и не Android push-уведомления: отдельного push-сервиса в проекте нет, и переключатели выше управляют только появлением событий внутри кабинета. Ошибки синхронизации показываются всегда.</p>
    </section>

    <section class="card reveal" aria-labelledby="md-settings-service-title">
      <div class="md-card-head"><div><h3 id="md-settings-service-title">Обслуживание</h3><small>Состояние данных этого кабинета</small></div></div>
      <div class="md-row-list">
        <div class="md-row"><span class="md-row-main"><b>Последняя синхронизация</b><small id="md-last-sync">${esc(lastSyncText)}</small></span><span class="md-row-value"><button class="chip-btn" type="button" id="md-settings-refresh">${icon('refresh')}<span>Обновить данные кабинета</span></button></span></div>
        <div class="md-row"><span class="md-row-main"><b>Подключение Firebase</b><small id="md-fbcheck-status">Не проверялось в этой сессии</small></span><span class="md-row-value"><button class="chip-btn" type="button" id="md-set-fbcheck">${icon('check')}<span>Проверить</span></button></span></div>
        <div class="md-row"><span class="md-row-main"><b>Версия интерфейса</b><small>${esc(MD_UI_VERSION)}</small></span></div>
      </div>
      <div class="md-actions" style="margin-top:12px">
        <button class="btn ghost no-grow" type="button" data-master-section="home">На главную панель</button>
        <button class="chip-btn danger" type="button" id="md-settings-reset">${icon('trash')}<span>Сбросить локальные настройки</span></button>
      </div>
      <p class="md-note">Сброс затрагивает только настройки этого устройства (тема, плотность, расписание по умолчанию, категории уведомлений). Данные в Firebase — записи, слоты, услуги и история уведомлений — не удаляются.</p>
    </section>
  </section>`;
}

function mdBindDashboard() {
  if (ui.pendingClientKey) {
    const pendingKey = ui.pendingClientKey;
    ui.pendingClientKey = '';
    if (state.masterSection === 'clients' && mdClientsAggregate().some(client => client.key === pendingKey)) {
      state.clientModalKey = pendingKey;
      render();
      document.querySelector('#md-client-close')?.focus({ preventScroll: true });
      return;
    }
  }
  mdBindChartTips();

  document.querySelectorAll('[data-md-period]').forEach(button => {
    button.addEventListener('click', () => {
      const period = button.dataset.mdPeriod;
      const scope = button.dataset.mdPeriodScope;
      ui.pendingRegionReveal = true;
      if (scope === 'analytics') state.anPeriod = period;
      else if (scope === 'finances') state.mdFinPeriod = period;
      else {
        state.mdPeriod = period;
        mdLocalSet('an-master-period', period);
      }
      render();
    });
  });

  $('#master-sidebar-toggle')?.addEventListener('click', () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    mdLocalSet('an-master-sidebar', state.sidebarCollapsed ? 'collapsed' : 'expanded');
    document.body.classList.toggle('md-sidebar-collapsed', Boolean(state.sidebarCollapsed));
    render();
  });

  $('#md-notif-toggle')?.addEventListener('click', () => {
    state.mdNotifOpen = !state.mdNotifOpen;
    if (state.mdNotifOpen) ui.mdNotifPulse = false;
    render();
  });
  document.querySelectorAll('[data-md-notif-open]').forEach(button => {
    button.addEventListener('click', () => mdOpenNotification(button.dataset.mdNotifOpen));
  });
  document.querySelectorAll('[data-sms-open]').forEach(button => {
    button.addEventListener('click', () => mdOpenSmsForAppointment(button.dataset.smsOpen));
  });
  document.querySelectorAll('[data-sms-client]').forEach(button => {
    button.addEventListener('click', () => mdOpenSmsForClient(button.dataset.smsClient));
  });
  document.querySelectorAll('[data-rv-star-filter]').forEach(button => {
    button.addEventListener('click', () => { state.reviewStarFilter = button.dataset.rvStarFilter || 'all'; render(); });
  });
  document.querySelectorAll('[data-rv-status-filter]').forEach(button => {
    button.addEventListener('click', () => { state.reviewStatusFilter = button.dataset.rvStatusFilter || 'all'; render(); });
  });
  $('#md-rv-sort')?.addEventListener('change', event => { state.reviewSort = event.target.value; render(); });
  document.querySelectorAll('[data-rv-toggle]').forEach(button => {
    button.addEventListener('click', async () => {
      const reviewId = button.dataset.rvToggle;
      const review = (state.masterReviews || []).find(entry => entry.id === reviewId);
      if (!review || !db) return;
      const next = review.published !== true;
      button.disabled = true;
      try {
        await updateDoc(doc(db, 'reviews', reviewId), { published: next, moderatedAt: serverTimestamp() });
        review.published = next;
        state.publicReviewsLoaded = false;
        toast(next ? 'Отзыв опубликован на витрине.' : 'Отзыв скрыт с витрины.', 'success');
      } catch (error) {
        rvLogError('setReviewPublished', error);
        toast(error?.code === 'permission-denied' ? 'Нет доступа к изменению этого отзыва. Проверьте правила Firestore.' : 'Не удалось изменить статус отзыва.', 'error');
      }
      render();
    });
  });
  if (state.reviewFocusId && state.masterSection === 'reviews') {
    const focusId = String(state.reviewFocusId).replace(/"/g, '');
    const card = document.querySelector(`[data-rv-card="${focusId}"]`);
    if (card) window.requestAnimationFrame(() => card.scrollIntoView({ block: 'center' }));
  }
  document.querySelectorAll('[data-md-notif-delete]').forEach(button => {
    button.addEventListener('click', () => {
      const store = mdNotifLoad();
      store.items = store.items.filter(item => item.key !== button.dataset.mdNotifDelete);
      mdNotifSave();
      render();
    });
  });
  document.querySelectorAll('[data-md-notif-filter]').forEach(button => {
    button.addEventListener('click', () => {
      ui.mdNotifFilter = button.dataset.mdNotifFilter || 'all';
      render();
    });
  });
  $('[data-md-notif-close]')?.addEventListener('click', () => {
    state.mdNotifOpen = false;
    render();
  });
  $('[data-md-notif-readall]')?.addEventListener('click', () => {
    const store = mdNotifLoad();
    store.items.forEach(item => { item.read = true; });
    mdNotifSave();
    render();
  });
  $('[data-md-notif-clear]')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    if (!(await confirmDialog({
      title: 'Очистить историю уведомлений?',
      message: 'Сами уведомления исчезнут из центра, но связанные записи клиентов не изменятся. Прочитанные события не появятся снова.',
      confirmText: 'Очистить историю',
      cancelText: 'Отмена',
      tone: 'danger',
      iconName: 'trash'
    }))) return;
    if (!button.isConnected) return;
    const store = mdNotifLoad();
    store.items = [];
    mdNotifSave();
    render();
  });

  document.querySelectorAll('[data-md-cal-mode]').forEach(button => {
    button.addEventListener('click', async () => {
      state.calMode = button.dataset.mdCalMode;
      state.calDate = state.calDate || today();
      state.calMonth = state.calMonth || String(state.calDate).slice(0, 7);
      await mdRefreshCalendar();
    });
  });

  document.querySelectorAll('[data-md-cal-nav]').forEach(button => {
    button.addEventListener('click', async () => {
      const action = button.dataset.mdCalNav;
      if (action === 'today') {
        state.calDate = today();
        state.calMonth = String(today()).slice(0, 7);
      } else if (state.calMode === 'month') {
        const parsed = parseIsoDate(`${state.calMonth || today().slice(0, 7)}-01`) || parseIsoDate(today());
        parsed.setMonth(parsed.getMonth() + Number(action));
        state.calMonth = isoDate(parsed).slice(0, 7);
        state.calDate = isoDate(parsed);
      } else if (state.calMode === 'week') {
        state.calDate = mdAddDays(state.calDate || today(), Number(action) * 7);
        state.calMonth = String(state.calDate).slice(0, 7);
      } else if (state.calMode === 'day') {
        state.calDate = mdAddDays(state.calDate || today(), Number(action));
        state.calMonth = String(state.calDate).slice(0, 7);
      } else {
        return;
      }
      await mdRefreshCalendar();
    });
  });

  document.querySelectorAll('[data-md-cal-day]').forEach(button => {
    button.addEventListener('click', async () => {
      state.calDate = button.dataset.mdCalDay;
      state.calMonth = String(state.calDate).slice(0, 7);
      state.calMode = 'day';
      await mdRefreshCalendar();
    });
  });

  document.querySelectorAll('[data-md-cal-date-chip]').forEach(chip => {
    chip.addEventListener('click', async () => {
      const value = chip.getAttribute('data-md-cal-date-chip');
      if (!value || value === state.calDate) return;
      state.calDate = value;
      state.calMonth = String(value).slice(0, 7);
      await mdRefreshCalendar();
    });
  });

  $('#md-cal-date-input')?.addEventListener('change', async event => {
    const value = event.currentTarget.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return;
    state.calDate = value;
    state.calMonth = String(value).slice(0, 7);
    await mdRefreshCalendar();
  });

  document.querySelectorAll('[data-master-move]').forEach(button => {
    button.addEventListener('click', async () => {
      const item = (state.masterAllAppointments || []).find(entry => entry.id === button.dataset.masterMove);
      state.masterMoveAppointmentId = button.dataset.masterMove;
      const initialDate = item && item.date && item.date >= today() ? item.date : today();
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      await mdLoadMoveSlots(initialDate >= today() ? initialDate : today());
    });
  });

  document.querySelectorAll('[data-master-move-date-chip]').forEach(chip => {
    chip.addEventListener('click', async () => {
      const value = chip.getAttribute('data-master-move-date-chip');
      if (!value || value === state.masterMoveDate) return;
      await mdLoadMoveSlots(value);
    });
  });

  $('#master-move-date')?.addEventListener('change', async event => {
    const value = event.currentTarget.value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value || '')) await mdLoadMoveSlots(value);
  });

  document.querySelectorAll('[data-master-move-time]').forEach(button => {
    button.addEventListener('click', () => {
      state.masterMoveTime = button.dataset.masterMoveTime;
      render();
    });
  });

  $('#master-move-close')?.addEventListener('click', () => {
    state.masterMoveAppointmentId = '';
    state.masterMoveTime = '';
    state.masterMoveError = '';
    render();
  });

  $('#master-move-confirm')?.addEventListener('click', async event => {
    const appointmentId = state.masterMoveAppointmentId;
    if (!appointmentId || !state.masterMoveTime) return;
    const button = event.currentTarget;
    if (!(await confirmDialog({ title: 'Перенести запись?', message: 'Старое время освободится, а выбранное станет занято этой записью.', confirmText: 'Перенести', cancelText: 'Отмена', tone: 'accent', iconName: 'repeat' }))) return;
    button.disabled = true;
    button.textContent = 'Переносим…';
    try {
      await moveMasterAppointmentDirect(appointmentId, state.masterMoveDate, state.masterMoveTime);
      state.masterMoveAppointmentId = '';
      state.masterMoveTime = '';
      mdInvalidateAnalytics();
      await loadMasterAnalyticsData(true);
      toast('Запись перенесена.', 'success');
      render();
    } catch (error) {
      state.masterMoveError = error.message || 'Не удалось перенести запись.';
      render();
    }
  });

  const clientsResults = document.getElementById('md-clients-results');
  clientsResults?.addEventListener('click', event => {
    const button = event.target.closest('[data-md-client]');
    if (!button) return;
    state.clientModalKey = button.dataset.mdClient;
    render();
    window.requestAnimationFrame(() => document.querySelector('#md-client-close')?.focus({ preventScroll: true }));
  });

  const renderClientsResults = () => {
    const results = document.getElementById('md-clients-results');
    const count = document.getElementById('md-clients-count');
    if (results) results.innerHTML = mdClientsResultsHTML();
    if (count) count.textContent = String(mdFilteredClients().length);
  };
  document.querySelectorAll('[data-md-client-filter]').forEach(button => {
    button.addEventListener('click', () => {
      const value = button.dataset.mdClientFilter;
      state.clientStatusFilter = ['all', 'new', 'repeat', 'none'].includes(value) ? value : 'all';
      ui.mdClientsLimit = 15;
      document.querySelectorAll('[data-md-client-filter]').forEach(item => {
        const active = item === button;
        item.classList.toggle('is-selected', active);
        item.setAttribute('aria-pressed', String(active));
      });
      renderClientsResults();
    });
  });
  $('#md-clients-results')?.addEventListener('click', event => {
    if (!event.target.closest('[data-md-clients-more]')) return;
    ui.mdClientsLimit = (Number(ui.mdClientsLimit) || 15) + 15;
    renderClientsResults();
  });
  $('#md-client-search')?.addEventListener('input', event => {
    state.clientQuery = event.currentTarget.value;
    ui.mdClientsLimit = 15;
    renderClientsResults();
  });
  $('#md-client-sort')?.addEventListener('change', event => {
    state.clientSort = event.currentTarget.value;
    ui.mdClientsLimit = 15;
    renderClientsResults();
  });

  const closeClientModal = () => {
    if (!state.clientModalKey) return;
    const key = state.clientModalKey;
    const restoreCardFocus = () => document.querySelector(`[data-md-client="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    const backdrop = document.getElementById('md-client-modal');
    if (!backdrop || prefersReducedMotion()) {
      state.clientModalKey = '';
      render();
      restoreCardFocus();
      return;
    }
    backdrop.classList.add('is-closing');
    window.setTimeout(() => {
      if (state.clientModalKey !== key) return;
      state.clientModalKey = '';
      render();
      restoreCardFocus();
    }, 190);
  };
  $('#md-client-close')?.addEventListener('click', closeClientModal);
  $('#md-client-close-2')?.addEventListener('click', closeClientModal);
  document.getElementById('md-client-modal')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) closeClientModal();
  });

  const servicesResults = document.getElementById('md-services-results');
  servicesResults?.addEventListener('click', async event => {
    const button = event.target.closest('[data-master-service-delete]');
    if (!button) return;
    const service = state.masterServices.find(item => item.id === button.dataset.masterServiceDelete);
    if (!service) return;
    if (!(await confirmDialog({
      title: `Удалить услугу «${service.name || service.id}»?`,
      message: 'Услуга будет удалена из прайса и записи. Уже созданные записи сохранят название и цену на момент записи. Действие нельзя отменить из интерфейса.',
      confirmText: 'Удалить услугу',
      cancelText: 'Отмена'
    }))) return;
    button.disabled = true;
    try {
      await deleteDoc(doc(db, 'services', service.id));
      if (state.masterServiceEditor && state.masterServiceEditor.id === service.id) state.masterServiceEditor = null;
      await loadMasterServices();
      toast('Услуга удалена из прайса.', 'success');
      render();
    } catch (error) {
      toast(error.message || 'Не удалось удалить услугу.', 'error');
      button.disabled = false;
    }
  });

  const renderServicesResults = () => {
    const results = document.getElementById('md-services-results');
    if (results) results.innerHTML = mdServicesResultsHTML();
  };
  $('#md-service-search')?.addEventListener('input', event => {
    state.mdServiceQuery = event.currentTarget.value;
    renderServicesResults();
  });
  $('#md-service-sort')?.addEventListener('change', event => {
    state.mdServiceSort = event.currentTarget.value;
    renderServicesResults();
  });
  $('#md-service-active-only')?.addEventListener('change', event => {
    state.mdServiceOnlyActive = event.currentTarget.checked;
    renderServicesResults();
  });

  document.querySelectorAll('[data-md-schedule-date]').forEach(button => {
    button.addEventListener('click', async () => {
      state.masterScheduleDate = button.dataset.mdScheduleDate;
      state.masterScheduleDates = [button.dataset.mdScheduleDate];
      state.mdBulkMonth = String(button.dataset.mdScheduleDate).slice(0, 7);
      state.masterLoading = true;
      render();
      try {
        await loadMasterSlots(state.masterScheduleDate);
        state.masterError = '';
      } catch (error) {
        state.masterError = error.message || 'Не удалось загрузить расписание.';
      } finally {
        state.masterLoading = false;
        render();
      }
    });
  });

  const bulkStartInput = $('#md-bulk-start');
  const bulkEndInput = $('#md-bulk-end');
  const bulkStepSelect = $('#md-bulk-step');
  const bulkBreakSelect = $('#md-bulk-break');
  const bulkPreview = $('#md-bulk-preview');
  const bulkCreateButton = $('#md-bulk-create');
  const bulkModal = $('#md-bulk-modal');
  const bulkModalBody = $('#md-bulk-modal-body');
  const bulkDatesSorted = () => [...new Set((state.mdBulkDates || []).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today()))].sort();
  const syncBulkState = () => {
    if (bulkStartInput) state.mdBulkStart = normalizeSlotTime(bulkStartInput.value) || bulkStartInput.value || '09:00';
    if (bulkEndInput) state.mdBulkEnd = normalizeSlotTime(bulkEndInput.value) || bulkEndInput.value || '18:00';
    if (bulkStepSelect) state.mdBulkStep = Number(bulkStepSelect.value || 30);
    if (bulkBreakSelect) state.mdBulkBreak = Number(bulkBreakSelect.value || 0);
  };
  const updateBulkControls = () => {
    syncBulkState();
    const dates = bulkDatesSorted();
    const times = mdBulkCandidateTimes(state.mdBulkStart, state.mdBulkEnd, state.mdBulkStep, state.mdBulkBreak);
    const startMin = mdTimeToMinutes(state.mdBulkStart);
    const endMin = mdTimeToMinutes(state.mdBulkEnd);
    const hasError = Number.isFinite(startMin) && Number.isFinite(endMin) && endMin <= startMin;
    const nowText = currentTime();
    const nowMin = Number(nowText.slice(0, 2)) * 60 + Number(nowText.slice(3, 5));
    const pastToday = dates.includes(today()) ? times.filter(time => mdTimeToMinutes(time) <= nowMin).length : 0;
    let text = '';
    if (hasError) text = 'Конец рабочего дня должен быть позже начала.';
    else if (!dates.length) text = 'Выбери даты на календаре выше — можно несколько, подряд или через день.';
    else if (!times.length) text = 'Проверь начало и конец дня, длительность слота и перерыв.';
    else text = `Дат выбрано: ${dates.length} · интервалов в день: ${times.length} · всего времён: ${dates.length * times.length}${pastToday ? ` · сегодня уже прошло: ${pastToday}` : ''}. Точный подсчёт с учётом существующих окон — на шаге подтверждения.`;
    if (bulkPreview) {
      bulkPreview.textContent = text;
      bulkPreview.classList.toggle('is-error', Boolean(hasError));
    }
    if (bulkCreateButton && !state.mdBulkBusy) {
      bulkCreateButton.disabled = Boolean(hasError || !dates.length || !times.length);
      const label = bulkCreateButton.querySelector('span');
      if (label) label.textContent = mdSettings().bulkConfirm ? 'Предварительный просмотр' : `Создать слоты · ${dates.length} ${plural(dates.length, ['дата', 'даты', 'дат'])}`;
    }
    document.querySelectorAll('[data-md-day-preset]').forEach(button => {
      const preset = MD_DAY_PRESETS.find(item => item.id === button.dataset.mdDayPreset);
      const active = Boolean(preset && normalizeSlotTime(state.mdBulkStart) === preset.start && normalizeSlotTime(state.mdBulkEnd) === preset.end && Number(state.mdBulkStep) === preset.step && Number(state.mdBulkBreak || 0) === Number(preset.break || 0));
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
    return { dates, times, error: hasError ? 'Конец рабочего дня должен быть позже начала.' : '' };
  };
  const applyBulkValues = (start, end, step, breakMinutes) => {
    state.mdBulkStart = start;
    state.mdBulkEnd = end;
    state.mdBulkStep = Number(step);
    state.mdBulkBreak = Number(breakMinutes || 0);
    if (bulkStartInput) bulkStartInput.value = start;
    if (bulkEndInput) bulkEndInput.value = end;
    if (bulkStepSelect) bulkStepSelect.value = String(step);
    if (bulkBreakSelect) bulkBreakSelect.value = String(breakMinutes || 0);
    updateBulkControls();
  };
  document.querySelectorAll('[data-md-day-preset]').forEach(button => {
    button.addEventListener('click', () => {
      const preset = MD_DAY_PRESETS.find(item => item.id === button.dataset.mdDayPreset);
      if (!preset) return;
      applyBulkValues(preset.start, preset.end, preset.step, preset.break || 0);
    });
  });
  document.querySelectorAll('[data-md-template-apply]').forEach(button => {
    button.addEventListener('click', () => {
      const template = mdTemplates().find(item => item.id === button.dataset.mdTemplateApply);
      if (!template) return;
      applyBulkValues(template.start, template.end, template.step, template.break || 0);
      toast(`Шаблон «${template.name}» применён к форме.`, 'success');
    });
  });
  document.querySelectorAll('[data-md-template-delete]').forEach(button => {
    button.addEventListener('click', () => {
      mdSaveTemplates(mdTemplates().filter(item => item.id !== button.dataset.mdTemplateDelete));
      render();
    });
  });
  $('#md-bulk-template-save')?.addEventListener('click', () => {
    const nameInput = $('#md-bulk-template-name');
    const name = String(nameInput?.value || '').trim();
    if (!name) {
      toast('Дай шаблону название — например, «Суббота · 10:00–15:00».', 'error');
      nameInput?.focus();
      return;
    }
    syncBulkState();
    const list = mdTemplates();
    list.unshift({ id: `tpl-${Date.now()}`, name, start: state.mdBulkStart, end: state.mdBulkEnd, step: state.mdBulkStep, break: state.mdBulkBreak });
    mdSaveTemplates(list);
    toast(`Шаблон «${name}» сохранён на этом устройстве.`, 'success');
    render();
  });
  document.querySelectorAll('[data-md-bulk-month]').forEach(button => {
    button.addEventListener('click', () => {
      const delta = Number(button.dataset.mdBulkMonth || 0);
      const base = parseIsoDate(`${state.mdBulkMonth || String(today()).slice(0, 7)}-01`) || parseIsoDate(today());
      base.setMonth(base.getMonth() + delta);
      state.mdBulkMonth = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`;
      render();
    });
  });
  document.querySelectorAll('[data-md-bulk-date]').forEach(button => {
    button.addEventListener('click', async () => {
      const date = button.dataset.mdBulkDate;
      if (!date || date < today()) return;
      const dates = new Set(state.mdBulkDates || []);
      if (dates.has(date)) dates.delete(date);
      else dates.add(date);
      state.mdBulkDates = [...dates];
      state.masterScheduleDate = date;
      state.mdBulkMonth = String(date).slice(0, 7);
      try { await loadMasterSlots(date); } catch { /* список дня ниже покажет предыдущие данные */ }
      render();
    });
  });
  document.querySelectorAll('[data-md-bulk-remove]').forEach(button => {
    button.addEventListener('click', () => {
      state.mdBulkDates = (state.mdBulkDates || []).filter(date => date !== button.dataset.mdBulkRemove);
      render();
    });
  });
  $('[data-md-bulk-clear]')?.addEventListener('click', () => {
    state.mdBulkDates = [];
    render();
  });
  [bulkStartInput, bulkEndInput, bulkStepSelect, bulkBreakSelect].forEach(input => {
    input?.addEventListener('input', () => updateBulkControls());
    input?.addEventListener('change', () => updateBulkControls());
  });
  const closeBulkModal = () => { if (bulkModal) bulkModal.hidden = true; };
  document.querySelectorAll('[data-md-bulk-close]').forEach(button => {
    button.addEventListener('click', closeBulkModal);
  });
  bulkModal?.addEventListener('click', event => {
    if (event.target === bulkModal) closeBulkModal();
  });
  const renderBulkPlanModal = plan => {
    if (!bulkModalBody) return;
    const intervalNote = plan.breakMinutes ? `длительность ${plan.step} мин · перерыв ${plan.breakMinutes} мин` : `длительность ${plan.step} мин`;
    const rows = plan.rows.map(row => `<div class="md-row">
      <span class="md-row-main"><b>${esc(formatDateLong(row.date))}</b><small>будет создано: ${row.create.length} · уже существует: ${row.existing}${row.conflict ? ` · занято или закрыто (пропуск): ${row.conflict}` : ''}${row.past ? ` · уже прошло сегодня: ${row.past}` : ''}</small></span>
      <span class="md-row-value"><b>${row.create.length}</b><small>новых окон</small></span>
    </div>`).join('');
    const warnings = [];
    if (plan.totals.conflict) warnings.push(`Пропущено занятых или закрытых интервалов: ${plan.totals.conflict}. Они не будут перезаписаны — чтобы изменить занятое время, сначала отмени запись.`);
    if (plan.totals.existing) warnings.push(`Уже существует свободных окон: ${plan.totals.existing} — повторно они не создаются.`);
    bulkModalBody.innerHTML = `
      <p class="md-note" style="margin-bottom:10px">Даты: ${plan.dates.map(date => esc(formatDateShort(date))).join(' · ')}<br>Интервалы: ${esc(plan.start)}–${esc(plan.end)} · ${intervalNote} · в день: ${plan.times.length}</p>
      <div class="md-row-list">${rows}</div>
      <p class="md-note" style="margin-top:10px"><b>Итого будет создано: ${plan.totals.create} ${plural(plan.totals.create, ['окно', 'окна', 'окон'])} на ${plan.dates.length} ${plural(plan.dates.length, ['дату', 'даты', 'дат'])}.</b></p>
      ${warnings.map(text => `<div class="notice md-bulk-warn" role="note">${icon('alert')}<span>${esc(text)}</span></div>`).join('')}
      ${plan.totals.create ? '' : '<p class="md-note">Новых окон нет: все интервалы уже существуют, заняты или уже прошли.</p>'}`;
    const confirmButton = document.querySelector('[data-md-bulk-confirm]');
    if (confirmButton) confirmButton.disabled = !plan.totals.create;
    ui.mdBulkPendingPlan = plan;
  };
  const runBulkCreate = async dates => {
    state.mdBulkBusy = true;
    render();
    try {
      const result = await mdCreateBulkSlotsMulti(dates, state.mdBulkStart, state.mdBulkEnd, state.mdBulkStep, state.mdBulkBreak);
      state.mdBulkDates = [];
      await loadMasterSlots(state.masterScheduleDate || today());
      state.masterSlotsRange = { key: '', items: [] };
      try { state.masterSlotsOverviewItems = await mdFetchSlotsRange(today(), mdAddDays(today(), 13)); } catch { /* overview обновится при следующем входе в раздел */ }
      state.masterError = '';
      mdSyncNotifications();
      toast(`Создано окон: ${result.created} на ${result.dates} ${plural(result.dates, ['дату', 'даты', 'дат'])}. Пропущено существующих: ${result.skipped}${result.conflict ? `, занятых/закрытых: ${result.conflict}` : ''}.`, 'success');
    } catch (error) {
      toast(error.message || 'Не удалось создать слоты.', 'error');
    } finally {
      state.mdBulkBusy = false;
      render();
    }
  };
  $('[data-md-bulk-confirm]')?.addEventListener('click', async () => {
    const plan = ui.mdBulkPendingPlan;
    if (!plan || state.mdBulkBusy) return;
    ui.mdBulkPendingPlan = null;
    closeBulkModal();
    await runBulkCreate(plan.dates);
  });
  bulkCreateButton?.addEventListener('click', async () => {
    if (state.mdBulkBusy) return;
    const info = updateBulkControls();
    if (info.error) { toast(info.error, 'error'); return; }
    if (!info.dates.length) { toast('Сначала выбери даты на календаре выше.', 'error'); return; }
    if (!info.times.length) { toast('Проверь начало и конец дня, длительность слота и перерыв.', 'error'); return; }
    if (mdSettings().bulkConfirm) {
      if (!bulkModal || !bulkModalBody) return;
      bulkModalBody.innerHTML = '<p class="md-note">Считаем существующие интервалы…</p>';
      bulkModal.hidden = false;
      document.querySelector('#md-bulk-modal [data-md-bulk-close]')?.focus({ preventScroll: true });
      try {
        const plan = await mdBulkFetchPlan(info.dates, state.mdBulkStart, state.mdBulkEnd, state.mdBulkStep, state.mdBulkBreak);
        if (bulkModal.hidden) return;
        renderBulkPlanModal(plan);
      } catch (error) {
        closeBulkModal();
        toast(error.message || 'Не удалось проверить расписание.', 'error');
      }
      return;
    }
    await runBulkCreate(info.dates);
  });
  if (bulkCreateButton) updateBulkControls();
  $('#md-export-csv')?.addEventListener('click', mdExportCsv);

  document.querySelectorAll('input[name="md-theme-mode"]').forEach(input => {
    input.addEventListener('change', event => {
      setThemeMode(event.currentTarget.value, themeOrigin(event, event.currentTarget));
    });
  });

  $('#md-notif-enabled')?.addEventListener('change', event => {
    state.mdNotifEnabled = event.currentTarget.checked;
    mdLocalSet('an-notif', state.mdNotifEnabled ? 'on' : 'off');
    if (!state.mdNotifEnabled) state.mdNotifOpen = false;
    render();
  });

  $('#md-sidebar-default')?.addEventListener('change', event => {
    state.sidebarCollapsed = event.currentTarget.checked;
    mdLocalSet('an-master-sidebar', state.sidebarCollapsed ? 'collapsed' : 'expanded');
    document.body.classList.toggle('md-sidebar-collapsed', Boolean(state.sidebarCollapsed));
    render();
  });

  $('#md-default-period')?.addEventListener('change', event => {
    state.mdPeriod = event.currentTarget.value;
    state.anPeriod = event.currentTarget.value;
    mdLocalSet('an-master-period', event.currentTarget.value);
    render();
  });
  const mdBindSettingSelect = (selector, apply) => {
    const element = $(selector);
    element?.addEventListener('change', () => apply(element.value));
  };
  mdBindSettingSelect('#md-set-density', value => mdPatchSettings(settings => { settings.density = value; }));
  mdBindSettingSelect('#md-set-motion', value => mdPatchSettings(settings => { settings.motion = value; }));
  mdBindSettingSelect('#md-set-start', value => mdPatchSettings(settings => { settings.startSection = value; }));
  mdBindSettingSelect('#md-set-cal-view', value => {
    ui.mdCalViewApplied = false;
    mdPatchSettings(settings => { settings.calView = value; });
  });
  mdBindSettingSelect('#md-set-week-start', value => {
    mdPatchSettings(settings => { settings.weekStart = value; });
    render();
  });
  mdBindSettingSelect('#md-set-slot-step', value => {
    mdPatchSettings(settings => { settings.sched.step = Number(value); });
    state.mdBulkStep = Number(value);
  });
  mdBindSettingSelect('#md-set-slot-break', value => {
    mdPatchSettings(settings => { settings.sched.break = Number(value); });
    state.mdBulkBreak = Number(value);
  });
  $('#md-set-day-start')?.addEventListener('change', event => {
    const value = normalizeSlotTime(event.currentTarget.value);
    if (!value) return;
    mdPatchSettings(settings => { settings.sched.start = value; });
    state.mdBulkStart = value;
  });
  $('#md-set-day-end')?.addEventListener('change', event => {
    const value = normalizeSlotTime(event.currentTarget.value);
    if (!value) return;
    mdPatchSettings(settings => { settings.sched.end = value; });
    state.mdBulkEnd = value;
  });
  $('#md-set-bulk-confirm')?.addEventListener('change', event => {
    mdPatchSettings(settings => { settings.bulkConfirm = event.currentTarget.checked; });
  });
  $('#md-set-compare')?.addEventListener('change', event => {
    mdPatchSettings(settings => { settings.compare = event.currentTarget.checked; });
  });
  document.querySelectorAll('[data-md-home-block]').forEach(input => {
    input.addEventListener('change', () => {
      const key = input.dataset.mdHomeBlock;
      mdPatchSettings(settings => { settings.homeBlocks[key] = input.checked; });
      render();
    });
  });
  document.querySelectorAll('[data-md-notif-cat]').forEach(input => {
    input.addEventListener('change', () => {
      const key = input.dataset.mdNotifCat;
      mdPatchSettings(settings => { settings.notifCats[key] = input.checked; });
      mdSyncNotifications();
      render();
    });
  });
  $('#md-set-fbcheck')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const status = $('#md-fbcheck-status');
    if (button.disabled) return;
    button.disabled = true;
    if (status) status.textContent = 'Проверяем подключение…';
    try {
      if (!db) throw new Error('Firebase не инициализирован на этой странице.');
      await getDocs(query(collection(db, 'services'), limit(1)));
      if (status) status.textContent = `Firebase доступен · проверено в ${new Date().toLocaleTimeString('ru-RU')}`;
    } catch (error) {
      if (status) status.textContent = `Ошибка подключения: ${error.message || 'неизвестная ошибка'}`;
    } finally {
      button.disabled = false;
    }
  });
  $('#md-settings-reset')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    if (!(await confirmDialog({
      title: 'Сбросить локальные настройки?',
      message: 'Будут сброшены тема, плотность интерфейса, стартовый раздел, расписание по умолчанию и категории уведомлений на этом устройстве. Данные в Firebase и история уведомлений в центре не изменятся.',
      confirmText: 'Сбросить настройки',
      cancelText: 'Отмена',
      tone: 'danger',
      iconName: 'trash'
    }))) return;
    if (!button.isConnected) return;
    mdResetLocalSettings();
    ui.mdCalViewApplied = false;
    state.mdBulkStart = mdSettings().sched.start;
    state.mdBulkEnd = mdSettings().sched.end;
    state.mdBulkStep = mdSettings().sched.step;
    state.mdBulkBreak = mdSettings().sched.break;
    const themeResult = setThemeMode('system', null);
    Promise.resolve(themeResult).finally(() => render());
    toast('Локальные настройки сброшены. Данные Firebase не изменены.', 'success');
  });

  $('#md-settings-refresh')?.addEventListener('click', () => loadMasterSection(state.masterSection || 'settings', true));
  $('#md-settings-logout')?.addEventListener('click', async () => {
    state.masterMode = false;
    state.masterAppointments = [];
    state.masterAllAppointments = [];
    state.masterAnalyticsLoadedAt = 0;
    state.masterSlots = [];
    state.masterSlotsRange = { key: '', items: [] };
    state.masterScheduleDates = null;
    state.masterSlotsOverviewItems = [];
    state.masterServices = [];
    state.masterPromotions = [];
    state.masterUsers = [];
    state.masterUsersLoaded = false;
    state.clientModalKey = '';
    state.masterMoveAppointmentId = '';
    state.page = 'welcome';
    await signOut(auth);
  });
}

async function loadServices() {
  if (!db || !state.user) return;
  const snapshot = await getDocs(query(collection(db, 'services'), where('active', '==', true)));
  const active = snapshot.docs
    .filter(document => !RETIRED_SERVICE_IDS.has(document.id))
    .map(document => ({
      id: document.id,
      name: document.get('name') || '',
      minutes: Number(document.get('minutes') || 0),
      price: Number(document.get('price') || 0),
      cat: document.get('cat') || categoryForServiceId(document.id)
    }))
    .filter(service => service.name);
  if (active.length) {
    state.services = active;
    return;
  }
  const hidden = await getDocs(query(collection(db, 'services'), where('active', '==', false), limit(1)));
  state.services = hidden.empty ? demoServices : [];
}

function categoryForServiceId(id) {
  if (id.startsWith('manicure')) return 'Маникюр';
  if (id.startsWith('pedicure')) return 'Педикюр';
  return 'Дополнительные услуги';
}

async function loadPromotions() {
  if (!db || !state.user) return;
  const currentDate = today();
  const snapshot = await getDocs(query(
    collection(db, 'promotions'),
    where('active', '==', true),
    where('endDate', '>=', currentDate),
    orderBy('endDate', 'asc'),
    limit(20)
  ));
  state.promotions = snapshot.docs
    .map(document => ({ id: document.id, ...document.data() }))
    .filter(promotion => (promotion.startDate || '') <= currentDate && (promotion.endDate || '') >= currentDate);
}

async function loadProfile() {
  if (!db || !state.user) throw new Error('Аккаунт не найден. Войдите снова.');
  const snapshot = await getDoc(doc(db, 'users', state.user.uid));
  if (!snapshot.exists() || snapshot.get('role') !== 'client') {
    throw new Error('Для этого аккаунта не найден клиентский профиль AngelNails.');
  }
  state.profile = { uid: state.user.uid, ...snapshot.data() };
}

async function loadAppointments() {
  if (!db || !state.user) return;
  try {
    const snapshot = await getDocs(query(
      collection(db, 'appointments'),
      where('uid', '==', state.user.uid),
      orderBy('date', 'asc'),
      limit(50)
    ));
    state.appointments = snapshot.docs.map(document => ({ id: document.id, ...document.data() }));
  } catch (error) {
    // Запасной запрос не требует составного индекса по uid + date.
    const snapshot = await getDocs(query(
      collection(db, 'appointments'),
      where('uid', '==', state.user.uid),
      limit(50)
    ));
    state.appointments = snapshot.docs
      .map(document => ({ id: document.id, ...document.data() }))
      .sort((a, b) => `${a.date || ''} ${a.time || ''}`.localeCompare(`${b.date || ''} ${b.time || ''}`));
  }
}

async function loadClientData() {
  await Promise.all([loadServices(), loadPromotions(), loadAppointments(), loadMyReviews(), loadPublicReviews()]);
  if (!state.selectedService || !state.services.some(service => service.id === state.selectedService)) {
    state.selectedService = state.services[0]?.id || '';
  }
}

async function activateClientSession(user) {
  if (!user || !db) throw new Error('Firebase не настроен.');
  await reload(user);
  state.user = auth.currentUser || user;
  state.pendingEmail = user.email || '';
  if (!state.user.emailVerified) {
    state.profile = null;
    state.page = 'verify';
    state.authError = '';
    render();
    return false;
  }
  await state.user.getIdToken(true);
  await loadProfile();
  await loadClientData();
  state.page = 'profile';
  state.authError = '';
  state.authNotice = '';
  return true;
}

async function loadAvailableSlotsDirect(date) {
  if (!db || !isVerifiedClient()) throw new Error('Сначала войдите в подтверждённый аккаунт.');
  const snapshot = await getDocs(query(
    collection(db, 'bookingSlots'),
    where('date', '==', date),
    where('status', '==', 'available')
  ));
  return snapshot.docs
    .map(document => document.get('time'))
    .filter(time => typeof time === 'string' && isFutureSlot(date, time))
    .filter((time, index, values) => values.indexOf(time) === index)
    .sort();
}

async function createBookingDirect(paymentMethod, wishes) {
  if (!db || !isVerifiedClient()) throw new Error('Сначала войдите в подтверждённый аккаунт.');
  if (!['cash', 'transfer'].includes(paymentMethod)) throw new Error('Выберите способ оплаты.');
  if (String(wishes || '').length > 500) throw new Error('Пожелания не должны превышать 500 символов.');
  const { selectedDate: date, selectedTime: time, selectedService: serviceId } = state;
  if (!date || !time || !serviceId) throw new Error('Выберите услугу, дату и время.');
  if (!isFutureSlot(date, time)) throw new Error('Нельзя записаться на прошедшее время.');

  const slotId = `${date}_${time.replace(/:/g, '')}`;
  const slotRef = doc(db, 'bookingSlots', slotId);
  const serviceRef = doc(db, 'services', serviceId);
  const userRef = doc(db, 'users', state.user.uid);
  const appointmentRef = doc(collection(db, 'appointments'));

  await runTransaction(db, async transaction => {
    const slotSnapshot = await transaction.get(slotRef);
    const serviceSnapshot = await transaction.get(serviceRef);
    const userSnapshot = await transaction.get(userRef);

    if (!slotSnapshot.exists() || slotSnapshot.get('status') !== 'available') {
      throw new Error('Это время уже заняли. Выберите другое свободное окно.');
    }
    if (!serviceSnapshot.exists() || serviceSnapshot.get('active') !== true) {
      throw new Error('Эта услуга больше недоступна. Обновите список услуг.');
    }
    if (!userSnapshot.exists() || userSnapshot.get('role') !== 'client') {
      throw new Error('Клиентский профиль не найден. Войдите снова.');
    }

    const clientName = String(userSnapshot.get('name') || state.user.displayName || '').trim();
    const clientPhone = String(userSnapshot.get('phone') || '').trim();
    if (!clientName) throw new Error('Укажите имя в личном кабинете.');
    if (clientPhone.replace(/\D/g, '').length < 7) throw new Error('Укажите корректный номер телефона в личном кабинете.');

    transaction.update(slotRef, {
      status: 'booked',
      bookedBy: state.user.uid,
      appointmentId: appointmentRef.id,
      bookedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    transaction.set(appointmentRef, {
      uid: state.user.uid,
      slotId,
      clientName,
      clientPhone,
      serviceId,
      serviceName: serviceSnapshot.get('name') || '',
      minutes: Number(serviceSnapshot.get('minutes') || 0),
      price: Number(serviceSnapshot.get('price') || 0),
      date,
      time,
      paymentMethod,
      wishes: String(wishes || '').trim(),
      status: 'booked',
      createdAt: serverTimestamp()
    });
  });
}

async function cancelAppointment(appointmentId) {
  if (!db || !isVerifiedClient()) throw new Error('Сначала войдите в аккаунт.');
  const appointmentRef = doc(db, 'appointments', appointmentId);

  await runTransaction(db, async transaction => {
    const appointmentSnapshot = await transaction.get(appointmentRef);
    if (!appointmentSnapshot.exists()) throw new Error('Запись не найдена.');
    const appointment = appointmentSnapshot.data();
    if (appointment.uid !== state.user.uid) throw new Error('Можно отменить только собственную запись.');
    if (appointment.status !== 'booked') throw new Error('Эта запись уже отменена или завершена.');
    if (!isFutureSlot(appointment.date || '', appointment.time || '')) {
      throw new Error('Прошедшую запись отменить нельзя. При необходимости свяжитесь с мастером.');
    }
    if (!appointment.slotId) throw new Error('У записи не найдено связанное окно расписания.');

    const slotRef = doc(db, 'bookingSlots', appointment.slotId);
    const slotSnapshot = await transaction.get(slotRef);
    if (!slotSnapshot.exists() ||
        slotSnapshot.get('status') !== 'booked' ||
        slotSnapshot.get('bookedBy') !== state.user.uid ||
        slotSnapshot.get('appointmentId') !== appointmentId) {
      throw new Error('Не удалось безопасно освободить окно. Обратитесь к мастеру.');
    }

    transaction.update(appointmentRef, {
      status: 'cancelled',
      cancelledAt: serverTimestamp()
    });
    transaction.update(slotRef, {
      status: 'available',
      bookedBy: deleteField(),
      appointmentId: deleteField(),
      bookedAt: deleteField(),
      updatedAt: serverTimestamp()
    });
  });
}

function showAuthError(message) {
  state.authError = message;
  const target = $('#auth-error');
  if (target) target.textContent = message;
  else toast(message, 'error');
}

function authError(error) {
  const messages = {
    'auth/invalid-credential': 'Неверная электронная почта или пароль.',
    'auth/email-already-in-use': 'Этот email уже зарегистрирован. Войди в существующий аккаунт.',
    'auth/weak-password': 'Пароль должен содержать не менее 6 символов.',
    'auth/invalid-email': 'Проверьте адрес электронной почты.',
    'auth/too-many-requests': 'Слишком много попыток. Попробуйте позже.',
    'auth/network-request-failed': 'Нет соединения. Проверьте интернет и попробуйте снова.'
  };
  return messages[error?.code] || error?.message || 'Произошла ошибка. Попробуйте ещё раз.';
}

function openAuth(mode) {
  state.page = 'auth';
  state.authMode = mode === 'register' ? 'register' : 'login';
  state.authError = '';
  render();
}

function showMasterAuthError(message) {
  state.masterAuthError = message;
  const target = $('#master-auth-error');
  if (target) target.textContent = message;
  else toast(message, 'error');
}

async function doMasterLogin() {
  if (!auth) return showMasterAuthError('Firebase не настроен.');
  const email = $('#master-email')?.value.trim() || '';
  const password = $('#master-password')?.value || '';
  if (!email || !password) return showMasterAuthError('Укажи электронную почту и пароль.');
  const button = $('#master-login');
  if (button) { button.disabled = true; button.textContent = 'Проверяем доступ…'; }
  try {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    if (credential.user.uid !== MASTER_UID) {
      await signOut(auth);
      state.user = null;
      state.profile = null;
      state.appointments = [];
      state.page = 'masterAuth';
      showMasterAuthError('Этот аккаунт не является аккаунтом мастера.');
      render();
      return;
    }
    state.masterAuthError = '';
    toast('Вход в кабинет мастера…');
  } catch (error) {
    showMasterAuthError(authError(error));
  } finally {
    const currentButton = $('#master-login');
    if (currentButton) { currentButton.disabled = false; currentButton.textContent = 'Войти в кабинет мастера'; }
  }
}

async function doLogin() {
  const button = $('#login');
  if (!configured || !auth) return showAuthError('Firebase не подключён.');
  const email = $('#email')?.value.trim() || '';
  const password = $('#password')?.value || '';
  if (!email || !password) return showAuthError('Введите электронную почту и пароль.');
  state.authError = '';
  if (button) { button.disabled = true; button.textContent = 'Входим…'; }
  try {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    if (credential.user.uid === MASTER_UID) return; // Переключение на мастерский кабинет обработает auth-наблюдатель.
    await hydrateSignedInUser(credential.user);
  } catch (error) {
    showAuthError(authError(error));
    if (button) { button.disabled = false; button.textContent = 'Войти'; }
  }
}

async function doRegister() {
  const button = $('#register');
  if (!configured || !auth || !db) return showAuthError('Firebase не подключён.');
  const name = $('#rname')?.value.trim() || '';
  const phone = $('#rphone')?.value.trim() || '';
  const email = $('#remail')?.value.trim() || '';
  const password = $('#rpassword')?.value || '';
  if (name.length < 2) return showAuthError('Укажите имя.');
  if (phone.replace(/\D/g, '').length < 7) return showAuthError('Укажите корректный номер телефона.');
  if (!email.includes('@')) return showAuthError('Проверьте электронную почту.');
  if (password.length < 6) return showAuthError('Пароль должен содержать не менее 6 символов.');
  if (button) { button.disabled = true; button.textContent = 'Создаём аккаунт…'; }
  try {
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(credential.user, { displayName: name });
    await setDoc(doc(db, 'users', credential.user.uid), {
      uid: credential.user.uid,
      name,
      email: credential.user.email || email,
      phone,
      role: 'client',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await sendEmailVerification(credential.user);
    state.user = credential.user;
    state.profile = null;
    state.pendingEmail = credential.user.email || email;
    state.authError = '';
    state.page = 'verify';
    render();
    toast('Аккаунт создан. Подтверди почту 💌', 'success');
  } catch (error) {
    showAuthError(authError(error));
    if (button) { button.disabled = false; button.textContent = 'Создать аккаунт'; }
  }
}

async function checkEmailVerification() {
  const button = $('#check-verification');
  const user = auth?.currentUser;
  if (!user) {
    state.page = 'auth';
    state.authMode = 'login';
    render();
    return;
  }
  if (button) { button.disabled = true; button.textContent = 'Проверяем…'; }
  try {
    await reload(user);
    const refreshedUser = auth.currentUser || user;
    if (!refreshedUser.emailVerified) {
      showAuthError('Пока не видим подтверждения. Открой письмо, перейди по ссылке и проверь снова.');
      return;
    }
    await refreshedUser.getIdToken(true);
    const ready = await activateClientSession(refreshedUser);
    if (ready) {
      render();
      toast('Почта подтверждена! Добро пожаловать 💗', 'success');
    }
  } catch (error) {
    showAuthError(authError(error));
  } finally {
    const currentButton = $('#check-verification');
    if (currentButton) { currentButton.disabled = false; currentButton.textContent = 'Я подтвердил почту'; }
  }
}

async function resendVerification() {
  const user = auth?.currentUser;
  if (!user) return showAuthError('Аккаунт не найден. Войдите снова.');
  const button = $('#resend-verification');
  if (button) { button.disabled = true; button.textContent = 'Отправляем…'; }
  try {
    await sendEmailVerification(user);
    toast('Письмо отправлено повторно. Проверь входящие и «Спам».');
  } catch (error) {
    showAuthError(authError(error));
  } finally {
    const currentButton = $('#resend-verification');
    if (currentButton) { currentButton.disabled = false; currentButton.textContent = 'Отправить письмо повторно'; }
  }
}

async function resetPassword() {
  const email = $('#email')?.value.trim() || '';
  if (!email) return showAuthError('Сначала укажите электронную почту.');
  try {
    await sendPasswordResetEmail(auth, email);
    toast('Если аккаунт с таким адресом существует, письмо для восстановления отправлено.');
  } catch (error) {
    showAuthError(authError(error));
  }
}

async function saveProfile() {
  if (!isVerifiedClient() || !state.profile) return;
  const name = $('#pname')?.value.trim() || '';
  const phone = $('#pphone')?.value.trim() || '';
  const birthDate = $('#pbirth')?.value.trim() || '';
  const about = $('#pabout')?.value.trim() || '';
  if (!name) return toast('Укажите имя.', 'error');
  if (name.length > 80) return toast('Имя должно быть не длиннее 80 символов.', 'error');
  if (phone.replace(/\D/g, '').length < 7 || phone.length > 30) return toast('Укажите корректный номер телефона.', 'error');
  if (about.length > 500) return toast('Раздел «О себе» не должен превышать 500 символов.', 'error');
  const button = $('#saveprofile');
  if (button) { button.disabled = true; button.textContent = 'Сохраняем…'; }
  try {
    await updateDoc(doc(db, 'users', state.profile.uid), {
      name,
      phone,
      birthDate,
      about,
      updatedAt: serverTimestamp()
    });
    await updateProfile(auth.currentUser, { displayName: name });
    await loadProfile();
    toast('Профиль сохранён', 'success');
    render();
  } catch (error) {
    toast(error.message || 'Не удалось сохранить профиль.', 'error');
    if (button) { button.disabled = false; button.textContent = 'Сохранить изменения'; }
  }
}

function bind() {
  $('#theme')?.addEventListener('click', event => setTheme(state.theme === 'dark' ? 'light' : 'dark', themeOrigin(event, event.currentTarget)));
  mdBindDashboard();

  document.querySelectorAll('[data-auth]').forEach(button => {
    button.addEventListener('click', () => openAuth(button.dataset.auth));
  });
  document.querySelectorAll('[data-nav]').forEach(button => {
    button.addEventListener('click', () => navigate(button.dataset.nav));
  });
  document.querySelectorAll('[data-go]').forEach(button => {
    button.addEventListener('click', () => navigate(button.dataset.go));
  });
  document.querySelectorAll('[data-action="back-welcome"]').forEach(button => {
    button.addEventListener('click', () => { state.page = 'welcome'; state.authError = ''; state.masterAuthError = ''; render(); });
  });

  document.querySelectorAll('[data-master-trigger]').forEach(button => {
    button.addEventListener('click', () => {
      const now = Date.now();
      if (now - state.masterLastTapAt > 2500) state.masterTapCount = 0;
      state.masterLastTapAt = now;
      state.masterTapCount += 1;
      if (state.masterTapCount >= 7) {
        state.masterTapCount = 0;
        if (isMasterSignedIn()) { state.masterSection = mdStartSection(); render(); }
        else { state.page = 'masterAuth'; state.masterAuthError = ''; render(); }
      }
    });
  });

  document.querySelectorAll('[data-master-section]').forEach(button => {
    button.addEventListener('click', () => loadMasterSection(button.dataset.masterSection));
  });

  document.querySelectorAll('[data-select-service]').forEach(button => {
    button.addEventListener('click', () => {
      const selectedId = button.dataset.selectService;
      if (!selectedId || selectedId === state.selectedService) return;

      // Услуга не меняет свободные временные окна. Не перерисовываем весь экран:
      // сохраняем выбранную дату, список слотов и ранее выбранное время.
      state.selectedService = selectedId;
      document.querySelectorAll('[data-select-service]').forEach(option => {
        const isSelected = option.dataset.selectService === selectedId;
        option.classList.toggle('selected', isSelected);
        option.setAttribute('aria-pressed', String(isSelected));
      });
      syncBookingSummary();
    });
  });
  document.querySelectorAll('[data-service]').forEach(button => {
    button.addEventListener('click', () => {
      state.selectedService = button.dataset.service;
      state.page = 'booking';
      render();
    });
  });
  ui.priceObserver?.disconnect();
  ui.priceObserver = null;
  const priceCatLinks = [...document.querySelectorAll('[data-price-cat]')];
  if (priceCatLinks.length) {
    const setActivePriceCat = index => {
      priceCatLinks.forEach((link, linkIndex) => {
        const isActive = linkIndex === index;
        link.classList.toggle('is-active', isActive);
        if (isActive) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
      });
    };
    priceCatLinks.forEach((link, index) => {
      link.addEventListener('click', event => {
        event.preventDefault();
        ui.priceClickAt = Date.now();
        setActivePriceCat(index);
        const target = document.querySelector(`.price-group[data-price-index="${index}"]`);
        target?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      });
    });
    if ('IntersectionObserver' in window) {
      ui.priceObserver = new IntersectionObserver(entries => {
        if (Date.now() - (ui.priceClickAt || 0) < 1200) return;
        const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
        if (atBottom) { setActivePriceCat(priceCatLinks.length - 1); return; }
        entries.forEach(entry => {
          if (entry.isIntersecting) setActivePriceCat(Number(entry.target.dataset.priceIndex || 0));
        });
      }, { rootMargin: '-25% 0px -60% 0px', threshold: 0 });
      document.querySelectorAll('.price-group[data-price-index]').forEach(section => ui.priceObserver.observe(section));
    }
  }
  document.querySelectorAll('[data-time]').forEach(button => {
    button.addEventListener('click', () => { state.selectedTime = button.dataset.time; render(); });
  });

  const dateInput = $('#date');
  if (dateInput) {
    dateInput.addEventListener('change', async () => {
      state.selectedDate = dateInput.value;
      state.selectedTime = '';
      state.slots = [];
      state.slotsLoading = Boolean(state.selectedDate);
      render();
      if (!state.selectedDate) return;
      const requestedDate = state.selectedDate;
      try {
        const slots = await loadAvailableSlotsDirect(requestedDate);
        if (state.selectedDate !== requestedDate) return;
        state.slots = slots;
        state.slotsLoading = false;
        ui.slotsArrive = true;
        render();
      } catch (error) {
        if (state.selectedDate !== requestedDate) return;
        state.slotsLoading = false;
        render();
        toast(error.message || 'Не удалось загрузить свободное время.', 'error');
      }
    });
  }

  const bookButton = $('#book');
  if (bookButton) {
    bookButton.addEventListener('click', () => {
      if (!state.selectedDate || !state.selectedTime || !state.selectedService) {
        toast('Сначала выберите услугу, дату и время.');
        return;
      }
      state.bookingPaymentMethod = '';
      state.bookingWishes = '';
      state.bookingConfirmError = '';
      state.bookingSubmitting = false;
      state.bookingConfirmationOpen = true;
      render();
    });
  }

  const closeBookingConfirmation = () => {
    if (state.bookingSubmitting) return;
    state.bookingConfirmationOpen = false;
    state.bookingConfirmError = '';
    render();
  };
  $('#booking-confirm-close')?.addEventListener('click', closeBookingConfirmation);
  $('#booking-confirm-back')?.addEventListener('click', closeBookingConfirmation);
  $('#booking-confirm-backdrop')?.addEventListener('click', event => {
    if (event.target?.id === 'booking-confirm-backdrop') closeBookingConfirmation();
  });
  document.querySelectorAll('[data-booking-payment]').forEach(button => {
    button.addEventListener('click', () => {
      if (state.bookingSubmitting) return;
      state.bookingPaymentMethod = button.dataset.bookingPayment || '';
      state.bookingConfirmError = '';
      document.querySelectorAll('[data-booking-payment]').forEach(option => {
        const selected = option.dataset.bookingPayment === state.bookingPaymentMethod;
        option.classList.toggle('selected', selected);
        option.setAttribute('aria-pressed', String(selected));
      });
      const submit = $('#booking-confirm-submit');
      if (submit) submit.disabled = !state.bookingPaymentMethod || state.bookingSubmitting;
    });
  });
  $('#booking-wishes')?.addEventListener('input', event => {
    state.bookingWishes = String(event.target.value || '').slice(0, 500);
    const counter = $('#booking-wishes-count');
    if (counter) counter.textContent = `${state.bookingWishes.length}/500`;
  });
  $('#booking-confirm-submit')?.addEventListener('click', async () => {
    if (!state.bookingPaymentMethod) {
      state.bookingConfirmError = 'Выберите способ оплаты.';
      const errorNode = $('.booking-confirm-error');
      if (errorNode) errorNode.textContent = state.bookingConfirmError;
      else toast(state.bookingConfirmError, 'error');
      return;
    }
    state.bookingSubmitting = true;
    state.bookingConfirmError = '';
    render();
    try {
      await createBookingDirect(state.bookingPaymentMethod, state.bookingWishes);
      await loadAppointments();
      state.page = 'myBookings';
      state.selectedTime = '';
      state.slots = [];
      state.bookingConfirmationOpen = false;
      state.bookingPaymentMethod = '';
      state.bookingWishes = '';
      state.bookingSubmitting = false;
      toast('Запись успешно создана 💗', 'success');
      render();
    } catch (error) {
      state.bookingSubmitting = false;
      state.bookingConfirmError = error.message || 'Не удалось создать запись.';
      render();
    }
  });

  document.querySelectorAll('[data-cancel]').forEach(button => {
    button.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Отменить запись?', message: 'Время снова станет доступно для записи.', confirmText: 'Отменить запись', cancelText: 'Оставить' }))) return;
      button.disabled = true;
      button.textContent = 'Отменяем…';
      try {
        await cancelAppointment(button.dataset.cancel);
        await loadAppointments();
        toast('Запись отменена. Время снова свободно 💗', 'success');
        render();
      } catch (error) {
        toast(error.message || 'Не удалось отменить запись.', 'error');
        button.disabled = false;
        button.textContent = 'Отменить запись';
      }
    });
  });

  document.querySelectorAll('[data-rv-open]').forEach(button => {
    button.addEventListener('click', () => {
      const appointment = state.appointments.find(item => item.id === button.dataset.rvOpen);
      if (appointment && rvIsReviewable(appointment)) openReviewModal(appointment);
    });
  });

  document.querySelectorAll('[data-move]').forEach(button => {
    button.addEventListener('click', async () => {
      const appointment = state.appointments.find(item => item.id === button.dataset.move);
      if (!appointment) return toast('Запись не найдена. Обнови список.');
      state.transferAppointmentId = appointment.id;
      state.transferDate = appointment.date || today();
      state.transferTime = '';
      state.transferSlots = [];
      state.transferError = '';
      state.transferLoading = true;
      render();
      const requestedTransferDate = state.transferDate;
      try {
        const transferSlots = await loadAvailableSlotsDirect(requestedTransferDate);
        if (state.transferDate === requestedTransferDate) {
          state.transferSlots = transferSlots;
          ui.transferSlotsArrive = true;
        }
      } catch (error) {
        if (state.transferDate === requestedTransferDate) state.transferError = error.message || 'Не удалось загрузить свободное время.';
      } finally {
        if (state.transferDate === requestedTransferDate) {
          state.transferLoading = false;
          render();
        }
      }
    });
  });

  const moveDateInput = $('#move-date');
  if (moveDateInput) {
    moveDateInput.addEventListener('change', async () => {
      state.transferDate = moveDateInput.value;
      state.transferTime = '';
      state.transferError = '';
      state.transferSlots = [];
      if (!state.transferDate) { render(); return; }
      state.transferLoading = true;
      render();
      const requestedTransferDate = state.transferDate;
      try {
        const transferSlots = await loadAvailableSlotsDirect(requestedTransferDate);
        if (state.transferDate === requestedTransferDate) {
          state.transferSlots = transferSlots;
          ui.transferSlotsArrive = true;
        }
      } catch (error) {
        if (state.transferDate === requestedTransferDate) state.transferError = error.message || 'Не удалось загрузить свободное время.';
      } finally {
        if (state.transferDate === requestedTransferDate) {
          state.transferLoading = false;
          render();
        }
      }
    });
  }

  document.querySelectorAll('[data-transfer-time]').forEach(button => {
    button.addEventListener('click', () => { state.transferTime = button.dataset.transferTime; state.transferError = ''; render(); });
  });

  const closeMove = () => { state.transferAppointmentId = ''; state.transferSlots = []; state.transferTime = ''; state.transferError = ''; render(); };
  $('#move-close')?.addEventListener('click', closeMove);
  $('#move-close-secondary')?.addEventListener('click', closeMove);
  $('#transfer-backdrop')?.addEventListener('click', event => {
    if (event.target?.id === 'transfer-backdrop') closeMove();
  });
  $('#move-confirm')?.addEventListener('click', async () => {
    const button = $('#move-confirm');
    if (!state.transferAppointmentId || !state.transferTime || !state.transferDate) return;
    button.disabled = true;
    button.textContent = 'Переносим…';
    try {
      const movedDate = state.transferDate;
      const movedTime = state.transferTime;
      await moveClientAppointmentDirect(state.transferAppointmentId, movedDate, movedTime);
      await loadAppointments();
      state.transferAppointmentId = '';
      state.transferSlots = [];
      state.transferTime = '';
      state.transferError = '';
      toast(`Запись перенесена на ${appointmentDateParts(movedDate).formatted} в ${movedTime} 💗`, 'success');
      render();
    } catch (error) {
      state.transferError = error.message || 'Не удалось перенести запись. Текущее время осталось за тобой.';
      render();
    }
  });

  document.querySelectorAll('[data-master-cancel]').forEach(button => {
    button.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Отменить запись клиента?', message: 'Окно будет освобождено.', confirmText: 'Отменить запись', cancelText: 'Оставить' }))) return;
      button.disabled = true;
      button.textContent = 'Отменяем…';
      try {
        await cancelMasterAppointment(button.dataset.masterCancel);
        await loadMasterAppointments();
        mdInvalidateAnalytics();
        if (['home', 'calendar', 'clients', 'finances', 'analytics', 'settings'].includes(state.masterSection)) await loadMasterAnalyticsData(true);
        toast('Запись отменена, время освобождено.', 'success');
        render();
      } catch (error) {
        toast(error.message || 'Не удалось отменить запись.', 'error');
        button.disabled = false;
        button.textContent = 'Отменить запись';
      }
    });
  });

  $('#master-login')?.addEventListener('click', doMasterLogin);
  $('#master-refresh')?.addEventListener('click', () => loadMasterSection(state.masterSection || 'home', true));
  $('#master-schedule-refresh')?.addEventListener('click', () => loadMasterSlots(state.masterScheduleDate || today()).then(render).catch(error => { state.masterError = error.message; render(); }));
  $('#master-price-refresh')?.addEventListener('click', () => loadMasterSection('price'));
  $('#master-promos-refresh')?.addEventListener('click', () => loadMasterSection('promos'));
  $('#master-reviews-refresh')?.addEventListener('click', () => loadMasterSection('reviews', true));


  $('#master-slot-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('#master-slot-add');
    const time = $('#master-slot-time')?.value || '';
    const primaryDate = state.masterScheduleDate || today();
    const dates = [...new Set((state.masterScheduleDates || []).filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value)))].sort();
    if (!dates.length) { toast('Сначала выбери хотя бы одну дату выше.', 'error'); return; }
    if (button) { button.disabled = true; button.textContent = 'Открываем…'; }
    const opened = [];
    const skipped = [];
    for (const date of dates) {
      try {
        await setMasterSlotAvailability(date, time, true);
        opened.push(date);
      } catch (error) {
        const message = String(error?.message || '');
        const reason = /занят/i.test(message) ? 'это время уже занято' : /прошедш/i.test(message) ? 'уже прошло' : (message || 'ошибка');
        skipped.push(`${formatDateShort(date)}: ${reason}`);
      }
    }
    try { await loadMasterSlots(primaryDate); state.masterError = ''; }
    catch (error) { state.masterError = error.message || 'Не удалось загрузить расписание.'; }
    state.masterLoading = false;
    if (opened.length && !skipped.length) {
      toast(`Окно ${normalizeSlotTime(time)} открыто на ${opened.length} ${plural(opened.length, ['дату', 'даты', 'дат'])}: ${opened.map(value => formatDateShort(value)).join(', ')}.`, 'success');
    } else if (opened.length) {
      toast(`Окно открыто на ${opened.length} ${plural(opened.length, ['дату', 'даты', 'дат'])}. Пропущено — ${skipped.join('; ')}.`, 'success');
    } else {
      toast(`Не удалось открыть окно. ${skipped.join('; ')}.`, 'error');
    }
    render();
  });

  document.querySelectorAll('[data-master-slot-toggle]').forEach(button => {
    button.addEventListener('click', async () => {
      const slot = state.masterSlots.find(item => item.id === button.dataset.masterSlotToggle);
      if (!slot) return toast('Окно не найдено. Обнови расписание.');
      const makeAvailable = button.dataset.nextState === 'available';
      if (!makeAvailable && !(await confirmDialog({ title: `Закрыть время ${slot.time}?`, message: 'Окно станет недоступно для новых записей.', confirmText: 'Закрыть время', cancelText: 'Оставить', iconName: 'clock' }))) return;
      button.disabled = true;
      try {
        await setMasterSlotAvailability(state.masterScheduleDate || today(), slot.time, makeAvailable);
        await loadMasterSlots(state.masterScheduleDate || today());
        toast(makeAvailable ? `Время ${slot.time} снова открыто.` : `Время ${slot.time} закрыто.`);
        render();
      } catch (error) {
        toast(error.message || 'Не удалось изменить окно.', 'error');
        button.disabled = false;
      }
    });
  });

  $('#master-service-new')?.addEventListener('click', () => {
    state.masterServiceEditor = { id: null, name: '', price: '', minutes: 0, cat: 'Маникюр', active: true };
    render();
    $('#master-service-name')?.focus();
  });
  $('#md-services-results')?.addEventListener('click', event => {
    const button = event.target.closest('[data-master-service-edit]');
    if (!button) return;
    const service = state.masterServices.find(item => item.id === button.dataset.masterServiceEdit);
    if (!service) return;
    state.masterServiceEditor = { id: service.id, name: service.name || '', price: Number(service.price || 0), minutes: Number(service.minutes || 0), cat: service.cat || categoryForServiceId(service.id), active: service.active !== false };
    render();
    $('#master-service-name')?.focus();
  });
  $('#master-service-close')?.addEventListener('click', () => { state.masterServiceEditor = null; render(); });
  $('#master-service-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter || $('#master-service-form button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Сохраняем…'; }
    try {
      const updatedCount = await saveMasterService({
        id: state.masterServiceEditor?.id || null,
        name: $('#master-service-name')?.value,
        price: $('#master-service-price')?.value,
        minutes: $('#master-service-minutes')?.value,
        cat: $('#master-service-category')?.value,
        active: $('#master-service-active')?.checked,
        syncUpcoming: $('#master-service-sync')?.checked
      });
      state.masterServiceEditor = null;
      await loadMasterServices();
      state.masterError = '';
      render();
      toast(updatedCount ? `Услуга сохранена. Обновлено будущих записей: ${updatedCount}.` : 'Услуга сохранена.', 'success');
    } catch (error) {
      toast(error.message || 'Не удалось сохранить услугу.', 'error');
      if (button) { button.disabled = false; button.textContent = 'Сохранить услугу'; }
    }
  });
  $('#md-services-results')?.addEventListener('click', async event => {
    const button = event.target.closest('[data-master-service-toggle]');
    if (!button) return;
    const service = state.masterServices.find(item => item.id === button.dataset.masterServiceToggle);
    if (!service) return;
    const nextActive = button.dataset.active !== 'true';
    button.disabled = true;
    try {
      await setMasterServiceActive(service.id, nextActive);
      await loadMasterServices();
      render();
      toast(nextActive ? 'Услуга снова доступна клиентам.' : 'Услуга скрыта от клиентов.');
    } catch (error) {
      toast(error.message || 'Не удалось изменить услугу.', 'error');
      button.disabled = false;
    }
  });

  $('#master-promo-new')?.addEventListener('click', () => {
    state.masterPromotionEditor = { id: null, title: '', description: '', condition: '', startDate: today(), endDate: today(), template: 'rose', active: true };
    render();
    $('#master-promo-title')?.focus();
  });
  document.querySelectorAll('[data-master-promo-edit]').forEach(button => {
    button.addEventListener('click', () => {
      const promotion = state.masterPromotions.find(item => item.id === button.dataset.masterPromoEdit);
      if (!promotion) return;
      state.masterPromotionEditor = { ...promotion };
      render();
      $('#master-promo-title')?.focus();
    });
  });
  $('#master-promo-close')?.addEventListener('click', () => { state.masterPromotionEditor = null; render(); });
  $('#master-promo-start')?.addEventListener('change', () => {
    const start = $('#master-promo-start')?.value || today();
    const end = $('#master-promo-end');
    if (end) end.min = start;
    if (end?.value && end.value < start) end.value = start;
  });
  $('#master-promo-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter || $('#master-promo-form button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Сохраняем…'; }
    try {
      await saveMasterPromotion({
        id: state.masterPromotionEditor?.id || null,
        title: $('#master-promo-title')?.value,
        description: $('#master-promo-description')?.value,
        condition: $('#master-promo-condition')?.value,
        startDate: $('#master-promo-start')?.value,
        endDate: $('#master-promo-end')?.value,
        template: $('#master-promo-template')?.value,
        active: $('#master-promo-active')?.checked
      });
      state.masterPromotionEditor = null;
      await loadMasterPromotions();
      render();
      toast('Акция сохранена.', 'success');
    } catch (error) {
      toast(error.message || 'Не удалось сохранить акцию.', 'error');
      if (button) { button.disabled = false; button.textContent = 'Сохранить акцию'; }
    }
  });
  document.querySelectorAll('[data-master-promo-toggle]').forEach(button => {
    button.addEventListener('click', async () => {
      const promotion = state.masterPromotions.find(item => item.id === button.dataset.masterPromoToggle);
      if (!promotion) return;
      const nextActive = button.dataset.active !== 'true';
      button.disabled = true;
      try {
        await setMasterPromotionActive(promotion.id, nextActive);
        await loadMasterPromotions();
        render();
        toast(nextActive ? 'Акция опубликована.' : 'Акция скрыта от клиентов.');
      } catch (error) {
        toast(error.message || 'Не удалось изменить акцию.', 'error');
        button.disabled = false;
      }
    });
  });
  $('#master-date')?.addEventListener('change', async event => {
    state.masterScheduleDate = event.target.value || today();
    if (/^\d{4}-\d{2}-\d{2}$/.test(state.masterScheduleDate) && state.masterScheduleDate >= today()) {
      state.masterScheduleDates = [...new Set([...(state.masterScheduleDates || []), state.masterScheduleDate])].sort();
    }
    state.masterLoading = true;
    render();
    try { await loadMasterSlots(state.masterScheduleDate); state.masterError = ''; }
    catch (error) { state.masterError = error.message || 'Не удалось загрузить расписание.'; }
    finally { state.masterLoading = false; render(); }
  });
  $('#master-logout')?.addEventListener('click', async () => {
    state.masterMode = false;
    state.masterAppointments = [];
    state.masterAllAppointments = [];
    state.masterAnalyticsLoadedAt = 0;
    state.masterSlots = [];
    state.masterSlotsRange = { key: '', items: [] };
    state.masterScheduleDates = null;
    state.masterSlotsOverviewItems = [];
    state.masterServices = [];
    state.masterPromotions = [];
    state.masterUsers = [];
    state.masterUsersLoaded = false;
    state.clientModalKey = '';
    state.masterMoveAppointmentId = '';
    state.page = 'welcome';
    await signOut(auth);
  });

  $('#login')?.addEventListener('click', doLogin);
  $('#register')?.addEventListener('click', doRegister);
  $('#reset')?.addEventListener('click', resetPassword);
  $('#check-verification')?.addEventListener('click', checkEmailVerification);
  $('#resend-verification')?.addEventListener('click', resendVerification);
  $('#verify-logout')?.addEventListener('click', async () => { await signOut(auth); });
  $('#saveprofile')?.addEventListener('click', saveProfile);
  $('#vk-connect')?.addEventListener('click', () => startVkLink().catch(error => toast(error.message || 'Не удалось открыть ВКонтакте.', 'error')));
  $('#vk-recheck')?.addEventListener('click', async () => {
    await loadProfile().catch(() => {});
    render();
    toast('Статус обновлён. Проверка разрешения выполняется автоматически в течение 5 минут.');
  });
  $('#vk-toggle')?.addEventListener('click', async () => {
    try { await setVkNotificationsEnabled(state.profile?.vkNotificationsEnabled === false); }
    catch (error) { toast(error.message || 'Не удалось изменить настройки.', 'error'); }
  });
  $('#vk-disconnect')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Отключить ВКонтакте?', message: 'Напоминания в VK перестанут приходить. Подключить можно будет в любой момент.', confirmText: 'Отключить', cancelText: 'Оставить', iconName: 'message' }))) return;
    try { await disconnectVk(); }
    catch (error) { toast(error.message || 'Не удалось отключить ВКонтакте.', 'error'); }
  });
  $('#logout')?.addEventListener('click', async () => {
    state.page = 'welcome';
    state.profile = null;
    state.appointments = [];
    state.promotions = [];
    await signOut(auth);
  });

  // Quick date chips drive the same native date inputs and their change handlers.
  const bindDateChips = (attribute, inputSelector) => {
    document.querySelectorAll(`[${attribute}]`).forEach(chip => {
      chip.addEventListener('click', () => {
        const input = $(inputSelector);
        const value = chip.getAttribute(attribute);
        if (!input || input.disabled || !value || input.value === value) return;
        input.value = value;
        input.dispatchEvent(new Event('change'));
      });
    });
  };
  bindDateChips('data-date-chip', '#date');
  bindDateChips('data-move-date-chip', '#move-date');
  document.querySelectorAll('[data-master-date-chip]').forEach(button => {
    button.addEventListener('click', async () => {
      const value = button.dataset.masterDateChip;
      if (!value || state.masterLoading) return;
      const selected = new Set(state.masterScheduleDates || []);
      if (selected.has(value)) selected.delete(value);
      else selected.add(value);
      state.masterScheduleDates = [...selected].sort();
      state.masterScheduleDate = value;
      state.masterLoading = true;
      render();
      try { await loadMasterSlots(value); state.masterError = ''; }
      catch (error) { state.masterError = error.message || 'Не удалось загрузить расписание.'; }
      finally { state.masterLoading = false; render(); }
    });
  });
  document.querySelectorAll('[data-master-date-remove]').forEach(button => {
    button.addEventListener('click', () => {
      const selected = new Set(state.masterScheduleDates || []);
      selected.delete(button.dataset.masterDateRemove);
      state.masterScheduleDates = [...selected].sort();
      render();
    });
  });
  document.querySelectorAll('[data-master-dates-clear]').forEach(button => {
    button.addEventListener('click', () => {
      state.masterScheduleDates = [];
      render();
    });
  });
}

let authObserverStarted = false;
let activeHydrationUid = null;
let activeHydrationPromise = null;
let hydrationGeneration = 0;

async function hydrateSignedInUser(user) {
  if (activeHydrationUid === user.uid && activeHydrationPromise) return activeHydrationPromise;
  activeHydrationUid = user.uid;
  const generation = ++hydrationGeneration;
  state.user = user;
  state.sessionLoading = true;
  render();
  activeHydrationPromise = (async () => {
    try {
      const isReady = await activateClientSession(user);
      if (generation !== hydrationGeneration) return;
      if (isReady) {
        const vkHandled = await handleVkCallbackIfNeeded();
        if (generation !== hydrationGeneration) return;
        if (!vkHandled) toast('С возвращением в AngelNails 💗');
      }
    } catch (error) {
      if (generation !== hydrationGeneration) return;
      state.profile = null;
      state.authError = error.message || 'Не удалось открыть клиентский профиль.';
      state.page = 'auth';
      state.authMode = 'login';
    } finally {
      if (generation === hydrationGeneration) {
        state.sessionLoading = false;
        render();
      }
      if (activeHydrationUid === user.uid) {
        activeHydrationUid = null;
        activeHydrationPromise = null;
      }
    }
  })();
  return activeHydrationPromise;
}

if (auth) {
  onAuthStateChanged(auth, async user => {
    if (!user) {
      const preserveMasterLogin = state.page === 'masterAuth';
      hydrationGeneration++;
      activeHydrationUid = null;
      activeHydrationPromise = null;
      state.user = null;
      state.profile = null;
      state.appointments = [];
      state.promotions = [];
      state.masterMode = false;
      state.masterAppointments = [];
      state.masterAllAppointments = [];
      state.masterAnalyticsLoadedAt = 0;
      state.masterSlots = [];
      state.masterSlotsRange = { key: '', items: [] };
      state.masterSlotsOverviewItems = [];
      state.masterServices = [];
      state.masterPromotions = [];
      state.masterUsers = [];
      state.masterUsersLoaded = false;
      state.masterReviews = [];
      state.masterReviewsLoadedAt = 0;
      state.myReviews = {};
      state.myReviewsLoaded = false;
      state.clientModalKey = '';
      state.masterMoveAppointmentId = '';
      state.sessionLoading = false;
      state.masterLoading = false;
      state.pendingEmail = '';
      state.page = preserveMasterLogin ? 'masterAuth' : 'welcome';
      render();
      if (db && !preserveMasterLogin) loadPublicReviews().then(() => render());
      return;
    }
    // Мастер определяется исключительно по выделенному Firebase UID; коллекция users ему не нужна.
    if (user.uid === MASTER_UID) {
      state.user = user;
      state.profile = null;
      state.masterMode = true;
      state.page = 'master';
      state.masterSection = mdNormalizeMasterSection(state.masterSection || 'home');
      state.masterLoading = true;
      render();
      try {
        await loadMasterSection(state.masterSection);
        state.masterError = '';
      } catch (error) {
        state.masterError = error.message || 'Не удалось загрузить кабинет мастера.';
      } finally {
        state.masterLoading = false;
        render();
      }
      return;
    }
    if (state.page === 'masterAuth') {
      state.user = null;
      state.profile = null;
      state.sessionLoading = false;
      render();
      return;
    }
    if (state.page === 'masterAuth') {
      state.user = null;
      state.profile = null;
      state.sessionLoading = false;
      render();
      return;
    }
    state.masterMode = false;
    // Неподтверждённому пользователю доступен только экран подтверждения почты.
    if (!user.emailVerified) {
      state.user = user;
      state.profile = null;
      state.pendingEmail = user.email || '';
      state.sessionLoading = false;
      state.page = 'verify';
      render();
      return;
    }
    if (state.profile?.uid === user.uid && isVerifiedClient()) {
      state.user = user;
      return;
    }
    await hydrateSignedInUser(user);
  });
  authObserverStarted = true;
}

if (!authObserverStarted) render();
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then(registration => registration.update())
      .catch(console.warn);
  }, { once: true });
}

// Standalone-приложение получает тот же безопасный верхний отступ, что и установленное приложение.
const standaloneMode = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
if (standaloneMode) document.documentElement.classList.add('standalone-mode');
