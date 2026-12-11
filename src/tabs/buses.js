import { escapeHtml, showToast } from '../core/utils.js';
import {
  toMinutes, minsToHHMM, nowMinutes,
  getStopMins, getStopHHMM, getRouteState, getRouteTimings,
  formatCountdownUpper,
} from '../core/bus-schedule.js';
import { freshUserId, savePushSubscription, deletePushSubscription, fetchTrackedRoutesFromDB } from '../core/supabase.js';
import { isLoggedIn, currentUserId, requireAuth, onAuthChange, authReady } from '../core/auth.js';
import { isPushCapable, ensurePushSubscription, pushBlockedMsg } from '../core/push.js';
import { ICONS } from '../core/icons.js';
import { SHEET_EASE } from '../core/sheet-motion.js';
import { canonicalPlace } from '../core/settlements.js';
import { paintLoading } from '../core/screen-state.js';   // кістяк під форму екрана (19.09)

const PREFS_KEY = 'bus_prefs_v2';
const TRACK_KEY = 'bus_track_v2';
// Черга «незавершених скасувань»: якщо серверне видалення підписки не пройшло
// (офлайн у момент «Скасувати») — запам'ятовуємо {endpoint,routeId,trackDate}
// і доганяємо при наступному відкритті. Гарантує «жодних push після скасування».
const PENDING_UNSUB_KEY = 'bus_pending_unsub_v1';

let busData       = null;
let busDay          = getTodayISO(); // "2026-06-07" — обраний день у тижневій смужці
let weekPage        = 0;             // 0 = поточний тиждень, 1 = наступний тиждень
let fromStop        = '';
let toStop          = '';
let showAll         = false;
let timerInterval   = null;
let expandedIds     = new Set();
let activeField     = null; // 'from' | 'to' — яке поле зараз відкрите в дропдауні
let smartRowIndex   = 0;    // поточна картка у каруселі hero
let selectedRouteId = null; // для майбутніх днів: яку картку показує hero
// Масив відстежуваних рейсів: [{ routeId, trackDate, boardingStop, alightingStop,
//   notifiedDep, notifiedCanc, notifiedBoard, notifiedWarning, notifiedFuture }]
let trackedRoutes    = [];
let _bannerHideTimer = null;  // таймер автозакриття банеру
let _bannerEntry = null;      // запис трекінгу, який зараз показує банер (для дзвіночка)

function getTodayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function getDayData() {
  // Нова структура: busData.days["2026-06-07"] = { routes, fetchedAt, fetchedTime }
  // Зворотна сумісність: якщо days відсутній — стара структура з busData.routes
  if (busData?.days) return busData.days[busDay] || { routes: [], fetchedAt: '', fetchedTime: '' };
  if (busDay === getTodayISO()) return {
    routes: busData?.routes || [],
    fetchedAt: busData?.verifiedAt || '',
    fetchedTime: busData?.verifiedTime || '',
  };
  return { routes: [], fetchedAt: '', fetchedTime: '' };
}

function isViewingToday() { return busDay === getTodayISO(); }

function formatBusDayTitle() {
  const [year, month, day] = busDay.split('-').map(Number);
  const months = ['СІЧНЯ','ЛЮТОГО','БЕРЕЗНЯ','КВІТНЯ','ТРАВНЯ','ЧЕРВНЯ',
                  'ЛИПНЯ','СЕРПНЯ','ВЕРЕСНЯ','ЖОВТНЯ','ЛИСТОПАДА','ГРУДНЯ'];
  return `НА ${day} ${months[month - 1]} ${year}`;
}

function buildListTitleHtml(updatedStr) {
  return `<div class="bus-list-title">Розклад автобусних маршрутів<span class="bus-list-date-sub">${formatBusDayTitle()}</span><span class="bus-list-updated-sub">${updatedStr}</span>${buildThinDayHtml()}</div>`;
}

// ── 🔴 21.09 — «ДЖЕРЕЛО ПОКАЗУЄ МАЛО РЕЙСІВ» ────────────────────────────────
//
// 🔬 ЗАРАДИ ЧОГО, З ЖИВОГО ВИПАДКУ. 21.09 у VOPAS на цю дату стояв РІВНО ОДИН
// рейс, тоді як на 22.09 — двадцять чотири. Парсер відпрацював точно: узяв те,
// що є. Але застосунок написав «СЬОГОДНІ РЕЙСІВ БІЛЬШЕ НЕ ЗАПЛАНОВАНО» — тобто
// видав «ми не знаємо» за «рейсів немає». Людина читає це і не йде на зупинку,
// хоча автобус, найімовірніше, їде: перевізник просто не виставив день у
// системі продажу квитків.
//
// 🔑 ПОРІВНЮЄМО З СУСІДНІМИ ДНЯМИ ТОГО Ж ТИЖНЯ, А НЕ З ПОРОГОМ У ГОЛОВІ.
// Зашите число («менше 5 — попереджай») було б вигадкою: у неділю рейсів
// законно менше, у свято теж. А сусідній день — це мірка, яку дає сам розклад.
// 📐 Третина: 1 проти 24 — кажемо; 28 проти 30 — мовчимо.
//
// 🛑 ЧОМУ СІРИЙ РЯДОК, А НЕ ЧЕРВОНИЙ БАНЕР. Це не поломка, а невизначеність.
// Червоне навчить лякатись там, де просто бракує даних, — і за місяць його
// перестануть помічати разом зі справжніми тривогами.
const ТОНКИЙ_ДЕНЬ_ЧАСТКА = 1 / 3;

function buildThinDayHtml() {
  const дні = busData?.days;
  if (!дні) return '';
  const сьогодні = (дні[busDay]?.routes || []).length;
  const [р0, м0, д0] = busDay.split('-');
  // 🔴 11.12 (аудит): ПОРОЖНІЙ ДЕНЬ — це завжди «ми не знаємо», а не «автобусів
  // немає». Рейси через громаду ходять щодня; нуль означає, що VOPAS ще не виставив
  // продаж на дату (або парсер давно не оновлював цей день). Раніше тут стояв
  // ранній вихід «про нього каже інший екран» — а інший екран казав «рейсів більше
  // не заплановано», тобто подавав незнання як факт.
  if (!сьогодні) {
    return `<span class="bus-list-thin">Джерело ще не показує рейсів на ${д0}.${м0}.${р0}.
      Перевірте детальну інформацію на <a href="https://vopas.com.ua" target="_blank" rel="noopener">VOPAS</a></span>`;
  }

  // Сусіди того ж тижня: беремо найбільший, бо питання саме «чи бувало більше».
  const усі = Object.keys(дні).sort();
  const i = усі.indexOf(busDay);
  if (i < 0) return '';
  const сусіди = [усі[i - 1], усі[i + 1]]
    .filter(Boolean)
    .map(d => (дні[d]?.routes || []).length);
  if (!сусіди.length) return '';
  const найбільший = Math.max(...сусіди);
  if (!найбільший || сьогодні >= найбільший * ТОНКИЙ_ДЕНЬ_ЧАСТКА) return '';

  const [р, м, д] = busDay.split('-');
  const дата = `${д}.${м}.${р}`;
  const рейс = сьогодні === 1 ? 'рейс' : (сьогодні < 5 ? 'рейси' : 'рейсів');
  // 🔑 Посилання — СЛОВОМ, не голою адресою: так само, як у підвалі
  // (`buildSourceHtml`). Гола адреса в рядку тексту читається як помилка верстки.
  return `<span class="bus-list-thin">Джерело показує ${сьогодні} ${рейс} на ${дата}.
      Перевірте детальну інформацію на <a href="https://vopas.com.ua" target="_blank" rel="noopener">VOPAS</a></span>`;
}

// Для hero-картки: для не-сьогоднішніх днів скидаємо state→'waiting',
// progress→0, minsToDeparture/minsToArrival→null (немає відліку).
function getTimingsForDisplay(route) {
  if (isViewingToday()) return getRouteTimings(route);
  const base = getRouteTimings(route);
  return { ...base, state: 'waiting', progress: 0, minsToDeparture: null, minsToArrival: null };
}

// ── Пошуковий фільтр «Звідки/Куди» ────────────────────────────────────────
//
// 🔴 27.08 — ЖИВЕ В `sessionStorage`, А НЕ В `localStorage`, І ЦЕ НАВМИСНО.
// Слова Вови: «якщо користувач закриває додаток… фільтр має скидатись».
// Заміряно поведінкою iOS у PWA: `sessionStorage` ПЕРЕЖИВАЄ згортання застосунку
// (людина вийшла подивитись повідомлення і повернулась — фільтр на місці), але
// зникає при ПОВНОМУ закритті. Це рівно та межа, яку назвав Вова.
// 🛑 `localStorage` тримав фільтр вічно: набрав «Дерно» місяць тому — і розклад
// назавжди показує чужий кут громади, поки сам не здогадаєшся скинути.
// ⚠️ Старий ключ прибираємо один раз при завантаженні: інакше вічне «Дерно» з
// `localStorage` пережило б цю зміну і виглядало б так, ніби вона не працює.
function savePrefs() {
  try {
    sessionStorage.setItem(PREFS_KEY, JSON.stringify({ from: fromStop, to: toStop }));
  } catch {}
}

function loadPrefs() {
  try {
    const p = JSON.parse(sessionStorage.getItem(PREFS_KEY));
    if (p?.from) fromStop = p.from;
    if (p?.to)   toStop   = p.to;
  } catch {}
  try { localStorage.removeItem(PREFS_KEY); } catch {}
}

// ── Push-сповіщення Level B ───────────────────────────────────────────────────
// VAPID+urlBase64+isPushCapable+підписка браузера — спільний модуль core/push.js (Б8.1).

// pushBlockedMsg (чому сповіщення не дійдуть) переїхав у спільний core/push.js —
// тим самим текстом тепер користується і дзвіночок сторінок «Стрічки» (24.07).

// ── ЧЕРГА ОПЕРАЦІЙ НА РЕЙС (16.08) ───────────────────────────────────────────
// 🔴 Вада, яку це лікує: кнопка «Відстежувати» нічим не блокувалась, а підписка
// асинхронна (дозвіл → `pushManager.subscribe` → запит у базу). Швидкий подвійний
// тап «увімкнув-вимкнув» пускав ДВІ операції одночасно, і DELETE міг виконатись
// РАНІШЕ, ніж дійде UPSERT. Наслідок: рядок лишався в базі після скасування —
// сповіщення про рейс, який людина вже зняла.
// 🔑 Черга стоїть на САМИХ ОПЕРАЦІЯХ, а не на обробнику кнопки: шляхів до них
// пʼять (кнопка списку · hero-кнопка · дзвіночок банера · хаб «Збережені» ·
// самолікування), і сторож у кожному був би пʼятою копією одного правила.
// Ключ — рейс+дата: різні рейси не блокують один одного.
// ⚠️ Помилку операції ковтаємо саме тут (`catch`), інакше одна невдача обірвала б
// ланцюг і наступні операції по цьому рейсу не виконались би ніколи.
const _pushOpQueue = new Map();
function queuePushOp(key, fn) {
  const prev = _pushOpQueue.get(key) || Promise.resolve();
  const next = prev.then(fn, fn).catch(e => { console.warn('[push] op:', e && e.message); });
  _pushOpQueue.set(key, next);
  next.finally(() => { if (_pushOpQueue.get(key) === next) _pushOpQueue.delete(key); });
  return next;
}
const pushOpKey = (routeId, trackDate) => `${routeId}|${trackDate}`;

// `fresh` = людина СВІДОМО підписується наново (кнопка, дзвіночок) → прапорці
// «вже надіслано» скидаються. Самолікування (`selfHealPushSubscriptions`) кличе
// БЕЗ нього: інакше кожне відкриття вкладки Автобуси повертало б уже надіслане
// попередження — див. пояснення в `core/supabase.js`.
function subscribeToPush(routeId, routeName, boardingStop, alightingStop, trackDate, depTime, fresh = false) {
  return queuePushOp(pushOpKey(routeId, trackDate),
    () => subscribeToPushNow(routeId, routeName, boardingStop, alightingStop, trackDate, depTime, fresh));
}
function unsubscribeFromPush(routeId, trackDate) {
  return queuePushOp(pushOpKey(routeId, trackDate), () => unsubscribeFromPushNow(routeId, trackDate));
}

async function subscribeToPushNow(routeId, routeName, boardingStop, alightingStop, trackDate, depTime, fresh = false) {
  // Дозволяємо сьогодні І майбутні дні: сервер (send-bus-push) видаляє лише
  // track_date<today і відбирає track_date==today, тож майбутній рядок вистрелить
  // у свій день. Блокуємо тільки минуле (підписка на нього безсенсова).
  if (trackDate < getTodayISO()) return;
  try {
    const sub = await ensurePushSubscription();
    if (!sub) return;

    // 🔴 16.08 — UID БЕРЕМО З ЖИВОЇ СЕСІЇ (розбір — `core/supabase.js` →
    // `freshUserId`). Було `currentUserId() || getAnonId()`: перше — кеш у памʼяті,
    // друге — анонімний id, який НІКОЛИ не дорівнює `auth.uid()`. Обидва давали
    // «new row violates row-level security policy», щойно токен протухав, — а
    // людина бачила лише «Не вдалося увімкнути сповіщення».
    const uid = await freshUserId();
    if (!uid) {
      showToast('Сесія входу застаріла — увійдіть ще раз, щоб отримувати сповіщення', 4500, 'error');
      return { ok: false };
    }

    const subJson = sub.toJSON();
    const payload = {
      // Значення тут МУСИТЬ збігатися з `auth.uid()` запиту — цього вимагає RLS.
      user_uuid:      uid,
      endpoint:       subJson.endpoint,
      p256dh:         subJson.keys.p256dh,
      auth_key:       subJson.keys.auth,
      route_id:       routeId,
      route_name:     routeName || '',
      boarding_stop:  boardingStop  || null,
      alighting_stop: alightingStop || null,
      track_date:     trackDate,
      dep_time:       depTime || null,
    };

    // Зберігаємо з одним повтором: якщо запит обірвався (напр. під час
    // оновлення додатку) — пробуємо ще раз, а не лишаємо рейс без push мовчки.
    let res = await savePushSubscription(payload, { resetNotified: fresh });
    if (!res.ok) {
      await new Promise(r => setTimeout(r, 1500));
      res = await savePushSubscription(payload, { resetNotified: fresh });
    }
    if (!res.ok) {
      console.warn('[push] не вдалося зберегти підписку:', res.error);
      showToast('Не вдалося увімкнути сповіщення — спробуйте ще раз', 4000, 'error');
      return { ok: false };
    }
    // Знову відстежуємо цей рейс → скасовуємо застаріле «незавершене скасування»,
    // інакше flushPendingUnsub згодом зняв би цю свіжу підписку.
    removePendingUnsub(payload.user_uuid, routeId, trackDate);
    return { ok: true };
  } catch (err) {
    console.warn('[push] помилка підписки:', err);
    showToast('Не вдалося увімкнути сповіщення', 4000, 'error');
    return { ok: false };
  }
}

// Видаляє підписку для конкретного маршруту з Supabase.
// НЕ скасовує браузерну підписку — інші маршрути продовжують працювати.
async function unsubscribeFromPushNow(routeId, trackDate) {
  // Симетрично до subscribeToPush: знімаємо підписку і для майбутніх днів,
  // інакше серверний рядок завтрашнього рейсу лишиться «висіти». Минуле сервер
  // прибирає сам (track_date<today), тож для нього нічого не робимо.
  if (trackDate < getTodayISO()) return;
  // 🔴 16.08 — КЛЮЧ СКАСУВАННЯ ТЕПЕР `uid`, А НЕ `endpoint` ЦЬОГО БРАУЗЕРА.
  // Стара версія починалась із `getSubscription()` і при `!sub` виходила МОВЧКИ —
  // тобто якщо браузерна підписка зникла (перевстановлення PWA, чистка даних,
  // ротація), серверний рядок лишався жити, і сповіщення приходили на рейс, який
  // людина скасувала. Плюс скасування з другого пристрою не працювало зовсім
  // (див. розбір у `core/supabase.js` → `deletePushSubscription`).
  const uid = currentUserId();
  if (!uid) return;                     // гість не має власних підписок
  try {
    // Повтор 1× (як у subscribeToPush): захист від разового обриву мережі.
    let res = await deletePushSubscription(uid, routeId, trackDate);
    if (!res.ok) {
      await new Promise(r => setTimeout(r, 1500));
      res = await deletePushSubscription(uid, routeId, trackDate);
    }
    if (res.ok) {
      removePendingUnsub(uid, routeId, trackDate);
    } else {
      // Не вдалося — запам'ятовуємо, доженемо при відкритті (flushPendingUnsub).
      addPendingUnsub(uid, routeId, trackDate);
    }
  } catch (err) {
    console.warn('[push] unsubscribe error:', err);
    addPendingUnsub(uid, routeId, trackDate);
  }
}

