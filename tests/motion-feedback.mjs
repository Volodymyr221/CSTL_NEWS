// ═══════════════════════════════════════════════════════════════════════════
// СТЕНД: МІКРО-ВІДГУКИ РУХОМ (20.12.2026, скіл `ux-motion-principles`)
// ═══════════════════════════════════════════════════════════════════════════
// Стереже `src/core/motion.js` і те, як його під'єднано:
//   • підскок / тряска справді анімують `transform` (і лише його);
//   • другий виклик ПЕРЕРИВАЄ перший, а не накладається (принцип 15);
//   • під «Зменшити рух» нічого не рухається;
//   • підскок лайка — лише на СВІЙ тап і лише коли ставимо: realtime-подія
//     сусіда (`applyReactionEvent` → `patchLike`) серцем не смикає;
//   • нескінченні пульсації Автобусів і скелетон Подій гаснуть під «Зменшити рух».
// 🔑 Модуль виконується СПРАВЖНІЙ, з того самого файлу, що йде в бандл.
// ═══════════════════════════════════════════════════════════════════════════
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { launch, serve, reporter, projectFile } from './_lib.mjs';

const { ok, done } = reporter();
const srv = await serve();
const browser = await launch(chromium);

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/style.css"></head><body>
<button id="b"><span id="ic">♥</span></button><input id="in">
<span class="bs-live-dot" id="live"></span>
<span class="bhv4-state-dot--urgent" id="urg"></span>
<div class="ev-skel-line" id="sk"></div>
<script type="module">
  import { popOnce, shakeOnce } from '/src/core/motion.js';
  window.M = { popOnce, shakeOnce };
  window.ready = true;
