-- «Громада» — службові функції бази НЕ для зовнішніх викликів (аудит 11.12.2026).
--
-- 🔴 ЩО БУЛО: три функції `SECURITY DEFINER` викликались будь-ким без входу
-- через `/rest/v1/rpc/…`. `rollup_content_views` підсумовує і ВИДАЛЯЄ сирі
-- події переглядів за день, `prune_*` чистять журнали push. Тобто анонім міг
-- стерти аналітику або зсунути «стелі» сповіщень. Пункт 2 «зміцнень» з аудиту
-- безпеки 24.10 (`docs/AUDYT_BEZPEKY_2026-10-24.md`).
--
-- 🔑 ХТО ЇХ КЛИЧЕ НАСПРАВДІ: лише `pg_cron` від імені `postgres`
-- (rollup-content-views 02:10, prune-digest-log 03:45, prune-push-quota 03:50).
-- Клієнт і скрипти їх не викликають (звірено grep 11.12). `postgres` — власник,
-- тож відкликання прав у public/anon/authenticated його не зачіпає.

revoke execute on function public.rollup_content_views(date) from public, anon, authenticated;
revoke execute on function public.prune_digest_log()          from public, anon, authenticated;
revoke execute on function public.prune_push_quota_log()      from public, anon, authenticated;

-- Перевірка (очікується false ×3):
-- select has_function_privilege('anon','public.rollup_content_views(date)','execute'),
--        has_function_privilege('anon','public.prune_digest_log()','execute'),
--        has_function_privilege('authenticated','public.prune_push_quota_log()','execute');
