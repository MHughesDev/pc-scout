"""Run against the built public PWA with Python Playwright and a local Chromium."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1] / 'dist-customer'


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def exercise(browser, url):
    context = browser.new_context()
    page = context.new_page()
    page.set_default_timeout(10000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    # Simulate the share sheet locally. No message leaves this browser.
    page.add_init_script("""Object.defineProperty(navigator, 'share', { value: async payload => {
      window.lastShared = payload.text;
    } });""")
    page.goto(url)
    page.wait_for_selector('h1')
    page.wait_for_function('navigator.serviceWorker.controller !== null')
    for width in (320, 390, 768, 1024, 1440):
        page.set_viewport_size({'width': width, 'height': 900})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert '$97.20' in page.locator('main').inner_text()
    page.get_by_label('Quantity').select_option('2')
    assert '$183.60' in page.locator('main').inner_text()
    page.get_by_role('button', name='Share part request').click()
    assert page.evaluate('!window.lastShared')
    page.get_by_role('button', name='Share…').click()
    page.wait_for_function('window.lastShared !== undefined')
    shared = page.evaluate('window.lastShared')
    assert '2 × 32 GB DDR5 kit' in shared and 'Northline' not in shared and '$' not in shared
    page.get_by_role('button', name='Save Northline').click()
    page.locator('nav button').last.click()
    assert 'Northline' in page.locator('main').inner_text()
    page.get_by_role('button', name='Remove Northline').click()
    assert 'Northline' not in page.locator('main').inner_text()
    page.locator('nav button').first.click()
    page.get_by_role('button', name='Graphics').click()
    assert 'Atlas Supply' in page.locator('main').inner_text()
    # Check the actual browser cache as well as disconnected navigation.
    cached = page.evaluate("""async () => {
        const names = await caches.keys();
        return (await Promise.all(names.map(async n => (await (await caches.open(n)).keys())
          .map(r => new URL(r.url).pathname)))).flat().sort();
    }""")
    expected = sorted('/' + f.relative_to(ROOT).as_posix() for f in ROOT.rglob('*')
                      if f.is_file() and f.name != 'sw.js')
    assert cached == expected, cached
    context.set_offline(True)
    response = page.reload()
    assert response.from_service_worker
    page.wait_for_selector('.offline')
    assert '$97.20' in page.locator('main').inner_text()
    assert page.evaluate("""async () => {
      for (const path of ['/api/offers', '/account', '/?code=test', '/index.html?code=test']) {
        try { await fetch(path); return false; } catch {}
      }
      return true;
    }""")
    assert not errors, errors
    context.close()
    print('PWA passed layout, quantity, shortlist, GPU, offline reload and private URL checks.')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(ROOT))) as host:
        Thread(target=host.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as p:
                chromium = p.chromium.launch(executable_path=os.getenv('PC_SCOUT_CHROME'))
                exercise(chromium, 'http://127.0.0.1:' + str(host.server_port) + '/')
                chromium.close()
        finally:
            host.shutdown()
