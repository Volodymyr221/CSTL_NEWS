#!/usr/bin/env python3
"""Стенд: парсер офіційного сайту громади впізнає його верстку (16.12.2026).

🔬 Живий випадок: з 17.11 у журналі `rss-parser` щопрогону «Олицька громада
(офіційно): розмітку НЕ ВПІЗНАНО — 0 кандидатів», а розділ «Громада» жив на
3 статтях за тиждень. Сайт перейменував картку `.one_news_col` → `.one_news`
(знято тимчасовим зондом через Worker — сайт недосяжний ні з пісочниці, ні
напряму з GitHub). Це вже ДРУГА зміна класу (перша — 05.10).

🔑 Тому стережемо не лише нову назву, а й запасний рівень ЗА ФОРМОЮ АДРЕСИ
`/news/<10 цифр>/`: сцена з вигаданим новим класом мусить давати кандидатів,
а сторінка, де посилання на новини є лише в МЕНЮ, — нуль (інакше запасний
рівень тягнув би пункти меню).

Фікстури — СПРАВЖНІ шматки сторінок `/news/` і «Оголошення» від 16.12,
скорочені до двох карток. Мережі немає: `urlopen` і `fetch_full_article`
підмінені.
"""
import io
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import parse_rss  # noqa: E402

ok_n = fail_n = 0


def ok(name, cond, detail=""):
    global ok_n, fail_n
    if cond:
        ok_n += 1
        print(f"✅ {name}")
    else:
        fail_n += 1
        print(f"❌ {name}  — {detail}")


MENU = """<nav class="menu"><div class="mobile_menu_item">
<a href="https://olytska-gromada.gov.ua/news/1700000000/">Пункт меню, що схожий на новину за адресою</a>
<a href="https://olytska-gromada.gov.ua/novini-15-58-08-21-02-2025/">Новини</a></div></nav>"""

NEWS = MENU + """<main id="main_content" tabindex="-1"><h1>Новини</h1>
<div class="row news grid-system">
<div class="grid-50"><div class="one_news">
<a class="news_img2" href="https://olytska-gromada.gov.ua/news/1796905306/" tabindex="-1" title="День відкритих дверей"><img alt="x" src="https://rada.info/upload/users_files/04333879/1e9623e2f68f9ecae2438f98674f83a3.jpg"/></a>
<h2 class="news_title"><a href="https://olytska-gromada.gov.ua/news/1796905306/">День відкритих дверей в Харківському національному університеті Повітряних Сил</a></h2>
<div class="news_date"><div class="row bottom"><div class="grid-50">10 Грудня, 2026</div><div class="grid-50">14:20</div></div></div>
</div></div>
<div class="grid-50"><div class="one_news">
<a class="news_img2" href="https://olytska-gromada.gov.ua/news/1796801163/" tabindex="-1" title="Зимова підтримка"><img alt="x" src="https://rada.info/upload/users_files/04333879/eb1b835acc37e67ee8fda3c6fdf30404.jpg"/></a>
<h2 class="news_title"><a href="https://olytska-gromada.gov.ua/news/1796801163/">«Зимова підтримка» для підприємців: держава надає до 30 тисяч гривень на енергообладнання</a></h2>
<div class="news_date"><div class="row bottom"><div class="grid-50">09 Грудня, 2026</div><div class="grid-50">09:24</div></div></div>
</div></div></div></main>"""

OGOL = MENU + """<main id="main_content" tabindex="-1"><h1>ОГОЛОШЕННЯ</h1><div class="row news">
<div class="grid-30"><div class="one_news">
<a class="news_img" href="https://olytska-gromada.gov.ua/news/1796907008/" style="background-image: url(https://rada.info/upload/users_files/04333879/a72d864211c8ea83932023554506441f.jpg);" tabindex="-1" title="До уваги власників">
<span class="mask">До уваги власників та користувачів земельних ділянок! <span class="btn">Читати</span></span></a>
<h3 class="news_title"><a href="https://olytska-gromada.gov.ua/news/1796907008/">До уваги власників та користувачів земельних ділянок!</a></h3>
<div class="news_date"><div class="row bottom"><div class="grid-50">10 Грудня, 2026</div><div class="grid-50">14:25</div></div></div>
</div></div></div></main>"""

# Сайт утретє перейменував картку — запасний рівень мусить упоратись сам.
RENAMED = NEWS.replace('class="one_news"', 'class="nova_kartka"').replace(
    'class="news_title"', 'class="kartka_zag"')

# Старa верстка (05.10–17.11) — не мусить зламатись.
OLD = NEWS.replace('class="one_news"', 'class="one_news_col"')

# Новин у змісті немає, а в меню є посилання з адресою новини.
MENU_ONLY = MENU + '<main id="main_content"><h1>Новини</h1><p>Порожньо</p></main>'


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def run(html):
    orig_open, orig_full = parse_rss.urllib.request.urlopen, parse_rss.fetch_full_article
    parse_rss.urllib.request.urlopen = lambda *a, **k: _Resp(html.encode("utf-8"))
    parse_rss.fetch_full_article = lambda url, title: "<p>Повний текст статті для стенда.</p>"
    try:
        return parse_rss.parse_gromada_source(
            {"url": "https://example.invalid/?path=/news/", "name": "Олицька громада (офіційно)", "type": "gromada"}, set(), {})
    finally:
        parse_rss.urllib.request.urlopen, parse_rss.fetch_full_article = orig_open, orig_full


