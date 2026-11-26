"""Probe CCEA real URL structure — prints subject links and a sample subject page."""
import asyncio
from playwright.async_api import async_playwright

async def probe():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            headless=False,
            args=["--disable-blink-features=AutomationControlled"],
        )
        context = await browser.new_context(
            viewport={"width": 1280, "height": 800},
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
        )
        await context.add_init_script(
            "Object.defineProperty(navigator, 'webdriver', {get: () => undefined})"
        )
        page = await context.new_page()

        pages_to_check = [
            ("GCSE",     "https://ccea.org.uk/key-stage-4/gcse/subjects"),
            ("GCE/AS-A", "https://ccea.org.uk/post-16/gce/subjects"),
        ]

        for label, url in pages_to_check:
            print(f"\n{'='*70}")
            print(f"{label}  —  {url}")
            await page.goto(url, wait_until="domcontentloaded", timeout=30_000)
            await asyncio.sleep(4)
            print(f"Title: {await page.title()}")
            print(f"Final URL: {page.url}")

            anchors = await page.query_selector_all("a[href]")
            hrefs: dict[str, str] = {}
            for a in anchors:
                href = await a.get_attribute("href")
                text = " ".join((await a.inner_text()).split())
                if href and href.startswith("/") and href.count("/") >= 3:
                    hrefs[href] = text

            print(f"\nDeep internal links ({len(hrefs)}):")
            for href, text in sorted(hrefs.items())[:80]:
                print(f"  {text!r:45s}  {href}")

        # Now poke one subject page to see its structure
        test_subject = "https://ccea.org.uk/key-stage-4/gcse/subjects/mathematics"
        print(f"\n{'='*70}")
        print(f"Sample subject: {test_subject}")
        await page.goto(test_subject, wait_until="domcontentloaded", timeout=30_000)
        await asyncio.sleep(4)
        print(f"Title: {await page.title()}")
        print(f"Final URL: {page.url}")
        anchors = await page.query_selector_all("a[href]")
        hrefs = {}
        for a in anchors:
            href = await a.get_attribute("href")
            text = " ".join((await a.inner_text()).split())
            if href:
                hrefs[href] = text
        print(f"\nAll links on subject page ({len(hrefs)}):")
        for href, text in sorted(hrefs.items())[:100]:
            print(f"  {text!r:45s}  {href}")

        await browser.close()

asyncio.run(probe())
