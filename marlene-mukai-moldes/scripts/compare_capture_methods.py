#!/usr/bin/env python3
"""Compare rendered-image screenshots with direct original-image downloads on one public model page."""
from __future__ import annotations
import argparse, asyncio, json, re
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout

ROOT = Path("marlene-mukai-moldes/output/METHOD-COMPARISON")
MIN_W, MIN_H = 120, 80

def safe(value: str) -> str:
    value = re.sub(r"[^a-zA-Z0-9_-]+", "-", value or "").strip("-")
    return value[:80] or "model"

def extension(content_type: str, url: str) -> str:
    c = content_type.lower()
    if "jpeg" in c or "jpg" in c: return ".jpg"
    if "png" in c: return ".png"
    if "webp" in c: return ".webp"
    if "gif" in c: return ".gif"
    suffix = Path(urlparse(url).path).suffix.lower()
    return suffix if suffix in {".jpg", ".jpeg", ".png", ".webp", ".gif"} else ".bin"

async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True, help="One publicly accessible model page")
    parser.add_argument("--model", required=True, help="Distinctive model title/keyword")
    args = parser.parse_args()
    ROOT.mkdir(parents=True, exist_ok=True)
    model_dir = ROOT / safe(args.model)
    shot_dir, download_dir = model_dir / "01-page-capture", model_dir / "02-original-download"
    shot_dir.mkdir(parents=True, exist_ok=True)
    download_dir.mkdir(parents=True, exist_ok=True)
    report = {"url": args.url, "model": args.model, "page_title": "", "page_status": None,
              "matched_model": False, "images": [], "method_totals": {}}
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1600, "height": 1100},
            device_scale_factor=1, locale="pt-BR",
            user_agent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        page = await context.new_page()
        try:
            response = await page.goto(args.url, wait_until="domcontentloaded", timeout=60000)
            report["page_status"] = response.status if response else None
            try: await page.wait_for_load_state("networkidle", timeout=10000)
            except PlaywrightTimeout: pass
            report["page_title"] = await page.title()
            body = (await page.locator("body").inner_text(timeout=15000))[:20000]
            report["matched_model"] = args.model.casefold() in (report["page_title"] + " " + body).casefold()
            if re.search(r"captcha|verify you are human|checking your browser|somente para assinantes|conteúdo exclusivo para assinantes", body, re.I):
                raise RuntimeError("صفحة محمية أو تتطلب اشتراكًا؛ تم إيقاف الاختبار دون تجاوز الحماية.")
            if response and response.status >= 400:
                raise RuntimeError(f"Page returned HTTP {response.status}")
            if not report["matched_model"]:
                raise RuntimeError("لم تظهر كلمة/عبارة الموديل المحددة في عنوان الصفحة أو نصها؛ تحقق من الرابط واسم الموديل.")
            article = page.locator("article, .entry-content, main").first
            if await article.count() == 0: article = page.locator("body")
            imgs = article.locator("img")
            count = await imgs.count()
            seen = set()
            for index in range(count):
                img = imgs.nth(index)
                try:
                    await img.scroll_into_view_if_needed(timeout=8000)
                    await img.evaluate("el => el.decode().catch(() => {})")
                    info = await img.evaluate("""el => ({
                      src: el.currentSrc || el.src || el.getAttribute('data-src') || el.getAttribute('data-lazy-src') || '',
                      alt: el.alt || '', width: el.naturalWidth || 0, height: el.naturalHeight || 0
                    })""")
                    src = info["src"]
                    if not src.startswith(("http://", "https://")) or src in seen: continue
                    if info["width"] < MIN_W or info["height"] < MIN_H: continue
                    seen.add(src)
                    stem = f"image-{len(report['images'])+1:03d}"
                    entry = {"index": len(report["images"])+1, "source_url": src, "alt": info["alt"],
                             "natural_width": info["width"], "natural_height": info["height"],
                             "page_capture": None, "original_download": None, "errors": []}
                    # Method 1: screenshot the rendered image element exactly as displayed.
                    try:
                        shot_path = shot_dir / f"{stem}.png"
                        await img.screenshot(path=str(shot_path), animations="disabled", timeout=20000)
                        entry["page_capture"] = {"file": str(shot_path.relative_to(ROOT)), "bytes": shot_path.stat().st_size}
                    except Exception as exc:
                        entry["errors"].append("page_capture: " + str(exc)[:250])
                    # Method 2: download the original image bytes from the same page's image URL.
                    try:
                        res = await context.request.get(src, timeout=30000)
                        ctype = res.headers.get("content-type", "")
                        data = await res.body()
                        if not res.ok or not ctype.lower().startswith("image/") or not data:
                            raise RuntimeError(f"HTTP {res.status}; content-type={ctype}; bytes={len(data)}")
                        ext = extension(ctype, src)
                        out = download_dir / f"{stem}{ext}"
                        out.write_bytes(data)
                        entry["original_download"] = {"file": str(out.relative_to(ROOT)), "bytes": len(data), "content_type": ctype}
                    except Exception as exc:
                        entry["errors"].append("original_download: " + str(exc)[:250])
                    report["images"].append(entry)
                    print(f"[{entry['index']}] screenshot={'OK' if entry['page_capture'] else 'FAIL'} download={'OK' if entry['original_download'] else 'FAIL'}", flush=True)
                except Exception as exc:
                    report["images"].append({"index": index+1, "errors": [str(exc)[:250]]})
        finally:
            await browser.close()
    report["method_totals"] = {
        "page_capture_success": sum(bool(x.get("page_capture")) for x in report["images"]),
        "original_download_success": sum(bool(x.get("original_download")) for x in report["images"]),
        "image_candidates": len(report["images"])
    }
    (model_dir / "comparison-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("[COMPARISON]", json.dumps(report["method_totals"], ensure_ascii=False))
    if not report["images"]:
        raise SystemExit("No qualifying image elements found on the selected model page.")

if __name__ == "__main__":
    asyncio.run(main())