// ── Черга незавершених скасувань (persist у localStorage) ─────────────
// ⚠️ 16.08 — записи черги тепер ключуються `uid`, а не `endpoint` (разом зі зміною
// самого скасування). Старі записи з полем `endpoint` відкидаємо ПРИ ЧИТАННІ:
// доганяти ними вже нічого — вони описують фільтр, якого більше немає, а сервер
// прибирає протерміноване сам (`track_date < today`). Без цього рядка вони лежали б
// у localStorage вічно і кожен запуск давав би `no-uid`.
function loadPendingUnsub() {
  try {
    const d = JSON.parse(localStorage.getItem(PENDING_UNSUB_KEY));
    return Array.isArray(d) ? d.filter(p => p && p.uid) : [];
  } catch { return []; }
}
function savePendingUnsub(list) {
  if (list.length) localStorage.setItem(PENDING_UNSUB_KEY, JSON.stringify(list));
  else localStorage.removeItem(PENDING_UNSUB_KEY);
}
function addPendingUnsub(uid, routeId, trackDate) {
  if (!uid) return;
  const list = loadPendingUnsub();
  if (!list.some(p => p.uid === uid && p.routeId === routeId && p.trackDate === trackDate)) {
    list.push({ uid, routeId, trackDate });
    savePendingUnsub(list);
  }
}
function removePendingUnsub(uid, routeId, trackDate) {
  savePendingUnsub(loadPendingUnsub().filter(p =>
    !(p.uid === uid && p.routeId === routeId && p.trackDate === trackDate)));
}

// Доганяє незавершені скасування при відкритті вкладки. Пропускає рейси які
// користувач знову відстежує (routeId+trackDate у trackedRoutes) — щоб не зняти
// свіжу підписку. Протерміновані сервер прибере сам (track_date<today).
async function flushPendingUnsub() {
  const today = getTodayISO();
  const list = loadPendingUnsub();
  if (!list.length) return;
  const remaining = [];
  for (const p of list) {
    if (p.trackDate < today) continue;                 // сервер прибере сам
    const reTracked = trackedRoutes.some(t => t.routeId === p.routeId && t.trackDate === p.trackDate);
    if (reTracked) continue;                            // знову відстежується — не чіпати
    const res = await deletePushSubscription(p.uid, p.routeId, p.trackDate);
    if (!res.ok) remaining.push(p);                     // не вдалося — лишаємо на потім
  }
  savePendingUnsub(remaining);
}

// ── Track route (відстеження рейсу) ──────────────────────────────────
// Ключ per-uid — відстеження прив'язане до акаунта (анонім/чужий акаунт не бачить).
function trackKey() { return TRACK_KEY + ':' + (currentUserId() || ''); }

async function loadTrackedRoute() {
  // 🔴 25.08 — ЧЕКАЄМО ФАКТ «ХТО Я» (беклог, пункт 0). Ключ сховища тут теж
  // персональний (`trackKey()` = ключ + `uid`), тож до відповіді ми і читаємо не той
  // ключ, і одразу нижче вирішуємо «гість → нічого персонального».
  await authReady();
  if (!isLoggedIn()) { trackedRoutes = []; return; }   // гість → нічого персонального
  try {
    const today = getTodayISO();
    const d = JSON.parse(localStorage.getItem(trackKey()));
    if (Array.isArray(d?.routes)) {
      trackedRoutes = d.routes.filter(t => t.trackDate >= today);
    } else {
      trackedRoutes = [];
    }
    if (!trackedRoutes.length) localStorage.removeItem(trackKey());
  } catch { trackedRoutes = []; }
}

function saveTrackedRoute() {
  if (isLoggedIn()) {
    if (!trackedRoutes.length) localStorage.removeItem(trackKey());
    else localStorage.setItem(trackKey(), JSON.stringify({ routes: trackedRoutes }));
  }
  // Сигнал для інших вкладок (Громада) — оновити їхній віджет автобуса в реальному часі
  window.dispatchEvent(new CustomEvent('cstl-bus-track-changed'));
}

// Гідрація з БД при вході: рейси, відстежені на ІНШОМУ пристрої (push_subscriptions
// per-uid), підтягуємо у локальний кеш → з'являються у hero/модалці тут.
async function hydrateTrackedFromDB() {
  if (!isLoggedIn()) return;
  try {
    const rows = await fetchTrackedRoutesFromDB(currentUserId(), getTodayISO());
    let added = false;
    for (const r of rows) {
      const dup = trackedRoutes.some(t =>
        t.routeId === r.routeId && t.trackDate === r.trackDate &&
        (t.boardingStop || null) === (r.boardingStop || null) &&
        (t.alightingStop || null) === (r.alightingStop || null));
      if (!dup) { trackedRoutes.push(r); added = true; }
    }
    if (added) saveTrackedRoute();
  } catch (e) { console.warn('[bus] hydrateTrackedFromDB:', e && e.message); }
}

function removeTrackedEntry(entry) {
  const idx = trackedRoutes.indexOf(entry);
  if (idx !== -1) trackedRoutes.splice(idx, 1);
  saveTrackedRoute();
}

// 🔴 16.08 — ПОРОЖНЄ «КУДИ» ОЗНАЧАЄ КІНЦЕВУ ЗУПИНКУ, А НЕ «НІЧОГО».
//
// Скарга Вови: «вибираю Дерно → Рівне — закладку підсвічує; вибираю просто Дерно,
// а кінцеву не чіпаю — той самий рейс уже НЕ підсвічує. Це ж один і той самий
// маршрут».
//
// 🔑 Корінь: у запис відстеження писалось `toStop || null`, тобто САМЕ ТЕ, що
// людина натиснула, а не те, що це означає. Порожнє «Куди» насправді означає
// «до кінця маршруту» — і сам застосунок це вже знає (`getEffectiveTo()` підставляє
// останню зупинку при розрахунку часу). Виходило, що «Дерно → (порожньо)» і
// «Дерно → Рівне» — два РІЗНІ рядки для порівняння, хоч це один сегмент.
//
// ✅ Лікуємо в одному місці: обидві сторони порівняння зводимо до ФАКТИЧНИХ
// зупинок маршруту. Тоді збіг не залежить від того, чи людина потрудилась
// вибрати кінцеву, — а старі записи з `null` теж починають знаходитись, бо
// нормалізація застосовується і до них.
// ⚠️ Порівнюємо через `normalizeStopName` — у даних трапляються варіанти
//    написання («Хорлупи пов.»), і рівність рядків тут була б крихкою.
function routeById(rid) {
  return (getDayData().routes || []).find(r => r.id === rid) || null;
}

function normSegment(route, from, to) {
  const stops = route && route.stops;
  if (!stops || !stops.length) return { from: from || null, to: to || null };
  const byName = (name) => {
    const m = stops.find(s => normalizeStopName(s.name) === normalizeStopName(name));
    return m ? m.name : name;
  };
  return {
    from: from ? byName(from) : stops[0].name,
    to:   to   ? byName(to)   : stops[stops.length - 1].name,
  };
}

const sameStop = (a, b) => normalizeStopName(a || '') === normalizeStopName(b || '');

function findTrackedEntry(routeId, boardingStop, alightingStop, date) {
  const day = date || busDay;
  const route = routeById(routeId);
  const want = normSegment(route, boardingStop, alightingStop);
  return trackedRoutes.find(t => {
    if (t.routeId !== routeId || t.trackDate !== day) return false;
    const got = normSegment(route, t.boardingStop, t.alightingStop);
    return sameStop(got.from, want.from) && sameStop(got.to, want.to);
  });
}

// Повертає true, якщо відстежується цей рейс на цьому ж сегменті. Порожні поля
// фільтра означають кінці маршруту — див. пояснення вище.
function isRouteSegmentTracked(routeId) {
  return !!findTrackedEntry(routeId, fromStop || null, toStop || null);
}

// Знаходить відстежуваний сегмент для hero-картки (перший запис для цього рейсу сьогодні).
// Якщо route переданий і час висадки вже минув — авто-знімає відстеження.
function getTrackedSegmentForHero(routeId, route = null) {
  const day = isViewingToday() ? getTodayISO() : busDay;
  const entry = trackedRoutes.find(t => t.routeId === routeId && t.trackDate === day) || null;
  if (entry && route && isViewingToday() && entry.alightingStop) {
    const alightMins = getStopMins(route, entry.alightingStop);
    if (alightMins !== null && nowMinutes() >= alightMins) {
      removeTrackedEntry(entry);
      return null;
    }
  }
  return entry;
}

function showBanner(label, route, isSubroute = false, entry = null) {
  const banner = document.getElementById('bus-track-banner');
  if (!banner) return;
  _bannerEntry = entry;          // запис, яким керує дзвіночок на банері
  const lEl = banner.querySelector('.btb-label');
  const rEl = banner.querySelector('.btb-route');
  if (lEl) {
    lEl.textContent = label;
    lEl.classList.toggle('btb-label--subroute', isSubroute);
    lEl.style.letterSpacing = '';
    if (isSubroute && label) {
      lEl.style.letterSpacing = '0px';
      void lEl.offsetWidth; // примусовий перерахунок CSS перед вимірюванням
      const avail = lEl.clientWidth;
      const textW = lEl.scrollWidth;
      const chars = label.length - 1;
      if (chars > 0 && avail > textW) {
        lEl.style.letterSpacing = ((avail - textW) / chars).toFixed(2) + 'px';
      }
    }
  }
  if (rEl) {
    rEl.textContent = route;
    rEl.style.fontSize = '14px';
    let fs = 14;
    while (rEl.scrollWidth > rEl.clientWidth && fs > 9.5) {
      fs -= 0.25;
      rEl.style.fontSize = fs + 'px';
    }
  }
  updateBannerBell();            // дзвіночок + верхній напис під стан notify
  if (_bannerHideTimer) { clearTimeout(_bannerHideTimer); _bannerHideTimer = null; }
  banner.style.transform = '';
  banner.classList.add('visible');
  _bannerHideTimer = setTimeout(() => { hideBanner(); _bannerHideTimer = null; }, 4000);
}

// Малює дзвіночок банера + верхній напис відповідно до стану _bannerEntry.notify.
// 3 стани як у «Збережених»: on (працює) / warn (notify=true, push недоступний) / off.
function updateBannerBell() {
  const banner = document.getElementById('bus-track-banner');
  if (!banner) return;
  const bell = banner.querySelector('.btb-bell');
  const hint = banner.querySelector('.btb-hint');
  if (!bell || !hint || !_bannerEntry) return;
  const notify  = _bannerEntry.notify !== false;
  const blocked = notify && !!pushBlockedMsg();
  bell.classList.remove('sr-bell--on', 'sr-bell--off', 'sr-bell--warn');
  if (!notify) {
    bell.classList.add('sr-bell--off'); bell.innerHTML = SR_BELL_OFF_SVG;
    bell.setAttribute('aria-label', 'Нагадування вимкнені — натисніть щоб увімкнути');
  } else if (blocked) {
    bell.classList.add('sr-bell--warn'); bell.innerHTML = SR_BELL_ON_SVG;
    bell.setAttribute('aria-label', 'Сповіщення недоступні — натисніть');
  } else {
    bell.classList.add('sr-bell--on'); bell.innerHTML = SR_BELL_ON_SVG;
    bell.setAttribute('aria-label', 'Нагадування увімкнені — натисніть щоб вимкнути');
  }
  hint.textContent = notify ? 'СПОВІЩЕННЯ ПРО РЕЙС АКТИВОВАНО' : 'СПОВІЩЕННЯ ПРО РЕЙС ВИМКНЕНО';
}

function hideBanner() {
  const banner = document.getElementById('bus-track-banner');
  if (banner) { banner.style.transform = ''; banner.classList.remove('visible'); }
  if (_bannerHideTimer) { clearTimeout(_bannerHideTimer); _bannerHideTimer = null; }
  _bannerEntry = null;
}

function fmtMins(m) {
  if (m < 60) return `${m} хв`;
  const h = Math.floor(m / 60), min = m % 60;
  return min ? `${h} год ${min} хв` : `${h} год`;
}

function fmtBannerDate(iso) {
  const months = ['СІЧ','ЛЮТ','БЕР','КВІ','ТРА','ЧЕР','ЛИП','СЕР','ВЕР','ЖОВ','ЛИС','ГРУ'];
  const [, m, d] = iso.split('-');
  return `${+d} ${months[+m - 1]}`;
}

function buildBannerTexts(route, tracked) {
  const [a, b] = parseRouteEndpoints(route.name);
  const segFrom = tracked.boardingStop  || a;
  const segTo   = tracked.alightingStop || b;
  const hasSeg  = segFrom.toUpperCase() !== a.toUpperCase() || segTo.toUpperCase() !== b.toUpperCase();

  const startTime = getStopHHMM(route, route.stops[0].name);
  const endTime   = getStopHHMM(route, route.stops[route.stops.length - 1].name);
  const timeStr   = (startTime && endTime) ? `${startTime} → ${endTime}` : '';

  const segFromTime = getStopHHMM(route, segFrom);
  const segToTime   = getStopHHMM(route, segTo);
  const segTimeStr  = (segFromTime && segToTime) ? `${segFromTime} → ${segToTime}` : timeStr;

  const heading    = hasSeg
    ? `${segFrom} - ${segTo}`
    : `${a} → ${b}`;

  const dateStr    = tracked.trackDate ? fmtBannerDate(tracked.trackDate) : '';
  const timeLabel  = hasSeg ? segTimeStr : timeStr;
  const subDefault = dateStr && timeLabel ? `${dateStr} | ${timeLabel}` : (timeLabel || dateStr);

  return { heading, subDefault };
}

function checkTrackNotifications(forceInitial = false) {
  const today = getTodayISO();
  // Прибираємо застарілі рейси (вчора і раніше)
  const before = trackedRoutes.length;
  trackedRoutes = trackedRoutes.filter(t => t.trackDate >= today);
  if (before !== trackedRoutes.length) saveTrackedRoute();

  if (!trackedRoutes.length) { hideBanner(); return; }

  // При forceInitial показуємо банер для останнього доданого рейсу
  const forceEntry = forceInitial ? trackedRoutes[trackedRoutes.length - 1] : null;

  for (const tracked of [...trackedRoutes]) {
    checkSingleTracked(tracked, tracked === forceEntry);
  }
}

