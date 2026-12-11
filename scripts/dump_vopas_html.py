#!/usr/bin/env python3
"""Діагностика сторінки пошуку VOPAS — ЩО САМЕ віддає сайт на запит пари.

Запускається з `.github/workflows/test-vopas.yml` (крок «Dump HTML preview»).
З пісочниці Claude сайт недосяжний (неповний TLS-ланцюжок), тому дивимось
очима GitHub-раннера.

Навіщо (аудит 11.12): парсер отримує 411 рейсів на 14 запитів, а сайт на пару
«Луцьк→Олика» показує людині 11. Треба побачити, які картки на сторінці —
ВІДПОВІДЬ на запит, а які — сусідній блок (інші рейси зі станції), і за якою
ознакою їх розрізнити.

Друкує для кожної пари: скільки карток `div.result-cols`, і для кожної —
назву, час, ланцюжок класів предків до <body>.
"""
from __future__ import annotations

import datetime
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from bs4 import BeautifulSoup  # noqa: E402
import parse_vopas as pv  # noqa: E402

PAIRS = [("Луцьк", "Олика"), ("Луцьк", "Личани"), ("Ківерці", "Носовичі")]


def ancestors(el) -> str:
    chain = []
    p = el.parent
    while p is not None and p.name not in ("body", "[document]"):
        cls = ".".join(p.get("class", []))
        ident = p.get("id")
        chain.append(f"{p.name}{'#' + ident if ident else ''}{'.' + cls if cls else ''}")
        p = p.parent
    return " < ".join(chain[:6])


def main() -> int:
    date = (sys.argv[1] if len(sys.argv) > 1
            else datetime.date.today().strftime("%d.%m.%Y"))
    for a, b in PAIRS:
        url = pv.build_url(a, b, date)
        print(f"\n===== {a} → {b} · {date} =====")
        try:
            html = pv.fetch_html(url)
        except Exception as e:  # noqa: BLE001
            print("  fetch error:", e)
            continue
        soup = BeautifulSoup(html, "html.parser")
        cards = soup.select("div.result-cols")
        print(f"  карток result-cols: {len(cards)}")
        # Заголовки/розділювачі між блоками — шукаємо текст «рейс» поза картками
        for h in soup.find_all(string=lambda s: s and ("РЕЙС" in s.upper()) and len(s.strip()) < 80):
            par = h.parent
            if par and not par.find_parent("div", class_="result-cols"):
                print(f"  [заголовок] <{par.name} class={'.'.join(par.get('class', []))}> {h.strip()}")
        for i, c in enumerate(cards):
            info = pv.parse_card(c) or {}
            print(f"  {i:3d} {info.get('departure_time')}→{info.get('arrival_time')} "
                  f"{(info.get('route_name') or '')[:40]:40s} | {ancestors(c)}")
            if i >= 40:
                print(f"  … ще {len(cards) - 41}")
                break
    return 0


if __name__ == "__main__":
    sys.exit(main())
