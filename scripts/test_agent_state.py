"""Сторож: АГЕНТ, ЯКИЙ СТОЇТЬ, ЦЕ ВИДНО (07.11.2026).

Аудит ботів 07.11: агенти спільнот тиждень писали «план вичерпано», новинний —
«кабінет повний», а всі прогони зелені — ніхто не знав. Тепер кожен агент пише
свій стан у data/ai_spend.json (`agents_state`), адмінка його показує.
Міряє: (1) місія з планом і 0 чернеток → «стоїть»; (2) календарна місія з 0 → не
«стоїть» (у вікні просто нема свята); (3) повна шухляда → «чекає»; (4) стан
пишеться лише при ЗМІНІ (ts = «відколи»); (5) ключ агента = мітка прогону.
Запуск: python3 scripts/test_agent_state.py
"""
import os, sys, json, tempfile, types
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from editor.core import spend
import editor.run as run

ok_n = bad = 0
def ok(name, cond, info=""):
    global ok_n, bad
    print(("✅ " if cond else "❌ ") + name + (f"  — {info}" if info else ""))
    if cond: ok_n += 1
    else: bad += 1

tmp = Path(tempfile.mkdtemp()) / "ai_spend.json"
spend.SPEND_PATH = tmp
state = lambda: json.loads(tmp.read_text(encoding="utf-8")).get("agents_state", {}) if tmp.exists() else {}

ok("ключ агента = мітка прогону", run._агент({"spend_prefix": "olyka:"}) == "olyka" and run._агент({"spend_prefix": "holiday:"}) == "holiday")

# Підміняємо важкі частини main(): місію, конвеєр, бюджет, шухляду.
def прогін(mission, drafts, шухляда=None):
    run.load_mission = lambda name: dict(mission)
    run.Pipeline = lambda m: types.SimpleNamespace(run=lambda dry_run, sink_override: drafts)
    spend.budget_block = lambda *a: None
    import editor.sinks.page_draft as pd
    pd.скільки_чернеток = lambda page: шухляда
    run._сторінка_місії = lambda m: 3
    sys.argv = ["x", "--mission", mission["name"]]
    run.main()

plan = {"name": "olyka_castle", "source": "plan", "plan": "olyka_castle", "spend_prefix": "olyka:", "keep_drafts": 2}
прогін(plan, [])
ok("🔴 план без тем і 0 чернеток → «стоїть»", state().get("olyka", {}).get("стан") == "стоїть", str(state().get("olyka")))
ts1 = state()["olyka"]["ts"]
прогін(plan, [])
ok("🔴 той самий стан удруге — файл не переписується (ts = «відколи»)", state()["olyka"]["ts"] == ts1)
прогін(plan, [], шухляда=2)
ok("повна шухляда → «чекає»", state()["olyka"]["стан"] == "чекає", str(state()["olyka"]))
прогін(plan, [types.SimpleNamespace(title="Костел Пресвятої Трійці", image=None, image_query="")], шухляда=0)
ok("написав чернетку → «працює»", state()["olyka"]["стан"] == "працює")

cal = {"name": "holidays", "source": "calendar", "spend_prefix": "holiday:"}
прогін(cal, [])
ok("🔴 свята: 0 чернеток — НЕ «стоїть» (у вікні нема свята)", state().get("holiday", {}).get("стан") == "працює", str(state().get("holiday")))

# 🔴 11.12 — ПОРОЖНІЙ РАХУНОК ANTHROPIC ≠ «ТЕМИ ВИЧЕРПАНО».
# З ~20.11 кожен виклик давав HTTP 400 «credit balance is too low», а адмінка казала
# «теми вичерпано» (Olyka, Історія) і «працює» (новини). Відтворюємо справжню
# відмову через urlopen, щоб міряти той самий шлях, яким іде прод.
import io, urllib.error, urllib.request
ТІЛО = b'{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}'
викликів = [0]
def відмова(*a, **k):
    викликів[0] += 1
    raise urllib.error.HTTPError("https://api.anthropic.com/v1/messages", 400, "Bad Request", {}, io.BytesIO(ТІЛО))
справжній_urlopen = urllib.request.urlopen
urllib.request.urlopen = відмова
os.environ.setdefault("ANTHROPIC_API_KEY", "dummy")
from editor.writers.brand_writer import BrandWriter
def прогін_з_відмовою(mission):
    def pipe(m):
        def go(dry_run, sink_override):
            r = BrandWriter().write({"id": "t", "topic": "тема", "facts": ["факт"]}, m)
            return [r] if r else []
        return types.SimpleNamespace(run=go)
    run.load_mission = lambda name: dict(mission)
    run.Pipeline = pipe
    spend.budget_block = lambda *a: None
    import editor.sinks.page_draft as pd
    pd.скільки_чернеток = lambda page: 0
    run._сторінка_місії = lambda m: 3
    sys.argv = ["x", "--mission", mission["name"]]
    run.main()
spend._без_коштів = False
ok("звичайна 400 (не про кошти) — не «без коштів»", not spend.це_без_коштів(400, '{"error":"max_tokens too large"}'))
прогін_з_відмовою(plan)
st = state().get("olyka", {})
ok("🔴 400 «credit balance» у писача → прапорець піднято", spend.без_коштів())
ok("🔴 адмінка: «стоїть» з причиною «немає коштів», а НЕ «теми вичерпано»",
   st.get("стан") == "стоїть" and "немає коштів" in st.get("причина", "") and "вичерпано" not in st.get("причина", ""), str(st))

# Агент новин: та сама відмова — без фантомної «підозри на списання» $0.30.
spend._без_коштів = False
sys.path.insert(0, str(ROOT / "scripts"))
import ai_news_agent as agent
agent.time.sleep = lambda *_: None
викликів[0] = 0
text, usage, ok_ = agent.call_agent("тест")
ok("🔴 агент новин: 400 «credit balance» розпізнано", agent.без_коштів())
ok("агент новин: на порожньому рахунку не повторює запит (1 виклик)", викликів[0] == 1, f"викликів: {викликів[0]}")
urllib.request.urlopen = справжній_urlopen
spend._без_коштів = False

print(f"\n{'✅' if not bad else '❌'} {ok_n}/{ok_n + bad} перевірок пройдено")
sys.exit(1 if bad else 0)
