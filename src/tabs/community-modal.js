// src/tabs/community-modal.js
// Bottom-sheet модалка «Нове оголошення на Дошці громади» — ТІЛЬКИ маркетплейс.
//
//   🛒 Оголошення (board) — категорія + текст + фото + контакт + ім'я
//
// Тип 💬 Розмова (chat) прибрано 01.07.2026 — обговорення створюються
// з вкладки «Чати» → «Обговорення» (overlay). Так Дошка = чистий маркетплейс.

import { showToast, escapeHtml, containsProfanity, compressImage, autoGrowTextarea, formatPrice, fullName } from '../core/utils.js';
import { submitPost, updateBoardPost, isSupabaseReady, logEvent, getAnonId } from '../core/supabase.js';
import { uploadBlobWithRetry } from '../core/upload.js';   // повтор upload при збої (blob уже стиснуто для прев'ю)
import { isLoggedIn, currentUserName, getProfile, currentUserId } from '../core/auth.js';
import { SETTLEMENTS, COMMUNITY_ALL, COMMUNITY_ALL_LABEL } from '../core/settlements.js';
import { openModal } from '../core/modal.js';
import { createDraftStore } from '../core/draft.js';   // страховка від утрати набраного
// Таксономія категорій (id/label/колір/векторна іконка) — спільний модуль, єдине джерело.
import { BOARD_CATEGORIES, catShort, categoryHasPrice } from '../core/board-categories.js';
import { keepKeyboardOnTap } from '../core/keyboard.js';   // кнопка з першого тапу при відкритій клавіатурі (09.10)
import { ICONS } from '../core/icons.js';
import { openMyAds } from './board-chat.js';   // екран успіху веде до своїх оголошень (20.12); цикл імпортів безпечний — виклик лише на тап

// Вектор-олівець у заголовку модалки — спільна іконка з core/icons.js (дедуп,
// раніше локальна копія EDIT_ICON_SVG з board.js; icons.js не створює циклу,
// на відміну від прямого імпорту з board.js).

// Д-6: векторний пін локації в прев'ю — мірор board.js PIN_ICON_SVG/renderLoc (не імпортуємо
// з board.js через циклічний імпорт). Щоб прев'ю показувало локацію так само, як реальна картка.
const PIN_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
function renderPreviewLoc(loc, extraClass = '') {
  if (!loc) return '';
  const label = loc === COMMUNITY_ALL ? COMMUNITY_ALL_LABEL : loc;
  // Внутрішній span — дзеркало `renderLoc` у board.js (потрібен для обрізки трикрапкою).
  return `<span class="cm-board-loc${extraClass ? ' ' + extraClass : ''}">${PIN_ICON_SVG}<span class="cm-board-loc-t">${escapeHtml(label)}</span></span>`;
}

// Д-24: маска українського номера — завжди префікс +380, далі рівно 9 цифр,
// формат "+380 XX XXX XX XX". Приймає будь-який ввід (+380…, 0XX…, XX…) → нормалізує.
function maskUaPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.startsWith('380')) d = d.slice(3);
  else if ('380'.startsWith(d)) d = '';         // d = '', '3' або '38' — залишок префікса при backspace, НЕ user-цифри
  else if (d.startsWith('0')) d = d.slice(1);   // ввели 0XX… — прибираємо провідний 0
  d = d.slice(0, 9);                             // рівно 9 цифр після 380
  let out = '+380';
  if (d.length)     out += ' ' + d.slice(0, 2);
  if (d.length > 2) out += ' ' + d.slice(2, 5);
  if (d.length > 5) out += ' ' + d.slice(5, 7);
  if (d.length > 7) out += ' ' + d.slice(7, 9);
  return out;
}
// Скільки значущих цифр введено (після 380) — 0 = лише префікс, 9 = повний номер.
function phoneDigits(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.startsWith('380')) d = d.slice(3);
  else if ('380'.startsWith(d)) d = '';         // залишок префікса (38/3/'') — 0 user-цифр
  else if (d.startsWith('0')) d = d.slice(1);
  return Math.min(d.length, 9);
}

// ── Підсвітка невалідного поля (аудит Д-В4, 30.07) ──────────────────────────
// Що вже було правильно: кожна перевірка при submit кличе `.focus()` на потрібному
// полі, а для чіпів — `scrollIntoView`. Тобто «фокус не переїжджає» — неправда.
// Чого бракувало: людина НЕ БАЧИЛА, яке саме поле винне. Тост висить угорі екрана, а
// у формі сім полів; при відкритій клавіатурі видно два-три з них, і фокус — єдина
// підказка, яку легко не помітити.
// Тому: червона рамка на самому полі + докрутити його у видиму зону. Знімається на
// першому ж вводі — щоб форма не «сварилась» поки людина виправляє.
function markInvalid(el) {
  if (!el) return;
  el.classList.add('bm-invalid');
  el.setAttribute('aria-invalid', 'true');
  // `block: 'center'` — у листі подачі поле може бути під липкою шапкою або під
  // клавіатурою; центр надійніший за `nearest`.
  try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
  el.focus();
}
function clearInvalid(el) {
  if (!el) return;
  el.classList.remove('bm-invalid');
  el.removeAttribute('aria-invalid');
}

