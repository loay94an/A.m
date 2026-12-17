#!/usr/bin/env python3
"""Render public Marlene Mukai articles and their pattern images as browser screenshots."""
from __future__ import annotations
import asyncio, json, re, sys
from pathlib import Path
from urllib.parse import urljoin, urlparse
from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout

ROOT = Path("marlene-mukai-moldes/output")
CATALOG = ROOT / "CATALOGO/catalog.json"
OUT = ROOT / "CAPTURAS-SCREENSHOT"
ALLOWED = {"marlenemukai.com.br", "www.marlenemukai.com.br",
           "marlenemukaimoldeinfantil.com.br", "www.marlenemukaimoldeinfantil.com.br"}

def safe(s):
    s = re.sub(r"[^a-zA-Z0-9_-]+", "-", s or "").strip("-")
    return (s[:90] or "captura")

async def main():
    if not CATALOG.exists():
        raise SystemExit("catalog.json missing; run the public pattern collector first")
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    results = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(
            viewport={"width": 1600, "height": 1100},
            device_scale_factor=1,
            locale="pt-BR",
            user_agent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            accept_downloads=False,
        )
        page = await context.new_page()
        for idx, item in enumerate(catalog, 1):
            url = item.get("url", "")
            host = (urlparse(url).hostname or "").lower()
            rec = {"title": item.get("title", ""), "url": url, "article_screenshot": "", "image_screenshots": [], "errors": []}
            if host not in ALLOWED:
                rec["errors"].append("host not allowed")
                results.append(rec)
                continue
            slug = safe(urlparse(url).path.strip("/").split("/")[-1] or f"post-{idx}")
            folder = OUT / slug
            folder.mkdir(parents=True, exist_ok=True)
            try:
                response = await page.goto(url, wait_until="domcontentloaded", timeout=60000)
                try:
                    await page.wait_for_load_state("networkidle", timeout=15000)
                except PlaywrightTimeout:
                    pass
                text = (await page.locator("body").inner_text(timeout=10000))[:12000]
                if re.search(r"captcha|verify you are human|checking your browser|somente para assinantes|conteúdo exclusivo para assinantes", text, re.I):
                    rec["errors"].append("challenge or subscription gate detected; skipped without bypass")
                    results.append(rec)
                    continue
                # Trigger lazy-loaded diagrams/images by scrolling through the full article.
                height = await page.evaluate("document.body.scrollHeight")
                for y in range(0, max(height, 1), 850):
                    await page.evaluate("(y) => window.scrollTo(0, y)", y)
                    await page.wait_for_timeout(250)
                await page.evaluate("window.scrollTo(0, 0)")
                await page.wait_for_timeout(800)
                article = page.locator("article, .elementor-widget-theme-post-content, .elementor-location-single, .entry-content, main").first
                if await article.count():
                    await article.screenshot(path=str(folder / "pagina-artigo.png"), full_page=True, timeout=60000)
                    rec["article_screenshot"] = str((folder / "pagina-artigo.png").relative_to(ROOT))
                # Recollect all rendered image URLs after lazy loading.
                imgs = await page.locator("body img").evaluate_all(
                    """els => els.map(i => ({src:i.currentSrc || i.src || '', alt:i.alt || '', w:i.naturalWidth || 0, h:i.naturalHeight || 0}))"""
                )
                unique = []
                seen = set()
                for im in imgs:
                    u = im.get("src", "")
                    h = (urlparse(u).hostname or "").lower()
                    if u.startswith("http") and h in ALLOWED and u not in seen and int(im.get("w", 0)) >= 500 and int(im.get("h", 0)) >= 300:
                        seen.add(u); unique.append(im)
                # Capture each original pattern image as it is rendered by Chromium,
                # rather than downloading the image response bytes.
                for n, im in enumerate(unique, 1):
                    try:
                        await page.goto(im["src"], wait_until="load", timeout=45000)
                        await page.wait_for_timeout(350)
                        dest = folder / f"صورة-مرئية-{n:02d}.png"
                        await page.screenshot(path=str(dest), full_page=True, timeout=45000)
                        rec["image_screenshots"].append({
                            "file": str(dest.relative_to(ROOT)), "source_url": im["src"],
                            "natural_width": im.get("w", 0), "natural_height": im.get("h", 0), "alt": im.get("alt", "")
                        })
                    except Exception as e:
                        rec["errors"].append(f"image {n}: {str(e)[:240]}")
                # Render an article PDF from the browser's print layout; clearly labelled
                # as a page capture, not a true-scale sewing pattern.
                try:
                    await page.goto(url, wait_until="domcontentloaded", timeout=60000)
                    await page.wait_for_load_state("domcontentloaded", timeout=30000)
                    await page.wait_for_timeout(1800)
                    await page.emulate_media(media="screen")
                    await page.pdf(path=str(folder / "صفحة-المقال-لقطة.pdf"), format="A3",
                                   print_background=True, prefer_css_page_size=False,
                                   margin={"top":"8mm","right":"8mm","bottom":"8mm","left":"8mm"})
                    rec["article_pdf"] = str((folder / "صفحة-المقال-لقطة.pdf").relative_to(ROOT))
                except Exception as e:
                    rec["errors"].append(f"article PDF: {str(e)[:240]}")
            except Exception as e:
                rec["errors"].append(str(e)[:500])
            results.append(rec)
            print(f"[SCREENSHOT {idx}/{len(catalog)}] {item.get('title','')}: article={bool(rec['article_screenshot'])}, image_shots={len(rec['image_screenshots'])}, errors={len(rec['errors'])}", flush=True)
        await browser.close()
    (ROOT / "CATALOGO" / "screenshot-report.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    total_images = sum(len(x["image_screenshots"]) for x in results)
    total_articles = sum(bool(x["article_screenshot"]) for x in results)
    print(f"[SCREENSHOT DONE] articles={total_articles}, image_screenshots={total_images}, total_posts={len(results)}", flush=True)
    if total_articles == 0 and total_images == 0:
        raise SystemExit("Browser screenshot capture returned no usable screenshots")

if __name__ == "__main__":
    asyncio.run(main())