function checkSingleTracked(tracked, forceInitial) {
  const today = getTodayISO();

  // Нагадування вимкнені для цього рейсу (дзвіночок off) — жодних банерів/сповіщень,
  // але рейс лишається збереженим і піднімається у hero.
  if (tracked.notify === false) return;

  // Майбутній день — банер один раз при додаванні
  if (tracked.trackDate > today) {
    if (!tracked.notifiedFuture) {
      tracked.notifiedFuture = true;
      saveTrackedRoute();
      const dayRoutes = (busData?.days?.[tracked.trackDate] || {}).routes || [];
      const route = dayRoutes.find(r => r.id === tracked.routeId);
      if (!route) return;
      const { heading, subDefault } = buildBannerTexts(route, tracked);
      showBanner(subDefault, heading, true, tracked);
    }
    return;
  }

  if (tracked.trackDate !== today) { removeTrackedEntry(tracked); return; }

  const dayRoutes = (busData?.days ? (busData.days[tracked.trackDate] || {}) : busData || {}).routes || [];
  const route = dayRoutes.find(r => r.id === tracked.routeId);
  if (!route) return;

  const { heading, subDefault } = buildBannerTexts(route, tracked);

  if (route.status === 'cancelled') {
    if (!tracked.notifiedCanc) {
      tracked.notifiedCanc = true;
      saveTrackedRoute();
      showBanner('Рейс скасовано', heading, false, tracked);
    }
    return;
  }

  const state   = getRouteState(route);
  const timings = getRouteTimings(route);

  if (state === 'past') {
    unsubscribeFromPush(tracked.routeId, tracked.trackDate);  // не лишати висячу серверну підписку
    removeTrackedEntry(tracked);
    return;
  }

  // Авто-скидання: якщо час висадки з пункту Б вже минув — сегмент завершено
  if (tracked.alightingStop) {
    const alightMins = getStopMins(route, tracked.alightingStop);
    if (alightMins !== null && nowMinutes() >= alightMins) {
      unsubscribeFromPush(tracked.routeId, tracked.trackDate);  // не лишати висячу серверну підписку
      removeTrackedEntry(tracked);
      return;
    }
  }

  let forceShow = forceInitial;

  if (state === 'enroute') {
    if (!tracked.notifiedDep) { tracked.notifiedDep = true; forceShow = true; saveTrackedRoute(); }
    if (tracked.boardingStop) {
      const boardMins = getStopMins(route, tracked.boardingStop);
      if (boardMins !== null) {
        const minsToBoard = boardMins - nowMinutes();
        if (minsToBoard > 0) {
          if (!tracked.notifiedBoard && minsToBoard <= 15) {
            tracked.notifiedBoard = true; forceShow = true; saveTrackedRoute();
          }
          if (forceShow) showBanner(
            minsToBoard <= 15
              ? `До ${tracked.boardingStop} за ${fmtMins(minsToBoard)}`
              : 'В дорозі',
            heading, false, tracked);
          return;
        }
      }
    }
    if (forceShow) showBanner('Вже в дорозі', heading, false, tracked);
    return;
  }

  if (state === 'waiting' && timings.minsToDeparture !== null) {
    const m = timings.minsToDeparture;
    if (!tracked.notifiedWarning && m <= 15) {
      tracked.notifiedWarning = true; forceShow = true; saveTrackedRoute();
    }
    if (forceShow) showBanner(
      m <= 15 ? `Відправляється через ${fmtMins(m)}` : `Через ${fmtMins(m)}`,
      heading, false, tracked);
    return;
  }

  // Стан очікування без таймеру — показуємо підзаголовок (тільки при першому відстеженні)
  if (forceShow) showBanner(subDefault, heading, true, tracked);
}

function isDayActive(days) {
  const d = new Date().getDay();
  if (days === 'щодня') return true;
  if (days === 'пн-сб') return d >= 1 && d <= 6;
  if (days === 'пн-пт') return d >= 1 && d <= 5;
  return true;
}

// ── Route calculations (розрахунок ціни) ──────────────────────────────
// Час зупинок винесено у src/core/bus-schedule.js (getStopMins/getStopHHMM/getRouteState)
function getSegmentPrice(route, fromName, toName) {
  const f = route.stops.find(s => s.name === fromName);
  const t = route.stops.find(s => s.name === toName);
  if (!f || !t) return null;
  const diff = Math.abs((t.price_from_start || 0) - (f.price_from_start || 0));
  return diff > 0 ? diff.toFixed(2) : null;  // null → UI покаже «—» (тарифу немає)
}

function getEffectiveFrom(route) {
  if (fromStop) {
    const match = route.stops.find(s => normalizeStopName(s.name) === normalizeStopName(fromStop));
    if (match) return match.name; // повертаємо raw-назву з даних (може бути "Хорлупи пов.")
  }
  return route.stops[0].name;
}

function getEffectiveTo(route) {
  if (toStop) {
    const match = route.stops.find(s => normalizeStopName(s.name) === normalizeStopName(toStop));
    if (match) return match.name;
  }
  return route.stops[route.stops.length - 1].name;
}

// ── Filtering (фільтрація рейсів) ─────────────────────────────────────

// Зупинки у реальному порядку руху автобуса (деякі маршрути у schedule.json
// мають зупинки у зворотньому порядку відносно фактичного руху).
// Використовуємо назву маршруту як джерело правди для визначення напрямку.
function getOrderedStops(route) {
  const stops = route.stops;
  if (stops.length < 2) return stops;
  const [nameFrom] = parseRouteEndpoints(route.name);
  const first = stops[0].name.toLowerCase();
  const nameLow = nameFrom.toLowerCase();
  const firstMatchesOrigin = nameLow.startsWith(first) || first.startsWith(nameLow);
  return firstMatchesOrigin ? stops : [...stops].reverse();
}

// Знайти зупинку на маршруті за назвою, стійко до «пов.» у кінці.
// 🔑 Винесено з `matchesSearch` 17.08: тим самим правилом тепер користується
// капсула «ЗАРАЗ» на Громаді (`home-caps.js`). Правило про напрямок і назви
// зупинок мусить жити в ОДНОМУ місці — інакше головна і Розклад із часом почнуть
// вважати різні рейси придатними, і ніхто не помітить, який із двох бреше.
export function findStopOnRoute(route, name) {
  if (!name || !route || !route.stops) return null;
  return route.stops.find(s => normalizeStopName(s.name) === normalizeStopName(name)) || null;
}

// Чи придатний рейс для пари «звідки → куди». Порожні значення = без обмеження.
export function routeCoversStops(route, from, to) {
  if (!from && !to) return true;
  const fStop = from ? findStopOnRoute(route, from) : null;
  const tStop = to   ? findStopOnRoute(route, to)   : null;
  if (from && !fStop) return false;
  if (to   && !tStop) return false;
  // Напрямок: from повинен бути географічно ДО to (за км)
  if (from && to && fStop.km > tStop.km) return false;
  return true;
}

// Збережена пара зупинок людини (`bus_prefs_v2`). Читає капсула «ЗАРАЗ».
export function getBusPrefs() {
  // ⚠️ Капсула малюється РАНІШЕ за `initBuses()` (Громада стартує перша), тож
  // на порожньому стані добираємо з памʼяті пристрою самі. `loadPrefs` ідемпотентна.
  if (!fromStop && !toStop) loadPrefs();
  return { from: fromStop, to: toStop };
}

function matchesSearch(route) {
  return routeCoversStops(route, fromStop, toStop);
}

// «Past» = рейс завершився (прибув на кінцеву). Рейс у дорозі тепер НЕ past.
// Виняток: скасований рейс переходить у «минулі» з моменту часу відправлення.
// Виняток 2: якщо є фільтр «Звідки» і автобус вже проїхав зупинку посадки —
//   для цього користувача рейс є минулим (сісти вже неможливо).
function isPastRoute(route) {
  if (busDay < getTodayISO()) return true;
  if (!isViewingToday()) return false;
  const state = getRouteState(route);
  if (state === 'past') return true;
  if (route.status === 'cancelled' && state !== 'waiting') return true;
  if (state === 'enroute' && fromStop) {
    const boardMins = getStopMins(route, getEffectiveFrom(route));
    if (boardMins !== null && nowMinutes() > boardMins) return true;
  }
  return false;
}

function getFilteredRoutes() {
  if (!busData) return [];
  return (getDayData().routes || [])
    .filter(matchesSearch)
    .sort((a, b) => {
      const aM = getStopMins(a, getEffectiveFrom(a)) || 0;
      const bM = getStopMins(b, getEffectiveFrom(b)) || 0;
      return aM - bM;
    });
}

// Пріоритезація: рейс у дорозі важливіший за майбутній (для людини це означає
// "мій автобус УЖЕ їде у бік села, треба ловити"). Якщо їде кілька — найближчий
// до кінцевої точки маршруту (тобто скоро прибуде). Якщо нема enroute — найближчий waiting.
function findNextRoute() {
  const all = getFilteredRoutes();
  if (!isViewingToday()) return all.find(r => r.status !== 'cancelled') || null;
  const enroute = all.filter(r => {
    if (getRouteState(r) !== 'enroute') return false;
    if (fromStop) {
      const boardMins = getStopMins(r, getEffectiveFrom(r));
      if (boardMins !== null && nowMinutes() > boardMins) return false;
    }
    return true;
  });
  if (enroute.length) {
    return enroute.sort((a, b) => {
      const aT = getRouteTimings(a).minsToArrival ?? Infinity;
      const bT = getRouteTimings(b).minsToArrival ?? Infinity;
      return aT - bT;
    })[0];
  }
  return all.find(r => getRouteState(r) === 'waiting') || null;
}

/// Усі актуальні рейси для каруселі: enroute + waiting в межах 90 хв,
// відсортовані за часом відправлення — той самий порядок що й список знизу.
function findActiveRoutes() {
  const all = getFilteredRoutes(); // вже відсортовані за часом відправлення
  // Для майбутніх/минулих днів — відстежувані рейси або вибраний або перший
  if (!isViewingToday()) {
    const trackedForDay = trackedRoutes.filter(t => t.trackDate === busDay);
    if (trackedForDay.length) {
      const trackedIds = new Set(trackedForDay.map(t => t.routeId));
      const tracked = all.filter(r => trackedIds.has(r.id) && r.status !== 'cancelled');
      if (tracked.length) return tracked;
    }
    if (selectedRouteId) {
      const sel = all.find(r => r.id === selectedRouteId && r.status !== 'cancelled');
      if (sel) return [sel];
    }
    const first = all.find(r => r.status !== 'cancelled') || all[0] || null;
    return first ? [first] : [];
  }
  // Сьогодні: enroute + waiting в межах 90 хв
  const result = all.filter(r => {
    if (r.status === 'cancelled') return false;
    const state = getRouteState(r);
    if (state === 'enroute') {
      if (fromStop) {
        const boardMins = getStopMins(r, getEffectiveFrom(r));
        if (boardMins !== null && nowMinutes() > boardMins) return false;
      }
      return true;
    }
    if (state === 'waiting') {
      const t = getRouteTimings(r);
      return t.minsToDeparture !== null && t.minsToDeparture <= 90;
    }
    return false;
  });
  const activeList = result.length ? result : (findNextRoute() ? [findNextRoute()] : []);
  // Відстежувані рейси — піднімаємо на початок (кожен унікальний routeId)
  const trackedTodayIds = [...new Set(
    trackedRoutes.filter(t => t.trackDate === getTodayISO()).map(t => t.routeId)
  )];
  [...trackedTodayIds].reverse().forEach(rid => {
    const ti = activeList.findIndex(r => r.id === rid);
    if (ti > 0) {
      activeList.unshift(activeList.splice(ti, 1)[0]);
    } else if (ti === -1) {
      const tr = all.find(r => r.id === rid && r.status !== 'cancelled');
      if (tr) activeList.unshift(tr);
    }
  });
  return activeList;
}

// Зводить назву зупинки до нашої канонічної назви села.
// 🔑 21.08 — стало `export`: те саме звіряння назв знадобилось капсулі на
// Громаді («Олика → Олика»). Другу копію правила заводити не можна.
// 🔴 22.08 — саме правило переїхало в `core/settlements.js`. Тут воно було про
// суфікс «пов.», але живий розклад показав, що розходяться й самі назви сіл
// («Хромяків», «Мительно»), а список правильних назв живе там. Тримати мірку
// окремо від того, з чим вона звіряється, — і є спосіб тихо розійтись.
export function normalizeStopName(name) {
  return canonicalPlace(name);
}

function getAllStops() {
  if (!busData) return [];
  const seen = new Set();
  // Тільки зупинки обраного дня — пошук завжди в рамках поточної дати.
  // Нормалізуємо назви щоб "Хорлупи пов." і "Хорлупи" не дублювались у дропдауні.
  (getDayData().routes || []).forEach(r => r.stops.forEach(s => seen.add(normalizeStopName(s.name))));
  return [...seen].sort((a, b) => a.localeCompare(b, 'uk'));
}

// ── Dropdown (кастомний список вибору зупинки) ────────────────────────

// Відкриває дропдаун для поля 'from' або 'to'
// 🔴 ВИСОТА СПИСКУ ЗУПИНОК = СКІЛЬКИ МІСЦЯ Є НАСПРАВДІ (10.08, за знімками Вови).
//
// Було: `max-height: 56vh` у CSS — стала частка ВСЬОГО екрана, тоді як список
// починається аж під панеллю пошуку (≈470px від верху). 470 + 56vh(473) = 943
// при екрані 844 — тобто низ списку виїжджав за екран НАВІТЬ без клавіатури.
// А з клавіатурою (iPhone забирає ≈336px) ховалась ще третина: на знімку Вови
// список обрізаний на «Жорнище», а «Звірів» видно лише крізь щілину над
// клавіатурою.
//
// 🔑 Чому не лікується самим CSS: `vh` на iOS НЕ враховує клавіатуру, і `dvh`
// теж — вони реагують на панель браузера, а не на клавіатуру. Єдине джерело
// правди про видиму зону — `visualViewport`. Тому висоту рахуємо в JS і
// перераховуємо на кожну появу/зникнення клавіатури.
function syncDropdownHeight() {
  const dd = document.getElementById('bs-dropdown');
  if (!dd || dd.hidden) return;
  const vv = window.visualViewport;
  // Низ ВИДИМОЇ зони: без клавіатури = висота вікна, з клавіатурою — менше.
  const низВікна = vv ? vv.offsetTop + vv.height : window.innerHeight;

  // 🔴 ДРУГА ПОПРАВКА (10.08, знімок Вови): низ вікна — ще не низ ВІЛЬНОГО місця.
  // Знизу стоїть таб-бар, а по центру він має випуклий острівець із кнопкою
  // «Громада», який піднімається ще вище за смужку. Перша редакція рахувала до
  // краю екрана — і останні зупинки («Хорлупи», «Котів») ішли ПІД таб-бар.
  // Вова: «зроби так, щоб нижній край розташовувався над тим випуклим
  // острівцем». Тому межу беремо по ВЕРХУ таб-бару, а не по краю екрана.
  // ⚠️ `min` із низом вікна обовʼязковий: коли клавіатура відкрита, вона вища за
  // таб-бар (і сам бар уже під нею) — тоді головна межа саме клавіатура.
  // 🔴 ТРЕТЯ ПОПРАВКА (10.08, знімок Вови): межа — верх КРУГА, а не смужки бару.
  // Друга редакція брала `.tab-bar`, і список усе одно заходив під випуклий
  // острівець: круг «Громади» — `position: absolute; bottom: 28px; height: 52px`
  // усередині бару 56px, тобто його верх на ~24px ВИЩЕ за верх смужки. Вова
  // саме про нього: «нижній край має розташовуватись над тим випуклим
  // острівцем, там де іконка логотипу».
  const круг = document.querySelector('.tab-home-circle');
  const бар  = document.querySelector('.tab-bar');
  const верхНизу = круг ? круг.getBoundingClientRect().top
                        : (бар ? бар.getBoundingClientRect().top : низВікна);
  const межа = Math.min(низВікна, верхНизу);

  const верхСписку = dd.getBoundingClientRect().top;
  const ЗАПАС = 12;   // щоб список не впирався в межу впритул
  // Підлога 180px: якщо місця зовсім мало, краще хай список трохи заходить під
  // клавіатуру, ніж перетвориться на смужку в один рядок.
  dd.style.maxHeight = Math.max(180, межа - верхСписку - ЗАПАС) + 'px';
}

// 🔴 ПРИБИВАЄМО СТОРІНКУ, ПОКИ СПИСОК ВІДКРИТИЙ (10.08, третій знімок Вови).
//
// Скарга після другого заходу: «при натиску на поле "пошук зупинки" сторінка
// включаючи шапку все одно підскакує за екран». Тобто `overflow: hidden` на
// `.app-main` НЕ допоміг — і це логічно, хоч я на це й розраховував:
// `overflow: hidden` спиняє прокрутку ПАЛЬЦЕМ, але не програмну. А iOS саме
// програмно везе сторінку, «щоб показати сфокусоване поле» — робить це навіть
// коли поле й так на видноті, бо воно лежить у `position: fixed` контейнері
// (давня особливість Safari: фіксовані шари він у цьому розрахунку не розуміє).
//
// Тому мало ЗАБОРОНИТИ прокрутку — треба ПОВЕРТАТИ її назад. Запамʼятовуємо
// положення в момент відкриття і відновлюємо на кожну спробу зсуву.
// ⚠️ Три джерела зсуву, і всі три треба слухати:
//   `window.scroll`         — прокрутка документа;
//   `.app-main` `scroll`    — прокрутка контейнера вкладки;
//   `visualViewport.scroll` — зсув САМОЇ видимої зони (iOS робить і так теж,
//                             причому `window.scrollY` при цьому лишається 0).
let _замокСторінки = null;

