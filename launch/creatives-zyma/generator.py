#!/usr/bin/env python3
# Шляхи SHOTS/UP вказують на тимчасову теку сесії 11.12 — у новому чаті підставити свіжі знімки.
"""Тестова зимова карусель «Громади» — 7 слайдів 1080×1350 (11.12.2026)."""
import base64, io, json, pathlib, qrcode, qrcode.image.svg

C = pathlib.Path(__file__).parent
UP = pathlib.Path('/root/.claude/uploads/14711fcd-2e97-5388-904c-ff72de1c5f80')
SHOTS = {
    'home': UP / '6968610d-image.png',
    'feed': UP / 'e9b5cb7a-image.png',
    'ask': UP / '3a46c17a-image.png',
    'board': UP / 'b1938f42-image.png',
    'bus': C / 'bus_fixed.png',
}

CASTLE = '''<svg viewBox="0 0 120 92" xmlns="http://www.w3.org/2000/svg" class="castle">
<defs><mask id="m"><rect width="120" height="92" fill="#fff"/>
<path d="M50 92V70a10 10 0 0 1 20 0v22z" fill="#000"/>
<path d="M17 44a3 3 0 0 1 6 0v10h-6z M97 44a3 3 0 0 1 6 0v10h-6z M56 40a4 4 0 0 1 8 0v10h-8z M39 58a2.5 2.5 0 0 1 5 0v8h-5z M76 58a2.5 2.5 0 0 1 5 0v8h-5z" fill="#000"/>
</mask></defs>
<g mask="url(#m)" fill="currentColor">
<path d="M6 92V22h6v-7h6v7h4v-7h6v7h6v70z"/>
<path d="M84 92V22h6v-7h6v7h4v-7h6v7h6v70z"/>
<path d="M34 92V46h5v-6h6v6h5v-6h6v6h8v-6h6v6h5v-6h6v6h5v46z"/>
<path d="M48 30V18h4v-5h5v5h6v-5h5v5h4v12z"/>
<path d="M60 0l13 13H47z"/>
</g></svg>'''


def data_uri(p):
    return 'data:image/png;base64,' + base64.b64encode(p.read_bytes()).decode()


def qr_svg(url):
    img = qrcode.make(url, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=0)
    buf = io.BytesIO(); img.save(buf)
    s = buf.getvalue().decode()
    return s[s.index('<svg'):]


STATUS = '''<div class="sbar"><span class="t">9:41</span>
<svg class="ic" viewBox="0 0 78 14"><g fill="#000">
<rect x="0" y="9" width="3.2" height="4.5" rx="1"/><rect x="4.8" y="6.5" width="3.2" height="7" rx="1"/>
<rect x="9.6" y="3.8" width="3.2" height="9.7" rx="1"/><rect x="14.4" y="1" width="3.2" height="12.5" rx="1"/>
<path d="M30.5 3.2a11 11 0 0 1 7.6 3l1.3-1.4a13 13 0 0 0-17.8 0l1.3 1.4a11 11 0 0 1 7.6-3zm0 3.7a7 7 0 0 1 4.9 2l1.3-1.4a9 9 0 0 0-12.4 0l1.3 1.4a7 7 0 0 1 4.9-2zm0 3.7a3.2 3.2 0 0 1 2.2.9l-2.2 2.4-2.2-2.4a3.2 3.2 0 0 1 2.2-.9z"/>
<rect x="45.5" y="1.2" width="25" height="12" rx="3.8" fill="none" stroke="#000" stroke-opacity=".38" stroke-width="1.1"/>
<rect x="47.5" y="3.2" width="21" height="8" rx="2.2"/>
<path d="M72 5.3v4a2.2 2.2 0 0 0 0-4z" fill-opacity=".45"/></g></svg></div>'''


def phone(shot, cls=''):
    return f'''<div class="phone {cls}"><div class="btn b1"></div><div class="btn b2"></div><div class="btn b3"></div><div class="btn b4"></div>
<div class="screen"><img src="{data_uri(shot)}">{STATUS}<div class="island"></div></div></div>'''