// 🆕 04.09 — ПІДПИС ОГОЛОШЕННЯ ПОКАЗУЄ ІМʼЯ **І ПРІЗВИЩЕ** (замовлення Вови).
// Раніше тут різалось до першого слова (`firstNameOnly`) — саме на це Вова й
// скаржився: «автор пише просто імʼя, а треба, щоб писав імʼя та прізвище».
// 🛑 'Житель' — службова заглушка, а не справжнє імʼя: вважаємо її порожньою,
// щоб вона не підставлялась замість імені, яке ще не приїхало. Ця частина
// поведінки лишилась незмінною.
function realNameOrEmpty(full) {
  const s = String(full || '').trim();
  return s === 'Житель' ? '' : s;
}

// Імʼя для підпису оголошення = повне імʼя з акаунта.
function accountAuthorName() {
  return realNameOrEmpty(currentUserName()) || 'Житель';
}

// compressImage винесено у core/utils.js (спільна з «Стрічкою»). Дошка стискає
// до 800px/0.78 (менші картки-оголошення), тому виклик з явними параметрами.

// 🔴 07.08 — ЧЕРНЕТКА ПОДАЧІ ОГОЛОШЕННЯ (аудит Дошки під MVP, знахідка C-1).
// Модалка відкривається `dismissible` за замовчуванням: закрити її можна тапом по
// фону, свайпом вниз і ✕. До цієї зміни будь-який із трьох способів стирав набране
// НАЗАВЖДИ і без питання — а це найдовша форма застосунку (у живій базі трапляються
// описи на 1296 символів). Композер «Стрічки» ту саму страховку має з 27.07; тут її
// просто не було.
// ⚠️ Ключ ОДИН на форму (без id): оголошення подають по одному, на відміну від
// «Стрічки», де чернетка окрема на кожну спільноту.
// ⚠️ ФОТО НЕ ЗБЕРІГАЮТЬСЯ — вибране фото це `File`/`blob:` у памʼяті вкладки, у
// сховище його не покласти (потрібен IndexedDB — окрема робота). Тому в тості
// відновлення прямо сказано, що фото треба додати ще раз: краще чесно, ніж мовчки
// недорахувати. Той самий підхід у «Стрічці».
const draftStore = createDraftStore(
  'cstl_bd_draft',
  // Що вважати непорожньою чернеткою. Локацію свідомо НЕ рахуємо: вона має значення
  // за замовчуванням («Вся Олицька громада»), тож сама по собі не означає, що людина
  // почала писати — інакше чернетка створювалась би від самого відкриття форми.
  d => !!((d.title || '').trim() || (d.text || '').trim() || d.category
          || (d.price || '').trim() || d.negotiable),
);

