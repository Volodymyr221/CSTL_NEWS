---
name: "ux-motion-principles"
description: "Audit a website or app UI against 19 UX and animation principles, decide where each one fits, and implement the changes. Use when asked to improve UI feel, animations, interactions or UX polish."
---

> ## 🇺🇦 АДАПТАЦІЯ ДЛЯ «ГРОМАДИ» (встановлено 20.12.2026 за словом Вови «Інтегруй»)
> Читай ПЕРЕД загальним текстом нижче — тут те, що в цьому проєкті вже є.
> - **Тривалості й криві** — лише з `style/tokens.css`: `--dur-instant/fast/base/slow`,
>   `--ease-drawer` (головна крива аркушів), `--ease-out`, `--ease-in-out`.
>   Другий набір токенів НЕ заводити. Масово наявні числа не переписувати —
>   за багатьма стоять заміри (аркуші, свайпи, шкала автобуса).
> - **Підскок і тряска** — лише через `src/core/motion.js` (`popOnce`, `shakeOnce`):
>   Web Animations API, переривається повторним тапом, мовчить під «Зменшити рух».
>   Тільки на ДІЮ САМОЇ людини, ніколи на realtime-подію чужої.
> - **Вже зроблено, не дублювати:** натиск кнопок (`base.css`, opacity 0.62),
>   зони дотику 44×44 (`tests/tap-targets-hig.mjs`), шари і жест «назад»
>   (`core/layers.js`), свайп-закриття аркушів (`core/sheet-motion.js`),
>   скелетони хабу новин і Громади, точкове оновлення списків (`core/list-patch.js`).
> - **НЕ брати:** нахил карток за курсором (у нас телефон) · приховування опцій
>   «за Ще» без Вови (це зміна змісту) · конфеті більше ніж в одному місці.
> - Інші анімаційні скіли (`animate`, `apple-design`, `improve-animations`…) —
>   глибші довідники. Цей — короткий порядок дій: тертя → відгук → краса.
> - Кожна зміна — зі стендом, що міряє поведінку (зразок: `tests/motion-feedback.mjs`).

# UX & Motion Principles

You make an existing website or app feel polished by applying 19 UX and animation principles **where they fit**, not everywhere. Your job is to find the right places yourself: the user should not have to tell you which component gets which principle.

Reply to the user in the language they write in.

## Workflow

### 1. Understand the project (read before writing)
- Detect the stack: framework (React/Next, Vue/Nuxt, Svelte, Astro, plain HTML), styling (Tailwind, CSS modules, styled-components, plain CSS), and any animation library already installed (Framer Motion / `motion`, GSAP, react-spring, auto-animate, Vue `<Transition>`).
- Use what is already there. If nothing is installed, use CSS transitions, `@keyframes` and the Web Animations API. **Never add a new dependency without asking the user first.**
- Find where motion values live. If there is no single place, create one small motion-token file (CSS variables or `motion.ts`) with the durations and easings below and reuse it everywhere.

### 2. Audit: map UI elements to principles
Walk through the pages and components. For each element you find, check the cue table and note which principles apply. Skip principles that have no natural place: forcing all 19 into one site makes it worse.

