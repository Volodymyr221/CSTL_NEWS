#!/usr/bin/env python3
"""Карусель «Громади» у стилі Apple — світла й темна версії (11.12.2026).
Логотип — оригінальний медальйон Вови (logo_med.png, вирізаний по колу з його файлу)."""
import pathlib, sys
from gen import SHOTS, STATUS, data_uri, qr_svg
# 12.12: Вова перезняв екрани для слайдів 2, 3 і 6
_UP = pathlib.Path('/root/.claude/uploads/14711fcd-2e97-5388-904c-ff72de1c5f80')
SHOTS.update(home=_UP / 'c7bba598-image.png', feed=_UP / '85e05eae-image.png', bus=_UP / 'd0476d20-image.png')

C = pathlib.Path(__file__).parent
LOGO = data_uri(C / 'logo_med.png')

SLIDES = [
    dict(kind='cover'),
    dict(shot='home', eye='Громада', h1='Все головне.', acc='На одному екрані.',
         sub='Погода, найближчий автобус і свіжі новини — щойно відкрив.'),
    dict(shot='feed', eye='Стрічка', h1='Чим живе', acc='громада.',
         sub='Дописи місцевих сторінок і історія сіл — в одній стрічці.'),
    dict(shot='ask', eye='Питання', h1='Спитай.', acc='Тобі дадуть відповідь.',
         sub='Де нотаріус, коли табір, як працює ЦНАП — сусіди знають.'),
    dict(shot='board', eye='Дошка', h1='Продай, купи,', acc='знайди роботу.',
         sub='Дошка оголошень для своїх: продам, куплю, віддам, шукаю.'),
    dict(shot='bus', eye='Автобуси', h1='Знай, коли', acc='твій автобус.',
         sub='Розклад і стан рейсу для всіх сіл громади — щодня.'),
    dict(kind='install'),
]

THEMES = {
    'svitla': dict(bg='radial-gradient(900px 600px at 50% 78%,#ffffff 0%,#f5f5f7 60%,#ececf0 100%)',
                   fg='#1d1d1f', sub='#6e6e73', eye='#9b1c37',
                   acc='linear-gradient(90deg,#c43a5c 0%,#8f1730 55%,#5e0d1f 100%)',
                   frame='linear-gradient(135deg,#a9a6ad 0%,#f2f0f4 20%,#8e8b93 45%,#dddbe0 70%,#9a979f 100%)',
                   shadow='0 70px 120px rgba(60,10,25,.18),0 24px 50px rgba(0,0,0,.14)',
                   glow='radial-gradient(520px 420px at 50% 62%,rgba(196,58,92,.10),transparent 70%)',
                   card='#fff', cardb='rgba(0,0,0,.06)', num='#86868b'),
    'temna': dict(bg='#000', fg='#f5f5f7', sub='#a1a1a6', eye='#ff8fa8',
                  acc='linear-gradient(90deg,#ffd0db 0%,#ff7f9c 45%,#d6385e 100%)',
                  frame='linear-gradient(135deg,#3a383d 0%,#8a878e 20%,#2c2a2f 45%,#6d6a71 70%,#323035 100%)',
                  shadow='0 60px 140px rgba(214,56,94,.22),0 20px 60px rgba(0,0,0,.8)',
                  glow='radial-gradient(560px 460px at 50% 66%,rgba(214,56,94,.30),transparent 70%)',
                  card='#1c1c1e', cardb='rgba(255,255,255,.08)', num='#6e6e73'),
}


