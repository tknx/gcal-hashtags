# Renders the Chrome Web Store screenshots: loads this extension into headless Chrome and serves
# demo-calendar.html (fictional events) in place of calendar.google.com. Needs Chrome + Playwright.
import asyncio, pathlib, sys
from playwright.async_api import async_playwright
EXT = str(pathlib.Path(__file__).resolve().parent.parent)
HERE = pathlib.Path(__file__).resolve().parent
DEMO = (HERE / 'demo-calendar.html').read_text()
async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(
            '/tmp/pw-profile', executable_path='/usr/bin/google-chrome', headless=False,
            args=['--headless=new', f'--disable-extensions-except={EXT}', f'--load-extension={EXT}',
                  '--disable-features=DisableLoadExtensionCommandLineSwitch', '--no-first-run'],
            viewport={'width': 1280, 'height': 800}, device_scale_factor=1)
        await ctx.route('https://calendar.google.com/**', lambda r: r.fulfill(status=200, content_type='text/html', body=DEMO))
        page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await page.goto('https://calendar.google.com/calendar/u/0/r/week')
        await page.wait_for_timeout(2500)
        ver = await page.evaluate("document.documentElement.getAttribute('data-gct-version')")
        print('extension version:', ver)
        await page.screenshot(path=str(HERE / 'shot1-week.png'))
        # panel: open and select 'kids'
        await page.evaluate("document.getElementById('gct-panel-host').shadowRoot.querySelector('.fab').click()")
        await page.wait_for_timeout(400)
        await page.evaluate("""[...document.getElementById('gct-panel-host').shadowRoot.querySelectorAll('li')].find(l=>l.querySelector('.chip').textContent==='kids').querySelector('input[type=checkbox]').click()""")
        await page.wait_for_timeout(500)
        await page.screenshot(path=str(HERE / 'shot2-filter.png'))
        await page.evaluate("document.getElementById('gct-panel-host').shadowRoot.querySelector('.clear').click(); document.getElementById('gct-panel-host').shadowRoot.querySelector('.fab').click()")
        # popup
        await page.evaluate("window.__popup('Project review #work #planning')")
        await page.wait_for_timeout(500)
        await page.screenshot(path=str(HERE / 'shot3-popup.png'))
        await page.evaluate("document.querySelector('[role=dialog].pop').remove(); window.__quick()")
        await page.click('input[aria-label="Add title"]')
        await page.keyboard.type('Soccer practice #s', delay=40)
        await page.wait_for_timeout(500)
        await page.screenshot(path=str(HERE / 'shot4-autocomplete.png'))
        await ctx.close()
asyncio.run(main())

async def tile():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--headless=new'])
        pg = await b.new_page(viewport={'width': 440, 'height': 280})
        await pg.set_content((HERE / 'promo-tile.html').read_text())
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(HERE / 'promo-440x280.png'))
        await b.close()
asyncio.run(tile())
