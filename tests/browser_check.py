"""Opens a built, locked app on a phone-sized screen and checks that it is not blank.

    python tests/browser_check.py build/site     (needs APP_PASSPHRASE and playwright)

Prints no prices or suggestions, because the build log is public.
"""
import functools
import os
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=sys.argv[1]))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(channel=os.environ.get("BROWSER_CHANNEL"), executable_path=os.environ.get("BROWSER_PATH"))
    page = browser.new_page(viewport={"width": 390, "height": 800})
    errors = []
    page.on("pageerror", lambda e: errors.append(e.message))
    page.goto(f"http://127.0.0.1:{server.server_port}/")
    page.fill("input[type=password]", os.environ["APP_PASSPHRASE"])
    page.click("button:text('Open')")
    page.wait_for_selector("#record", timeout=20000)
    for section in ("today", "goal", "account", "stocks", "record"):
        assert page.locator(f"#{section}").bounding_box()["height"] > 80, f"{section} is empty"
    rows = page.locator("#stocks tbody tr")
    for i in range(rows.count()):
        rows.nth(i).locator("button").click()
        page.wait_for_selector("dialog[open] svg path")
        page.click("dialog button:text('Close')")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "the page scrolls sideways"
    words = page.inner_text("main").split()
    assert not {"false", "undefined", "null", "NaN", "[object"} & set(words), "stray code text on the page"
    assert not errors, errors
    print(f"The app opened and showed {rows.count()} stocks, each with its chart.")