</script></body></html>`;

async function open(reduced) {
  const ctx = await browser.newContext({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  await page.route('**/__motion.html', r => r.fulfill({ contentType: 'text/html', body: PAGE }));
  await page.goto(`${srv.url}/__motion.html`);
  await page.waitForFunction(() => window.ready === true);
  return { ctx, page };
}

// ── 1. Звичайний режим ──────────────────────────────────────────────────────
{
  const { ctx, page } = await open(false);
  const pop = await page.evaluate(() => {
    const el = document.getElementById('ic');
    window.M.popOnce(el);
    const a = el.getAnimations();
    const kf = a[0]?.effect.getKeyframes() || [];
    return { n: a.length, props: [...new Set(kf.flatMap(k => Object.keys(k).filter(x => !['offset', 'easing', 'composite', 'computedOffset'].includes(x))))], peak: kf.map(k => k.transform).join(' '), dur: a[0]?.effect.getTiming().duration };
  });
  ok('підскок запускає рівно одну анімацію', pop.n === 1, `анімацій: ${pop.n}`);
  ok('підскок анімує ЛИШЕ transform', pop.props.length === 1 && pop.props[0] === 'transform', pop.props.join(','));
  ok('підскок перелітає за 1 і осідає (follow-through)', /scale\(1\.22\)/.test(pop.peak) && /scale\(0\.94\)/.test(pop.peak), pop.peak);
  ok('тривалість підскоку в межах 150–400мс', pop.dur >= 150 && pop.dur <= 400, `${pop.dur}мс`);

  const again = await page.evaluate(() => {
    const el = document.getElementById('ic');
    const first = el.getAnimations()[0];
    window.M.popOnce(el); window.M.popOnce(el);
    return { n: el.getAnimations().length, firstState: first.playState };
  });
  ok('повторний тап ПЕРЕРИВАЄ попередню анімацію, а не накладає', again.n === 1 && again.firstState === 'idle', `анімацій: ${again.n}, перша: ${again.firstState}`);

  const shake = await page.evaluate(() => {
    const el = document.getElementById('in');
    window.M.shakeOnce(el);
    const kf = el.getAnimations()[0]?.effect.getKeyframes() || [];
    return kf.map(k => k.transform).join(' ');
  });
  ok('тряска: −8 → 8 → −4 → 4 → 0 px', /translateX\(-8px\).*translateX\(8px\).*translateX\(-4px\).*translateX\(4px\).*translateX\(0/.test(shake), shake);

  const pulses = await page.evaluate(() => ['live', 'urg', 'sk'].map(id => getComputedStyle(document.getElementById(id)).animationName));
  ok('без «Зменшити рух» пульсації працюють (контроль приладу)', pulses.every(n => n && n !== 'none'), pulses.join(', '));
  await ctx.close();
}

// ── 2. «Зменшити рух» ───────────────────────────────────────────────────────
{
  const { ctx, page } = await open(true);
  const r = await page.evaluate(() => {
    const ic = document.getElementById('ic'), inp = document.getElementById('in');
    const a = window.M.popOnce(ic), b = window.M.shakeOnce(inp);
    return { a: a === null, b: b === null, n: ic.getAnimations().length + inp.getAnimations().length };
  });
  ok('під «Зменшити рух» підскок і тряска не рухають нічого', r.a && r.b && r.n === 0, `анімацій: ${r.n}`);
  const pulses = await page.evaluate(() => ['live', 'urg', 'sk'].map(id => getComputedStyle(document.getElementById(id)).animationName));
  ok('під «Зменшити рух» пульсації Автобусів і скелетон Подій гаснуть', pulses.every(n => n === 'none'), pulses.join(', '));
  await ctx.close();
}

// ── 3. Під'єднання (текстом із живих файлів) ────────────────────────────────
const feed = projectFile('src/tabs/feed.js');
const body = (src, name) => {
  const i = src.indexOf(`function ${name}(`);
  if (i < 0) return '';
  const j = src.indexOf('\nfunction ', i + 10);
  return src.slice(i, j < 0 ? undefined : j);
};
const tl = body(feed, 'toggleLike');
ok('лайк: підскок стоїть у toggleLike і лише під умовою «ставимо»', /if \(on\)[^\n]*popOnce/.test(tl), tl ? '' : 'toggleLike не знайдено');
ok('лайк: realtime-шлях (applyReactionEvent, patchLike) серцем НЕ смикає',
  !/popOnce/.test(body(feed, 'applyReactionEvent')) && !/popOnce/.test(body(feed, 'patchLike')));
const board = projectFile('src/tabs/board.js');
ok('закладка Дошки: підскок лише коли зберігаємо', /if \(nowSaved\) popOnce\(/.test(board));
const acc = projectFile('src/core/account-ui.js');
ok('невірний код: тряска поруч із текстом помилки, а не замість', /showErr\(r\.error\); shakeOnce\(input\)/.test(acc));

const tokens = readFileSync(new URL('../style/tokens.css', import.meta.url), 'utf8');
ok('токени тривалостей оголошені', ['--dur-instant', '--dur-fast', '--dur-base', '--dur-slow'].every(t => tokens.includes(t + ':')));

// ── 4. Екран успіху після подачі оголошення («пік-кінець») ────────────────
// Виконується СПРАВЖНЯ `openSubmitSuccess` із `community-modal.js`.
const SX = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/style.css"></head><body>
<script type="module">
  import { openSubmitSuccess } from '/src/tabs/community-modal.js';
  window.S = openSubmitSuccess; window.ready = true;
</script></body></html>`;
async function openSx(reduced) {
  const ctx = await browser.newContext({ reducedMotion: reduced ? 'reduce' : 'no-preference', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.route('**/__sx.html', r => r.fulfill({ contentType: 'text/html', body: SX }));
  await page.goto(`${srv.url}/__sx.html`);
  await page.waitForFunction(() => window.ready === true, null, { timeout: 15000 });
  return { ctx, page };
}
{
  const { ctx, page } = await openSx(false);
  await page.evaluate(() => window.S(false));
  await page.waitForTimeout(80);
  const early = await page.evaluate(() => getComputedStyle(document.querySelector('.bsx-tick')).strokeDashoffset);
  await page.waitForTimeout(900);
  const s = await page.evaluate(() => {
    const r = document.querySelector('.bsx-btn--main').getBoundingClientRect();
    const g = document.querySelector('.bsx-btn--ghost').getBoundingClientRect();
    return {
      h: document.querySelector('.bsx-h').textContent,
      tick: getComputedStyle(document.querySelector('.bsx-tick')).strokeDashoffset,
      mainH: r.height, ghostH: g.height, overlap: r.bottom > g.top + 0.5,
      over: document.querySelector('.app-modal-card').scrollWidth > document.querySelector('.app-modal-card').clientWidth,
    };
  });
  ok('модерація: заголовок каже «Надіслано на перевірку»', s.h === 'Надіслано на перевірку', s.h);
  ok('галочка ДОМАЛЬОВУЄТЬСЯ: на старті схована, в кінці намальована', parseFloat(early) > 30 && parseFloat(s.tick) === 0, `${early} → ${s.tick}`);
  ok('кнопки ≥44px і не накладаються, картка не розпирається', s.mainH >= 44 && s.ghostH >= 44 && !s.overlap && !s.over, JSON.stringify(s));
  await page.screenshot({ path: process.env.SX_SHOT || '/dev/null' }).catch(() => {});
  await page.click('[data-bsx-done]');
  await page.waitForTimeout(400);
  ok('«Готово» закриває екран', await page.evaluate(() => !document.querySelector('.bsx')));
  await page.evaluate(() => window.S(true));
  ok('довірений автор: «Оголошення опубліковано»', (await page.textContent('.bsx-h')) === 'Оголошення опубліковано');
  await ctx.close();
}
{
  const { ctx, page } = await openSx(true);
  await page.evaluate(() => window.S(false));
  await page.waitForTimeout(60);
  const t = await page.evaluate(() => getComputedStyle(document.querySelector('.bsx-tick')).strokeDashoffset);
  ok('під «Зменшити рух» галочка одразу намальована', parseFloat(t) === 0, t);
  await ctx.close();
}
const cm = projectFile('src/tabs/community-modal.js');
ok('успіх подачі веде на екран, а не в тост', /draftStore\.clear\(\);\s*close\(\);[\s\S]{0,200}openSubmitSuccess\(published\)/.test(cm));

await browser.close();
await srv.stop();
done();