SLIDES = [
    dict(kind='cover', h1='Твоя громада', acc='у смартфоні',
         sub='Новини, автобуси, питання й оголошення Олицької громади — в одному застосунку'),
    dict(shot='home', h1='Все головне', acc='на одному екрані',
         sub='Погода, найближчий автобус і свіжі новини — щойно відкрив'),
    dict(shot='feed', h1='Чим живе', acc='громада',
         sub='Дописи місцевих сторінок і історія сіл — в одній стрічці'),
    dict(shot='ask', h1='Спитай —', acc='тобі дадуть відповідь',
         sub='Де нотаріус, коли табір, як працює ЦНАП — сусіди знають'),
    dict(shot='board', h1='Продай, купи,', acc='знайди роботу',
         sub='Дошка оголошень для своїх: продам, куплю, віддам, шукаю'),
    dict(shot='bus', h1='Знай, коли', acc='твій автобус',
         sub='Розклад і стан рейсу для всіх сіл громади — щодня'),
    dict(kind='install', h1='Встанови', acc='за хвилину',
         sub='Без App Store і без реєстрації'),
]

CSS = (C / 'fonts' / 'fonts.css').read_text().replace('url(', 'url(../fonts/') + r'''
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1080px;height:1350px;overflow:hidden;background:#1a050c}
body{font-family:Manrope,sans-serif;color:#fff;position:relative;-webkit-font-smoothing:antialiased}
.bg{position:absolute;inset:0;background:
 radial-gradient(900px 700px at 85% 8%,rgba(214,226,255,.20),transparent 60%),
 radial-gradient(800px 800px at 10% 30%,rgba(176,40,78,.55),transparent 65%),
 radial-gradient(700px 600px at 90% 75%,rgba(120,22,52,.7),transparent 70%),
 radial-gradient(1000px 500px at 50% 110%,rgba(240,200,220,.16),transparent 70%),
 linear-gradient(160deg,#3d0a1b 0%,#260613 45%,#170309 100%)}
.sheen{position:absolute;inset:0;background:conic-gradient(from 210deg at 70% 30%,rgba(255,180,210,.0),rgba(200,220,255,.07),rgba(255,170,200,.05),rgba(255,255,255,0) 60%);mix-blend-mode:screen}
canvas{position:absolute;inset:0}
.grain{position:absolute;inset:0;opacity:.16;mix-blend-mode:overlay;pointer-events:none}
.top{position:absolute;left:72px;right:72px;top:62px;display:flex;align-items:center;justify-content:space-between;z-index:5}
.brand{display:flex;align-items:center;gap:14px;color:#fff;filter:drop-shadow(0 3px 8px rgba(0,0,0,.45))}
.brand .castle{height:30px;width:auto}
.brand b{font-family:'PT Serif',Georgia,serif;font-weight:700;font-size:30px;letter-spacing:.08em}
.num{font-size:22px;font-weight:500;letter-spacing:.12em;color:rgba(255,255,255,.55)}
.txt{position:absolute;left:72px;right:72px;top:140px;z-index:5}
h1{font-weight:300;font-size:86px;line-height:1.0;letter-spacing:-.045em}
h1 .acc{display:block;font-weight:400;background:linear-gradient(92deg,#ffe3ea 0%,#f3a7b8 45%,#d5617d 80%,#b83a5a 100%);-webkit-background-clip:text;background-clip:text;color:transparent;padding-bottom:6px}
p.sub{margin-top:22px;font-size:30px;line-height:1.35;font-weight:400;color:rgba(255,236,241,.74);letter-spacing:-.01em;max-width:860px}
.phone{position:absolute;left:50%;top:430px;width:528px;height:1112px;margin-left:-264px;border-radius:84px;z-index:4;
 background:linear-gradient(135deg,#8d8a92 0%,#e7e4ea 18%,#76737c 40%,#c9c6cd 62%,#5d5a63 85%,#b7b4bb 100%);
 box-shadow:0 60px 120px rgba(0,0,0,.6),0 20px 40px rgba(20,0,8,.5),inset 0 0 0 1.5px rgba(255,255,255,.35)}
.phone::before{content:'';position:absolute;inset:5px;border-radius:79px;background:#0b0b0d}
.screen{position:absolute;inset:14px;border-radius:70px;overflow:hidden;background:#fff}
.screen img{width:100%;display:block}
.island{position:absolute;top:18px;left:50%;width:150px;height:44px;margin-left:-75px;border-radius:22px;background:#000}
.sbar{position:absolute;top:0;left:0;right:0;height:65px;background:#fff;display:flex;align-items:center;justify-content:space-between;padding:6px 40px 0 64px}
.sbar .t{font-family:Inter,'Inter Display',sans-serif;font-weight:600;font-size:21px;color:#000;letter-spacing:-.01em}
.sbar .ic{width:78px;height:14px}
.btn{position:absolute;background:linear-gradient(90deg,#6c6970,#c8c5cc,#6c6970);border-radius:3px;width:5px}
.b1{left:-4px;top:200px;height:40px}.b2{left:-4px;top:270px;height:78px}.b3{left:-4px;top:362px;height:78px}.b4{right:-4px;top:300px;height:120px}
.flake{position:absolute;z-index:3;color:#f4f7ff}
.cover .txt{top:auto;bottom:250px}
.cover h1{font-size:118px}
.cover p.sub{font-size:33px;max-width:880px}
.mark{position:absolute;left:0;right:0;top:300px;display:flex;flex-direction:column;align-items:center;gap:26px;z-index:5;filter:drop-shadow(0 10px 24px rgba(0,0,0,.5))}
.mark .castle{height:120px;width:auto;color:#fff}
.mark b{font-family:'PT Serif',Georgia,serif;font-weight:700;font-size:92px;letter-spacing:.1em}
.swipe{position:absolute;right:72px;bottom:96px;font-size:24px;font-weight:600;letter-spacing:.14em;color:rgba(255,255,255,.6);z-index:5}
.steps{position:absolute;left:72px;top:520px;z-index:5;display:flex;flex-direction:column;gap:34px;width:500px}
.step{display:flex;gap:22px;align-items:flex-start;font-size:30px;line-height:1.3;color:rgba(255,240,244,.9)}
.step i{flex:none;width:52px;height:52px;border-radius:50%;border:1.5px solid rgba(255,220,230,.5);display:flex;align-items:center;justify-content:center;font-style:normal;font-weight:600;font-size:24px;background:rgba(255,255,255,.06)}
.step b{font-weight:700;color:#fff}
.qr{position:absolute;right:72px;top:520px;width:380px;padding:34px;border-radius:40px;background:#fff;z-index:5;box-shadow:0 40px 90px rgba(0,0,0,.55);text-align:center}
.qr svg{width:312px;height:312px;display:block}
.qr svg path{fill:#2a0712}
.qr span{display:block;margin-top:20px;font-size:25px;font-weight:700;color:#3d0a1b;letter-spacing:-.01em}
.url{position:absolute;left:72px;right:72px;bottom:210px;z-index:5;padding:30px 40px;border-radius:28px;background:rgba(255,255,255,.07);border:1px solid rgba(255,220,230,.22);font-size:28px;color:rgba(255,236,241,.8);line-height:1.4}
.url b{color:#fff}
'''