# ── 1. Нова верстка /news/ ─────────────────────────────────────────────
a = run(NEWS)
ok("нова верстка /news/: дві новини", len(a) == 2, f"{len(a)}")
ok("заголовок узято з картки, не з меню",
   a and a[0]["title"].startswith("День відкритих дверей"), a and a[0]["title"])
ok("пункт меню не став новиною", all("Пункт меню" not in x["title"] for x in a))
ok("фото з <img>", a and (a[0]["image"] or "").endswith("1e9623e2f68f9ecae2438f98674f83a3.jpg"),
   a and a[0]["image"])
ok("дата з адреси (10.12.2026)", a and a[0]["ts"] == 1796905306 * 1000, a and a[0]["ts"])

# ── 2. Сторінка «Оголошення»: фото фоном ───────────────────────────────
b = run(OGOL)
ok("оголошення: одна новина", len(b) == 1, f"{len(b)}")
ok("фото з background-image",
   b and (b[0]["image"] or "").endswith("a72d864211c8ea83932023554506441f.jpg"), b and b[0]["image"])

# ── 3. Стара верстка ───────────────────────────────────────────────────
ok("стара верстка .one_news_col ще читається", len(run(OLD)) == 2)

# ── 4. Сайт знову перейменував клас — запасний рівень за адресою ───────
c = run(RENAMED)
ok("новий невідомий клас: запасний рівень знаходить дві новини", len(c) == 2, f"{len(c)}")
ok("запасний рівень бере справжній заголовок",
   c and "Харківському" in c[0]["title"], c and c[0]["title"])
ok("запасний рівень знаходить і фото", c and bool(c[0]["image"]), c and c[0]["image"])

# ── 5. Контроль: новини лише в меню → нуль, а не пункти меню ───────────
ok("сторінка без новин у змісті → 0 (меню не тягнеться)", len(run(MENU_ONLY)) == 0)

# ── 6. Сторінка статті: повний текст через Worker ──────────────────────
# Справжній `#main_content` статті від 16.12: тіло ОДНИМ абзацом прямо в
# `<main>`. Загальний витяг такого не бере (`<main>` не розглядає, хоче ≥2 <p>).
ARTICLE = "<html><body><nav>меню</nav>" + '<main id="main_content" tabindex="-1">\n<h1>День відкритих дверей в Харківському національному університеті Повітряних Сил імені Івана Кожедуба</h1>\n<div class="row">\n<div class="grid-30 one_news_date">\n\t\tДата: <span>10.12.2026 14:20</span>\n</div>\n<div class="grid-30 one_news_count">\n\t\tКількість переглядів: <span>23</span>\n</div>\n<div class="grid-30 one_news_socials">\n<button aria-label="Поширити у Фейсбук" class="social_share" data-type="fb" type="button"><img alt="Іконка Фейсбук" src="//gromada.org.ua/themes/km2/img/share/fb.png"/></button>\n<button aria-label="Поширити у Твітер" class="social_share" data-type="tw" type="button"><img alt="Іконка Твітер" src="//gromada.org.ua/themes/km2/img/share/tw.png"/></button>\n<button aria-label="Роздрукувати" class="print_btn" onclick="window.print();" type="button"><img alt="Іконка принтера" src="//gromada.org.ua/themes/km2/img/share/print.png"/></button>\n</div>\n<div class="clearfix"></div>\n</div>\n<hr/>\n<p><img alt="Фото без опису" src="https://rada.info/upload/users_files/04333879/1e9623e2f68f9ecae2438f98674f83a3.jpg" style="width: 150px; height: 150px;"/></p>\n<p>17 грудня 2026 року о 16.00 в Харківському національному університеті Повітряних Сил імені Івана Кожедуба відбудеться День відкритих дверей (на платформі YOUTUBE в режимі on-line) за посиланням https://hups.mil.gov.ua/den-vidkritix-dverej/. Під час відеоконференції усіх охочих буде ознайомлено зі спеціальностями підготовки, умовами вступу, навчання, побуту, забезпечення та подальшого порядку проходження служби у військах, надана можливість поставити запитання та поспілкуватись із представниками факультетів університету.</p>\n<div class="clearfix"></div>\n<hr/>\n<p><a class="btn btn-grey" href="https://olytska-gromada.gov.ua/news/">« повернутися</a></p>\n</main>' + "<footer>f</footer></body></html>"


def full_text(final_url):
    class R(io.BytesIO):
        def __enter__(s):
            return s

        def __exit__(s, *a):
            return False

        def geturl(s):
            return final_url

    class O:
        def open(s, *a, **k):
            return R(ARTICLE.encode("utf-8"))

    keep = parse_rss.SAFE_OPENER, parse_rss.is_allowed_url
    parse_rss.SAFE_OPENER, parse_rss.is_allowed_url = O(), (lambda u: True)
    try:
        return parse_rss.fetch_full_article(final_url, "День відкритих дверей в Харківському "
                                            "національному університеті Повітряних Сил імені Івана Кожедуба")
    finally:
        parse_rss.SAFE_OPENER, parse_rss.is_allowed_url = keep


for label, u in (("через Worker", parse_rss.GROMADA_PROXY + "/?path=/news/1796905306/"),
                 ("напряму", "https://olytska-gromada.gov.ua/news/1796905306/")):
    t = full_text(u) or ""
    ok(f"повний текст статті ({label})", "Під час відеоконференції" in t, t[:80])
    ok(f"без службових рядків ({label})",
       "Кількість переглядів" not in t and "повернутися" not in t, t[:200])

print(f"\n{'✅' if not fail_n else '❌'} {ok_n}/{ok_n + fail_n} перевірок пройдено")
sys.exit(1 if fail_n else 0)
