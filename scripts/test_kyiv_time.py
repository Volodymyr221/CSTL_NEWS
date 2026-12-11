#!/usr/bin/env python3
"""Стенд: київський час у парсерах знає про перехід на зимовий/літній (11.12.2026).

🔬 Живий випадок: 11.12 на телефоні 20:30, а під розкладом «Оновлено: 20:54».
Парсер VOPAS відпрацював о 17:55 UTC, а в коді стояло «Київ = UTC+3» — літній
зсув, зашитий назавжди. Узимку Київ живе за UTC+2, тож усю зиму час був на
годину більший. Те саме в `parse_rss._parse_rayon_date` (дати rayon.in.ua).

🔑 Стережемо ОБИДВА сезони: перевірка лише зими зеленіла б і над кодом,
у який зашили +2 замість +3 — тобто над тією самою вадою, дзеркально.
"""
import datetime
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import parse_rss  # noqa: E402
import parse_vopas  # noqa: E402

ok_n = fail_n = 0


def ok(name, cond, detail=""):
    global ok_n, fail_n
    if cond:
        ok_n += 1
        print(f"✅ {name}")
    else:
        fail_n += 1
        print(f"❌ {name}  — {detail}")


def utc(ms):
    return datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")


# ── rayon.in.ua: київський настінний час → UTC ───────────────────────────
z = parse_rss._parse_rayon_date("11.12.2026 20:30")
ok("🔴 зима: 20:30 Київ = 18:30 UTC", utc(z) == "2026-12-11 18:30", utc(z))
l = parse_rss._parse_rayon_date("21.07.2026 14:58")
ok("☀️ літо: 14:58 Київ = 11:58 UTC", utc(l) == "2026-07-21 11:58", utc(l))

# ── VOPAS: пояс, яким пишеться «Оновлено» ────────────────────────────────
tz = parse_vopas.KYIV_TZ
зима = datetime.datetime(2026, 12, 11, 17, 55, tzinfo=datetime.timezone.utc).astimezone(tz)
ok("🔴 зима: прогін 17:55 UTC пише «Оновлено 19:55»", зима.strftime("%H:%M") == "19:55", зима.strftime("%H:%M"))
літо = datetime.datetime(2026, 7, 11, 17, 55, tzinfo=datetime.timezone.utc).astimezone(tz)
ok("☀️ літо: прогін 17:55 UTC пише «Оновлено 20:55»", літо.strftime("%H:%M") == "20:55", літо.strftime("%H:%M"))

# ── У коді не лишилось зашитого зсуву ─────────────────────────────────────
src = (Path(__file__).parent / "parse_vopas.py").read_text(encoding="utf-8")
ok("🛑 parse_vopas без «timedelta(hours=3)»", "timedelta(hours=3)" not in src)

print(f"\n{'✅' if not fail_n else '❌'} {ok_n}/{ok_n + fail_n} перевірок пройдено")
sys.exit(1 if fail_n else 0)