SNOW_JS = r'''
(function(){
const cv=document.getElementById('snow'),x=cv.getContext('2d');cv.width=2160;cv.height=2700;x.scale(2,2);
let s=SEED;const r=()=>{s=(s*16807)%2147483647;return s/2147483647};
const avoid=AVOID; // [x0,y0,x1,y1]
function inA(px,py){return avoid.some(a=>px>a[0]&&px<a[2]&&py>a[1]&&py<a[3])}
function edgeW(px,py){const dx=Math.min(px,1080-px)/540,dy=Math.min(py,1350-py)/675;return 1-Math.min(dx,dy)}
function dot(px,py,rad,al,blur){x.save();x.filter=blur?`blur(${blur}px)`:'none';const g=x.createRadialGradient(px,py,0,px,py,rad);
g.addColorStop(0,`rgba(255,255,255,${al})`);g.addColorStop(.55,`rgba(240,244,255,${al*.6})`);g.addColorStop(1,'rgba(255,255,255,0)');
x.fillStyle=g;x.beginPath();x.arc(px,py,rad,0,7);x.fill();x.restore()}
// far bokeh — великі розмиті
for(let i=0;i<46;i++){const px=r()*1080,py=r()*1350;if(r()>edgeW(px,py)*1.1)continue;dot(px,py,14+r()*26,.10+r()*.12,6+r()*6)}
// mid snow
for(let i=0;i<420;i++){const px=r()*1080,py=r()*1350;if(r()>edgeW(px,py)*.95+.08)continue;if(inA(px,py)&&(r()<.85||py<440))continue;dot(px,py,1.6+r()*3,.35+r()*.4,0)}
// near — чіткі крупні сніжинки по краях
for(let i=0;i<70;i++){const px=r()*1080,py=r()*1350;if(edgeW(px,py)<.72)continue;if(inA(px,py))continue;dot(px,py,4+r()*5,.75+r()*.2,r()<.5?1.5:0)}
})();
'''