export function openBoardModal(opts = {}) {
  if (document.querySelector('.app-modal--board-compose')) return;

  // Д-3: режим редагування — відкрито з «Мої оголошення» з наявним постом.
  const editPost = opts.editPost || null;
  const isEdit = !!editPost;
  const submitLabel = isEdit ? 'Зберегти зміни' : 'Опублікувати';

  // Стан форми — тільки поля оголошення (chat/tagsRaw видалено).
  // У edit-режимі префіл з поста; інакше — дефолти нового оголошення.
  const state = {
    text: isEdit ? (editPost.text || '') : '',
    photos: isEdit && Array.isArray(editPost.photos) ? editPost.photos.filter(Boolean) : [],
    uploadingCount: 0,  // скільки фото зараз заливаються у Storage — блокує submit
    author: isEdit ? (editPost.author || accountAuthorName()) : accountAuthorName(),
    category: isEdit ? (editPost.category || '') : '',   // Д-23: без автовибору для нового
    contact: isEdit && editPost.contact ? maskUaPhone(editPost.contact) : '+380',   // Д-24
    title: isEdit ? (editPost.title || '') : '',
    location: isEdit ? (editPost.location || COMMUNITY_ALL) : COMMUNITY_ALL,   // Д-10
    // 🆕 28.07 (потік 2): ціна — НЕОБОВʼЯЗКОВА (пряма вимога Вови: оголошення має
    // виглядати чітко і з нею, і без неї). Тримаємо РЯДКОМ, а не числом: поле може
    // бути порожнім, а порожній рядок і 0 — це різні речі («не вказано» vs «безкоштовно»).
    // ⚠️ База віддає numeric рядком «1500.00» — прибираємо копійки, якщо їх нема,
    // інакше у полі редагування стояло б «1500.00» замість «1500».
    price: isEdit && editPost.price != null ? String(editPost.price).replace(/\.00$/, '') : '',
    // «Договірна» — окреме поле в базі (`posts.price_negotiable`). Взаємовиключне з числом.
    negotiable: isEdit ? !!editPost.price_negotiable : false,
  };

  // ── Відновлення чернетки (лише для НОВОГО оголошення) ──
  // ⚠️ Читаємо ДО першого рендеру: розмітка форми будується зі `state`, тож підмінити
  // значення треба раніше, ніж вона з'явиться на екрані. Інакше довелось би окремо
  // заповнювати кожне поле в DOM — і воно роз'їхалось би з прев'ю.
  const restored = isEdit ? null : draftStore.read();
  if (restored) {
    // Явний перелік полів, а НЕ `Object.assign(state, restored)`: чернетка приходить
    // зі сховища, тобто ззовні. Розсипати її по стану цілком означало б дозволити
    // старій (або зіпсованій) версії підкласти поле, якого форма не чекає — зокрема
    // `photos`, які там завжди порожні, і `uploadingCount`, що заблокував би відправку.
    state.title      = restored.title      ?? state.title;
    state.text       = restored.text       ?? state.text;
    state.category   = restored.category   ?? state.category;
    state.price      = restored.price      ?? state.price;
    state.negotiable = !!restored.negotiable;
    state.location   = restored.location   ?? state.location;
    state.contact    = restored.contact    ?? state.contact;
  }
  // 🆕 07.11 — ВХІД ІЗ КАТЕГОРІЄЮ. Порожня Дошка показує приклади «Продам · Куплю ·
  // Віддам · Шукаю», і тап по прикладу відкриває форму з ним уже вибраним. Перебиває
  // і чернетку: людина щойно сказала, ЩО хоче подати, — це свіжіше за старий вибір.
  if (!isEdit && opts.category && BOARD_CATEGORIES.some(c => c.id === opts.category)) {
    state.category = opts.category;
  }

  // Запис відкладений: `renderPreview()` кличеться на КОЖНЕ натискання клавіші, а
  // запис у сховище — синхронна операція з серіалізацією. 400мс достатньо, щоб не
  // писати на кожну літеру, і замало, щоб людина встигла закрити модалку між
  // останнім символом і збереженням.
  let draftTimer = null;
  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      draftStore.write('', {
        title: state.title, text: state.text, category: state.category,
        price: state.price, negotiable: state.negotiable,
        location: state.location, contact: state.contact,
        // Самі фото зберегти неможливо (див. коментар до `draftStore`), але ФАКТ
        // їх наявності — можна. Без нього тост після відновлення або мовчав би про
        // втрачені знімки, або лякав ними тих, хто фото й не додавав.
        hadPhotos: state.photos.some(Boolean),
      });
    }, 400);
  }

  const bodyHtml = `
    <div class="cm-board-modal-head">
      <h3 class="cm-board-modal-title">${isEdit ? 'Редагувати оголошення' : 'Нове оголошення'}</h3>
      <p class="cm-board-modal-sub">${isEdit ? 'Змініть потрібні поля.' : 'Заповніть поля нижче.'}</p>
    </div>

    <form id="cm-board-modal-form" novalidate>
      <!-- Динамічна частина -->
      <div id="bm-dynamic"></div>

      <!-- LIVE-preview -->
      <div class="bm-preview-section" id="bm-preview-section">
        <div class="bm-preview-label">Як виглядатиме на дошці</div>
        <div class="bm-preview-canvas" id="bm-preview-canvas"></div>
      </div>

      <button class="cm-board-submit" type="submit">${submitLabel}</button>
      <p class="cm-board-hint">${isEdit
        ? 'Зміни збережуться. Якщо оголошення ще не автопублікується — піде на повторну перевірку.'
        : 'Запит йде модератору. Після перевірки зʼявиться на дошці.'}</p>
    </form>
  `;

  // chrome (backdrop/панель/handle/close/свайп) — спільний примітив core/modal.js (Потік C1/C2).
  // onClose — прибирає blob: URL фото незалежно від того, ЯК модалку закрили.
  const { close, el: wrap } = openModal({
    bodyHtml,
    variant: 'sheet',
    className: 'app-modal--board-compose',
    onClose: () => state.photos.forEach(p => { if (p && p.startsWith('blob:')) URL.revokeObjectURL(p); }),
  });

  // Д-17: лінія-роздільник під липкою шапкою з'являється лише коли контент почав скролитись
  // під неї (при повністю відкритій нескроленій модалці лінія візуально зайва — фідбек Вови).
  const sheetEl = wrap.querySelector('.app-modal-sheet');
  if (sheetEl) {
    const syncScrolled = () => sheetEl.classList.toggle('is-scrolled', sheetEl.scrollTop > 2);
    sheetEl.addEventListener('scroll', syncScrolled, { passive: true });
    syncScrolled();
  }

  // ── Рендер полів оголошення ──
  const dynamicEl = wrap.querySelector('#bm-dynamic');

  function renderBoardFields() {
    dynamicEl.innerHTML = `
      <div class="bm-section">
        <label class="bm-label">Категорія <span class="bm-label-req">*</span></label>
        <div class="bm-chips" id="bm-chips">
          ${BOARD_CATEGORIES.map(c => `
            <button type="button" class="bm-chip${c.id === state.category ? ' active' : ''}" data-cat="${c.id}">
              <span class="bm-chip-emoji cat-c-${c.color}">${c.icon}</span>
              <span class="bm-chip-label">${escapeHtml(c.label)}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="bm-section">
        <label class="bm-label" for="bm-title">Заголовок <span class="bm-label-req">*</span>
          <!-- 30.07 (аудит Д-В4): лічильник. Межа 80 символів була, а показника не було —
               при досягненні межі поле просто «перестає писати», і це читається як
               поламана клавіатура, а не як обмеження. -->
          <span class="bm-label-count" id="bm-title-count">${state.title.length}/80</span>
        </label>
        <input class="cm-board-input cm-board-input--small" id="bm-title" type="text" maxlength="80" required placeholder="Напр. Продам мотоцикл" value="${escapeHtml(state.title)}">
      </div>

      <div class="bm-section" id="bm-price-section"${categoryHasPrice(state.category) ? '' : ' hidden'}>
        <label class="bm-label" for="bm-price">Ціна <span class="bm-label-hint">(необов'язково)</span></label>
        <div class="bm-price-field">
          <input class="cm-board-input cm-board-input--small" id="bm-price" type="text" inputmode="decimal" size="12" placeholder="напр. 2500" value="${escapeHtml(isFreePrice() ? '' : state.price)}"${state.negotiable || isFreePrice() ? ' disabled' : ''}>
          <span class="bm-price-cur">₴</span>
        </div>
        <div class="bm-price-opts">
          <label class="bm-negot">
            <input type="checkbox" id="bm-negotiable"${state.negotiable ? ' checked' : ''}>
            <span>Договірна</span>
          </label>
          <label class="bm-negot">
            <input type="checkbox" id="bm-free"${isFreePrice() ? ' checked' : ''}>
            <span>Безкоштовно</span>
          </label>
        </div>
        <p class="bm-label-hint bm-price-note">Порожньо — ціни на картці не буде.</p>
      </div>

      <div class="bm-section">
        <label class="bm-label" for="bm-location">Локація</label>
        <select class="cm-board-input cm-board-input--small" id="bm-location">
          <option value="${escapeHtml(COMMUNITY_ALL)}"${state.location === COMMUNITY_ALL ? ' selected' : ''}>${escapeHtml(COMMUNITY_ALL_LABEL)}</option>
          ${SETTLEMENTS.map(s => `<option value="${escapeHtml(s)}"${state.location === s ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}
        </select>
      </div>

      <div class="bm-section">
        <label class="bm-label" for="bm-text">Опис</label>
        <textarea class="cm-board-input" id="bm-text" rows="4" placeholder="Що хочете повідомити громаді?" required>${escapeHtml(state.text)}</textarea>
      </div>

      <div class="bm-section">
        <label class="bm-label">Фото <span class="bm-label-hint">(необов'язково, до 5)</span></label>
        ${photoSlotsHtml()}
      </div>

      <div class="bm-section">
        <label class="bm-label" for="bm-contact">Телефон <span class="bm-label-hint">(необов'язково)</span></label>
        <input class="cm-board-input cm-board-input--small" id="bm-contact" type="tel" size="18" placeholder="+380 XX XXX XX XX" inputmode="tel" value="${escapeHtml(state.contact)}">
      </div>

      <div class="bm-section">
        <label class="bm-label">Ім'я</label>
        <div class="bm-author-fixed" id="bm-author-fixed"><span class="bm-author-ic">${ICONS.user}</span><span class="bm-author-name">${escapeHtml(state.author)}</span></div>
      </div>
    `;

    // Категорії
    dynamicEl.querySelectorAll('.bm-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        dynamicEl.querySelectorAll('.bm-chip').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.category = btn.dataset.cat;
        syncPriceVisibility();
        renderPreview();
      });
    });
    // Заголовок
    dynamicEl.querySelector('#bm-title')?.addEventListener('input', e => {
      state.title = e.target.value;
      // Лічильник 0/80 (аудит Д-В4) — оновлюємо тут, поруч зі станом, щоб не з'явилось
      // другого місця правди про довжину.
      const cnt = dynamicEl.querySelector('#bm-title-count');
      if (cnt) {
        cnt.textContent = `${state.title.length}/80`;
        cnt.classList.toggle('bm-label-count--full', state.title.length >= 80);
      }
      clearInvalid(e.target);
      renderPreview();
    });
    // Ціна — пускаємо лише цифри і ОДНУ крапку, максимум 2 знаки після неї.
    // Кома → крапка: на iOS цифрова клавіатура дає українську кому, а база чекає крапку.
    // Чистимо просто в полі (а не тільки перед відправкою), щоб людина одразу бачила,
    // що саме буде збережено — і прев'ю не показувало те, чого сервер не прийме.
    dynamicEl.querySelector('#bm-price')?.addEventListener('input', e => {
      let v = e.target.value.replace(/,/g, '.').replace(/[^\d.]/g, '');
      const parts = v.split('.');
      if (parts.length > 1) v = `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}`;
      e.target.value = v;
      state.price = v;
      // Вписав число — обидві галочки знімаються. Це НЕ примха інтерфейсу: сервер
      // робить те саме (`if v_price is not null then v_negot := false`), і якби клієнт
      // лишив галочку стояти, вона б висіла у формі, а в базу не потрапила.
      if (v) {
        state.negotiable = false;
        const cbN = dynamicEl.querySelector('#bm-negotiable');
        const cbF = dynamicEl.querySelector('#bm-free');
        if (cbN) cbN.checked = false;
        if (cbF) cbF.checked = false;
      }
      renderPreview();
    });
    dynamicEl.querySelector('#bm-negotiable')?.addEventListener('change', e => {
      setPriceMode(e.target.checked ? 'negot' : 'num');
    });
    dynamicEl.querySelector('#bm-free')?.addEventListener('change', e => {
      setPriceMode(e.target.checked ? 'free' : 'num');
    });
    // Локація
    dynamicEl.querySelector('#bm-location')?.addEventListener('change', e => {
      state.location = e.target.value;
      renderPreview();
    });
    // Опис
    dynamicEl.querySelector('#bm-text')?.addEventListener('input', e => {
      state.text = e.target.value;
      clearInvalid(e.target);   // 30.07: форма перестає «сваритись» одразу як почали виправляти
      renderPreview();
    });
    // Контакт (телефон) — маска +380 XX XXX XX XX (Д-24)
    dynamicEl.querySelector('#bm-contact')?.addEventListener('input', e => {
      e.target.value = maskUaPhone(e.target.value);   // форматуємо + обмежуємо к-сть цифр
      state.contact = e.target.value;
      clearInvalid(e.target);
      renderPreview();
    });
    syncPriceVisibility();
    bindPhotoSlots();
  }

  // «Безкоштовно» — це НЕ окреме поле в базі, а ціна 0. Тому окремого стану не заводимо:
  // ознака виводиться з самої ціни. Один стан = нема чому розсинхронитись.
  // ⚠️ Порівнюємо ЧИСЛОМ, а не рядком: база віддає numeric як «0.00», і `=== '0'`
  // мовчки не спрацював би при редагуванні вже збереженого безкоштовного оголошення.
  function isFreePrice() {
    return state.price !== '' && Number(state.price) === 0;
  }

  // Три взаємовиключні стани ціни: число · «Договірна» · «Безкоштовно».
  // ОДИН вхід на всі переходи — інакше три обробники по-різному уявляли б, що саме
  // зараз стоїть, і рано чи пізно розійшлись би (класична хвороба двох джерел правди).
  function setPriceMode(mode) {   // 'num' | 'negot' | 'free'
    const inp = dynamicEl.querySelector('#bm-price');
    const cbN = dynamicEl.querySelector('#bm-negotiable');
    const cbF = dynamicEl.querySelector('#bm-free');
    state.negotiable = mode === 'negot';
    // 'free' → 0 (саме так «безкоштовно» лежить у базі); 'negot' і 'num' → порожньо
    // (у режимі 'num' людина щойно зняла галочку і вписуватиме число сама).
    state.price = mode === 'free' ? '0' : '';
    if (inp) {
      if (mode !== 'num') inp.value = '';
      inp.disabled = mode !== 'num';
    }
    if (cbN) cbN.checked = mode === 'negot';
    if (cbF) cbF.checked = mode === 'free';
    renderPreview();
  }

  // 🆕 28.07 — поле «Ціна» видно ЛИШЕ для категорій, де ціна має сенс
  // (`PRICE_CATEGORIES` = дзеркало серверного `v_price_cats`).
  // ⚠️ Ховаючи поле, СТИРАЄМО і значення. Інакше вийшов би найгірший з можливих
  // сценаріїв: людина вписала ціну під «Продам», перемкнула на «Віддам», прев'ю
  // показало б ціну — а база при збереженні мовчки її витерла б (там саме такий гейт).
  // Тобто застосунок пообіцяв би те, чого не збереже.
  function syncPriceVisibility() {
    const sec = dynamicEl.querySelector('#bm-price-section');
    if (!sec) return;
    const ok = categoryHasPrice(state.category);
    sec.hidden = !ok;
    if (!ok && (state.price || state.negotiable)) {
      state.price = '';
      state.negotiable = false;
      const inp = dynamicEl.querySelector('#bm-price');
      if (inp) { inp.value = ''; inp.disabled = false; }
      const cb = dynamicEl.querySelector('#bm-negotiable');
      if (cb) cb.checked = false;
    }
  }

  function photoSlotsHtml(count = 5) {
    return `
      <div class="bm-photos" id="bm-photos">
        ${Array.from({length: count}, (_, i) => `
          <label class="bm-photo-slot${state.photos[i] ? ' filled' : ''}" data-idx="${i}" ${state.photos[i] ? `style="background-image:url('${state.photos[i]}')"` : ''}>
            <input type="file" accept="image/*" hidden>
            <span class="bm-photo-plus${state.photos[i] ? ' bm-photo-remove' : ''}">${state.photos[i] ? '✕' : '＋'}</span>
          </label>
        `).join('')}
      </div>
    `;
  }

  function bindPhotoSlots() {
    dynamicEl.querySelectorAll('.bm-photo-slot').forEach(slot => {
      const input = slot.querySelector('input[type="file"]');
      const idx = parseInt(slot.dataset.idx, 10);
      input.addEventListener('change', async () => {
        const file = input.files[0];
        if (!file) return;

        let blob;
        try {
          blob = await compressImage(file, 800, 0.78);
        } catch {
          showToast('Не вдалось обробити фото', 3000);
          return;
        }
        const localUrl = URL.createObjectURL(blob);
        state.photos[idx] = localUrl;
        slot.classList.add('filled', 'uploading');
        slot.style.backgroundImage = `url("${localUrl}")`;
        slot.querySelector('.bm-photo-plus').textContent = '✕';
        slot.querySelector('.bm-photo-plus').classList.add('bm-photo-remove');
        renderPreview();

        state.uploadingCount++;
        updateSubmitState();
        const { url, error } = await uploadBlobWithRetry(blob);
        state.uploadingCount--;
        updateSubmitState();

        if (error || !url) {
          showToast('Не вдалось зберегти фото — спробуй ще раз', 3500);
          URL.revokeObjectURL(localUrl);
          state.photos[idx] = null;
          slot.classList.remove('filled', 'uploading');
          slot.style.backgroundImage = '';
          const span = slot.querySelector('.bm-photo-plus');
          span.textContent = '＋';
          span.classList.remove('bm-photo-remove');
          input.value = '';
          renderPreview();
          return;
        }

        if (state.photos[idx] === localUrl) {
          state.photos[idx] = url;
          slot.classList.remove('uploading');
        }
        URL.revokeObjectURL(localUrl);
      });
      slot.querySelector('.bm-photo-plus').addEventListener('click', e => {
        if (slot.classList.contains('filled')) {
          e.preventDefault();
          const old = state.photos[idx];
          if (old && old.startsWith('blob:')) URL.revokeObjectURL(old);
          state.photos[idx] = null;
          slot.classList.remove('filled', 'uploading');
          slot.style.backgroundImage = '';
          const span = slot.querySelector('.bm-photo-plus');
          span.textContent = '＋';
          span.classList.remove('bm-photo-remove');
          input.value = '';
          renderPreview();
        }
      });
    });
  }

  // Disable кнопки «Опублікувати» поки хоч одне фото вантажиться у Storage
  function updateSubmitState() {
    const btn = wrap.querySelector('.cm-board-submit');
    if (!btn) return;
    if (state.uploadingCount > 0) {
      btn.disabled = true;
      btn.textContent = `Завантаження фото…`;
    } else {
      btn.disabled = false;
      btn.textContent = submitLabel;
    }
  }

  // ── LIVE-preview ──
  const previewCanvas = wrap.querySelector('#bm-preview-canvas');

  function renderPreview() {
    // 🔴 07.08 — ЗБЕРЕЖЕННЯ ЧЕРНЕТКИ ЖИВЕ САМЕ ТУТ, і це не випадковість.
    // `renderPreview()` уже кличеться після КОЖНОЇ зміни будь-якого поля (категорія,
    // заголовок, ціна, договірна, локація, опис, контакт — вісім обробників). Вішати
    // збереження на кожен із них означало б вісім місць, які роз'їдуться при першій же
    // новій властивості форми. Тут — одна точка, яку неможливо забути.
    // ⚠️ Тільки для НОВОГО оголошення: у режимі редагування чернетка не потрібна
    // (текст уже збережений у базі) і зашкодила б — підставилась би в наступне нове.
    if (!isEdit) saveDraftSoon();
    // Д-23: поки категорію не обрано (state.category === '') — приглушений плейсхолдер-тег.
    const cat = state.category ? BOARD_CATEGORIES.find(c => c.id === state.category) : null;
    const catHtml = cat
      ? `<span class="cm-board-cat cm-board-cat--${cat.color}">${cat.icon} ${escapeHtml(catShort(state.category))}</span>`
      : `<span class="cm-board-cat cm-board-cat--placeholder">Категорія</span>`;
    const firstPhoto = state.photos.find(p => p);
    // 🔴 29.07 — ТЕЛЕФОН З ПРЕВ'Ю ЗНЯТО (був Д-24). На справжній картці Дошки його
    // немає з потоку 2: кнопки 📞/💬 переїхали в модалку оголошення. Тобто прев'ю
    // обіцяло те, чого на дошці не буде. Сам номер нікуди не дівся — його видно,
    // коли оголошення відкривають. Поле «Телефон» у формі лишається як було.
    // Ціна у прев'ю — тим самим форматувальником, що й на справжній картці
    // (`core/utils.js`), інакше прев'ю показувало б «2500», а дошка «2 500 ₴».
    const priceLabel = formatPrice(state.price, 'UAH', state.negotiable);
    // Д-6: клас `--word` теж дзеркалимо — інакше «Договірна» у прев'ю була б більшою,
    // ніж на справжній картці.
    const priceHtml = priceLabel
      ? `<div class="cm-board-price${/\d/.test(priceLabel) ? '' : ' cm-board-price--word'}">${escapeHtml(priceLabel)}</div>`
      : '';
    // Д-6: прев'ю мусить дзеркалити РЕАЛЬНУ картку. 🆕 28.07 (потік 2) з картки прибрано
    // опис — прибираємо його і тут, інакше прев'ю обіцяло б те, чого на дошці не буде.
    // Опис нікуди не дівається: він відкривається в модалці оголошення.
    previewCanvas.innerHTML = `
      <article class="cm-board-note bd-card bd-card--board${firstPhoto ? ' cm-board-note--has-photo' : ''}" style="--tilt:0deg">
        <span class="cm-board-pin"></span>
        ${firstPhoto ? `<div class="cm-board-photo-wrap"><img class="cm-board-photo" src="${firstPhoto}" alt=""></div>` : ''}
        ${catHtml}
        ${priceHtml}
        <h3 class="cm-board-title">${state.title.trim() ? escapeHtml(state.title.trim()) : 'Заголовок оголошення'}</h3>
        <div class="cm-board-foot cm-board-foot--card">
          <div class="cm-board-foot-who">
            ${renderPreviewLoc(state.location, 'cm-board-loc--foot')}
            <span class="cm-board-time">щойно</span>
          </div>
        </div>
      </article>
    `;
  }

  // Початковий рендер
  renderBoardFields();
  renderPreview();
  autoGrowTextarea(wrap.querySelector('#bm-text'));   // поле опису росте по тексту (скрол — сам лист)
  setTimeout(() => wrap.querySelector('#bm-text')?.focus(), 200);

  // Сказати, що чернетку відновлено. Мовчазне відновлення гірше за жодне: людина
  // побачила б у формі текст, якого не писала «щойно», і не зрозуміла б, звідки він.
  // ⚠️ Про фото кажемо ОКРЕМО і лише коли вони справді були — інакше це шум.
  if (restored) {
    showToast(restored.hadPhotos
      ? 'Відновлено незбережене оголошення. Фото потрібно додати ще раз.'
      : 'Відновлено незбережене оголошення.', 0);
  }

  // Уточнюємо ім'я з профілю в БД (кеш міг бути ще не готовий при відкритті).
  // У edit-режимі НЕ чіпаємо телефон/ім'я — показуємо саме те, що збережено в пості.
  if (isLoggedIn() && !isEdit) {
    getProfile().then(p => {
      // Д-24: автопідстановка телефону з профілю — лише якщо юзер ще не почав вводити свій
      // (у полі досі тільки префікс +380). Інакше не перебиваємо введене.
      if (p && p.phone && phoneDigits(state.contact) === 0) {
        state.contact = maskUaPhone(p.phone);
        const cEl = dynamicEl.querySelector('#bm-contact');
        if (cEl) cEl.value = state.contact;
      }
      // ⚠️ `p` — сирий рядок `profiles`, тож прізвище тут окремою колонкою і
      // його треба склеїти самому; `currentUserName()` уже віддає повне імʼя.
      const nm = realNameOrEmpty(fullName(p && p.name, p && p.surname) || currentUserName()) || 'Житель';
      if (nm !== state.author) {
        state.author = nm;
        // ⚠️ Тільки текстовий вузол імені. Раніше тут стояв `el.textContent = …`, і
        // після підвантаження профілю він зніс би векторну іконку разом із розміткою.
        const el = dynamicEl.querySelector('#bm-author-fixed .bm-author-name');
        if (el) el.textContent = nm;
      }
      renderPreview();
    }).catch(() => {});
  }

  // ── Submit ──
  keepKeyboardOnTap(wrap.querySelector('.cm-board-submit'));
  wrap.querySelector('#cm-board-modal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.category) {   // Д-23: категорію обов'язково обрати (нема автовибору)
      showToast('Оберіть категорію оголошення', 2500);
      wrap.querySelector('#bm-chips')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!state.title.trim()) {
      showToast('Додайте заголовок оголошення', 2500);
      markInvalid(wrap.querySelector('#bm-title'));
      return;
    }
    if (!state.text.trim()) {
      showToast('Будь ласка, заповніть текст', 2500);
      markInvalid(wrap.querySelector('#bm-text'));
      return;
    }
    // Д-24: телефон необов'язковий, але якщо почали вводити — має бути повний (9 цифр).
    const pd = phoneDigits(state.contact);
    if (pd > 0 && pd < 9) {
      showToast('Введіть повний номер телефону або залиште порожнім', 3000);
      markInvalid(wrap.querySelector('#bm-contact'));
      return;
    }
    if (containsProfanity(state.text) || containsProfanity(state.contact)) {
      showToast('🚫 Повідомлення містить заборонені слова і не надіслане', 4500, 'error');
      markInvalid(wrap.querySelector('#bm-text'));
      return;
    }
    if (state.uploadingCount > 0 || state.photos.some(p => p && p.startsWith('blob:'))) {
      showToast('Зачекай, фото завантажується…', 2500);
      return;
    }

    const submitBtn = wrap.querySelector('.cm-board-submit');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = isEdit ? 'Зберігаємо…' : 'Надсилаємо…';
    }

    const payload = buildPayload(state);

    // ── Д-3: РЕДАГУВАННЯ наявного поста ──
    if (isEdit) {
      if (!isSupabaseReady()) {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = submitLabel; }
        showToast('Немає зʼєднання — спробуйте пізніше', 4000);
        return;
      }
      const result = await updateBoardPost(editPost.id, payload);
      if (!result.ok) {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = submitLabel; }
        showToast('Помилка: ' + (result.error || 'не вдалось зберегти'), 4500);
        return;
      }
      close();
      // Оновлюємо локальний обʼєкт поста, щоб «Мої оголошення» і Дошка перемалювались
      // з новими даними без перезавантаження (payload = ті самі поля, що в таблиці).
      Object.assign(editPost, {
        text: payload.text, title: payload.title, category: payload.category,
        color: payload.color, contact: payload.contact, location: payload.location,
        photos: payload.photos, status: result.status,
      });
      window.dispatchEvent(new CustomEvent('cstl-post-updated', { detail: { post: editPost } }));
      window.dispatchEvent(new Event('cstl-posts-changed'));   // Дошка перемалює/сховає
      showToast(result.status === 'pending'
        ? 'Збережено ✓ Зміни на повторній перевірці.'
        : 'Збережено ✓', 3500);
      return;
    }

    // ── Створення НОВОГО поста ──
    let published = false;   // довірений автор (5+ схвалених) → пост опубліковано одразу
    if (isSupabaseReady()) {
      const result = await submitPost(payload);
      // Подія лише при підтвердженому успіху — див. пояснення у `tabs/feed.js`.
      // 🔑 `board_post_submit`, а не `create`: оголошення йде на МОДЕРАЦІЮ, тобто подія
      // означає «людина подала», а не «на Дошці зʼявилось». Плутати ці два стани не
      // можна — між ними стоїть рішення адміна.
      if (result && !result.error) {
        logEvent(currentUserId() || getAnonId(), 'board_post_submit',
                 { tab: 'board', meta: { type: payload && payload.type ? payload.type : null } });
      }
      if (!result.ok) {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = submitLabel;
        }
        showToast('Помилка: ' + (result.error || 'не вдалось надіслати'), 4500);
        return;
      }
      published = result.status === 'published';
    } else {
      console.info('[submit] Supabase не готовий — payload збережено лише локально:', payload);
    }

    // 🔴 ЧЕРНЕТКУ СТИРАЄМО САМЕ ТУТ — у гілці УСПІХУ, а не в `close()`.
    // Якби стирання жило в `close()`, то тап повз лист (найчастіший спосіб втратити
    // набране) сам би й знищив чернетку — тобто страховка рятувала б від усього,
    // крім того випадку, заради якого заведена. Той самий висновок зроблено у
    // композері «Стрічки» 27.07.
    draftStore.clear();
    close();
    // Дошка вже слухає цю подію (board.js) — оновиться і покаже пост одразу.
    if (published) window.dispatchEvent(new Event('cstl-posts-changed'));
    openSubmitSuccess(published);
  });
}

