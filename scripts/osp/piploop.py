"""piploop.py <guards folder> <program> <os,os> <rounds> [video|all] [headed]: opens the small windows of a page again and again and says when the browser stops"""
import asyncio, importlib.util, os, subprocess, sys, time
G, exe, systems, rounds = sys.argv[1], sys.argv[2], sys.argv[3].split(","), int(sys.argv[4]); mode = sys.argv[5] if len(sys.argv) > 5 else "all"; headed = len(sys.argv) > 6
sys.path.insert(0, G); sys.argv = [sys.argv[0], "--binary", exe]
spec = importlib.util.spec_from_file_location("g", os.path.join(G, "popup-window-size.py")); g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
from camoufox.async_api import AsyncCamoufox
STEPS = (("first", "open"), ("smaller", "resizeTo", 360, 340), ("again", "open"), ("widened", "resizeBy", 9999, 9999), ("largest", "open", {"width": 3000, "height": 3000}), ("grown", "resizeTo", 9999, 9999))
async def one(system):
    top, height = (25, 1055) if system == "macos" else (0, 1032 if system == "windows" else 1053)
    config = {**g.CONFIG, "screen.availLeft": 0, "screen.availTop": top, "screen.availWidth": 1920, "screen.availHeight": height}
    start = time.time(); k = 0; step = "start"
    try:
        async with AsyncCamoufox(headless=not headed, os=system, executable_path=exe, config=config, env={**os.environ, **g.REAL_SCREEN}, i_know_what_im_doing=True) as browser:
            if os.environ.get("CDB"):
                import psutil
                # The program starts itself a second time: the browser is the one whose parent has the same name.
                mine = [p for p in psutil.process_iter(["name", "create_time", "ppid", "pid", "cmdline"]) if p.info["name"] == "aliasmode.exe"]; ids = {p.info["pid"] for p in mine}
                main = max((p for p in mine if p.info["ppid"] in ids and "-contentproc" not in (p.info["cmdline"] or [])), key=lambda p: p.info["create_time"])
                print("debugger on", main.info["pid"], "of", [(p.info["pid"], p.info["ppid"], "-contentproc" in (p.info["cmdline"] or [])) for p in mine], flush=True)
                subprocess.Popen([os.environ["CDB"], "-p", str(main.info["pid"]), "-i", os.path.dirname(exe), "-logo", os.environ["CDBLOG"] + f"-{system}.log", "-cf", os.environ["CDBCMD"]], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                await asyncio.sleep(12)
            for k in range(rounds):
                page = await browser.new_page(); await page.route(g.PAGE, lambda route: route.fulfill(content_type="text/html", body="<p>small windows</p>")); step = "goto"; await page.goto(g.PAGE); await page.bring_to_front()
                if mode == "all":
                    for name, action, *values in STEPS: step = name; await page.mouse.click(200, 200); await page.evaluate(g.SMALL, [action, values])
                step = "video"; await page.mouse.click(200, 200); size = await asyncio.wait_for(page.evaluate(g.HIGH_VIDEO), 30)
                step = "close"; await page.close()
        print(system, "ok", rounds, "rounds", size, f"{time.time() - start:.0f}s", flush=True)
    except BaseException as e:
        print(system, "STOPPED in round", k, "at", step, type(e).__name__, str(e).split("\n")[0][:160], f"{time.time() - start:.0f}s", flush=True)
async def main():
    for system in systems: await one(system)
asyncio.run(main())