function пришпилитиСторінку() {
  if (!_замокСторінки) return;
  const { main, top } = _замокСторінки;
  if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
  if (main && main.scrollTop !== top) main.scrollTop = top;
}

function увімкнутиЗамок() {
  const main = document.querySelector('.app-main');
  _замокСторінки = { main, top: main ? main.scrollTop : 0 };
  main?.classList.add('bs-scroll-lock');
  window.addEventListener('scroll', пришпилитиСторінку, { passive: true });
  main?.addEventListener('scroll', пришпилитиСторінку, { passive: true });
  window.visualViewport?.addEventListener('scroll', пришпилитиСторінку);
}

function вимкнутиЗамок() {
  const main = _замокСторінки?.main || document.querySelector('.app-main');
  window.removeEventListener('scroll', пришпилитиСторінку);
  main?.removeEventListener('scroll', пришпилитиСторінку);
  window.visualViewport?.removeEventListener('scroll', пришпилитиСторінку);
  main?.classList.remove('bs-scroll-lock');
  _замокСторінки = null;
}

function openDropdown(field) {
  activeField = field;
  const panel = document.getElementById('bus-search-panel');
  const dd    = document.getElementById('bs-dropdown');
  if (!dd || !panel) return;

  // Позиціонуємо фіксовано під панеллю пошуку (fixed — прив'язка до екрана)
  const rect  = panel.getBoundingClientRect();
  dd.style.top = rect.bottom + 'px';

  renderDropdownItems('');
  dd.hidden = false;
  syncDropdownHeight();

  // Клавіатура міняє видиму зону вже ПІСЛЯ фокуса — тому слухаємо, а не міряємо
  // один раз. `scroll` теж потрібен: iOS зсуває visualViewport при появі
  // клавіатури, і без цього список лишився б порахованим по старому низу.
  window.visualViewport?.addEventListener('resize', syncDropdownHeight);
  window.visualViewport?.addEventListener('scroll', syncDropdownHeight);

  // 🔴 ЗАМОК ПРОКРУТКИ СТОРІНКИ, поки список відкритий (10.08, знімок Вови).
  // Скарга: «коли натискаю на поле вводу, воно дьоргається» — шапка їде вгору й
  // обрізається. Причина: iOS на фокус у полі прокручує НАЙБЛИЖЧИЙ прокручуваний
  // предок, «щоб показати поле». Сам список `position: fixed`, тож прокручується
  // сторінка під ним. Забираємо в iOS предмет прокрутки — і смикати нічого.
  // ⚠️ Це заразом правильна поведінка модалки: фон під відкритим списком і не
  // мав би гортатись. Знімається у `closeDropdown`, стан не губиться —
  // `overflow: hidden` не скидає `scrollTop`.
  увімкнутиЗамок();

  // 🔴 ФОКУС — СИНХРОННО, І ЦЕ НЕ ПРИДИРКА ДО СТИЛЮ.
  // Тут стояв `setTimeout(…, 80)`. Разом із забороною фокуса на полі-кнопці
  // (`pointerdown` → `preventDefault`) це дало РЕГРЕСІЮ, яку Вова описав так:
  // «вилазить згорнута модалка типу як ніби є клавіатура, хоча клавіатури
  // немає». Механіка: iOS відкриває клавіатуру на програмний `.focus()` лише
  // всередині вікна користувацького жесту. Раніше жестом був сам тап у поле-
  // кнопку; коли я цей фокус прибрав, єдиним жестом лишився `click` — а
  // `setTimeout` виносить виклик ЗА його межі, і система клавіатуру не дає.
  // Синхронний виклик лишається всередині обробника `click`, тобто в жесті.
  // 🛑 Не повертати таймер «щоб дати списку домалюватись»: список уже в DOM
  // рядком вище (`renderDropdownItems` + `hidden = false`).
  document.getElementById('bs-dd-filter')?.focus();
}

// Промальовує вміст дропдауну (фільтрований список зупинок)
// Будує HTML лише списку зупинок (без поля вводу і заголовку)
function buildDropdownListHtml(query) {
  const all      = getAllStops();
  const q        = query.trim().toLowerCase();
  const filtered = q ? all.filter(s => s.toLowerCase().includes(q)) : all;
  const current  = activeField === 'from' ? fromStop : toStop;

  const clearHtml = current
    ? `<button class="bs-dd-clear" id="bs-dd-clear">${ICONS.close} Очистити вибір (${escapeHtml(current)})</button>`
    : '';

  const itemsHtml = filtered.length
    ? filtered.map(s =>
        `<button class="bs-dd-item${s === current ? ' sel' : ''}" data-stop="${escapeHtml(s)}">
           ${escapeHtml(s)}
         </button>`
      ).join('')
    : `<div class="bs-dd-empty">Зупинку не знайдено</div>`;

  return clearHtml + itemsHtml;
}

// Навішує обробники на елементи списку (кнопки зупинок + "Очистити")
function attachDropdownListListeners() {
  const dd = document.getElementById('bs-dropdown');
  if (!dd) return;

  document.getElementById('bs-dd-clear')?.addEventListener('click', () => {
    selectStop('', activeField);
  });

  dd.querySelectorAll('.bs-dd-item').forEach(btn => {
    btn.addEventListener('mousedown', e => e.preventDefault()); // не знімати фокус
    btn.addEventListener('click', () => selectStop(btn.dataset.stop, activeField));
  });
}

// Оновлює ТІЛЬКИ список при наборі — поле вводу лишається в DOM,
// тому фокус і клавіатура (на iOS) не зникають.
function updateDropdownList(query) {
  const list = document.querySelector('#bs-dropdown .bs-dd-list');
  if (!list) return;
  list.innerHTML = buildDropdownListHtml(query);
  attachDropdownListListeners();
}

function renderDropdownItems(query) {
  const dd = document.getElementById('bs-dropdown');
  if (!dd) return;

  const title = activeField === 'from' ? 'Звідки їдете?' : 'Куди їдете?';

  dd.innerHTML = `
    <div class="bs-dd-head">
      <span class="bs-dd-title">${escapeHtml(title)}</span>
      <button class="bs-dd-x" id="bs-dd-x">${ICONS.close}</button>
    </div>
    <div class="bs-dd-search">
      <input class="bs-dd-filter" id="bs-dd-filter"
             placeholder="Пошук зупинки…" value="${escapeHtml(query)}"
             autocomplete="off" autocorrect="off" spellcheck="false">
    </div>
    <div class="bs-dd-list">
      ${buildDropdownListHtml(query)}
    </div>
  `;

  // Фільтр при наборі — оновлюємо лише список, поле вводу не пересоздаємо
  document.getElementById('bs-dd-filter')?.addEventListener('input', e => {
    updateDropdownList(e.target.value);
  });

  // Закрити ✕
  document.getElementById('bs-dd-x')?.addEventListener('click', closeDropdown);

  // Обробники елементів списку
  attachDropdownListListeners();
}

function closeDropdown() {
  activeField = null;
  const dd = document.getElementById('bs-dropdown');
  if (dd) { dd.hidden = true; dd.style.maxHeight = ''; }
  // Знімаємо слухачів — інакше вони лишались би висіти на кожне відкриття
  // списку і рахували б висоту схованого вузла до кінця життя вкладки.
  window.visualViewport?.removeEventListener('resize', syncDropdownHeight);
  window.visualViewport?.removeEventListener('scroll', syncDropdownHeight);
  // Повертаємо сторінці прокрутку. 🔴 Якщо цього не зробити, вкладка лишиться
  // замороженою назавжди — найгірший з можливих наслідків цієї фічі.
  вимкнутиЗамок();
}

// Вибирає зупинку і закриває дропдаун
function selectStop(stop, field) {
  if (field === 'from') {
    fromStop = stop;
    const inp = document.getElementById('bs-from-input');
    if (inp) inp.value = stop;
  } else {
    toStop = stop;
    const inp = document.getElementById('bs-to-input');
    if (inp) inp.value = stop;
  }
  closeDropdown();
  showAll = false;
  savePrefs();
  renderSearchPanel();
  renderSmartRow();
  renderRouteList();
}

// ── Hero-картка «Наступний автобус» (v4 редизайн 05.06) ────────────────────
// Дизайн: бордовий фон (#722F37 бренд), велика назва маршруту, капсула часу,
// "НАСТУПНА ЗУПИНКА", маршрутна шкала з підписами, ілюстрація автобуса справа.
// 3 стани: waiting / enroute / past. Логіка — bus-schedule.js.

// Витягує [cityA, cityB] з назви маршруту VOPAS:
export function parseRouteEndpoints(name) {
  const clean  = name.replace(/-\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const noVia  = clean.split(' ч/з ')[0].trim();
  const parts  = noVia.split(' ');
  return [parts[0], parts[parts.length - 1]];
}

export function renderRouteMapV4(route, timings) {
  const stops   = route.stops;
  const totalKm = stops[stops.length - 1].km || 1;
  const pct     = (timings.progress * 100).toFixed(1);

  // Підписи A і B — з назви маршруту (відповідають назві рейсу у списку)
  const [labelA, labelB] = parseRouteEndpoints(route.name || '');

  // Рухома крапка прогресу — окремий елемент на точній позиції progress
  const movingDot = timings.state === 'enroute'
    ? `<span class="bhv4-dot bhv4-dot--current" style="left:${pct}%"></span>`
    : '';

  // 🔴 18.08 — КРАПКИ ДІЛЯТЬСЯ НА ДВІ КУПИ, І ЦЕ НЕ КОСМЕТИКА РОЗМІТКИ.
  // Скарга Вови: «кружечок накладений на шкалу, він прозорий трохи і видно що
  // він накладений». Заміряно: прозора крапка поверх прозорої смуги давала
  // всередині себе світлішу перемичку +29 пунктів яскравості.
  // Лікує це `opacity` на ГРУПІ `.bhv4-rail` (докладно — у style/buses.css), а
  // група працює лише тоді, коли її діти НЕПРОЗОРІ. Тому всередину групи йдуть
  // тільки МАЙБУТНІ крапки (вони білі), а пройдені лишаються назовні: вони
  // зелені й непрозорі, накладання їм не шкодить, а в групі вони б поблідли.
  const майбутні = [];
  const пройдені = [];
  stops.forEach(s => {
    const dotPct   = totalKm ? (s.km / totalKm) * 100 : 0;
    const isPassed = totalKm ? (s.km / totalKm) <= timings.progress + 0.01 : false;
    const крапка = `<span class="bhv4-dot${isPassed ? ' bhv4-dot--passed' : ''}"
                  style="left:${dotPct.toFixed(1)}%"></span>`;
    (isPassed ? пройдені : майбутні).push(крапка);
  });
  const railHtml = `<span class="bhv4-rail"><span class="bhv4-rail-line"></span>${майбутні.join('')}</span>`;
  const dotsHtml = пройдені.join('');

  const labelsHtml =
    `<span class="bhv4-label bhv4-label--a">${escapeHtml(labelA.toUpperCase())}</span>` +
    `<span class="bhv4-label bhv4-label--b">${escapeHtml(labelB.toUpperCase())}</span>`;

  return `
    <div class="bhv4-map" aria-hidden="true">
      <div class="bhv4-labels bhv4-dyn">${labelsHtml}</div>
      <div class="bhv4-track">
        ${railHtml}
        <div class="bhv4-fill" style="width:${pct}%"></div>
        ${dotsHtml}
        ${movingDot}
      </div>
    </div>`;
}

export function buildHeroCard(route, timings, index, total, seg = null) {
  const [routeA, routeB] = parseRouteEndpoints(route.name || '');
  const segFrom = seg?.boardingStop  || null;
  const segTo   = seg?.alightingStop || null;
  const hasSeg  = !!(segFrom && segTo &&
    (segFrom.toUpperCase() !== routeA.toUpperCase() || segTo.toUpperCase() !== routeB.toUpperCase()));

  const effFrom   = hasSeg ? segFrom : getEffectiveFrom(route);
  const effTo     = hasSeg ? segTo   : getEffectiveTo(route);
  const fromTime  = getStopHHMM(route, effFrom);
  const toTime    = getStopHHMM(route, effTo);
  const isEnroute = timings.state === 'enroute';
  const isUrgent  = timings.state === 'waiting' && timings.minsToDeparture !== null && timings.minsToDeparture <= 10;

  const fromMin = hasSeg ? getStopMins(route, segFrom) : timings.fromMin;
  const toMin   = hasSeg ? getStopMins(route, segTo)   : timings.toMin;
  const durMins = (fromMin !== null && toMin !== null) ? toMin - fromMin : null;
  const durStr  = durMins !== null
    ? (durMins >= 60
        ? `${Math.floor(durMins / 60)} год${durMins % 60 ? ' ' + durMins % 60 + ' хв' : ''}`
        : `${durMins} хв`)
    : '';

  const statusDotClass = isEnroute ? 'enroute' : isUrgent ? 'urgent' : 'waiting';
  const statusDot  = `<span class="bhv4-state-dot bhv4-state-dot--${statusDotClass}"></span>`;
  const statusText = isEnroute ? 'в дорозі' : isUrgent ? 'відправляється' : 'очікується';

  const lastKnownStop = route.stops[route.stops.length - 1].name;
  // Якщо nextStop = остання зупинка в даних (кінець відомого відрізку),
  // показуємо реальну кінцеву з назви маршруту (наприклад Жорнище замість Луцьк)
  const displayNext = timings.nextStop === lastKnownStop ? routeB : (timings.nextStop || routeB);

  let nextStopContent = '';
  if (isEnroute) {
    if (hasSeg) {
      const boardMins = getStopMins(route, segFrom);
      if (boardMins !== null && boardMins - nowMinutes() > 0) {
        nextStopContent = `До ${segFrom} за ${fmtMins(boardMins - nowMinutes())}`;
      } else {
        nextStopContent = `Наступна зупинка — ${displayNext}`;
      }
    } else {
      nextStopContent = `Наступна зупинка — ${displayNext}`;
    }
  } else if (timings.state === 'waiting' && timings.minsToDeparture !== null) {
    nextStopContent = formatCountdownUpper(timings.minsToDeparture);
  }

  const dotsHtml = total > 1
    ? Array.from({ length: total }, (_, i) =>
        `<span class="bhv4-dot-nav${i === index ? ' bhv4-dot-nav--active' : ''}" data-idx="${i}"></span>`
      ).join('')
    : '';

  const heroTrackBtnHtml = seg
    ? `<button class="bhv4-hero-track-btn" data-untrack-id="${escapeHtml(route.id)}" aria-label="Скасувати відстеження"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg></button>`
    : '';

  // Повний маршрут — eyebrow (надзаголовок) НАД назвою сегмента. Тільки при
  // сегментному відстеженні (коли назва-заголовок = проміжний відрізок).
  const routeFullHtml = hasSeg
    ? `<div class="bhv4-route-full bhv4-dyn">${escapeHtml(routeA)} → ${escapeHtml(routeB)}</div>`
    : '';

  // Статичні елементи (не фейдяться при свайпі): іконка автобуса, рамка капсули часу
  // Динамічні (клас bhv4-dyn, фейдяться): назва, час всередині капсули, тривалість,
  // наступна зупинка/відлік, шкала прогресу
  return `
    <div class="bhv4${isUrgent ? ' bhv4--urgent' : ''}${isEnroute ? ' bhv4--enroute' : ''}">
      <img class="bhv4-bg-img" src="./images/bus-hero2.webp" alt="" aria-hidden="true">
      <div class="bhv4-overlay"></div>

      <span class="bhv4-dots-nav">${dotsHtml}${heroTrackBtnHtml}</span>

      <div class="bhv4-content">
        <div class="bhv4-topbar">
          <span class="bhv4-status">
            <svg class="bhv4-bus-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/>
              <path d="M16 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/>
              <path d="M4 17h-2v-11a1 1 0 0 1 1 -1h14a5 7 0 0 1 5 7v5h-2m-4 0h-8"/>
              <path d="M16 5l1.5 7l4.5 0"/>
              <path d="M2 10l15 0"/>
              <path d="M7 5l0 5"/>
              <path d="M12 5l0 5"/>
            </svg>
            <span class="bhv4-dyn"><span class="bhv4-status-text">${statusText}</span> <span class="bhv4-status-dot">${statusDot}</span></span>
          </span>
        </div>

        <div class="bhv4-body">
          <div class="bhv4-left">
            ${routeFullHtml}
            <div class="bhv4-route-name bhv4-dyn">${escapeHtml(hasSeg ? `${segFrom} → ${segTo}` : `${routeA} → ${routeB}`)}</div>
            <div class="bhv4-times-row">
              <span class="bhv4-time-capsule"><span class="bhv4-dyn bhv4-capsule-inner">${escapeHtml(fromTime || '—')} → ${escapeHtml(toTime || '—')}</span></span>
              <span class="bhv4-duration bhv4-dyn">${escapeHtml(durStr)}</span>
            </div>
            <div class="bhv4-next-stop bhv4-dyn">${escapeHtml(nextStopContent)}</div>
          </div>
        </div>

        <div class="bhv4-map-outer">${renderRouteMapV4(route, timings)}</div>
      </div>
    </div>`;
}

// Повідомлення для порожнього табло (коли активних рейсів нема).
// Враховує фільтр Звідки/Куди і чи дивимось сьогодні/інший день.
function emptyHeroMessage() {
  // 🔴 11.12: на день без жодного рейсу в даних не кажемо «не заплановано» —
  // ми цього не знаємо (див. buildThinDayHtml). Фільтр тут ні до чого.
  if (!(getDayData().routes || []).length) return 'ДАНИХ ПРО РЕЙСИ НА ЦЕЙ ДЕНЬ ЩЕ НЕМАЄ';
  if (fromStop || toStop) {
    const seg = `${fromStop ? 'з ' + fromStop : ''}${fromStop && toStop ? ' до ' : ''}${toStop ? toStop : ''}`;
    return `Рейсів ${seg} ${isViewingToday() ? 'сьогодні' : 'на цей день'} немає`;
  }
  return isViewingToday()
    ? 'СЬОГОДНІ РЕЙСІВ БІЛЬШЕ НЕ ЗАПЛАНОВАНО'
    : 'НА ЦЕЙ ДЕНЬ РЕЙСІВ НЕ ЗНАЙДЕНО';
}

// Порожнє табло — те саме бордове табло, але з повідомленням по центру.
// Тримається на місці завжди, навіть коли рейсів нема (за бажанням Вови/Роми).
function buildEmptyHeroCard(msg) {
  return `
    <div class="bhv4 bhv4--empty">
      <img class="bhv4-bg-img" src="./images/bus-hero2.webp" alt="" aria-hidden="true">
      <div class="bhv4-overlay"></div>
      <div class="bhv4-content bhv4-empty-content">
        <svg class="bhv4-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M16 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M4 17h-2v-11a1 1 0 0 1 1 -1h14a5 7 0 0 1 5 7v5h-2m-4 0h-8"/><path d="M16 5l1.5 7l4.5 0"/><path d="M2 10l15 0"/><path d="M7 5l0 5"/><path d="M12 5l0 5"/>
        </svg>
        <div class="bhv4-empty-msg">${escapeHtml(msg)}</div>
      </div>
    </div>`;
}

function renderSmartRow() {
  const el = document.getElementById('bus-smart-row');
  if (!el) return;

  const routes = findActiveRoutes();
  if (!routes.length) {
    // Табло лишається на місці — повідомлення про відсутність рейсів усередині нього
    el.innerHTML = buildEmptyHeroCard(emptyHeroMessage());
    return;
  }

  // Коригуємо індекс якщо кількість рейсів змінилась
  if (smartRowIndex >= routes.length) smartRowIndex = 0;

  const route   = routes[smartRowIndex];
  const timings = getTimingsForDisplay(route);
  const seg     = getTrackedSegmentForHero(route.id, route);
  el.innerHTML  = buildHeroCard(route, timings, smartRowIndex, routes.length, seg);

  // Свайп (touch — дотик)
  let touchStartX = 0;
  const card = el.firstElementChild;
  card.addEventListener('touchstart', e => { touchStartX = e.touches[0].clientX; }, { passive: true });
  card.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - touchStartX;
    if (Math.abs(dx) < 40) return;
    smartRowIndex = dx < 0
      ? (smartRowIndex + 1) % routes.length
      : (smartRowIndex - 1 + routes.length) % routes.length;
    switchHeroCard();
  }, { passive: true });

  // Тап по крапках
  el.querySelectorAll('.bhv4-dot-nav').forEach(dot => {
    dot.addEventListener('click', e => {
      smartRowIndex = parseInt(e.target.dataset.idx, 10);
      switchHeroCard();
    });
  });

  // Іконка-закладка «скасувати відстеження» у hero (top-right)
  const heroTrackBtn = el.querySelector('.bhv4-hero-track-btn');
  if (heroTrackBtn) {
    heroTrackBtn.addEventListener('click', () => {
      const rid   = heroTrackBtn.dataset.untrackId;
      const entry = getTrackedSegmentForHero(rid, route);
      if (entry) {
        unsubscribeFromPush(entry.routeId, entry.trackDate);
        removeTrackedEntry(entry);
        checkTrackNotifications(false);
        renderSmartRow();
        renderRouteList();
      }
    });
  }
}

