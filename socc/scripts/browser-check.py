"""Optional Playwright test. pip install playwright; playwright install chromium."""
import os, subprocess, tempfile, socket, time, json, sys
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
with tempfile.TemporaryDirectory() as d:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
    token='browser-test-token-'*3
    base=f'http://127.0.0.1:{port}'
    p=subprocess.Popen(['node','server.mjs'],env={**os.environ,'PORT':str(port),'SOCC_DATA_DIR':d,'SOCC_OPERATOR_TOKEN':token},stdout=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                with urlopen(base+'/health',timeout=1): break
            except OSError: time.sleep(.05)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True)
            page=browser.new_page(viewport={'width':1280,'height':850}); errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)))
            page.goto(base);page.locator('#access-code').fill(token);page.locator('#login-submit').click();page.locator('#login').wait_for(state='hidden')
            page.locator('[data-page=office]').click();page.locator('#office-name').fill('Browser office');page.locator('#emp-count').fill('12');page.once('dialog',lambda d:d.accept());page.locator('#office-create').click();page.locator('#office .topo-root',has_text='Browser office').wait_for()
            page.locator('[data-page=create]').click();page.locator('#scenario').select_option('dns-fail');page.locator('#impact').select_option('office');page.locator('#inject').click();page.locator('[data-page=incidents]').click();page.locator('#incident-list .incident').first.wait_for();page.locator('#incident-list [data-repair]').first.click();page.locator('#incident-list .status.resolved').first.wait_for()
            page.locator('[data-page=scenarios]').click();page.locator('#scenario-name').fill('Training run');page.locator('#sc-locked').check();page.locator('#save-scenario').click();page.locator('[id^=run-]').first.wait_for();page.locator('[id^=run-]').first.click();page.locator('#scenarios .inventory-row').first.wait_for()
            page.locator('[data-page=evaluation]').click();page.locator('#probe-lab').click();page.locator('#probe-result',has_text='DNS: OK').wait_for()
            page.locator('#lang').select_option('bn');assert page.locator('html').get_attribute('lang')=='bn';page.set_viewport_size({'width':390,'height':844});assert page.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1');assert not errors,errors
            browser.close();print('PASS: login, office builder, scoped fault, restore, saved scenario, protocol probes, Bangla, mobile width; no page errors')
    finally:
        p.terminate();p.wait(timeout=5)