FLAKE = '''<svg viewBox="-50 -50 100 100" class="flake" style="{st}"><g stroke="currentColor" stroke-width="{w}" stroke-linecap="round" fill="none">
''' + ''.join(f'<g transform="rotate({a})"><path d="M0 0V-46M0-16l-9-9M0-16l9-9M0-30l-7-7M0-30l7-7M0-40l-4-4M0-40l4-4"/></g>' for a in range(0, 360, 60)) + '''
<circle r="5"/></g></svg>'''

GRAIN = '''<svg class="grain" width="1080" height="1350"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .9 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>'''


def flakes(i):
    # два плани, як було з листям: чітка спереду, розмита позаду — лише по кутах
    sh = 'opacity:.85;filter:drop-shadow(0 4px 10px rgba(0,0,0,.35))'
    if i == 0:
        sets = [[(f'right:-40px;top:-30px;width:260px;{sh}', 2.2), ('left:-70px;bottom:-60px;width:330px;opacity:.35;filter:blur(7px)', 3)]]
    else:
        sets = [
            [(f'right:-56px;bottom:70px;width:230px;{sh}', 2.2), ('left:-110px;top:470px;width:280px;opacity:.30;filter:blur(7px)', 3)],
            [(f'left:-56px;bottom:60px;width:220px;{sh}', 2.3), ('right:-110px;top:500px;width:280px;opacity:.30;filter:blur(7px)', 3)],
        ]
        i -= 1
        if i == 5:
            sets = [[(f'left:-60px;bottom:-60px;width:210px;{sh}', 2.3), ('right:-110px;top:180px;width:260px;opacity:.28;filter:blur(7px)', 3)]]; i = 0
    return ''.join(FLAKE.format(st=st, w=w) for st, w in sets[i % 2])


def build(i, s):
    n = i + 1
    kind = s.get('kind', 'shot')
    avoid = [[40, 40, 1040, 420]] if kind == 'shot' else [[40, 40, 1040, 1220]]
    if kind == 'shot':
        avoid.append([250, 420, 830, 1350])
    top = '' if kind == 'cover' else f'<div class="top"><div class="brand">{CASTLE}<b>ГРОМАДА</b></div><div class="num">{n:02d} / 07</div></div>'
    body = f'<div class="txt"><h1>{s["h1"]}<span class="acc">{s["acc"]}</span></h1><p class="sub">{s["sub"]}</p></div>'
    extra = ''
    if kind == 'shot':
        extra = phone(SHOTS[s['shot']])
    elif kind == 'cover':
        extra = f'<div class="mark">{CASTLE}<b>ГРОМАДА</b></div><div class="swipe">ГОРТАЙ →</div>'
    else:
        extra = f'''<div class="steps">
<div class="step"><i>1</i><div>Наведи камеру на <b>QR-код</b> або натисни посилання в шапці профілю</div></div>
<div class="step"><i>2</i><div>На iPhone відкрий у <b>Safari</b>, далі «Поділитися»</div></div>
<div class="step"><i>3</i><div>«<b>На початковий екран</b>» — і громада завжди під рукою</div></div></div>
<div class="qr">{qr_svg("https://castlelife.org/install.html")}<span>castlelife.org</span></div>
<div class="url">На Android — Chrome сам запропонує <b>«Встановити застосунок»</b></div>'''
    js = SNOW_JS.replace('SEED', str(1234567 + n * 7919)).replace('AVOID', json.dumps(avoid))
    return f'''<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><style>{CSS}</style></head>
<body class="{kind}"><div class="bg"></div><div class="sheen"></div><canvas id="snow" style="width:1080px;height:1350px"></canvas>
{flakes(i)}{GRAIN}{top}{body}{extra}<script>{js}</script></body></html>'''


if __name__ == '__main__':
    out = C / 'html'; out.mkdir(exist_ok=True)
    for i, s in enumerate(SLIDES):
        (out / f's{i+1}.html').write_text(build(i, s))
    print('ok', len(SLIDES))