/// Свайп: фейдяться тільки .bhv4-dyn елементи (назва, час, стоп, шкала).
// Іконка автобуса і рамка капсули — зафіксовані, не зникають.
function switchHeroCard() {
  const el   = document.getElementById('bus-smart-row');
  if (!el) return;
  const card = el.querySelector('.bhv4');
  if (!card) { renderSmartRow(); renderRouteList(); return; }

  const dyns = card.querySelectorAll('.bhv4-dyn');
  dyns.forEach(d => { d.style.transition = 'opacity 0.08s ease'; d.style.opacity = '0'; });

  setTimeout(() => {
    const routes = findActiveRoutes();
    if (!routes.length) { renderSmartRow(); renderRouteList(); return; }
    if (smartRowIndex >= routes.length) smartRowIndex = 0;

    const route   = routes[smartRowIndex];
    const timings = getTimingsForDisplay(route);
    const seg     = getTrackedSegmentForHero(route.id, route);
    const [routeA, routeB] = parseRouteEndpoints(route.name || '');
    const segFrom = seg?.boardingStop || null;
    const segTo   = seg?.alightingStop || null;
    const hasSeg  = !!(segFrom && segTo &&
      (segFrom.toUpperCase() !== routeA.toUpperCase() ||
       segTo.toUpperCase() !== routeB.toUpperCase()));
    const isEnroute = timings.state === 'enroute';
    const isUrgent  = timings.state === 'waiting' && timings.minsToDeparture !== null && timings.minsToDeparture <= 10;

    // Оновлюємо клас картки (urgent/enroute для кольору і анімації крапки)
    card.className = `bhv4${isUrgent ? ' bhv4--urgent' : ''}${isEnroute ? ' bhv4--enroute' : ''}`;

    // Крапки-навігатори + іконка закладки (коли є будь-яке відстеження) — миттєво
    const dotsNav = card.querySelector('.bhv4-dots-nav');
    if (dotsNav) {
      const trackBtnHtml = seg
        ? `<button class="bhv4-hero-track-btn" data-untrack-id="${escapeHtml(route.id)}" aria-label="Скасувати відстеження"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg></button>`
        : '';
      const newDotsHtml = routes.length > 1
        ? Array.from({ length: routes.length }, (_, i) =>
            `<span class="bhv4-dot-nav${i === smartRowIndex ? ' bhv4-dot-nav--active' : ''}" data-idx="${i}"></span>`
          ).join('')
        : '';
      dotsNav.innerHTML = newDotsHtml + trackBtnHtml;
      dotsNav.querySelectorAll('.bhv4-dot-nav').forEach(dot =>
        dot.addEventListener('click', e => { smartRowIndex = +e.target.dataset.idx; switchHeroCard(); })
      );
      const heroBtn = dotsNav.querySelector('.bhv4-hero-track-btn');
      if (heroBtn) {
        heroBtn.addEventListener('click', () => {
          const entry = getTrackedSegmentForHero(route.id, route);
          if (entry) {
            unsubscribeFromPush(entry.routeId, entry.trackDate);
            removeTrackedEntry(entry);
            checkTrackNotifications(false);
            renderSmartRow();
            renderRouteList();
          }
        });
      }
    }

    // Статус (текст + крапка)
    const statusWrap = card.querySelector('.bhv4-status .bhv4-dyn');
    if (statusWrap) {
      const txt = isEnroute ? 'в дорозі' : isUrgent ? 'відправляється' : 'очікується';
      const dotCls = isEnroute ? 'enroute' : isUrgent ? 'urgent' : 'waiting';
      const dot = `<span class="bhv4-state-dot bhv4-state-dot--${dotCls}"></span>`;
      statusWrap.innerHTML = `<span class="bhv4-status-text">${txt}</span> <span class="bhv4-status-dot">${dot}</span>`;
    }

    // Назва маршруту (сегмент або повна) + підзаголовок
    const nameEl        = card.querySelector('.bhv4-route-name');
    const existingFull  = card.querySelector('.bhv4-route-full');
    if (nameEl) {
      if (hasSeg) {
        nameEl.textContent = `${segFrom} → ${segTo}`;
        if (existingFull) {
          existingFull.textContent = `${routeA} → ${routeB}`;
        } else {
          const fullEl = document.createElement('div');
          fullEl.className = 'bhv4-route-full bhv4-dyn';
          fullEl.textContent = `${routeA} → ${routeB}`;
          nameEl.insertAdjacentElement('beforebegin', fullEl);   // eyebrow НАД назвою
        }
      } else {
        nameEl.textContent = `${routeA} → ${routeB}`;
        if (existingFull) existingFull.remove();
      }
    }

    // Час всередині капсули
    const capsuleEl = card.querySelector('.bhv4-capsule-inner');
    if (capsuleEl) {
      const dispFrom = hasSeg ? segFrom : getEffectiveFrom(route);
      const dispTo   = hasSeg ? segTo   : getEffectiveTo(route);
      capsuleEl.textContent = `${getStopHHMM(route, dispFrom) || '—'} → ${getStopHHMM(route, dispTo) || '—'}`;
    }

    // Тривалість
    const durEl = card.querySelector('.bhv4-duration');
    if (durEl) {
      const dFrom = hasSeg ? getStopMins(route, segFrom) : timings.fromMin;
      const dTo   = hasSeg ? getStopMins(route, segTo)   : timings.toMin;
      const d     = dFrom !== null && dTo !== null ? dTo - dFrom : null;
      durEl.textContent = d !== null
        ? (d >= 60 ? `${Math.floor(d/60)} год${d%60 ? ' '+d%60+' хв':''}` : `${d} хв`)
        : '';
    }

    // Наступна зупинка / відлік (з урахуванням сегменту)
    const nextEl = card.querySelector('.bhv4-next-stop');
    if (nextEl) {
      const lastStop = route.stops[route.stops.length - 1].name;
      const dispNext = timings.nextStop === lastStop ? routeB : (timings.nextStop || routeB);
      let nextContent = '';
      if (isEnroute) {
        if (hasSeg) {
          const boardMins = getStopMins(route, segFrom);
          if (boardMins !== null && boardMins - nowMinutes() > 0) {
            nextContent = `До ${segFrom} за ${fmtMins(boardMins - nowMinutes())}`;
          } else {
            nextContent = `Наступна зупинка — ${dispNext}`;
          }
        } else {
          nextContent = `Наступна зупинка — ${dispNext}`;
        }
      } else if (isUrgent || (timings.state === 'waiting' && timings.minsToDeparture !== null)) {
        nextContent = formatCountdownUpper(timings.minsToDeparture);
      }
      nextEl.textContent = nextContent;
    }

    // 🔴 18.08 — ШКАЛА ПЕРЕМАЛЬОВУЄТЬСЯ ОДНІЄЮ ФУНКЦІЄЮ, А НЕ ДРУГОЮ КОПІЄЮ.
    // Тут лежала ВЛАСНА копія розмітки шкали і власна копія міток А/Б — тобто
    // те саме будувалось у двох місцях. Спіймано 18.08 при лікуванні накладання
    // крапок: `renderRouteMapV4` навчився класти смугу в групу `.bhv4-rail`, а
    // ця копія про групу не знала — і після ПЕРШОГО ж тіку шкала не просто
    // повернула б дефект, а лишилась би зовсім без смуги (фон `.bhv4-track`
    // тепер прозорий, смугу малює `.bhv4-rail-line` усередині групи).
    // 🔑 Це рівно та хвороба, від якої в проєкті вже застерігали двічі
    // (списки антиспаму, правила Дошки): дві копії того самого мовчки
    // розходяться. Тепер джерело розмітки одне.
    const mapOuter = card.querySelector('.bhv4-map-outer');
    if (mapOuter) mapOuter.innerHTML = renderRouteMapV4(route, timings);

    renderRouteList();

    // Фейд-ін тільки динамічних елементів
    card.querySelectorAll('.bhv4-dyn').forEach(d => {
      d.style.opacity = '0';
      d.style.transition = 'opacity 0.12s ease';
      requestAnimationFrame(() => requestAnimationFrame(() => { d.style.opacity = '1'; }));
    });
  }, 80);
}

