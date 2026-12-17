-- ============================================================================
-- 0015 — БУДИЛЬНИК ДЛЯ АВТОБУСІВ І СИНКУ КАБІНЕТУ (17.12.2026)
-- ✅ НАКАТАНО 17.12 21:42 UTC. Перевірено наслідком: nudge_workflow('vopas-parser.yml')
--    → 200 {"nudged":true,"workflow":"vopas-parser.yml"} → GitHub: VOPAS parser
--    `workflow_dispatch` 21:42:29, success. Розклад cms-sync спрацював сам о 21:42.
-- ============================================================================
--
-- 🔴 НАВІЩО. Той самий діагноз, що для новин 29.08 (`scripts/supabase_nudge_parser.sql`):
-- розклад GitHub Actions працює «за можливості». 📐 Заміряно 13–17.12:
--
--   vopas-parser  просимо `3,33 * * * *` (48/добу) → 9 прогонів за 4.5 доби,
--                 діри 5…18 годин. Для розкладу автобусів це неправда на екрані:
--                 скасований рейс людина побачить наступного дня.
--   cms-sync      просимо кожні 15 хв → 7 прогонів «за розкладом» за 2 доби;
--                 святкові пости, що мають вийти о 00:xx, виходять із запізненням.
--   rss-parser    той самий GitHub, але з pg_cron: 46 запусків за 2 доби проти 7.
--
-- 🔑 Ліки ті самі й уже перевірені: pg_cron будить воркфлов через Edge Function
-- `nudge-parser`. 17.12 функція навчилась обирати воркфлов з ПЕРЕЛІКУ В КОДІ
-- (`ALLOWED`: rss-parser · vopas-parser · cms-sync) — ім'я тут лише вибір із нього,
-- деплой чи бекап бази цим шляхом не запустити.
--
-- ⚠️ Розклад у GitHub НЕ знято — лишається безкоштовною страховкою (як 29.08).
--
-- 🕐 ХВИЛИНИ розведені з чужими:
--   GitHub: rss 0,30 · vopas 3,33 · cms 7,22,37,52;  pg_cron: rss :47
--   нові:   vopas 18,48 · cms 12,27,42,57
-- `rss-parser` і `cms-sync` ділять чергу `data-writers` (cancel-in-progress: false):
-- GitHub тримає там один прогін і ОДИН очікуваний, новіший очікуваний витісняє
-- старший. Тому cms не ставимо на :47, де вже стоїть будильник новин.
-- ============================================================================

create or replace function public.nudge_workflow(workflow text)
returns void
language plpgsql
set search_path to 'public', 'extensions'
as $function$
declare
  секрет text;
begin
  select value into секрет from public.app_secrets where name = 'page_push_secret';
  if секрет is null or секрет = '' then
    return;
  end if;

  perform net.http_post(
    url     := 'https://uabyfecseqnemvcqhdem.supabase.co/functions/v1/nudge-parser',
    headers := jsonb_build_object(
      'Content-Type',        'application/json',
      'Authorization',       'Bearer sb_publishable_sbV0XNktCiTK0iA4659P9g_Y3sT0mDv',
      'x-cstl-push-secret',  секрет),
    body    := jsonb_build_object('workflow', workflow));
end;
$function$;

-- Як і решта функцій розкладу (міграція 0014): кличе лише pg_cron.
revoke execute on function public.nudge_workflow(text) from public, anon, authenticated;

-- `cron.schedule` з тим самим іменем ОНОВЛЮЄ задачу — міграцію можна накотити вдруге.
select cron.schedule('nudge-vopas-parser', '18,48 * * * *',
                     $$select public.nudge_workflow('vopas-parser.yml')$$);
select cron.schedule('nudge-cms-sync', '12,27,42,57 * * * *',
                     $$select public.nudge_workflow('cms-sync.yml')$$);

-- ============================================================================
-- ПЕРЕВІРКА НАСЛІДКУ (не слів функції):
--   select public.nudge_workflow('vopas-parser.yml');
--   select id, status_code, content from net._http_response order by id desc limit 3;
--     → 200 {"nudged":true,"workflow":"vopas-parser.yml"}
--   GitHub → Actions → VOPAS parser: прогін `workflow_dispatch` за секунди.
--   ⚠️ До деплою нової версії `nudge-parser` функція ігнорує тіло і будить
--   НОВИНИ — тобто відповідь `"workflow":"rss-parser.yml"` означає «функція стара».
-- ============================================================================
