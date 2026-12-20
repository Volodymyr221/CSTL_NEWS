// ═══════════════════════════════════════════════════════════════════════════
// МІКРО-ВІДГУКИ РУХОМ — ОДНЕ МІСЦЕ ПРАВДИ (20.12.2026, скіл `ux-motion-principles`)
// ═══════════════════════════════════════════════════════════════════════════
// Два відгуки, і обидва лише на ДІЮ САМОЇ ЛЮДИНИ, ніколи на чужу подію:
//
//   • `popOnce(el)` — «вторинна дія» (принцип 16): серце лайка чи закладка
//     коротко підскакують, коли людина ЩОЙНО поставила відмітку. На зняття
//     відмітки — нічого: прибрати це не подія, яку варто святкувати.
//
//   • `shakeOnce(el)` — «перебільшення» (принцип 1): поле коду здригається,
//     коли база сказала «код невірний». Лише для помилок, що мають значення.
//     🛑 Рух НЕ несе інформацію сам: текст помилки лишається поруч (правило
//     доступності скілу — «motion never carries information alone»).
//
// 🔑 ЧОМУ Web Animations API, а не клас із `@keyframes`:
//   1. ПЕРЕРИВАНІСТЬ (принцип 15). Другий тап посеред анімації скасовує першу і
//      починає заново — клас довелося б знімати, чекати кадр і вішати знову.
//   2. Жодного стану в розмітці. Картки Стрічки перемальовуються на кожен лайк
//      (`patchLike`), і клас-анімація злетіла б або спрацювала вдруге.
//   3. Анімуємо ЛИШЕ `transform` — рух не чіпає розкладку і не смикає сусідів.
//
// ♿ «Зменшити рух» → нічого не рухаємо. Стан (залите серце, текст помилки)
// однаково видно, тобто людина нічого не втрачає.
// ═══════════════════════════════════════════════════════════════════════════

const running = new WeakMap();   // el → поточна анімація (щоб перервати її)

function reducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch (_) { return false; }
}

function play(el, frames, opts) {
  if (!el || typeof el.animate !== 'function' || reducedMotion()) return null;
  const prev = running.get(el);
  if (prev) prev.cancel();                       // перериваємо, а не накладаємо
  const a = el.animate(frames, opts);
  running.set(el, a);
  a.onfinish = a.oncancel = () => { if (running.get(el) === a) running.delete(el); };
  return a;
}

// Підскок: 1 → 1.22 → 0.94 → 1, 320мс. Перелітання за 1 і повернення — це
// «follow-through» (принцип 11): відмітка осідає, а не зупиняється мертво.
export function popOnce(el) {
  return play(el, [
    { transform: 'scale(1)' },
    { transform: 'scale(1.22)', offset: 0.35 },
    { transform: 'scale(0.94)', offset: 0.7 },
    { transform: 'scale(1)' },
  ], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
}

// Тряска: 0 → −8 → 8 → −4 → 4 → 0 px, 350мс — рівно значення зі скілу.
export function shakeOnce(el) {
  return play(el, [
    { transform: 'translateX(0)' },
    { transform: 'translateX(-8px)' },
    { transform: 'translateX(8px)' },
    { transform: 'translateX(-4px)' },
    { transform: 'translateX(4px)' },
    { transform: 'translateX(0)' },
  ], { duration: 350, easing: 'ease-in-out' });
}