def css(t):
    return f'''
*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:1080px;height:1350px;overflow:hidden}}
body{{background:{t['bg']};color:{t['fg']};font-family:'Inter Display',Inter,sans-serif;-webkit-font-smoothing:antialiased;position:relative;text-align:center}}
.glow{{position:absolute;inset:0;background:{t['glow']}}}
.logo{{position:absolute;left:50%;top:64px;width:76px;height:76px;margin-left:-38px;filter:drop-shadow(0 6px 14px rgba(0,0,0,.18))}}
.num{{position:absolute;right:64px;top:92px;font:500 20px Inter;letter-spacing:.06em;color:{t['num']}}}
.eye{{position:absolute;left:0;right:0;top:178px;font-weight:600;font-size:28px;color:{t['eye']};letter-spacing:-.005em}}
h1{{position:absolute;left:60px;right:60px;top:224px;font-weight:700;font-size:74px;line-height:1.06;letter-spacing:-.035em}}
.acc{{display:block;background:{t['acc']};-webkit-background-clip:text;background-clip:text;color:transparent;padding-bottom:4px}}
.sub{{position:absolute;left:140px;right:140px;top:410px;font-weight:400;font-size:28px;line-height:1.38;color:{t['sub']};letter-spacing:-.01em}}
.phone{{position:absolute;left:50%;top:540px;width:500px;height:1052px;margin-left:-250px;border-radius:80px;background:{t['frame']};box-shadow:{t['shadow']}}}
.phone::before{{content:'';position:absolute;inset:4px;border-radius:76px;background:#000}}
.screen{{position:absolute;inset:12px;border-radius:68px;overflow:hidden;background:#fff}}
.screen img{{width:100%;display:block}}
.island{{position:absolute;top:17px;left:50%;width:140px;height:41px;margin-left:-70px;border-radius:21px;background:#000}}
.sbar{{position:absolute;top:0;left:0;right:0;height:62px;background:#fff;display:flex;align-items:center;justify-content:space-between;padding:6px 38px 0 60px}}
.sbar .t{{font:600 20px Inter;color:#000}}
.sbar .ic{{width:74px;height:13px}}
.btn{{position:absolute;background:{t['frame']};border-radius:3px;width:4px}}
.b1{{left:-3px;top:190px;height:38px}}.b2{{left:-3px;top:256px;height:74px}}.b3{{left:-3px;top:344px;height:74px}}.b4{{right:-3px;top:286px;height:114px}}
/* обкладинка */
.cover .big{{position:absolute;left:50%;top:250px;width:340px;height:340px;margin-left:-170px;filter:drop-shadow(0 30px 50px rgba(0,0,0,.22))}}
.cover .eye{{top:680px}}
.cover h1{{top:730px;font-size:104px;line-height:1.02}}
.cover .sub{{top:975px;left:150px;right:150px}}
.cover .more{{position:absolute;left:0;right:0;bottom:84px;font:500 24px Inter;color:{t['num']};letter-spacing:.02em}}
/* встановлення */
.qr{{position:absolute;left:50%;top:520px;width:380px;margin-left:-190px;padding:34px;border-radius:44px;background:#fff;color:#1d1d1f;border:1px solid {t['cardb']};box-shadow:0 30px 70px rgba(0,0,0,.14)}}
.qr svg{{width:312px;height:312px;display:block}}
.qr svg path{{fill:#1d1d1f}}
.qr span{{display:block;margin-top:18px;font-weight:600;font-size:26px;letter-spacing:-.01em}}
.steps{{position:absolute;left:60px;right:60px;top:1010px;display:flex;gap:20px}}
.step{{flex:1;padding:26px 20px;border-radius:30px;background:{t['card']};border:1px solid {t['cardb']};font-size:23px;line-height:1.35;color:{t['sub']}}}
.step i{{display:block;font-style:normal;font-weight:700;font-size:20px;color:{t['eye']};margin-bottom:8px;letter-spacing:.04em}}
.step b{{color:{t['fg']};font-weight:600}}
.andr{{position:absolute;left:0;right:0;bottom:62px;font-size:22px;color:{t['num']}}}
'''


def body(n, s):
    k = s.get('kind', 'shot')
    if k == 'cover':
        return f'''<img class="big" src="{LOGO}"><div class="eye">Громада</div>
<h1>Твоя громада.<span class="acc">У смартфоні.</span></h1>
<div class="sub">Новини, автобуси, питання й оголошення Олицької громади — в одному застосунку.</div>
<div class="more">Гортай →</div>'''
    top = f'<img class="logo" src="{LOGO}"><div class="num">{n} / 7</div>'
    if k == 'install':
        return top + f'''<div class="eye">Встановлення</div><h1>Встанови<span class="acc">за хвилину.</span></h1>
<div class="sub">Без App Store і без реєстрації.</div>
<div class="qr">{qr_svg("https://castlelife.org/install.html")}<span>castlelife.org</span></div>
<div class="steps"><div class="step"><i>1</i>Скануй <b>QR-код</b> або тисни посилання в профілі</div>
<div class="step"><i>2</i>На iPhone — у <b>Safari</b>, далі «Поділитися»</div>
<div class="step"><i>3</i>«<b>На початковий екран</b>» — і готово</div></div>
<div class="andr">На Android Chrome сам запропонує «Встановити застосунок».</div>'''
    return top + f'''<div class="glow"></div><div class="eye">{s['eye']}</div>
<h1>{s['h1']}<span class="acc">{s['acc']}</span></h1><div class="sub">{s['sub']}</div>
<div class="phone"><div class="btn b1"></div><div class="btn b2"></div><div class="btn b3"></div><div class="btn b4"></div>
<div class="screen"><img src="{data_uri(SHOTS[s['shot']])}">{STATUS}<div class="island"></div></div></div>'''


if __name__ == '__main__':
    for name, t in THEMES.items():
        out = C / f'html_{name}'; out.mkdir(exist_ok=True)
        for i, s in enumerate(SLIDES):
            (out / f's{i+1}.html').write_text(
                f'<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><style>{css(t)}</style></head>'
                f'<body class="{s.get("kind", "shot")}">{body(i+1, s)}</body></html>')
    print('ok')