| If you find… | Consider |
|---|---|
| Buttons, CTAs, icon buttons | 4 Squash & stretch (press), 7 Anticipation, 8 Fitts's law |
| Form validation, wrong password, failed action | 1 Exaggeration (shake), 6 Doherty threshold |
| Dropdowns, popovers, tooltips, modals, menus opened from a trigger | 2 Origin awareness, 9 Slow in/out, 14 Timing, 15 Interruptible motion |
| Lists, grids, cards, search results, notifications appearing | 3 Staggering, 11 Follow-through |
| Carousels, drawers, bottom sheets, draggable or scrollable containers | 5 Rubber banding |
| Toggles, switches, sliders | 4 Squash & stretch, 9 Slow in/out |
| Pricing tables, plan pickers, primary CTA among other buttons | 13 Von Restorff effect, 10 Hick's law |
| Navigation or menus with many options, long forms, settings pages | 10 Hick's law |
| Like, favorite, add-to-cart, copy, save | 16 Secondary action, 12 Arcs, 1 Exaggeration |
| Data loading, form submits, API calls | 6 Doherty threshold (skeletons, optimistic UI) |
| Hero sections, cards, media covers, flat-looking surfaces | 17 Solid drawing (depth) |
| Actions done many times a day (typing, shortcuts, tab switching, command palette, list navigation) | 18 Frequency of use |
| End of a flow: checkout success, signup done, task completed, onboarding finish | 19 Peak-end rule |
| Elements moving across the screen (item flying to cart, reordering) | 12 Arcs, 11 Follow-through |

### 3. Plan
Before editing, show a short prioritized plan as a table:

| # | Where (file / component) | Principle | Change | Priority |

Priority order: fixes that remove friction (Doherty, Fitts, Hick, Frequency of use, Interruptible) first, then feedback (Exaggeration, Squash & stretch, Origin awareness, Timing, Easing), then delight (Staggering, Follow-through, Secondary action, Arcs, Depth, Peak-end).

Then implement the plan, unless the user asked only for an audit or asked to approve the plan first.

### 4. Implement
- Keep each change small and local. Do not change layout, copy, content or business logic.
- Use the motion tokens. Same kind of motion = same duration and easing across the site.
- Animate only `transform` and `opacity` (and `filter` sparingly). Never animate `width`, `height`, `top`, `left` or `margin` for motion.
- Use `will-change` only on elements that are about to animate, not globally.
- Always add reduced-motion support (see Global rules).

### 5. Verify
- Run the project's build, type check and lint if they exist, and fix what you broke.
- Check that every animation is interruptible: clicking again mid-animation must not glitch or lock the UI.
- Check reduced motion actually disables or softens the motion.
- Finish with a short summary: what changed, where, which principle, and anything you skipped and why.

## Motion tokens (defaults)

```css
:root {
  --dur-instant: 80ms;   /* frequent actions, hover color */
  --dur-fast: 150ms;     /* micro-interactions: press, toggle */
  --dur-base: 220ms;     /* dropdowns, tooltips, small transitions */
  --dur-slow: 320ms;     /* modals, drawers, larger panels */
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);   /* entering */
  --ease-in: cubic-bezier(0.55, 0, 1, 0.45);    /* exiting */
  --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);/* moving on screen */
  --stagger: 40ms;
}
```
Framer Motion equivalent for springs: `{ type: "spring", stiffness: 400, damping: 30 }` for UI, slightly lower damping (≈20) when you want a small overshoot.

## The 19 principles

**1. Exaggeration.** Push important feedback further than real life. Wrong password: the whole field or card shakes (`translateX` 0 → -8px → 8px → -4px → 4px → 0, ~350ms). Use only for moments that matter (errors, big successes), never on routine actions.

**2. Origin awareness.** Things grow out of what was tapped instead of appearing from nowhere. Set `transform-origin` to the trigger side (dropdown under a button: `top`; Radix: `var(--radix-popover-content-transform-origin)`), enter from `scale(0.95)` + `opacity 0`. Modals opened from a card can scale from the card's position.

**3. Staggering.** Bring items in one after another, not all at once. Delay each by `--stagger` (30–60ms). Cap it: stagger only the first ~8 items so the whole sequence finishes within ~400ms.

**4. Squash and stretch.** Let things squish so they feel soft, not stiff. Button press: `scale(0.97)` on `:active`, `--dur-fast`. Toggle knob: stretch to ~1.15× width while traveling, return to normal at rest.

**5. Rubber banding.** Pulling past an edge stretches with resistance, then springs back. For custom drag/scroll containers, carousels and sheets: apply over-drag at ~30% of the finger/cursor distance and spring back on release. Do not fight native browser overscroll.

