# Gen 2 wild Pokémon picker and cheats on mGBA, end to end through the page.
import subprocess, time, sys, io
from playwright.sync_api import sync_playwright
from PIL import Image
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '-d', 'site'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
errs, fails = [], []
def check(label, ok, extra=''):
    print(('PASS ' if ok else 'FAIL ') + label, extra)
    if not ok: fails.append(label)
def centre(pg, sel='#gbaCanvas'):
    im = Image.open(io.BytesIO(pg.locator(sel).screenshot())).convert('RGB'); return im.getpixel((im.width // 2, im.height // 2))
green = lambda c: c[1] > 200 and c[0] < 60
red = lambda c: c[0] > 200 and c[1] < 60
READY = "(!document.querySelector('#ovPlay').disabled && !document.querySelector('#ovReady').hidden) || !document.querySelector('#ovError').hidden"
def load(pg, f, nav=False):
    if nav:
        with pg.expect_navigation(timeout=20000): pg.set_input_files('#romFile', f)
    else: pg.set_input_files('#romFile', f)
    pg.wait_for_function(READY, timeout=30000)
    return pg.evaluate("document.querySelector('#ovError').hidden ? document.querySelector('#ovNote').textContent : 'ERROR: ' + document.querySelector('#ovErr').textContent")
def pick(pg, value):
    pg.click('#bMenu'); pg.wait_for_timeout(200)
    pg.select_option('#wildSel', value); pg.wait_for_timeout(400)
    pg.click('#sheetX'); pg.wait_for_timeout(900)
savebyte = lambda pg: pg.evaluate('(__dotmatrix.mgba.getSave() || [0])[0]')
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        ctx = b.new_context(viewport={'width': 412, 'height': 860})
        pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://localhost:8765/index.html'); pg.wait_for_timeout(300)

        print('Crystal (test cartridge):', load(pg, 'build/test-crystal.gbc', nav=True), '| engine', pg.evaluate('__dotmatrix.sys'))
        pg.click('#ovPlay'); pg.wait_for_timeout(800)
        check('no cheat -> red', red(centre(pg)), centre(pg))
        pg.click('#bMenu'); pg.wait_for_timeout(200)
        check('cheats shown for a GBC game on mGBA', pg.is_visible('#cheatGrp') and pg.is_visible('#wildBox'))
        groups = pg.evaluate("[...document.querySelectorAll('#wildSel optgroup')].map(g => g.label + ': ' + [...g.children].map(o => o.textContent).join(', '))")
        print('  picker:', *groups, sep='\n    ')
        check('Gen 2 list', groups[0].startswith('Johto starters: Chikorita'))
        frozen = pg.evaluate("(() => { const a = __dotmatrix.mgba.getSave()[0]; return a; })()")
        pg.click('#sheetX'); pg.wait_for_timeout(300)

        pick(pg, '155')
        check('Cyndaquil -> green', green(centre(pg)), centre(pg))
        check('chip', pg.inner_text('#gCheat') == 'Wild Cyndaquil', pg.inner_text('#gCheat'))
        print('  cheats file:', repr(pg.evaluate("new TextDecoder().decode(__dotmatrix.mgba.FS.readFile('/data/cheats/test-crystal.cheats'))")))

        # menu pauses mGBA now: the frame counter shouldn't move while it's open
        pg.wait_for_function("(() => { const v = (__dotmatrix.mgba.getSave() || [0])[0]; return v >= 2 && v < 0x80; })()", timeout=30000)
        c1 = savebyte(pg); print('  counter before swap:', c1)
        pg.click('#bMenu'); pg.wait_for_timeout(300)
        pg.select_option('#wildSel', '152'); pg.wait_for_timeout(5000)
        c_menu = savebyte(pg)
        pg.click('#sheetX'); pg.wait_for_timeout(900)
        check('menu kept the game paused (counter still ' + str(c1) + ')', c_menu == c1, c_menu)
        check('Chikorita (swap) -> red', red(centre(pg)), centre(pg))
        check('chip after swap', pg.inner_text('#gCheat') == 'Wild Chikorita', pg.inner_text('#gCheat'))
        pg.wait_for_timeout(5500)
        c2 = savebyte(pg)
        check('game carried on after the swap (counter grew past ' + str(c1) + ')', c2 > c1, c2)
        # more swaps, to catch timing luck: each one must keep the game where it was
        prev = c2
        for i, sp in enumerate(['155', '158', '152', '155', '1']):
            pick(pg, sp); pg.wait_for_timeout(4800)
            c = savebyte(pg); want_green = sp == '155'
            check('swap %d to %s: screen and counter %d > %d' % (i + 1, sp, c, prev), (green if want_green else red)(centre(pg)) and c > prev, centre(pg))
            prev = c

        pick(pg, '')
        check('Off -> red', red(centre(pg)), centre(pg))
        check('chip hidden', not pg.is_visible('#gCheat'))
        pick(pg, '155')
        check('Cyndaquil again (add only) -> green', green(centre(pg)), centre(pg))
        pg.click('#bMenu'); pg.wait_for_timeout(200)
        pg.uncheck('#gsList li:first-child input'); pg.wait_for_timeout(300)
        pg.click('#sheetX'); pg.wait_for_timeout(900)
        check('unticked -> red', red(centre(pg)), centre(pg))
        pg.click('#bMenu'); pg.wait_for_timeout(200)
        pg.check('#gsList li:first-child input'); pg.wait_for_timeout(300)
        pg.click('#sheetX'); pg.wait_for_timeout(900)
        check('ticked -> green', green(centre(pg)), centre(pg))
        # a save state made with the cheat on mustn't bring it back after it's switched off
        pg.click('#bStates'); pg.wait_for_timeout(200)
        pg.fill('#stName', 'with cheat'); pg.click('#stForm button'); pg.wait_for_timeout(800)
        pg.click('#stX'); pg.wait_for_timeout(300)
        pick(pg, '')
        check('off before loading the state -> red', red(centre(pg)), centre(pg))
        pg.click('#bStates'); pg.wait_for_timeout(300)
        pg.click('#stList li:first-child .sb:has-text("Load")'); pg.wait_for_timeout(500)
        print('  state load:', pg.inner_text('#toast'))
        if pg.is_visible('#stX'): pg.click('#stX')
        pg.wait_for_timeout(900)
        check('state loaded, cheat stays off -> red', red(centre(pg)), centre(pg))
        pick(pg, '155')
        check('back on -> green', green(centre(pg)), centre(pg))

        # the cheat survives a page reload
        pg.reload(); pg.wait_for_timeout(500)
        note = load(pg, 'build/test-crystal.gbc')
        check('boot note mentions the cheat', 'Cheats on: Wild Cyndaquil' in note, note)
        pg.click('#ovPlay'); pg.wait_for_timeout(1000)
        check('cheat on from boot -> green', green(centre(pg)), centre(pg))

        # Gold on mGBA, then on Dot Matrix's own core; they share the game's cheat list
        load(pg, 'build/test-gold.gbc'); pg.click('#ovPlay'); pg.wait_for_timeout(600)
        check('Gold on mGBA, no cheat -> red', red(centre(pg)), centre(pg))
        pick(pg, '155')
        check('Gold on mGBA, Cyndaquil -> green', green(centre(pg)), centre(pg))
        pg.evaluate("localStorage.setItem('dm:color', 'false')")
        note = load(pg, 'build/test-gold.gbc')
        print('Gold on Dot Matrix core:', note, '| engine', pg.evaluate('__dotmatrix.sys'))
        pg.click('#ovPlay'); pg.wait_for_timeout(800)
        check('Gold on own core, Cyndaquil kept -> white', pg.evaluate('__dotmatrix.gb.bgp') == 0, pg.evaluate('__dotmatrix.gb.bgp'))
        pick(pg, '')
        check('Gold on own core, off -> black', pg.evaluate('__dotmatrix.gb.bgp') == 0xFF)
        pg.evaluate("localStorage.setItem('dm:color', 'true')")

        # a Game Boy Advance game gets no cheats panel and no leftover chip
        load(pg, 'build/test-crystal.gbc'); pg.click('#ovPlay'); pg.wait_for_timeout(400)
        check('chip back for Crystal', pg.is_visible('#gCheat'))
        load(pg, 'build/test.gba'); pg.click('#ovPlay'); pg.wait_for_timeout(400)
        pg.click('#bMenu'); pg.wait_for_timeout(200)
        check('GBA: no cheats panel, no chip', not pg.is_visible('#cheatGrp') and not pg.is_visible('#gCheat'))
        pg.click('#sheetX')
        pg.locator('.device').screenshot(path='shots/cheats2-device.png')
        b.close()
finally:
    srv.terminate()
print('page errors:', errs or 'none')
print('FAILED:' if fails else 'ALL PASSED', fails or '')
