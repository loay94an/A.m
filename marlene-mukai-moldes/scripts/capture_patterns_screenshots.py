#!/usr/bin/env python3
"""Capture public article pages and every visible image; never bypass access gates."""
from __future__ import annotations
import asyncio, json, re
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout

ROOT = Path("marlene-mukai-moldes/output")
CATALOG = ROOT / "CATALOGO/catalog.json"
OUT = ROOT / "CAPTURAS-SCREENSHOT"
MIN_W, MIN_H = 120, 80

def safe(value):
    value = re.sub(r"[^a-zA-Z0-9_-]+", "-", value or "").strip("-")
    return value[:90] or "capture"

async def main():
    if not CATALOG.exists():
        raise SystemExit("catalog.json missing; run public collector first")
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    results = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(
            viewport={"width": 1600, "height": 1100}, device_scale_factor=1,
            locale="pt-BR", accept_downloads=False,
            user_agent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        page = await context.new_page()
        page.set_default_timeout(20000)
        for idx, item in enumerate(catalog, 1):
            url = item.get("url", "")
            slug = safe(urlparse(url).path.strip("/").split("/")[-1] or f"post-{idx}")
            folder = OUT / slug
            folder.mkdir(parents=True, exist_ok=True)
            rec = {"title": item.get("title", ""), "url": url, "http_status": None,
                   "article_screenshot": "", "image_screenshots": [], "errors": []}
            try:
                response = await page.goto(url, wait_until="domcontentloaded", timeout=45000)
                rec["http_status"] = response.status if response else None
                try:
                    await page.wait_for_load_state("networkidle", timeout=8000)
                except PlaywrightTimeout:
                    pass
                body_text = (await page.locator("body").inner_text(timeout=10000))[:12000]
                if re.search(r"captcha|verify you are human|checking your browser|somente para assinantes|conte[uú]do exclusivo para assinantes", body_text, re.I):
                    rec["errors"].append("challenge/subscription gate detected; skipped without bypass")
                    results.append(rec)
                    print(f"[CAPTURE {idx}/{len(catalog)}] gated: {url}", flush=True)
                    continue
                # Scroll gradually so lazy-loaded images are requested by the browser.
                height = await page.evaluate("document.documentElement.scrollHeight || document.body.scrollHeight")
                for y in range(0, max(height, 1), 700):
                    await page.evaluate("(y) => window.scrollTo(0, y)", y)
                    await page.wait_for_timeout(180)
                await page.evaluate("window.scrollTo(0, 0)")
                await page.wait_for_timeout(500)
                try:
                    await page.screenshot(path=str(folder / "pagina-artigo.png"), full_page=True, timeout=60000)
                    rec["article_screenshot"] = str((folder / "pagina-artigo.png").relative_to(ROOT))
                except Exception as exc:
                    rec["errors"].append("article screenshot: " + str(exc)[:350])
                imgs = await page.locator("img").evaluate_all("""els => els.map(i => ({
                    src: i.currentSrc || i.src || i.getAttribute('data-src') || i.getAttribute('data-lazy-src') || '',
                    alt: i.alt || '', w: i.naturalWidth || i.width || 0, h: i.naturalHeight || i.height || 0
                }))""")
                unique, seen = [], set()
                for im in imgs:
                    src = im.get("src", "")
                    if not src.startswith(("http://", "https://")) or src in seen:
                        continue
                    if int(im.get("w", 0)) < MIN_W or int(im.get("h", 0)) < MIN_H:
                        continue
                    seen.add(src); unique.append(im)
                # Save original image bytes, not a browser page containing the image plus margins.
                for n, im in enumerate(unique, 1):
                    try:
                        image_response = await context.request.get(im["src"], timeout=30000)
                        ctype = image_response.headers.get("content-type", "").lower()
                        data = await image_response.body()
                        if not image_response.ok or not ctype.startswith("image/") or not data:
                            rec["errors"].append(f"image {n}: HTTP {image_response.status}, type={ctype[:60]}")
                            continue
                        ext = ".jpg" if "jpeg" in ctype else ".png" if "png" in ctype else ".webp" if "webp" in ctype else ".gif" if "gif" in ctype else ".img"
                        dest = folder / f"صورة-أصلية-{n:03d}{ext}"
                        dest.write_bytes(data)
                        rec["image_screenshots"].append({
                            "file": str(dest.relative_to(ROOT)), "source_url": im["src"],
                            "natural_width": im.get("w", 0), "natural_height": im.get("h", 0),
                            "alt": im.get("alt", ""), "bytes": len(data), "content_type": ctype
                        })
                    except Exception as exc:
                        rec["errors"].append(f"image {n}: {str(exc)[:250]}")
            except Exception as exc:
                rec["errors"].append("page: " + str(exc)[:500])
            results.append(rec)
            print(f"[CAPTURE {idx}/{len(catalog)}] status={rec['http_status']} article={bool(rec['article_screenshot'])} images={len(rec['image_screenshots'])} errors={len(rec['errors'])}", flush=True)
            for error in rec["errors"][:3]:
                print(f"[CAPTURE ERROR] {slug}: {error}", flush=True)
        await browser.close()
    report = ROOT / "CATALOGO" / "screenshot-report.json"
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    total_images = sum(len(x["image_screenshots"]) for x in results)
    total_articles = sum(bool(x["article_screenshot"]) for x in results)
    print(f"[CAPTURE SUMMARY] articles={total_articles}, images={total_images}, posts={len(results)}", flush=True)
    if total_images == 0:
        raise SystemExit("No original image files captured; inspect per-article errors above")

if __name__ == "__main__":
    asyncio.run(main())