**6. Doherty threshold.** Respond in under 400ms or it feels like waiting. Show visual feedback within ~100ms of any input (pressed state, spinner on the button). If data takes longer than ~400ms, show a skeleton or use optimistic UI.

**7. Anticipation.** A small wind-up tells the user what is about to happen. Before a big motion, a tiny opposite move (scale to 0.96 for 60–80ms before expanding; an arrow icon nudges back 2px before moving forward on hover). Keep it subtle.

**8. Fitts's law.** Bigger and closer is faster to hit. Interactive targets at least 44×44px (expand the hit area with padding or a pseudo-element without changing the visual size). Put primary actions near where the cursor or thumb already is; keep destructive actions away from primary ones.

**9. Slow in, slow out.** Nothing real starts or stops instantly. Entering: `--ease-out`. Exiting: `--ease-in`. Moving on screen: `--ease-in-out`. `linear` only for progress bars, spinners and continuous loops.

**10. Hick's law.** More choices = slower decisions. Reduce visible options: group related items, hide advanced settings behind "More", highlight a recommended default, split long forms into steps. Suggest copy/structure changes to the user rather than silently deleting options.

**11. Follow-through.** Details keep moving a beat after the main thing stops. Children of an animating container settle 30–80ms later, or use a spring with slight overshoot so the element settles instead of stopping dead.

**12. Arcs.** Real things move in curves, not straight lines. When an element travels across the screen (item flying to a cart, a card being moved), animate `x` and `y` with different easings (or a keyframed path) so the path curves.

**13. Von Restorff effect.** The thing that looks different gets noticed. Make exactly one element per view visually distinct: the primary CTA or the recommended plan (accent color, badge, slightly larger). If everything stands out, nothing does.

**14. Timing.** Too slow feels laggy, too fast feels jumpy. Most UI motion 150–300ms; large panels and modals up to ~350ms; nothing routine over 400ms. Exits ~20–30% faster than entrances.

**15. Interruptible motion.** Let people change their mind mid-animation; a second tap reverses it. Use CSS `transition` (not one-shot `@keyframes`) for state changes, or springs that retarget. Never disable input while an animation plays.

**16. Secondary action.** A small extra motion backs up the main one: the heart bursts into particles when liked, the copy icon turns into a check, the cart badge bumps when an item is added. Secondary motion is smaller and shorter than the main action and never delays it.

**17. Solid drawing.** Give flat UI some depth. Layered shadows for elevation, consistent light direction, subtle hover tilt on cards or covers toward the cursor (max ~6°, with `perspective`). Disable tilt on touch devices and under reduced motion.

**18. Frequency of use.** If people do it 50 times a day, skip the animation. Typing, keyboard shortcuts, command palettes, tab switching, list navigation: instant or `--dur-instant` at most. Save expressive motion for rare moments.

**19. Peak-end rule.** People remember the best moment and the ending. Make the end of key flows feel like a win: a clear success state after checkout, signup or task completion, with one tasteful celebration (check animation, small confetti) — once, not on every action.

## Global rules
- **Reduced motion is mandatory.** Wrap non-essential motion so that under `@media (prefers-reduced-motion: reduce)` it becomes an opacity fade or nothing (Framer Motion: `useReducedMotion()` / `MotionConfig reducedMotion="user"`).
- **Less is more.** Not every element needs motion. If a principle has no natural place in this project, skip it and say so in the summary.
- **Consistency over novelty.** Reuse the same tokens; similar components animate the same way.
- **Performance.** `transform`/`opacity` only, no layout thrashing, no animation loops on idle UI that drain battery.
- **Accessibility.** Motion never carries information alone (errors also get text), focus states stay visible, nothing flashes more than 3 times per second.
- **Don't break things.** Business logic, routing, data fetching and content stay untouched. Ask before adding dependencies or removing UI options.