// ── 20.12 — ЕКРАН УСПІХУ ПІСЛЯ ПОДАЧІ (скіл ux-motion-principles, «пік-кінець») ──
// Подати оголошення — найдовша дія застосунку (фото, назва, ціна, контакт), а
// закінчувалась вона тостом на 4 секунди, який легко пропустити. Людина
// запамʼятовує найсильніший і ОСТАННІЙ момент дії, тож кінець отримує власний
// екран: галочка, що домальовується, і чесна відповідь «що далі» — опубліковано
// одразу (довірений автор) чи чекає модератора.
// 🔑 Друга кнопка веде туди, де людина побачить СВОЄ оголошення: «Мої оголошення»
// на потрібній вкладці. Анімація — лише CSS і гасне під «Зменшити рух».
export function openSubmitSuccess(published) {
  const title = published ? 'Оголошення опубліковано' : 'Надіслано на перевірку';
  const text = published
    ? 'Ви довірений автор, тож оголошення вже на Дошці. Відповіді прийдуть у «Повідомлення».'
    : 'Модератор перегляне оголошення найближчим часом. Стан видно в «Мої оголошення».';
  const { close, el } = openModal({
    variant: 'center',
    className: 'bsx-modal',
    bodyHtml: `
      <div class="bsx">
        <div class="bsx-mark" aria-hidden="true">
          <svg viewBox="0 0 52 52"><circle class="bsx-ring" cx="26" cy="26" r="24"/><path class="bsx-tick" d="M15 27l7.5 7.5L37.5 19"/></svg>
        </div>
        <h3 class="bsx-h" role="status">${title}</h3>
        <p class="bsx-p">${text}</p>
        <button class="bsx-btn bsx-btn--main" type="button" data-bsx-done>Готово</button>
        <button class="bsx-btn bsx-btn--ghost" type="button" data-bsx-mine>Мої оголошення</button>
      </div>`,
  });
  el.querySelector('[data-bsx-done]').addEventListener('click', close);
  el.querySelector('[data-bsx-mine]').addEventListener('click', () => {
    close();
    openMyAds(published ? 'active' : 'moderation');
  });
}