// ── Route list (список рейсів) ─────────────────────────────────────────
function renderRouteList() {
  const el = document.getElementById('bus-list');
  if (!el) return;

  const all      = getFilteredRoutes();
  const future   = all.filter(r => !isPastRoute(r));
  const past     = all.filter(r => isPastRoute(r));
  // Для сьогодні: за замовчуванням тільки майбутні (можна розгорнути).
  // При showAll: актуальні зверху, минулі знизу (не перемішані за часом).
  // Для інших днів: завжди всі — немає сенсу ховати "минулі" вчорашнього дня.
  const toRender = isViewingToday() ? (showAll ? [...future, ...past] : future) : all;

  if (!all.length) {
    const dd0 = getDayData();
    const updStr0 = dd0.fetchedTime
      ? `Оновлено: ${escapeHtml(dd0.fetchedTime)} | ${escapeHtml(dd0.fetchedAt)}`
      : 'Дані оновлюються...';
    const titleHtml0 = buildListTitleHtml(updStr0);
    const hasFilter = fromStop || toStop;
    if (hasFilter) {
      // Повідомлення про відсутність рейсів тепер у табло (renderSmartRow)
      el.innerHTML = titleHtml0;
    } else {
      // Повідомлення про відсутність рейсів тепер у табло (renderSmartRow)
      el.innerHTML = titleHtml0;
      const updRow = document.getElementById('buses-updated-row');
      if (updRow && busData) {
        updRow.innerHTML = buildSourceHtml();
      }
    }
    return;
  }

  if (!toRender.length) {
    const dd1 = getDayData();
    const updStr1 = dd1.fetchedTime
      ? `Оновлено: ${escapeHtml(dd1.fetchedTime)} | ${escapeHtml(dd1.fetchedAt)}`
      : 'Дані оновлюються...';
    el.innerHTML = buildListTitleHtml(updStr1) + `
      <button class="bus-show-all" id="bus-show-all-btn">
        Показати всі ${all.length} рейси ↓
      </button>`;
    document.getElementById('bus-show-all-btn').addEventListener('click', () => {
      showAll = true;
      renderRouteList();
    });
    return;
  }

  const activeRoutes  = findActiveRoutes();
  const highlighted   = activeRoutes[smartRowIndex] || findNextRoute();
  const carrierInfo = id => busData.carriers?.[id] || { name: id, phone: '0332 224 500' };

  const buildCard = route => {
    const isPast     = isPastRoute(route);
    const isNext     = highlighted && route.id === highlighted.id;
    const isSelectable = !isViewingToday();
    const effFrom = getEffectiveFrom(route);
    const effTo   = getEffectiveTo(route);
    const fromTime = getStopHHMM(route, effFrom);
    const toTime   = getStopHHMM(route, effTo);
    const price    = getSegmentPrice(route, effFrom, effTo);
    const fromMins = getStopMins(route, effFrom) || 0;
    const toMins   = getStopMins(route, effTo)   || 0;
    const segDur   = toMins - fromMins;
    const durStr   = segDur >= 60
      ? `${Math.floor(segDur / 60)} год${segDur % 60 ? ' ' + (segDur % 60) + ' хв' : ''}`
      : `${segDur} хв`;
    const c        = carrierInfo(route.carrier);
    const expanded = expandedIds.has(route.id);

    // Маркери ● і 📍 у списку зупинок: якщо немає активного фільтру але є
    // відстежуваний сегмент — показуємо маркери для зупинок сегменту
    const trackedSeg     = getTrackedSegmentForHero(route.id, route);
    const [rA, rB]       = parseRouteEndpoints(route.name || '');
    const hasTrackedSeg  = !!(
      trackedSeg?.boardingStop && trackedSeg?.alightingStop &&
      (trackedSeg.boardingStop.toUpperCase()  !== rA.toUpperCase() ||
       trackedSeg.alightingStop.toUpperCase() !== rB.toUpperCase())
    );
    const hlFrom = (!fromStop && !toStop && hasTrackedSeg) ? trackedSeg.boardingStop  : effFrom;
    const hlTo   = (!fromStop && !toStop && hasTrackedSeg) ? trackedSeg.alightingStop : effTo;

    const isEnroute = isViewingToday() && getRouteState(route) === 'enroute' && route.status !== 'cancelled';
    // Для рейсу "в дорозі" — визначаємо поточну і наступну зупинку
    const liveTimings     = isEnroute ? getRouteTimings(route) : null;
    const liveCurrentStop = liveTimings?.currentStop || null;
    const liveNextStop    = liveTimings?.nextStop    || null;

    const fromIdx   = route.stops.findIndex(s => s.name === effFrom);
    const stopsHtml = route.stops.map((s, idx) => {
      const isFrom    = s.name === hlFrom;
      const isTo      = s.name === hlTo;
      const hl        = isFrom || isTo;
      const isCurrent = isEnroute && s.name === liveCurrentStop;
      const isNextS   = isEnroute && s.name === liveNextStop;
      const t         = getStopHHMM(route, s.name);
      let cls = 'bs-stop-row';
      if (isFrom)    cls += ' hl hl--from';
      else if (isTo) cls += ' hl hl--to';
      if (isCurrent) cls += ' bs-stop--current';
      if (isNextS)   cls += ' bs-stop--next';
      const prefixHtml = isCurrent
        ? '<span class="bs-stop-icon bs-stop-icon--current"></span>'
        : isNextS && !isTo
        ? '<span class="bs-stop-icon bs-stop-icon--next">▷</span>'
        : isFrom
        ? '<span class="bs-stop-icon bs-stop-icon--from">●</span>'
        : isTo
        ? '<span class="bs-stop-icon bs-stop-icon--to"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/><circle cx="12" cy="9" r="2.5" fill="currentColor" stroke="none"/></svg></span>'
        : '';
      // Зупинки до «Звідки» — без ціни (юзер сідає пізніше, ціни нерелевантні)
      const priceHtml = '';
      return `
        <div class="${cls}">
          <span class="bs-stop-time">${escapeHtml(t || '—')}</span>
          <span class="bs-stop-name">${prefixHtml}${escapeHtml(s.name)}</span>
          ${priceHtml}
        </div>`;
    }).join('');

    const liveDot = isEnroute ? `<span class="bs-live-dot"></span>` : '';

    const statusBadge = route.status === 'cancelled'
      ? `<span class="bs-status cancelled">Скасовано</span>`
      : route.status === 'delayed'
      ? `<span class="bs-status delayed">Затримка</span>`
      : '';

    const autoNote = route.auto_generated
      ? `<div class="bs-autogen">розрахований зворотний рейс</div>`
      : '';

    const [ep1, ep2] = parseRouteEndpoints(route.name);
    // anySegment=true коли хоча б одна вибрана зупинка відрізняється від крайньої точки маршруту.
    // Охоплює всі типи пошуку: тільки "звідки", тільки "куди", або обидва.
    const fromDiffers = fromStop && route.stops.some(s => s.name === fromStop) && ep1.toUpperCase() !== fromStop.toUpperCase();
    const toDiffers   = toStop   && route.stops.some(s => s.name === toStop)   && ep2.toUpperCase() !== toStop.toUpperCase();
    const anySegment  = fromDiffers || toDiffers;
    // Час першої і останньої зупинки маршруту (не сегменту)
    const routeStartTime = getStopHHMM(route, route.stops[0].name);
    const routeEndTime   = getStopHHMM(route, route.stops[route.stops.length - 1].name);
    const routeTimeStr   = (routeStartTime && routeEndTime) ? ` | ${routeStartTime} → ${routeEndTime}` : '';
    // Заголовок = сегмент (без часу), підзаголовок = повний маршрут великими + час маршруту
    const routeLabel = anySegment
      ? `${effFrom} - ${effTo}`
      : `${ep1} → ${ep2}`;
    const fullLabel = anySegment
      ? `<span class="bs-route-full">${escapeHtml(ep1)} → ${escapeHtml(ep2)}${escapeHtml(routeTimeStr)}</span>`
      : '';
    // Підзаголовок відстежуваного сегменту: коли немає активного фільтру але є відстежуваний сегмент
    const trackedSegDepTime    = hasTrackedSeg ? getStopHHMM(route, trackedSeg.boardingStop)  : null;
    const trackedSegArrival    = hasTrackedSeg ? getStopHHMM(route, trackedSeg.alightingStop) : null;
    const trackedSegTimeStr    = (trackedSegDepTime && trackedSegArrival)
      ? ` | ${trackedSegDepTime} - ${trackedSegArrival}`
      : (trackedSegDepTime ? ` | ${trackedSegDepTime}` : '');
    const trackedSegSubtitle = (!anySegment && hasTrackedSeg)
      ? `<span class="bs-route-full"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/><circle cx="12" cy="9" r="2.5"/></svg>${escapeHtml(trackedSeg.boardingStop)} - ${escapeHtml(trackedSeg.alightingStop)}${escapeHtml(trackedSegTimeStr)}</span>`
      : '';

    // Закладка відстеження: проміжний (сегментний) рейс → завжди бордова (.tracked-seg),
    // повний маршрут → чорна (.tracked). Бордова більше не залежить від активного фільтра.
    const isTrackedNow = isRouteSegmentTracked(route.id) || (!!trackedSeg && !anySegment);
    const trackBtnCls  = isTrackedNow ? (hasTrackedSeg ? ' tracked-seg' : ' tracked') : '';

    return `
      <div class="bus-card${isPast ? ' past' : ''}${isNext ? ' next' : ''}${isSelectable ? ' selectable' : ''}${isEnroute ? ' enroute' : ''}" data-route-id="${escapeHtml(route.id)}">
        ${(() => {
          if (isEnroute) return '<span class="bs-live-corner"><span class="bs-live-label">В ДОРОЗІ</span><span class="bs-live-dot"></span></span>';
          if (route.status === 'cancelled') return '<span class="bs-live-corner"><span class="bs-status cancelled">Скасовано</span></span>';
          if (isViewingToday() && !isPast && route.status !== 'cancelled') {
            const minsLeft = getRouteTimings(route).minsToDeparture;
            if (minsLeft !== null && minsLeft <= 15 && minsLeft > 0) {
              return `<span class="bs-live-corner bs-live-corner--soon"><span class="bs-soon-badge"><span class="bs-soon-label">ЧЕРЕЗ ${minsLeft} ХВ</span><span class="bs-soon-dot"></span></span></span>`;
            }
          }
          return '';
        })()}
        <div class="bus-card-main">
          <div class="bs-time-block">
            <span class="bus-card-time">${escapeHtml(fromTime || '—')}</span>
            <span class="bs-arr">${escapeHtml(toTime || '—')}</span>
          </div>
          <div class="bus-card-info">
            <div class="bus-card-route">${trackedSegSubtitle}${escapeHtml(routeLabel)}${fullLabel}</div>
            <div class="bus-card-meta">
              <span>Орієнтовно: <span style="white-space:nowrap">${escapeHtml(durStr)}</span></span>
              <span class="bus-meta-sep">·</span>
              <span>${c.name.split('\n').map(escapeHtml).join('<br>')}</span>
            </div>
            ${autoNote}
          </div>
          ${busDay >= getTodayISO() && !isPast && route.status !== 'cancelled'
            ? `<button class="bs-track-btn${trackBtnCls}" data-track-id="${escapeHtml(route.id)}" aria-label="${isTrackedNow ? 'Не відстежувати' : 'Відстежити маршрут'}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg></button>`
            : ''}
        </div>
        ${route.stops && route.stops.length > 2
          ? `<button class="bs-toggle" data-id="${escapeHtml(route.id)}">
               ${expanded ? 'Сховати зупинки' : 'Всі зупинки'} <span class="bs-toggle-arr">${expanded ? '▴' : '▾'}</span>
             </button>
             <div class="bs-stops-body"${expanded ? '' : ' hidden'}>${stopsHtml}</div>`
          : route.vopas_url
          ? `<a class="bs-vopas-link" href="${escapeHtml(route.vopas_url)}" target="_blank" rel="noopener">Усі зупинки рейсу на VOPAS →</a>`
          : ''}
      </div>`;
  };

  let toggleHtml = '';
  let noMoreHtml = '';
  if (isViewingToday()) {
    if (!showAll && past.length > 0) {
      toggleHtml = `
        <button class="bus-show-all" id="bus-show-all-btn">
          Показати всі ${all.length} рейси за сьогодні ↓
        </button>`;
    } else if (showAll && past.length > 0) {
      toggleHtml = `
        <button class="bus-show-all bus-show-all--less" id="bus-show-all-btn">
          Сховати минулі ↑
        </button>`;
    }
    // Повідомлення про завершення рейсів тепер у табло (renderSmartRow), не в списку
  }

  // Коли showAll: рендеримо майбутні → кнопка "Сховати минулі" → минулі
  // Коли !showAll: рендеримо тільки майбутні → кнопка "Показати всі"
  let cards;
  if (isViewingToday() && showAll && past.length > 0) {
    const futureCards = future.map(buildCard).join('');
    const pastCards   = past.map(buildCard).join('');
    cards = futureCards + toggleHtml + pastCards + noMoreHtml;
    toggleHtml = '';
    noMoreHtml = '';
  } else {
    cards = toRender.map(buildCard).join('');
  }

  const updRow = document.getElementById('buses-updated-row');
  if (updRow && busData) updRow.innerHTML = buildSourceHtml();
  const dd = getDayData();
  const updatedStr2 = dd.fetchedTime
    ? `Оновлено: ${escapeHtml(dd.fetchedTime)} | ${escapeHtml(dd.fetchedAt)}`
    : 'Дані оновлюються...';
  el.innerHTML = buildListTitleHtml(updatedStr2) + cards + toggleHtml + noMoreHtml;

  el.querySelectorAll('.bs-toggle').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const id = btn.dataset.id;
      if (expandedIds.has(id)) expandedIds.delete(id);
      else expandedIds.add(id);
      renderRouteList();
    });
  });

  el.querySelectorAll('.bs-track-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const rid = btn.dataset.trackId;
      const tracked = isRouteSegmentTracked(rid);
      const trackedSeg = btn.classList.contains('tracked-seg');
      if (tracked || trackedSeg) {
        const entry = findTrackedEntry(rid, fromStop || null, toStop || null)
          || trackedRoutes.find(t => t.routeId === rid && t.trackDate === busDay);
        if (entry) {
          unsubscribeFromPush(entry.routeId, entry.trackDate);
          removeTrackedEntry(entry);
        }
        checkTrackNotifications(false);
      } else {
        // Гейтинг (Етап 2): відстеження + push-сповіщення — лише для залогінених.
        if (!isLoggedIn()) { requireAuth('відстежувати автобус', () => {}); return; }
        // Дані рейсу денормалізуємо у запис → модалка «Збережені» малюється будь-де
        // (на будь-якій вкладці), без доступу до даних розкладу.
        const route   = (getDayData().routes || []).find(r => r.id === rid);
        // 🔴 16.08 — ЗБЕРІГАЄМО ФАКТИЧНІ ЗУПИНКИ, А НЕ ТЕ, ЩО ЛЮДИНА НАТИСНУЛА.
        // Порожнє «Куди» означає «до кінця маршруту», і застосунок це вже знає
        // (`getEffectiveTo`). Якщо писати `null`, то «Дерно → (порожньо)» і
        // «Дерно → Рівне» стають різними записами, і закладка перестає
        // підсвічуватись при іншому наборі фільтра — саме на це скаржився Вова.
        // ⚠️ Заразом це чесніші дані для сервера: `send-bus-push` визначає
        //    «посадка на початковій зупинці?» за НАЗВОЮ, тож `null` змушував його
        //    здогадуватись.
        const seg     = normSegment(route, fromStop || null, toStop || null);
        const segFrom = seg.from;
        const segTo   = seg.to;
        const depTime = route ? getStopHHMM(route, getEffectiveFrom(route)) : null;
        const arrTime = route ? getStopHHMM(route, getEffectiveTo(route))   : null;
        const [rA, rB] = parseRouteEndpoints(route?.name || '');
        // Проміжний (сегментний) рейс: посадка/висадка відрізняються від кінців маршруту
        const isSeg = !!(segFrom && segTo &&
          (segFrom.toUpperCase() !== rA.toUpperCase() || segTo.toUpperCase() !== rB.toUpperCase()));
        const title   = isSeg ? `${segFrom} → ${segTo}` : `${rA} → ${rB}`;
        // Повний маршрут-батько + його час (для підзаголовка «це проміжний рейс»)
        const fullTitle = `${rA} → ${rB}`;
        const stops     = route?.stops || [];
        const fullDep   = stops.length ? getStopHHMM(route, stops[0].name) : null;
        const fullArr   = stops.length ? getStopHHMM(route, stops[stops.length - 1].name) : null;
        const fullTimeStr = (fullDep && fullArr) ? `${fullDep} → ${fullArr}` : (fullDep || '');
        // Зберігаємо notifiedDep якщо той самий повний маршрут вже відстежується
        const existing = trackedRoutes.find(t => t.routeId === rid && t.trackDate === busDay);
        trackedRoutes.push({
          routeId:         rid,
          trackDate:       busDay,
          boardingStop:    segFrom,
          alightingStop:   segTo,
          notify:          true,        // нагадування авто-увімкнені при збереженні
          title,                        // денормалізовано для модалки «Збережені»
          isSeg,                        // проміжний рейс → показати повний маршрут окремо
          fullTitle,                    // ВІД → ДО повного маршруту-батька
          fullTimeStr,                  // час повного маршруту HH:MM → HH:MM
          depTime:         depTime || '',
          arrTime:         arrTime || '',
          notifiedDep:     existing ? existing.notifiedDep     : false,
          notifiedWarning: existing ? existing.notifiedWarning : false,
          notifiedCanc:    false,
          notifiedBoard:   false,
          notifiedFuture:  false,
        });
        saveTrackedRoute();
        // §5.3 — чесний зворотний зв'язок: якщо push завідомо недоступний, кажемо одразу
        const blocked = pushBlockedMsg();
        if (blocked) showToast(`Збережено. ${blocked}`);

        // 🔴 16.08 — БАНЕР «АКТИВОВАНО» ЧЕКАЄ НА ВІДПОВІДЬ СЕРВЕРА.
        // Скарга Вови (знімок 10:12): зверху тост «Не вдалося увімкнути
        // сповіщення», а внизу одночасно банер «СПОВІЩЕННЯ ПРО РЕЙС АКТИВОВАНО».
        // Два повідомлення про одну дію суперечили одне одному, і жодне не було
        // правдою наполовину: підписка НЕ збереглась, а інтерфейс святкував.
        // 🔑 Причина була в порядку: банер малювався одразу, бо локальний запис
        // уже додано, а мережева частина йшла паралельно й мовчки падала.
        // ⚠️ Локальний запис лишаємо (рейс справді збережений у «Збережених»), але
        //    ЗНІМАЄМО дзвіночок: `notify: false` чесно каже «нагадування вимкнені»
        //    замість обіцянки, якої система не виконає.
        subscribeToPush(rid, route?.name || '', segFrom, segTo, busDay, depTime, true)
          .then(res => {
            if (res && res.ok === false) {
              const entry = findTrackedEntry(rid, segFrom, segTo, busDay);
              if (entry) { entry.notify = false; saveTrackedRoute(); }
              renderSmartRow();
              renderRouteList();
              return;
            }
            checkTrackNotifications(true);   // банер лише коли сервер підтвердив
          });
      }
      renderSmartRow();
      renderRouteList();
    });
  });

  // Для майбутніх днів: тап на картку → показати у hero-віджеті
  if (!isViewingToday()) {
    el.querySelectorAll('.bus-card.selectable').forEach(card => {
      card.addEventListener('click', () => {
        const rid = card.dataset.routeId;
        if (!rid) return;
        selectedRouteId = rid;
        renderSmartRow();
        renderRouteList();
        // Прокручуємо до hero-картки щоб побачити результат
        document.getElementById('bus-smart-row')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  }

  const showAllBtn = document.getElementById('bus-show-all-btn');
  if (showAllBtn) {
    showAllBtn.addEventListener('click', () => {
      showAll = !showAll;
      renderRouteList();
    });
  }
}

// ── Week strip (тижнева смужка — 2 сторінки по 7 днів зі свайпом) ──────
function getWeekDays(page = 0) {
  const now   = new Date();
  const dow   = now.getDay() === 0 ? 6 : now.getDay() - 1;
  const mon   = new Date(now);
  mon.setDate(now.getDate() - dow + page * 7);
  mon.setHours(0, 0, 0, 0);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon);
    d.setDate(mon.getDate() + i);
    return d;
  });
}

function renderWeekStrip() {
  const el = document.getElementById('bus-week-strip');
  if (!el) return;

  const todayISO = getTodayISO();
  const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];

  function pageHtml(page) {
    return '<div class="bus-week-days">' +
      getWeekDays(page).map((d, i) => {
        const iso = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
        const num = String(d.getDate()).padStart(2, '0');
        return `<button class="bus-week-day${iso === todayISO ? ' bus-week-day--today' : ''}${iso === busDay ? ' bus-week-day--active' : ''}${iso < todayISO ? ' bus-week-day--past' : ''}" data-iso="${iso}">
          <span class="bus-week-day-name">${dayNames[i]}</span>
          <span class="bus-week-day-num">${num}</span>
        </button>`;
      }).join('') +
    '</div>';
  }

  el.innerHTML = `
    <div class="bus-week-track">
      ${pageHtml(0)}
      ${pageHtml(1)}
    </div>
    <div class="bus-week-pages">
      <span class="bus-week-page-dot${weekPage === 0 ? ' active' : ''}" data-page="0"></span>
      <span class="bus-week-page-dot${weekPage === 1 ? ' active' : ''}" data-page="1"></span>
    </div>`;

  const track = el.querySelector('.bus-week-track');

  // Позиціонуємо без анімації — одразу в поточну сторінку
  track.style.transform = `translateX(-${weekPage * 50}%)`;

  // Тап по дню
  el.querySelectorAll('.bus-week-day').forEach(btn => {
    btn.addEventListener('click', () => {
      if (track.dataset.swiped === '1') return; // тап після свайпу ігноруємо
      busDay = btn.dataset.iso;
      showAll = false;
      smartRowIndex = 0;
      selectedRouteId = null;
      renderWeekStrip();
      renderSmartRow();
      renderRouteList();
    });
  });

  // Тап по крапці сторінки
  el.querySelectorAll('.bus-week-page-dot').forEach(dot => {
    dot.addEventListener('click', () => {
      weekPage = parseInt(dot.dataset.page, 10);
      track.style.transition = 'transform 0.28s cubic-bezier(0.25, 0.46, 0.45, 0.94)';
      track.style.transform   = `translateX(-${weekPage * 50}%)`;
      el.querySelectorAll('.bus-week-page-dot').forEach(d =>
        d.classList.toggle('active', parseInt(d.dataset.page) === weekPage)
      );
    });
  });

  // Свайп — трек рухається за пальцем у реальному часі
  let startX = 0, startY = 0, isHorizSwipe = null;

  track.addEventListener('touchstart', e => {
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    isHorizSwipe = null;
    track.dataset.swiped = '0';
    track.style.transition = 'none';
  }, { passive: true });

  track.addEventListener('touchmove', e => {
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;

    // Визначаємо тип свайпу один раз, як тільки є помітний рух
    if (isHorizSwipe === null && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
      isHorizSwipe = Math.abs(dx) > Math.abs(dy);
    }
    // Вертикальний рух — не чіпаємо, сторінка скролиться штатно
    if (!isHorizSwipe) return;

    // Горизонтальний — блокуємо вертикальний скрол сторінки
    e.preventDefault();
    const clamped = weekPage === 0 ? Math.min(dx, 0) : Math.max(dx, 0);
    track.style.transform = `translateX(calc(-${weekPage * 50}% + ${clamped}px))`;
  }, { passive: false }); // passive: false — щоб e.preventDefault() спрацював

  track.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - startX;
    const newPage = dx < -40 && weekPage === 0 ? 1
                  : dx >  40 && weekPage === 1 ? 0
                  : weekPage;

    track.style.transition = 'transform 0.28s cubic-bezier(0.25, 0.46, 0.45, 0.94)';
    track.style.transform   = `translateX(-${newPage * 50}%)`;

    if (newPage !== weekPage) {
      track.dataset.swiped = '1';
      weekPage = newPage;
      el.querySelectorAll('.bus-week-page-dot').forEach(d =>
        d.classList.toggle('active', parseInt(d.dataset.page) === weekPage)
      );
    }
    // Знімаємо прапор після анімації щоб наступний тап на день проходив
    setTimeout(() => { if (track.isConnected) track.dataset.swiped = '0'; }, 350);
  }, { passive: true });
}

// ── Search panel (панель пошуку "Звідки → Куди") ──────────────────────
function renderSearchPanel() {
  const el = document.getElementById('bus-search-panel');
  if (!el) return;

  const hasFilter = fromStop || toStop;

  el.innerHTML = `
    <div class="bs-search-row">
      <div class="bs-search-field" id="bs-from-field">
        <span class="bs-field-icon bs-field-icon--from">●</span>
        <input class="bs-search-input bs-search-input--tap" id="bs-from-input"
               type="text" placeholder="Звідки"
               value="${escapeHtml(fromStop)}" readonly>
      </div>
      <button class="bs-swap-btn" id="bs-swap-btn" title="Поміняти напрямок">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M5 8l-4 4 4 4"/><path d="M19 8l4 4-4 4"/><line x1="1" y1="12" x2="23" y2="12"/>
        </svg>
      </button>
      <div class="bs-search-field" id="bs-to-field">
        <svg class="bs-field-icon bs-field-icon--to" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/>
          <circle cx="12" cy="9" r="2.5" fill="currentColor" stroke="none"/>
        </svg>
        <input class="bs-search-input bs-search-input--tap" id="bs-to-input"
               type="text" placeholder="Куди"
               value="${escapeHtml(toStop)}" readonly>
      </div>
    </div>
    ${hasFilter ? `<div class="bs-filter-clear-row"><button class="bs-filter-clear-btn" id="bs-reset-btn">${ICONS.close} СКИНУТИ ФІЛЬТР</button></div>` : ''}
  `;

  // 🔴 «Звідки»/«Куди» — це КНОПКИ, а не поля для набору (обидві `readonly`,
  // тап відкриває список зупинок). Але `<input>` однаково ловить фокус, і iOS
  // на це реагує: прокручує webview, «щоб показати поле вводу» — саме тому на
  // знімку Вови 10.08 шапка «CSTL LIFE» поїхала вгору і обрізалась, хоча
  // сторінку ніхто не гортав.
  // `preventDefault` на `pointerdown` знімає фокус, але НЕ заважає `click` —
  // список відкривається як раніше.
  // ⚠️ Свідомо не чіпаю нічого в розкладці між `pointerdown` і `click`
  // (HOT_RULES №10): тут не рухається жоден піксель, лише не ставиться фокус.
  ['bs-from-input', 'bs-to-input'].forEach(id => {
    document.getElementById(id)?.addEventListener('pointerdown', e => e.preventDefault());
  });
  document.getElementById('bs-from-input').addEventListener('click', () => openDropdown('from'));
  document.getElementById('bs-to-input').addEventListener('click',   () => openDropdown('to'));

  document.getElementById('bs-reset-btn')?.addEventListener('click', () => {
    fromStop = '';
    toStop   = '';
    showAll  = false;
    savePrefs();
    renderSearchPanel();
    renderSmartRow();
    renderRouteList();
  });

  document.getElementById('bs-swap-btn').addEventListener('click', () => {
    [fromStop, toStop] = [toStop, fromStop];
    document.getElementById('bs-from-input').value = fromStop;
    document.getElementById('bs-to-input').value   = toStop;
    closeDropdown();
    showAll = false;
    savePrefs();
    renderSmartRow();
    renderRouteList();
  });

  // Додаємо/прибираємо клас filter-active — CSS зробить правильний padding-top
  const page = document.getElementById('page-buses');
  if (page) page.classList.toggle('filter-active', !!(fromStop || toStop));
}

function buildSourceHtml() {
  if (!busData?.source) return '';
  return `<a href="https://vopas.com.ua" target="_blank" rel="noopener" class="buses-updated-link">${escapeHtml(busData.source)}</a>`;
}
// ════════════════════════════════════════════════════════════════════════════
// ЗБЕРЕЖЕНІ РЕЙСИ — глобальна іконка в хедері + слайд-модалка керування.
// Збереження = відстеження (trackedRoutes). Дзвіночок (notify) роздільний:
// можна лишити рейс збереженим, але вимкнути нагадування.
// ════════════════════════════════════════════════════════════════════════════

const SR_BELL_ON_SVG  = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
const SR_BELL_OFF_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

// Підпис дня (сьогодні / завтра / DD.MM) — локальні компоненти, без зсуву UTC
function savedRouteDayLabel(trackDate) {
  const today = getTodayISO();
  if (trackDate === today) return 'сьогодні';
  const [y, m, d] = today.split('-').map(Number);
  const tm = new Date(y, m - 1, d + 1);
  const tomorrow = `${tm.getFullYear()}-${String(tm.getMonth() + 1).padStart(2, '0')}-${String(tm.getDate()).padStart(2, '0')}`;
  if (trackDate === tomorrow) return 'завтра';
  const [, mm, dd] = trackDate.split('-');
  return `${dd}.${mm}`;
}

// Збережені рейси для UI (відсортовані за датою+часом)
// Яка сторінка тижневої смужки (0=цей тиждень, 1=наступний) містить дату iso.
function pageForDate(iso) {
  const toIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (getWeekDays(0).some(d => toIso(d) === iso)) return 0;
  if (getWeekDays(1).some(d => toIso(d) === iso)) return 1;
  return 0;
}

// Б7.1: перехід із хабу «Збережені» на конкретний збережений рейс — виставляє день+фільтр
// зупинок, перемальовує список і скролить+підсвічує потрібну картку.
export function openSavedRouteOnBuses(rid, date, from, to) {
  busDay        = date;
  weekPage      = pageForDate(date);
  showAll       = true;   // збережений рейс міг бути «минулим» на сьогодні — не ховати
  smartRowIndex = 0;
  fromStop      = from || '';
  toStop        = to   || '';
  // 🔴 21.08 — ПАНЕЛЬ ПОШУКУ ТЕЖ ПЕРЕМАЛЬОВУЄТЬСЯ. Скарга Вови: «якщо я з
  // капсули переходжу на Олика → Жорнище, то в „Звідки“ також познач Олику, і
  // щоб можна було скинути».
  // 🔑 Причина була не в тому, що зупинку не передавали — її передавали й
  // ставили в `fromStop`. Не перемальовували ПОЛЕ: значення жило в пам'яті й
  // фільтрувало список, але людина бачила порожнє «Звідки» і кнопки «скинути»
  // не мала. Тобто фільтр діяв невидимо — гірший стан, ніж якби його не було.
  renderSearchPanel();
  renderWeekStrip();
  renderSmartRow();
  renderRouteList();
  requestAnimationFrame(() => {
    const card = document.querySelector(`[data-route-id="${CSS.escape(rid)}"]`);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('bus-card--flash');
    setTimeout(() => card.classList.remove('bus-card--flash'), 1500);
  });
}

// Рейс у розкладі на конкретну дату. 🔑 Дата обовʼязкова: `id` рейсу унікальний
// у межах ДНЯ, і той самий номер завтра може бути скасований, а сьогодні ні.
// ⚠️ Два старі місця (`checkSingleTracked`) рахують те саме виразом на місці —
// свідомо НЕ чіпаю: вони працюють, за ними стоять полагоджені банери, і
// переписувати робоче заради спільного рядка — рівно те, від чого застерігає
// `HOT_RULES` №9.
function routeOnDate(rid, iso) {
  const day = busData?.days ? (busData.days[iso] || {}) : (busData || {});
  return (day.routes || []).find(r => r.id === rid) || null;
}

// 🔴 18.09 — ЗБЕРЕЖЕНИЙ РЕЙС НЕСЕ СВІЙ СТАН (замовлення Вови).
//
// 🗣️ «якщо користувач відстежує рейс якийсь автобусний, і він скасований, то він
// має бути там, але так само з позначкою скасований».
//
// 📐 Заміряно перед роботою: ця функція не читала `status` рейсу ВЗАГАЛІ, хоча
// `status === 'cancelled'` у `data/schedule.json` є (9 записів), і його знають і
// сама вкладка Автобуси (`renderRouteList`), і капсула `BUS_CANCELLED` на
// Громаді. Тобто хаб «Збережені» був ЄДИНИМ місцем, де скасування невидиме:
// людина бачила свій рейс звичайним рядком і збиралась на нього.
//
// 🔑 Стан — саме `state`, тим самим словом, що й у збережених постів: хаб малює
// позначку одним правилом на всі типи, а не чотирма схожими.
// ⚠️ `unknown` ≠ `cancelled`: розкладу на цю дату може ще не бути (тиждень
// наперед), і мовчання про рейс не робить його скасованим. Той самий принцип,
// що не дає чистити збережене за відсутністю відповіді.
export function getSavedRoutesForUI() {
  const today = getTodayISO();
  return [...trackedRoutes]
    // «Все що пройшло, прибрати» (Вова 18.09). Рейси вчора і раніше вже
    // прибирає `checkTrackNotifications`, але вона кличеться не на кожен показ
    // хабу — тож список не має права показати вчорашнє навіть до її наступного
    // проходу. 🛑 Це ФІЛЬТР ПОКАЗУ, не друге джерело правди: сам запис знімає
    // одна функція, інакше ми б завели два місця, які видаляють рейси.
    .filter(t => t.trackDate >= today)
    .sort((a, b) => (a.trackDate + (a.depTime || '')).localeCompare(b.trackDate + (b.depTime || '')))
    .map(t => {
      const route = routeOnDate(t.routeId, t.trackDate);
      return {
        routeId:   t.routeId,
        trackDate: t.trackDate,
        from:      t.boardingStop  || null,
        to:        t.alightingStop || null,
        title:     t.title || `${t.boardingStop || '?'} → ${t.alightingStop || '?'}`,
        timeStr:   (t.depTime && t.arrTime) ? `${t.depTime} → ${t.arrTime}` : (t.depTime || ''),
        dayLabel:  savedRouteDayLabel(t.trackDate),
        notify:    t.notify !== false,
        state:     !route ? 'unknown' : (route.status === 'cancelled' ? 'cancelled' : 'alive'),
        // Проміжний рейс: показуємо тільки коли є денормалізований повний маршрут
        // (старі записи без fullTitle малюються як звичайні — без падіння).
        isSegment:   t.isSeg === true && !!t.fullTitle,
        fullTitle:   t.fullTitle || '',
        fullTimeStr: t.fullTimeStr || '',
      };
    });
}

// Зняти збереження рейсу (зникає зі списку, відстеження стоп).
//
// 🔴 05.09 — ЕКСПОРТОВАНО для хабу «Збережені» (замовлення Вови: знімати
// збереження прямо в модалці). Саме ця функція, а не `removeTrackedEntry`:
// для автобуса «збереження» = ВІДСТЕЖЕННЯ, і за ним стоїть СЕРВЕРНА push-
// підписка. Прибрати лише локальний запис означало б лишити висячу підписку —
// рейс зник би зі списку, а сповіщення про нього приходили б і далі.
// ➡️ Тому хаб кличе рівно те, що клича вкладка Автобуси: спершу
// `unsubscribeFromPush`, потім видалення запису.
export function unsaveRoute(rid, date, from, to) {
  const entry = findTrackedEntry(rid, from || null, to || null, date);
  if (!entry) return;
  unsubscribeFromPush(entry.routeId, entry.trackDate);
  removeTrackedEntry(entry);   // → saveTrackedRoute → подія → бейдж/модалка оновляться
  checkTrackNotifications(false);
  renderSmartRow();
  renderRouteList();   // оновити закладку рейсу у списку розкладу
}

// Перемкнути нагадування рейсу (дзвіночок). Рейс лишається збереженим.
function toggleRouteReminders(rid, date, from, to) {
  const entry = findTrackedEntry(rid, from || null, to || null, date);
  if (!entry) return;
  // Гейтинг (Етап 2): вмикання сповіщень створює push-підписку → лише залогінені.
  if (entry.notify === false && !isLoggedIn()) { requireAuth('увімкнути сповіщення', () => {}); return; }
  entry.notify = entry.notify === false;   // off→on / on→off
  if (entry.notify) {
    // ⚠️ 16.08 — дзвіночок не має лишатись увімкненим, якщо сервер підписку не
    // прийняв (та сама вада, що з банером «активовано»: інтерфейс обіцяє те,
    // чого не буде). Помилку людині вже пояснив `subscribeToPush` тостом.
    subscribeToPush(rid, entry.title || '', from || null, to || null, date, entry.depTime || null, true)
      .then(res => {
        if (res && res.ok === false) { entry.notify = false; saveTrackedRoute(); }
      });
  } else {
    unsubscribeFromPush(rid, date);
  }
  saveTrackedRoute();   // → подія → бейдж/модалка
}

// Тап по дзвіночку у стані ⚠️: пробуємо реально увімкнути сповіщення.
// Якщо дозвіл відхилено/недоступно — чесно пояснюємо тостом, не вдаючи що ОК.
async function requestPushForSavedRoute(rid, date, from, to) {
  if (!isLoggedIn()) { requireAuth('увімкнути сповіщення', () => {}); return; }
  if (!isPushCapable()) { showToast('Сповіщення недоступні на цьому пристрої'); return; }
  if (Notification.permission === 'denied') {
    showToast('Сповіщення вимкнені в налаштуваннях телефону — увімкни їх, щоб отримувати нагадування');
    return;
  }
  const entry = findTrackedEntry(rid, from || null, to || null, date);
  if (!entry) return;
  // subscribeToPush сам запитає дозвіл (по жесту користувача) і збереже підписку.
  await subscribeToPush(rid, entry.title || '', from || null, to || null, date, entry.depTime || null, true);
  updateBannerBell();   // оновити стан дзвіночка на банері (⚠️ → 🔔 якщо дозвіл надано)
}

// Self-heal: при відкритті Автобусів звіряємо збережені рейси (notify=on, сьогодні+майбутні)
// з реальною push-підпискою і тихо перепідписуємо втрачені. Лише коли дозвіл уже надано —
// без жесту НЕ запитуємо (щоб не зловживати промптом). Upsert ідемпотентний.
function selfHealPushSubscriptions() {
  if (!isPushCapable() || Notification.permission !== 'granted') return;
  const today = getTodayISO();
  for (const t of trackedRoutes) {
    if (t.notify !== false && t.trackDate >= today) {
      subscribeToPush(t.routeId, t.title || '', t.boardingStop || null, t.alightingStop || null, t.trackDate, t.depTime || null);
    }
  }
}

// Б7.3: кнопка-хедер + слайд-модалка «Збережені рейси» прибрані — тепер через
// хаб «Збережені» (saved-hub.js, секція 🚌, реюзує getSavedRoutesForUI+openSavedRouteOnBuses).
// Дані (завантаження + крос-девайс синхрон) і банер лишились — initSavedRoutesHeader нижче.

// Ініціалізація даних відстеження (викликається з app.js при старті). Раніше також
// малювала кнопку-хедер+модалку — прибрано Б7.3, лишилось завантаження+синхрон+банер.
export function initSavedRoutesHeader() {
  // ⚠️ Без `await`: функція кличеться з `init()` поруч із `initBuses()` і нічого не
  // малює сама. Гарантія вже всередині `loadTrackedRoute()` — коли вона відповість,
  // дзвіночок банера підхопить свій стан подією нижче.
  loadTrackedRoute().then(() => updateBannerBell());
  // Банер «сповіщення про рейс активовано» ділить той самий запис — синхронізуємо дзвіночок.
  window.addEventListener('cstl-bus-track-changed', updateBannerBell);
  // Вхід/вихід → перезавантажити відстеження (per-uid) + підтягнути з БД (крос-девайс).
  // Гість → trackedRoutes порожні.
  onAuthChange(async () => {
    // 🛑 `await` ОБОВʼЯЗКОВИЙ, і це не косметика від того, що функція стала
    // асинхронною. `hydrateTrackedFromDB()` ДОПИСУЄ в `trackedRoutes` рейси з інших
    // пристроїв і наприкінці зберігає список. Без очікування він побачив би список
    // ДО завантаження (порожній), дописав у нього своє і зберіг — тобто локальні
    // відстеження цього телефона просто зникли б із памʼяті пристрою.
    await loadTrackedRoute();
    await hydrateTrackedFromDB();
    if (document.getElementById('bus-list')) { renderSmartRow(); renderRouteList(); }
    window.dispatchEvent(new CustomEvent('cstl-bus-track-changed'));
  });
}

export async function initBuses() {
  const el = document.getElementById('buses-content');
  if (!el) return;

  loadPrefs();
  // 🔴 25.08 — ПЕРСОНАЛЬНА ЧАСТИНА ОКРЕМОЮ ГІЛКОЮ, І ЦЕ НЕ СТИЛЬ.
  //
  // 🛑 `await` тут, перед усім тілом, був би вадою: Автобуси — ЄДИНА вкладка, що
  // малюється з локального файлу і працює офлайн. Поставити її залежність від
  // відновлення сесії означало б у найгіршому разі тримати розклад порожнім до межі
  // часу — тобто зламати офлайн заради підсвітки. Розклад НЕ персональний; чекати
  // мусить лише те, що персональне.
  //
  // 🔴 ЩО САМЕ ЛОМАЛОСЬ, І ЧОМУ ЦЕ НАЙТИХІША З УСІХ ЗНАЙДЕНИХ СЬОГОДНІ ВАД.
  // `selfHealPushSubscriptions()` перепідписує втрачені push і кличеться РІВНО ТУТ,
  // один раз за запуск. Він ходить по `trackedRoutes` — а той на холодному старті
  // порожній, бо ще невідомо, хто зайшов. Тобто цикл крутився ВХОЛОСТУ, і другого
  // шансу не було: `onAuthChange` нижче перечитує відстеження, але самолікування
  // звідти НЕ кличе.
  // ➡️ Наслідок для людини: підписка на «твій рейс виїхав» тихо лишалась мертвою —
  // ні помилки, ні тосту, просто сповіщення не приходить. Рівно той клас, що
  // «єдиний шлях, який МОВЧКИ не працює» (HOT_RULES №12).
  loadTrackedRoute().then(() => {
    selfHealPushSubscriptions();   // перепідписати втрачені push (тихо, лише якщо дозвіл є)
    // Список уже намальований розкладом — тепер у ньому проступає ВІДСТЕЖУВАНЕ.
    if (document.getElementById('bus-list')) { renderSmartRow(); renderRouteList(); }
  });
  flushPendingUnsub();           // догнати скасування що не пройшли (напр. були офлайн)

  // Створюємо overlay дропдауна один раз (position: fixed — фіксована позиція)
  if (!document.getElementById('bs-dropdown')) {
    const dd = document.createElement('div');
    dd.id        = 'bs-dropdown';
    dd.className = 'bs-dropdown';
    dd.hidden    = true;
    document.body.appendChild(dd);
  }

  if (!document.getElementById('bus-track-banner')) {
    const banner = document.createElement('div');
    banner.id        = 'bus-track-banner';
    banner.className = 'bus-track-banner';
    banner.innerHTML = `
      <div class="btb-main">
        <div class="btb-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="rgba(0,0,0,0.75)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
          <span class="btb-check">✓</span>
        </div>
        <div class="btb-content">
          <div class="btb-route"></div>
          <div class="btb-label"></div>
        </div>
        <button class="btb-bell sr-bell sr-bell--on" type="button" aria-label="Нагадування">${SR_BELL_ON_SVG}</button>
      </div>
      <div class="btb-hint">Сповіщення про рейс активовано</div>`;
    document.body.appendChild(banner);
    // Свайп вниз — закрити банер
    let _swipeStartY = 0;
    banner.addEventListener('touchstart', e => {
      _swipeStartY = e.touches[0].clientY;
      // Зупиняємо авто-таймер поки тримають банер
      if (_bannerHideTimer) { clearTimeout(_bannerHideTimer); _bannerHideTimer = null; }
      banner.style.transition = 'none'; // точне слідування за пальцем без затримки
    }, { passive: true });
    banner.addEventListener('touchmove', e => {
      const dy = e.touches[0].clientY - _swipeStartY;
      if (dy > 0) banner.style.transform = `translateX(-50%) translateY(${dy}px) scale(1)`;
    }, { passive: true });
    const _onBannerRelease = (dy) => {
      if (dy > 40) {
        // Плавно ховаємо вниз
        // 🔴 15.08 — крива береться з SHEET_EASE, а не вписується числом.
        // Було `0.4,0,1,1` — це рівно `ease-in`: рух ПОЧИНАЄТЬСЯ повільно,
        // тобто банер перші кадри стоїть після того, як палець уже відпустили.
        // Рівно цю криву з рівно цим підписом прибрали зі `style/buses.css:1642`
        // 12.08 — той прохід дивився CSS і не дивився JS. Прибирання з DOM
        // зрівняне з тривалістю (було 260 при 250 — банер 10мс висів нерухомий).
        banner.style.transition = `transform 250ms ${SHEET_EASE}`;
        banner.style.transform = `translateX(-50%) translateY(${dy + 80}px) scale(0.85)`;
        setTimeout(() => { banner.style.transition = ''; hideBanner(); }, 250);
      } else {
        // Плавно повертаємо на місце
        banner.style.transition = 'transform 0.3s cubic-bezier(0.22,1,0.36,1)';
        banner.style.transform = '';
        // Після snap-back скидаємо inline-transition щоб стандартна CSS-анімація зникнення не ламалась
        setTimeout(() => { banner.style.transition = ''; }, 320);
        _bannerHideTimer = setTimeout(() => { hideBanner(); _bannerHideTimer = null; }, 3500);
      }
    };
    banner.addEventListener('touchend', e => {
      _onBannerRelease(e.changedTouches[0].clientY - _swipeStartY);
    });
    banner.addEventListener('touchcancel', () => { _onBannerRelease(0); });
    // Дзвіночок на банері: вмикає/вимикає push-нагадування для показаного рейсу.
    // Рейс лишається відстежуваним (це лише сповіщення). Верхній напис і іконка
    // оновлюються, банер тримаємо видимим щоб користувач побачив зміну.
    const _btbBell = banner.querySelector('.btb-bell');
    if (_btbBell) _btbBell.addEventListener('click', async e => {
      e.stopPropagation();
      if (!_bannerEntry) return;
      const from = _bannerEntry.boardingStop || null;
      const to   = _bannerEntry.alightingStop || null;
      if (_btbBell.classList.contains('sr-bell--warn')) {
        await requestPushForSavedRoute(_bannerEntry.routeId, _bannerEntry.trackDate, from, to);
      } else {
        toggleRouteReminders(_bannerEntry.routeId, _bannerEntry.trackDate, from, to);
      }
      updateBannerBell();
      if (_bannerHideTimer) { clearTimeout(_bannerHideTimer); }
      _bannerHideTimer = setTimeout(() => { hideBanner(); _bannerHideTimer = null; }, 4000);
    });
  }

  // Закривати дропдаун при кліку поза ним
  document.addEventListener('click', e => {
    const dd = document.getElementById('bs-dropdown');
    if (!dd || dd.hidden) return;
    if (!dd.contains(e.target) &&
        e.target.id !== 'bs-from-input' &&
        e.target.id !== 'bs-to-input') {
      closeDropdown();
    }
  }, true);

  // 🔴 19.09 — КІСТЯК ДО ПОХОДУ ПО РОЗКЛАД.
  // Файл локальний, але на селі й він їде секунди: до цього рядка вкладка
  // лишалась порожньою весь цей час. Форма — банер найближчого рейсу + рядки з
  // часом, тобто рівно те, що приїде (`tests/tools/skeleton-shapes.mjs`:
  // банер 362×168, картка рейсу 390×110).
  paintLoading(el, 4, true, 'buses');

  try {
    // 🔴 24.09 — `?v=` ПРИБРАНО. Тут стояв cache-bust кожну хвилину:
    // `?v=${Math.floor(Date.now() / 60000)}`. Адреса мінялась щохвилини, тож ні
    // `ETag`, ні `304`, ні кеш Service Worker не спрацьовували жодного разу —
    // файл на **814 КБ** їхав мобільним інтернетом наново при кожному відкритті
    // вкладки в нову хвилину. Це на селі не дрібниця.
    // 🔑 Свіжість від цього не постраждала і не могла: `sw.js` тримає весь
    // `data/*.json` на «мережа першою» (`sw.js:239`), тобто запит однаково йде
    // в мережу, а кеш — лише запасний шлях при обриві. Cache-bust тут не давав
    // свіжості, він лише забороняв серверу відповісти «не змінилось».
    // 📐 Джерело оновлюється кілька разів на добу (`vopas-parser`), а качалось
    // щохвилини.
    // ⚠️ Заразом зникла розбіжність двох точок входу: капсула на Громаді
    // (`home-caps.js:444`) ходить за тим самим файлом БЕЗ `?v=` — тобто вона й
    // вкладка бачили різні копії того самого розкладу.
    const res = await fetch('./data/schedule.json');
    if (!res.ok) throw new Error(res.status);
    busData = await res.json();
    // 🔑 22.08 — назви зупинок зводимо до наших ОДРАЗУ ПРИ ЗАВАНТАЖЕННІ, одним
    // місцем. Тут раніше лежала власна табличка з двох рядків «для старого кешу»,
    // а поруч, у normalizeStopName, жило друге правило про ті самі назви. Поки
    // вони не збігались, «Хромяків» і «Мительно» не знаходились ніде — ні в
    // пошуку, ні в капсулі. Тепер правда одна (core/settlements.js), і вона
    // застосована до даних, а не до кожного порівняння окремо: список зупинок,
    // шкала руху й підпис на екрані показують ту саму назву, що й профіль.
    const allDays = busData?.days ? Object.values(busData.days) : (busData ? [busData] : []);
    allDays.forEach(day => (day.routes || []).forEach(r =>
      (r.stops || []).forEach(s => { s.name = canonicalPlace(s.name); })
    ));
  } catch {
    busData = null;
  }

  if (!busData) {
    el.innerHTML = '<div class="empty-state">Розклад тимчасово недоступний</div>';
    return;
  }

  el.innerHTML = `
    <div id="bus-week-strip" class="bus-week-strip"></div>
    <div id="bus-search-panel" class="bus-search"></div>
    <div id="bus-smart-row" class="bus-smart-row"></div>
    <div id="bus-list" class="bus-list"></div>
    <div id="buses-updated-row" class="buses-updated"></div>
  `;

  busDay = getTodayISO();
  renderSearchPanel();
  renderWeekStrip();
  renderSmartRow();
  renderRouteList();
  // Затримка після сплеш-екрану (3500мс показ + 600мс fade + 100мс буфер)
  setTimeout(() => checkTrackNotifications(), 4200);

  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    renderSmartRow();
    renderRouteList();
    checkTrackNotifications();
  }, 60_000);
}
