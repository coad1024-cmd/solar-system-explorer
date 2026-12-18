import asyncio
import base64
import os
import re
import socket
import struct
import subprocess
import time
import urllib.request
import zlib
from pathlib import Path
from playwright.async_api import async_playwright


def make_png(w: int = 16, h: int = 16, rgba: bytes = b"\xff\xc0\x60\xff") -> bytes:
    raw = b"".join(b"\x00" + rgba * w for _ in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack("!IIBBBBB", w, h, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


async def wait_for_server(url: str, timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1) as resp:
                if resp.status == 200:
                    return
        except Exception:
            await asyncio.sleep(0.1)
    raise RuntimeError(f"Server did not start within {timeout}s at {url}")


async def run_e2e() -> None:
    root = Path(__file__).resolve().parent.parent
    port = find_free_port()
    base_url = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT": str(port), "HOST": "127.0.0.1"}
    proc = subprocess.Popen(
        ["node", "server.mjs"],
        cwd=str(root),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    try:
        await wait_for_server(base_url)

        async with async_playwright() as p:
            browser = await p.chromium.launch(
                executable_path="/usr/bin/chromium-browser",
                headless=True,
                args=[
                    "--use-fake-device-for-media-stream",
                    "--use-fake-ui-for-media-stream",
                    "--enable-webgl",
                ],
            )
            ctx = await browser.new_context(viewport={"width": 1280, "height": 800})
            page = await ctx.new_page()

            bad_responses = []
            page_errors = []
            console_errors = []

            page.on(
                "response",
                lambda r: bad_responses.append((r.status, r.url))
                if r.status >= 400 and "odml.pa.googleapis.com" not in r.url
                else None,
            )
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on(
                "console",
                lambda m: console_errors.append(m.text)
                if m.type == "error"
                and "odml.pa.googleapis.com" not in m.text
                and "Created TensorFlow Lite XNNPACK delegate" not in m.text
                else None,
            )

            # 1. Mouse mode startup, WebGL2 verification, and Solar System Explorer loaded
            await page.goto(f"{base_url}/?input=mouse", wait_until="networkidle", timeout=30000)
            dbg = await page.evaluate("() => window.gestureCloud.debug()")
            assert dbg["renderer"] == "webgl2", f"Expected webgl2, got {dbg}"
            assert dbg["points"] == 2750, f"Expected 2750 asteroid/corona points, got {dbg}"
            solar_st = await page.evaluate("() => window.gestureCloud.solar.state()")
            assert solar_st["showPlanets"] is True and len(solar_st["bodies"]) == 10, f"Solar init bad: {solar_st}"
            assert await page.locator("#planet-bar .planet-pill").count() == 10
            assert await page.locator("#fact-card").is_hidden()
            assert bad_responses == [], f"Unexpected 4xx/5xx responses: {bad_responses}"
            assert page_errors == [], f"Unexpected page errors: {page_errors}"
            assert console_errors == [], f"Unexpected console errors: {console_errors}"
            print("[PASS] 1. Mouse startup, Solar System (10 bodies + 2750 belt pts), zero errors, WebGL2 active")

            # 1b. Solar System Explorer interactive discovery: pills, canvas hover/click, Fact Card, Quiz, hand pinch, voice
            await page.click('.planet-pill[data-id="mars"]')
            await page.wait_for_timeout(480)
            assert await page.locator("#fact-card").is_visible()
            assert await page.locator("#fact-name").inner_text() == "Mars"
            assert "0.53" in await page.locator("#fact-compare").inner_text()
            assert await page.evaluate("() => window.gestureCloud.view().z") > 2.2
            await page.click("#fact-next")
            assert await page.locator("#fact-name").inner_text() == "Jupiter"
            await page.click("#fact-prev")
            assert await page.locator("#fact-name").inner_text() == "Mars"
            await page.click("#fact-close")
            assert await page.locator("#fact-card").is_hidden()
            await page.click("#view-reset")

            # Orbit pause/play + speed + true scale + direct canvas click + hover cursor
            await page.click("#solar-play")
            ang0 = await page.evaluate("() => window.gestureCloud.solar.state().bodies.find(b => b.id === 'saturn').ang")
            await page.wait_for_timeout(150)
            sat = await page.evaluate("() => window.gestureCloud.solar.state().bodies.find(b => b.id === 'saturn')")
            assert sat["ang"] == ang0, "Orbits did not pause"
            await page.mouse.move(sat["sx"], sat["sy"])
            hover_st = await page.evaluate("() => ({ id: window.gestureCloud.solar.state().hoveredId, cls: document.body.classList.contains('planet-hover') })")
            assert hover_st == {"id": "saturn", "cls": True}, f"Hover detection failed: {hover_st}"
            await page.mouse.click(sat["sx"], sat["sy"])
            await page.wait_for_timeout(120)
            assert await page.locator("#fact-name").inner_text() == "Saturn"
            await page.click("#solar-speed")
            assert await page.evaluate("() => window.gestureCloud.solar.state().speed") == 2
            await page.click("#solar-scale")
            assert await page.evaluate("() => window.gestureCloud.solar.state().trueScale") is True
            await page.click("#solar-scale")
            # Return speed to 1x (2 -> 4 -> 0.5 -> 1)
            for _ in range(3):
                await page.click("#solar-speed")
            await page.click("#fact-close")
            await page.click("#view-reset")

            # Space Mission Quiz: wrong hint, correct score, non-overlapping quiz/fact layout
            await page.click("#solar-quiz")
            await page.wait_for_timeout(100)
            q1 = await page.evaluate("() => window.gestureCloud.solar.state().quiz.prompt")
            assert q1 and q1["num"] == 1 and q1["total"] == 10, f"Quiz prompt missing: {q1}"
            target_id = q1["target"]["id"]
            wrong_id = "neptune" if target_id != "neptune" else "sun"
            await page.click(f'.planet-pill[data-id="{wrong_id}"]')
            assert "hint" in (await page.get_attribute("#quiz-feedback", "class") or "")
            qc_box = await page.locator("#quiz-card").bounding_box()
            fc_box = await page.locator("#fact-card").bounding_box()
            assert qc_box and fc_box and qc_box["x"] + qc_box["width"] <= fc_box["x"] + 2, (
                f"Quiz card overlaps Fact card: quiz={qc_box}, fact={fc_box}"
            )
            await page.click(f'.planet-pill[data-id="{target_id}"]')
            assert "pass" in (await page.get_attribute("#quiz-feedback", "class") or "")
            assert await page.evaluate("() => window.gestureCloud.solar.state().quiz.score") == 1
            assert "solved" in (await page.get_attribute(f'.planet-pill[data-id="{target_id}"]', "class") or "")
            await page.click("#quiz-stop")
            await page.click("#fact-close")
            await page.click("#view-reset")

            # Hand pinch selects planet + Voice controls Solar System
            await page.evaluate(
                """() => {
                    const gc = window.gestureCloud;
                    const earth = gc.solar.state().bodies.find((b) => b.id === 'earth');
                    gc.simHands([{ x: earth.sx, y: earth.sy, pose: 'pinch', tip: [earth.sx, earth.sy], o: 0.3 }], 0.1);
                    gc.simHands([{ x: earth.sx, y: earth.sy, pose: 'pinch', tip: [earth.sx, earth.sy], o: 0.3 }], 0.25);
                }"""
            )
            assert await page.evaluate("() => window.gestureCloud.solar.state().selectedId") == "earth"
            await page.evaluate("() => window.gestureCloud.simHands([], 0.65)")
            await page.evaluate("() => window.gestureCloud.voice.say('jupiter', performance.now(), 0.95)")
            assert await page.evaluate("() => window.gestureCloud.solar.state().selectedId") == "jupiter"
            await page.evaluate("() => window.gestureCloud.voice.say('play', performance.now(), 0.95)")
            assert await page.evaluate("() => window.gestureCloud.solar.state().playing") is True
            await page.click("#fact-close")
            await page.click("#view-reset")
            print("[PASS] 1b. Solar System discovery, Fact Card, Quiz, hand pinch-to-planet, and voice controls OK")

            # Open Vision & Asteroid Lab details for lower-level gesture/vision/CSV checks
            await page.click("#lab-details > summary")

            # 2. Synthetic self-test
            st = await page.evaluate("() => window.gestureCloud.selfTest()")
            assert st["pass"] is True, f"Self-test failed: {st}"
            assert st["found"] > 0.95 and st["correlation"] > 0.85
            print(f"[PASS] 2. Classic CV self-test passed (found={st['found']:.2f}, r={st['correlation']:.3f})")

            # 3. Pick an actual asteroid belt point safely away from planet centers to paint cleanly
            pt = await page.evaluate(
                """() => {
                    const gc = window.gestureCloud;
                    const bodies = gc.solar.state().bodies;
                    for (let i = 0; i < 1600; i++) {
                        const [x, y] = gc.pointScreen(i);
                        if (x < 380 || x > 1180 || y < 120 || y > 680) continue;
                        if (bodies.every((b) => Math.hypot(x - b.sx, y - b.sy) > b.sr + 45)) return [x, y];
                    }
                    return gc.pointScreen(10);
                }"""
            )
            px, py = float(pt[0]), float(pt[1])

            # Bug 3A fix: Paint selection with 1 hand, then 2nd hand pinches to zoom -> selection MUST stay!
            zoom_res = await page.evaluate(
                """([px, py]) => {
                    const gc = window.gestureCloud;
                    gc.simHands([{x: px, y: py, pose: 'pinch', tip: [px, py], o: 0.3}], 1.0);
                    gc.simHands([{x: px, y: py, pose: 'pinch', tip: [px, py], o: 0.3}], 1.15);
                    gc.simHands([{x: px + 40, y: py + 15, pose: 'pinch', tip: [px + 40, py + 15], o: 0.3}], 1.45);
                    const afterPaint = gc.selected();
                    // Second hand joins with pinch to zoom
                    gc.simHands([
                      {x: px + 40, y: py + 15, pose: 'pinch', tip: [px + 40, py + 15], o: 0.3},
                      {x: px + 180, y: py + 15, pose: 'pinch', tip: [px + 180, py + 15], o: 0.3}
                    ], 1.55);
                    gc.simHands([
                      {x: px + 40, y: py + 15, pose: 'pinch', tip: [px + 40, py + 15], o: 0.3},
                      {x: px + 180, y: py + 15, pose: 'pinch', tip: [px + 180, py + 15], o: 0.3}
                    ], 1.70);
                    // Pull apart to zoom in
                    gc.simHands([
                      {x: px, y: py + 15, pose: 'pinch', tip: [px, py + 15], o: 0.3},
                      {x: px + 320, y: py + 15, pose: 'pinch', tip: [px + 320, py + 15], o: 0.3}
                    ], 1.85);
                    return {
                      afterPaint,
                      afterTwoPinch: gc.selected(),
                      zoom: gc.view().z,
                      acts: gc.acts()
                    };
                }""",
                [px, py],
            )
            assert zoom_res["afterPaint"] > 0, f"Expected paint to select points: {zoom_res}"
            assert zoom_res["afterTwoPinch"] >= zoom_res["afterPaint"], (
                f"BUG 3A regression: two-hand zoom wiped painted selection: {zoom_res}"
            )
            assert zoom_res["zoom"] > 1.2, f"Expected zoom > 1.2: {zoom_res}"
            print(f"[PASS] 3. Paint-then-zoom preserved {zoom_res['afterTwoPinch']} selected points at zoom {zoom_res['zoom']:.2f}x")

            # 4. Bug 3D fix: Hands leave frame for 0.8s -> selection MUST remain!
            leave_res = await page.evaluate(
                """() => {
                    const gc = window.gestureCloud;
                    const before = gc.selected();
                    gc.simHands([], 2.0);
                    gc.simHands([], 2.8);
                    return { before, after: gc.selected() };
                }"""
            )
            assert leave_res["after"] == leave_res["before"] > 0, f"Selection dropped on hand exit: {leave_res}"
            print(f"[PASS] 4. Hand exit preserved {leave_res['after']} selected points")

            # 5. Clear & Undo button + paint-then-zoom undo (preserves zoom!) + Reset view + Lasso hand-dropout
            await page.click("#sel-clear")
            assert await page.evaluate("() => window.gestureCloud.selected()") == 0
            await page.click("#sel-undo")
            assert await page.evaluate("() => window.gestureCloud.selected()") == zoom_res["afterTwoPinch"]
            await page.click("#sel-undo")
            undo_paint = await page.evaluate("() => ({ sel: window.gestureCloud.selected(), z: window.gestureCloud.view().z })")
            assert undo_paint["sel"] == 0 and undo_paint["z"] > 1.2, f"Paint undo or zoom preservation failed: {undo_paint}"
            await page.click("#view-reset")
            assert await page.evaluate("() => window.gestureCloud.view().z") == 1

            # Lasso draw followed by hand dropout (>0.35s) must finish lasso instead of sticking G.lasso
            lasso_drop = await page.evaluate(
                """() => {
                    const gc = window.gestureCloud;
                    const pts = [
                        [380, 120], [580, 120], [820, 120], [1050, 120],
                        [1050, 320], [1050, 560], [820, 560], [580, 560], [380, 560], [380, 320]
                    ];
                    gc.simHands([{x: pts[0][0], y: pts[0][1], pose: 'point', tip: pts[0], o: 0.4}], 3.0);
                    gc.simHands([{x: pts[0][0], y: pts[0][1], pose: 'point', tip: pts[0], o: 0.4}], 3.15);
                    pts.slice(1).forEach((pt, idx) => {
                        gc.simHands([{x: pt[0], y: pt[1], pose: 'point', tip: pt, o: 0.4}], 3.20 + idx * 0.04);
                    });
                    gc.simHands([], 4.10);
                    return { sel: gc.selected(), acts: gc.acts() };
                }"""
            )
            assert lasso_drop["sel"] > 500 and lasso_drop["acts"][0]["act"] == "none", f"Lasso dropout failed: {lasso_drop}"
            await page.click("#sel-clear")
            print("[PASS] 5. Clear selection, multi-step Undo (view preserved), Reset view, and lasso hand-dropout OK")

            # 6. Bug 4B fix: Ctrl + drag lasso works in Pan & zoom mode!
            await page.click("#drag-view")
            # Draw loop on the canvas (to the right of #panel at x=16..320)
            await page.mouse.move(360, 100)
            await page.keyboard.down("Control")
            await page.mouse.down()
            await page.mouse.move(1150, 100, steps=10)
            await page.mouse.move(1150, 680, steps=10)
            await page.mouse.move(360, 680, steps=10)
            await page.mouse.move(360, 100, steps=10)
            await page.mouse.up()
            await page.keyboard.up("Control")
            lasso_res = await page.evaluate("() => ({ sel: window.gestureCloud.selected(), view: window.gestureCloud.view() })")
            assert lasso_res["sel"] > 500, f"Ctrl+drag lasso failed in Pan & zoom mode: {lasso_res}"
            assert lasso_res["view"]["x"] == 0 and lasso_res["view"]["y"] == 0, f"Pan fired instead of lasso: {lasso_res}"
            await page.click("#sel-clear")
            print(f"[PASS] 6. Ctrl+drag lasso selected {lasso_res['sel']} points inside Pan & zoom mode")

            # 7. Bug 4D fix: Shift does not stick after window blur
            await page.click("#src-mouse")
            await page.click("#drag-points")
            await page.keyboard.down("Shift")
            await page.evaluate("() => window.dispatchEvent(new Event('blur'))")
            await page.keyboard.up("Shift")
            await page.mouse.move(500, 400)
            await page.mouse.down()
            await page.wait_for_timeout(160)
            mode_text = await page.locator("#mode").inner_text()
            await page.mouse.up()
            assert "gather" in mode_text or "fist" in mode_text, f"Shift stuck after blur! mode={mode_text}"
            print(f"[PASS] 7. Shift cleared cleanly on window blur (mode='{mode_text}')")

            # 8. Bug 14A fix: neutral chip background is neutral (not pink from oklab/oklch bug)
            await page.evaluate(
                """() => {
                    const el = document.querySelector('.chip[data-act="pan"]');
                    el.classList.add('on');
                }"""
            )
            chip_bg = await page.evaluate(
                "() => getComputedStyle(document.querySelector('.chip[data-act=\"pan\"]')).backgroundColor"
            )
            nums = [float(x) for x in re.findall(r"[\d.]+", chip_bg)]
            assert len(nums) >= 3 and max(nums[:3]) - min(nums[:3]) < 5, f"Neutral chip tinted! {chip_bg}"
            await page.evaluate("() => document.querySelector('.chip[data-act=\"pan\"]').classList.remove('on')")
            print(f"[PASS] 8. Neutral chip background has no color tint ({chip_bg})")

            # 9. Bug 8A fix: CSV with quoted commas loads cleanly, invalid CSV errors gracefully
            await page.set_input_files(
                "#file",
                {
                    "name": "quoted.csv",
                    "mimeType": "text/csv",
                    "buffer": b'name,x,y,cat\n"Doe, Jane",10,20,A\n"Smith, Bob",30,40,B\n',
                },
            )
            await page.wait_for_timeout(200)
            assert await page.evaluate("() => window.gestureCloud.debug().points") == 2
            assert await page.evaluate("() => window.gestureCloud.solar.state().showPlanets") is False
            await page.set_input_files(
                "#file",
                {"name": "bad.csv", "mimeType": "text/csv", "buffer": b"a,b\nfoo,bar\nbaz,qux\n"},
            )
            await page.wait_for_timeout(200)
            err_txt = await page.locator("#status").inner_text()
            assert "Could not load bad.csv" in err_txt
            await page.click("#cloud-new")
            await page.wait_for_timeout(150)
            assert await page.evaluate("() => window.gestureCloud.debug().points") == 2750
            assert await page.evaluate("() => window.gestureCloud.solar.state().showPlanets") is True
            print("[PASS] 9. Quoted CSV loaded (hiding planets), invalid CSV handled, Solar Belt restored OK")

            # 10. Eye gaze + voice simulation (use clean asteroid belt point >= 45px from any planet)
            pt2 = await page.evaluate(
                """() => {
                    const gc = window.gestureCloud;
                    const bodies = gc.solar.state().bodies;
                    for (let i = 10; i < 1600; i++) {
                        const [x, y] = gc.pointScreen(i);
                        if (x < 380 || x > 1180 || y < 120 || y > 680) continue;
                        if (bodies.every((b) => Math.hypot(x - b.sx, y - b.sy) > b.sr + 50)) return [x, y];
                    }
                    return gc.pointScreen(20);
                }"""
            )
            gx, gy = float(pt2[0]), float(pt2[1])
            voice_res = await page.evaluate(
                """([gx, gy]) => {
                    const gc = window.gestureCloud;
                    const t0 = performance.now() / 1000;
                    for (let k = 0; k < 5; k++) gc.eyes.gaze(gx, gy, t0 + k * 0.04);
                    const hover = gc.eyes.state().hover;
                    const atMs = (t0 + 0.14) * 1000;
                    gc.voice.say('select', atMs);
                    const afterSel = gc.selected();
                    gc.voice.say('enhance', atMs);
                    const zAfter = gc.view().z;
                    gc.voice.say('clear', atMs);
                    return { hover, afterSel, zAfter, voiceState: gc.voice.state() };
                }""",
                [gx, gy],
            )
            assert voice_res["hover"] > 0 and voice_res["afterSel"] > 0, f"Voice/gaze failed: {voice_res}"

            # Fix 1 + Fix 5b: resetView (Z) cancels queued VOICE.anim before first frame, and #sel-undo distinguishes view vs selection
            await page.click("#view-reset")
            race_res = await page.evaluate(
                """([gx, gy]) => {
                    const gc = window.gestureCloud;
                    const t0 = performance.now() / 1000;
                    gc.eyes.gaze(gx, gy, t0);
                    gc.voice.say('enhance', t0 * 1000);
                    const animBeforeReset = gc.voice.state().anim;
                    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }));
                    return { animBeforeReset, animAfterReset: gc.voice.state().anim, viewAfter: gc.view() };
                }""",
                [gx, gy],
            )
            await page.wait_for_timeout(200)
            post_race = await page.evaluate("() => ({ view: window.gestureCloud.view(), anim: window.gestureCloud.voice.state().anim })")
            assert race_res["animBeforeReset"] is True and race_res["animAfterReset"] is False
            assert post_race["view"]["z"] == 1 and post_race["anim"] is False, f"VOICE.anim overwrote resetView: {post_race}"

            # #sel-undo announces "View undone." for view entries and "Selection undone." for selection entries
            await page.wait_for_timeout(400)  # let VOICE.freezeUntil (550ms from race_res) expire
            await page.evaluate(
                """([gx, gy]) => {
                    const gc = window.gestureCloud;
                    const t0 = performance.now() / 1000;
                    for (let k = 0; k < 5; k++) gc.eyes.gaze(gx, gy, t0 + k * 0.04);
                    gc.voice.say('enhance', (t0 + 0.16) * 1000);
                }""",
                [gx, gy],
            )
            await page.wait_for_timeout(460)
            await page.click("#sel-undo")
            await page.wait_for_timeout(60)
            undo_view_msg = await page.locator("#say").inner_text()
            assert undo_view_msg == "View undone.", f"Expected 'View undone.', got {undo_view_msg!r}"
            assert await page.evaluate("() => window.gestureCloud.view().z") == 1

            await page.wait_for_timeout(150)  # > 550ms since enhance started
            sel_count = await page.evaluate(
                """([gx, gy]) => {
                    const gc = window.gestureCloud;
                    const t0 = performance.now() / 1000;
                    for (let k = 0; k < 5; k++) gc.eyes.gaze(gx, gy, t0 + k * 0.04);
                    gc.voice.say('select', (t0 + 0.16) * 1000);
                    return gc.selected();
                }""",
                [gx, gy],
            )
            assert sel_count > 0, "Expected voice select to select cluster before undo test"
            await page.click("#sel-undo")
            await page.wait_for_timeout(60)
            undo_sel_msg = await page.locator("#say").inner_text()
            assert undo_sel_msg == "Selection undone.", f"Expected 'Selection undone.', got {undo_sel_msg!r}"
            print(f"[PASS] 10. Gaze cluster hover ({voice_res['hover']} pts), voice/reset race fix, and undo announcements OK")

            # 11. Camera + MediaPipe worker + mpImage/faceImage + Eye tracking (<dialog> modal) + Classic CV + mid-flight cancel
            await page.goto(f"{base_url}/", wait_until="networkidle", timeout=30000)
            await page.wait_for_function("() => window.gestureCloud.debug().mpLoaded === true", timeout=20000)
            cam_dbg = await page.evaluate("() => window.gestureCloud.debug()")
            assert cam_dbg["source"] == "camera" and cam_dbg["engine"] == "mediapipe"
            assert cam_dbg["mpDelegate"] == "CPU", f"Expected CPU on SwiftShader, got {cam_dbg}"

            # Exercise still-image MediaPipe + FaceLandmarker paths (IMAGE -> VIDEO mode restoration)
            png_data_url = "data:image/png;base64," + base64.b64encode(make_png(32, 32, b"\x90\x90\x90\xff")).decode("ascii")
            img_mp = await page.evaluate("(u) => window.gestureCloud.mpImage(u)", png_data_url)
            assert isinstance(img_mp, list), f"mpImage failed: {img_mp}"

            # Fix 5a: Pressing K when eye tracking is off vs when EYE.on is true and face model is loading
            await page.keyboard.press("k")
            assert "Turn eye tracking on first" in await page.evaluate("() => window.gestureCloud.coach()")
            k_loading_coach = await page.evaluate(
                """() => {
                    document.getElementById('eyes').click();
                    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }));
                    return window.gestureCloud.coach();
                }"""
            )
            assert "Loading the face model" in k_loading_coach, f"Unexpected K-while-loading message: {k_loading_coach!r}"

            # Bug 2A + Bug 15 + <dialog> modal trap: autofocus on #eyecal-cancel, 'h' blocked while open, Escape cancels cleanly
            await page.wait_for_function("() => window.gestureCloud.eyes.state().loaded === true", timeout=20000)
            eye_st = await page.evaluate("() => window.gestureCloud.eyes.state()")
            assert eye_st["delegate"] == "CPU" and eye_st["cal"] is not None, f"Eye state unexpected: {eye_st}"
            await page.wait_for_timeout(50)
            active_id = await page.evaluate("() => document.activeElement && document.activeElement.id")
            assert active_id == "eyecal-cancel", f"Expected autofocus on #eyecal-cancel, got {active_id}"
            await page.keyboard.press("h")
            assert await page.evaluate("() => window.gestureCloud.ui().panelMin") is False, "Background shortcut 'h' leaked while calibration dialog open!"
            await page.keyboard.press("Escape")
            assert await page.locator("#eyecal").is_hidden(), "Calibration modal stayed open after Escape!"
            img_face = await page.evaluate("(u) => window.gestureCloud.eyes.image(u)", png_data_url)
            assert isinstance(img_face, dict) and "n" in img_face, f"faceImage failed: {img_face}"

            # Bug 1C fix: Classic CV starts cleanly with non-NaN dimensions
            await page.click("#eng-classic")
            await page.wait_for_timeout(800)
            cl_dbg = await page.evaluate("() => window.gestureCloud.debug()")
            assert cl_dbg["engine"] == "classic" and cl_dbg["phase"] in ("bg-wait", "bg-capture", "colour", "tracking")

            # Mid-flight camera start cancelled by clicking Mouse must not leave #src-camera disabled
            await page.click("#src-mouse")
            await page.evaluate("() => { document.getElementById('src-camera').click(); document.getElementById('src-mouse').click(); }")
            await page.wait_for_timeout(200)
            assert await page.locator("#src-camera").is_enabled(), "#src-camera stuck disabled after mid-flight cancel!"
            print(f"[PASS] 11. Camera MediaPipe ({cam_dbg['mpDelegate']}), IMAGE paths, <dialog> modal trap, Classic CV ({cl_dbg['phase']}), cancel OK")

            # 12. Responsive mobile layout & panel/guide toggles
            await page.click("#src-mouse")
            await page.set_viewport_size({"width": 390, "height": 844})
            await page.keyboard.press("h")
            assert await page.evaluate("() => window.gestureCloud.ui().panelMin") is True
            assert await page.locator("#guide").is_visible()
            await page.keyboard.press("g")
            assert await page.evaluate("() => window.gestureCloud.ui().guideMin") is True
            await page.keyboard.press("h")
            await page.keyboard.press("g")
            await page.set_viewport_size({"width": 1280, "height": 800})
            print("[PASS] 12. Mobile layout, panel minimize (H), and guide toggle (G) OK")

            # 13. Synthetic hand full calibration -> tracking cycle
            await page.click("#src-synth")
            await page.wait_for_function("() => window.gestureCloud.debug().phase === 'tracking'", timeout=10000)
            await page.wait_for_function("() => window.gestureCloud.debug().found === true", timeout=10000)
            print("[PASS] 13. Synthetic mode calibrated and tracked hand automatically")

            # 14. Image upload & Picture shape mode (PNG)
            await page.click("#lab-details > summary")
            png_bytes = make_png()
            await page.set_input_files("#file", {"name": "swatch.png", "mimeType": "image/png", "buffer": png_bytes})
            await page.wait_for_timeout(250)
            img_pts = await page.evaluate("() => window.gestureCloud.debug().points")
            assert img_pts > 100, f"Expected > 100 image points, got {img_pts}"
            await page.set_input_files("#draw-pic-file", {"name": "shape.png", "mimeType": "image/png", "buffer": png_bytes})
            await page.wait_for_timeout(200)
            assert await page.evaluate("() => window.gestureCloud.shape()") == "picture"
            await page.click("#draw-off")
            print(f"[PASS] 14. Image upload ({img_pts} pts) & picture shape mode OK")

            # 15. Simultaneous two-hand pinch preserves pre-existing selection (< 0.25s entry)
            await page.click("#cloud-new")
            await page.click("#src-mouse")
            await page.wait_for_timeout(150)
            pt3 = await page.evaluate(
                """() => {
                    const gc = window.gestureCloud;
                    const bodies = gc.solar.state().bodies;
                    for (let i = 15; i < 1600; i++) {
                        const [x, y] = gc.pointScreen(i);
                        if (x < 380 || x > 1180 || y < 120 || y > 680) continue;
                        if (bodies.every((b) => Math.hypot(x - b.sx, y - b.sy) > b.sr + 45)) return [x, y];
                    }
                    return gc.pointScreen(15);
                }"""
            )
            sx, sy = float(pt3[0]), float(pt3[1])
            sim_zoom = await page.evaluate(
                """([sx, sy]) => {
                    const gc = window.gestureCloud;
                    // First create a selection
                    gc.simHands([{x: sx, y: sy, pose: 'pinch', tip: [sx, sy], o: 0.3}], 10.0);
                    gc.simHands([{x: sx, y: sy, pose: 'pinch', tip: [sx, sy], o: 0.3}], 10.15);
                    gc.simHands([], 10.25);
                    gc.simHands([], 10.65);
                    const initial = gc.selected();
                    // Now pinch BOTH hands simultaneously on empty space (< 0.25s) to zoom without losing initial selection
                    gc.simHands([
                      {x: 10, y: 10, pose: 'pinch', tip: [10, 10], o: 0.3},
                      {x: 200, y: 10, pose: 'pinch', tip: [200, 10], o: 0.3}
                    ], 11.0);
                    gc.simHands([
                      {x: 10, y: 10, pose: 'pinch', tip: [10, 10], o: 0.3},
                      {x: 200, y: 10, pose: 'pinch', tip: [200, 10], o: 0.3}
                    ], 11.12);
                    gc.simHands([
                      {x: 10, y: 10, pose: 'pinch', tip: [10, 10], o: 0.3},
                      {x: 350, y: 10, pose: 'pinch', tip: [350, 10], o: 0.3}
                    ], 11.22);
                    return { initial, after: gc.selected(), zoom: gc.view().z };
                }""",
                [sx, sy],
            )
            assert sim_zoom["initial"] > 0 and sim_zoom["after"] == sim_zoom["initial"], f"Simultaneous zoom lost selection: {sim_zoom}"
            print(f"[PASS] 15. Simultaneous two-hand pinch preserved pre-existing selection ({sim_zoom['after']} pts)")

            # 16. Hand shape in Mouse mode auto-starts MediaPipe camera + Vosk voice model loads under CSP + shape reset checks
            await page.click("#src-mouse")

            # Mid-flight cancel from #draw-hand / #draw-camera must reset shape buttons to Data
            cancel_hand = await page.evaluate(
                """() => {
                    document.getElementById('draw-hand').click();
                    document.getElementById('src-mouse').click();
                    return {
                        shape: window.gestureCloud.shape(),
                        off: document.getElementById('draw-off').getAttribute('aria-pressed'),
                        hand: document.getElementById('draw-hand').getAttribute('aria-pressed'),
                        camDisabled: document.getElementById('src-camera').disabled,
                    };
                }"""
            )
            assert cancel_hand == {"shape": "off", "off": "true", "hand": "false", "camDisabled": False}, f"Mid-flight hand cancel stuck: {cancel_hand}"
            await page.wait_for_timeout(150)
            assert await page.evaluate("() => window.gestureCloud.debug().source") == "mouse"

            cancel_cam = await page.evaluate(
                """() => {
                    document.getElementById('draw-camera').click();
                    document.getElementById('src-synth').click();
                    return {
                        shape: window.gestureCloud.shape(),
                        off: document.getElementById('draw-off').getAttribute('aria-pressed'),
                        camera: document.getElementById('draw-camera').getAttribute('aria-pressed'),
                    };
                }"""
            )
            assert cancel_cam == {"shape": "off", "off": "true", "camera": "false"}, f"Mid-flight camera cancel stuck: {cancel_cam}"
            await page.click("#src-mouse")

            await page.click("#draw-hand")
            await page.wait_for_function("() => window.gestureCloud.debug().source === 'camera'", timeout=15000)
            assert await page.evaluate("() => window.gestureCloud.shape()") == "hand"
            assert await page.evaluate("() => window.gestureCloud.debug().engine") == "mediapipe"

            # Switching to Classic CV clears Hand shape (while keeping Camera shape), and switching to Mouse clears Camera shape
            await page.click("#eng-classic")
            assert await page.evaluate("() => window.gestureCloud.shape()") == "off"
            assert await page.get_attribute("#draw-hand", "aria-pressed") == "false"
            assert await page.get_attribute("#draw-off", "aria-pressed") == "true"

            await page.click("#draw-camera")
            assert await page.evaluate("() => window.gestureCloud.shape()") == "camera"
            await page.click("#src-mouse")
            assert await page.evaluate("() => window.gestureCloud.shape()") == "off"
            assert await page.get_attribute("#draw-camera", "aria-pressed") == "false"
            assert await page.get_attribute("#draw-off", "aria-pressed") == "true"

            await page.click("#draw-hand")
            await page.wait_for_function("() => window.gestureCloud.debug().source === 'camera'", timeout=15000)

            await page.click("#mic")
            await page.wait_for_function("() => window.gestureCloud.voice.state().live === true", timeout=30000)
            v_st = await page.evaluate("() => window.gestureCloud.voice.state()")
            assert v_st["on"] is True and v_st["loaded"] is True and v_st["live"] is True
            await page.click("#mic")
            print("[PASS] 16. Hand/Camera shape lifecycle, auto-camera, and live Vosk speech model under strict CSP OK")

            # 17. Touch pan, two-finger pinch zoom, and double-tap view reset
            await page.click("#src-mouse")
            await page.click("#view-reset")
            await page.click("#drag-view")
            touch_res = await page.evaluate(
                """() => {
                    const gl = document.getElementById('gl');
                    const send = (type, id, x, y) => {
                        gl.dispatchEvent(new PointerEvent(type, {
                            bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y
                        }));
                    };
                    // 1-finger pan
                    send('pointerdown', 1, 500, 400);
                    send('pointermove', 1, 620, 450);
                    send('pointerup', 1, 620, 450);
                    const panned = window.gestureCloud.view();
                    // 2-finger pinch zoom
                    send('pointerdown', 2, 500, 400);
                    send('pointerdown', 3, 600, 400);
                    send('pointermove', 2, 420, 400);
                    send('pointermove', 3, 680, 400);
                    send('pointerup', 2, 420, 400);
                    send('pointerup', 3, 680, 400);
                    const zoomed = window.gestureCloud.view();
                    // Double-tap empty space to reset
                    send('pointerdown', 4, 980, 180);
                    send('pointerup', 4, 980, 180);
                    send('pointerdown', 5, 980, 180);
                    send('pointerup', 5, 980, 180);
                    const reset = window.gestureCloud.view();
                    return { panned, zoomed, reset };
                }"""
            )
            assert touch_res["panned"]["x"] > 50, f"Touch pan failed: {touch_res}"
            assert touch_res["zoomed"]["z"] > 1.5, f"Touch pinch zoom failed: {touch_res}"
            assert touch_res["reset"]["z"] == 1 and touch_res["reset"]["x"] == 0, f"Touch double-tap reset failed: {touch_res}"
            print("[PASS] 17. Touch pan, two-finger pinch zoom, and double-tap reset OK")

            # 18. WebGL context loss falls back cleanly to 2D canvas renderer
            await page.evaluate(
                """() => {
                    const gl = document.getElementById('gl').getContext('webgl2');
                    const ext = gl && gl.getExtension('WEBGL_lose_context');
                    if (!ext) throw new Error('WEBGL_lose_context unavailable');
                    ext.loseContext();
                }"""
            )
            await page.wait_for_function("() => window.gestureCloud.debug().renderer === '2d'", timeout=5000)
            print("[PASS] 18. WebGL context loss -> 2D canvas fallback OK")

            assert bad_responses == [], f"Unexpected 4xx/5xx responses across full E2E run: {bad_responses}"
            assert page_errors == [], f"Unexpected page errors across full E2E run: {page_errors}"
            assert console_errors == [], f"Unexpected console errors across full E2E run: {console_errors}"

            await browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    asyncio.run(run_e2e())