// Готує payload у форматі таблиці Supabase `posts` (тільки type='board').
// status/owner_uid НЕ передаються — RPC submit_board_post (супутній
// scripts/supabase_reputation.sql) форсує їх сам на сервері.
function buildPayload(state) {
  const cat = BOARD_CATEGORIES.find(c => c.id === state.category)
    || BOARD_CATEGORIES[0];
  return {
    type:      'board',
    text:      state.text.trim(),
    author:    state.author.trim() || 'Житель',
    photos:    state.photos.filter(Boolean),
    category:  state.category,
    color:     cat.color,
    contact:   phoneDigits(state.contact) === 9 ? maskUaPhone(state.contact) : null,   // Д-24: лише повний номер
    title:     state.title.trim(),   // обов'язковий (Д-16); сервер теж перевіряє
    location:  state.location || COMMUNITY_ALL,   // Д-10
    tags:      [],
    // 🆕 28.07 (потік 2): ціна. Ключ шлемо ЗАВЖДИ, навіть порожнім — RPC не розрізняє
    // «не передали» і «стерли» (обидва дають null), тож при редагуванні мовчання
    // означало б стирання ціни.
    // ⚠️ `currency` НЕ шлемо свідомо: сервер жорстко ставить 'UAH' і значення від
    //    клієнта ігнорує («у громаді розрахунки в гривні» — коментар у самій RPC).
    price:     state.price.trim(),
    price_negotiable: !!state.negotiable,
  };
}
