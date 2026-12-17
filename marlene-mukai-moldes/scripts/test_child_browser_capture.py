#!/usr/bin/env python3
"""Browser-based capture test for the public children's pattern page.
Uses normal Chromium/Firefox page rendering and screenshots; does not bypass access controls.
"""
import json, re, time, zipfile
from pathlib import Path
from urllib.parse import urljoin
from PIL import Image, ImageStat
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from pypdf import PdfReader
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError

PAGE = "https://marlenemukaimoldeinfantil.com.br/blusa-moletom-com-capuz/"
OUT = Path("child-browser-capture")
IMG = OUT / "captured-images"
IMG.mkdir(parents=True, exist_ok=True)
EXPECTED = [1, 2, 4, 6, 8, 10, 12, 14]
REPORT = {"page": PAGE, "browsers": [], "screenshots": [], "image_elements": [], "errors": []}

def meaningful_png(path):
    try:
        im = Image.open(path).convert("RGB")
        if im.width < 160 or im.height < 100:
            return False, (im.width, im.height), 0
        stat = ImageStat.Stat(im)
        spread = sum(stat.stddev) / 3
        return spread > 3.0, (im.width, im.height), round(spread, 2)
    except Exception:
        return False, (0, 0), 0

def make_pdf(paths, target):
    pw, ph = A4
    c = canvas.Canvas(str(target), pagesize=A4)
    for path in paths:
        im = Image.open(path).convert("RGB")
        iw, ih = im.size
        scale = min((pw - 28) / iw, (ph - 28) / ih)
        w, h = iw * scale, ih * scale
        c.drawImage(ImageReader(im), (pw-w)/2, (ph-h)/2, width=w, height=h, preserveAspectRatio=True)
        c.showPage()
    c.save()
    return len(PdfReader(str(target)).pages)

with sync_playwright() as p:
    engines = []
    for name in ("chromium", "firefox"):
        engine = getattr(p, name)
        try:
            browser = engine.launch(headless=True)
            engines.append((name, browser))
        except Exception as exc:
            REPORT["errors"].append({"browser": name, "stage": "launch", "error": str(exc)[:1200]})

    for browser_name, browser in engines:
        variants = [
            ("desktop", {"viewport": {"width": 1440, "height": 1000}, "is_mobile": False}),
        ]
        if browser_name == "chromium":
            variants.append(("mobile", {"viewport": {"width": 412, "height": 915}, "is_mobile": True, "device_scale_factor": 2}))
        for variant, opts in variants:
            try:
                context = browser.new_context(
                    locale="pt-BR",
                    user_agent=("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"),
                    ignore_https_errors=True,
                    **opts
                )
                page = context.new_page()
                page.set_default_timeout(18000)
                responses = []
                page.on("response", lambda r: responses.append({"url": r.url, "status": r.status, "type": r.request.resource_type})
                        if r.request.resource_type in ("document", "image") else None)
                try:
                    response = page.goto(PAGE, wait_until="domcontentloaded", timeout=60000)
                    status = response.status if response else None
                except Exception as exc:
                    status = None
                    REPORT["errors"].append({"browser": browser_name, "variant": variant, "stage": "goto", "error": str(exc)[:1000]})
                try:
                    page.wait_for_load_state("networkidle", timeout=12000)
                except PlaywrightTimeoutError:
                    pass
                # Trigger lazy loading by scrolling the rendered page.
                for y in range(0, 12000, 700):
                    try:
                        page.evaluate("(y) => window.scrollTo(0, y)", y)
                        page.wait_for_timeout(350)
                    except Exception:
                        break
                try:
                    page.evaluate("window.scrollTo(0, 0)")
                    page.wait_for_timeout(1000)
                    fullshot = OUT / f"{browser_name}-{variant}-fullpage.png"
                    page.screenshot(path=str(fullshot), full_page=True, animations="disabled", timeout=60000)
                except Exception as exc:
                    REPORT["errors"].append({"browser": browser_name, "variant": variant, "stage": "full_screenshot", "error": str(exc)[:800]})
                    fullshot = None
                try:
                    html = page.content()
                    (OUT / f"{browser_name}-{variant}.html").write_text(html, encoding="utf-8")
                    title = page.title()
                    body_text = page.locator("body").inner_text(timeout=8000)[:5000]
                except Exception:
                    title, body_text = "", ""
                imgs = page.locator("img")
                count = min(imgs.count(), 120)
                captured = 0
                for i in range(count):
                    loc = imgs.nth(i)
                    try:
                        info = loc.evaluate("""img => ({
                          src: img.currentSrc || img.src || "",
                          alt: img.alt || "",
                          naturalWidth: img.naturalWidth,
                          naturalHeight: img.naturalHeight,
                          complete: img.complete,
                          title: img.title || ""
                        })""")
                        if not info["complete"] or info["naturalWidth"] < 160 or info["naturalHeight"] < 100:
                            continue
                        loc.scroll_into_view_if_needed(timeout=5000)
                        page.wait_for_timeout(250)
                        name = f"{browser_name}-{variant}-img-{i+1:03d}.png"
                        path = IMG / name
                        loc.screenshot(path=str(path), animations="disabled", timeout=12000)
                        ok, dims, spread = meaningful_png(path)
                        row = {"browser": browser_name, "variant": variant, "index": i,
                               "alt": info["alt"], "title": info["title"], "src": info["src"],
                               "natural_size": [info["naturalWidth"], info["naturalHeight"]],
                               "screenshot": str(path), "screenshot_size": dims, "contrast_spread": spread,
                               "valid_capture": ok}
                        REPORT["image_elements"].append(row)
                        if ok:
                            REPORT["screenshots"].append(row)
                            captured += 1
                        else:
                            path.unlink(missing_ok=True)
                    except Exception as exc:
                        REPORT["errors"].append({"browser": browser_name, "variant": variant, "image_index": i, "error": str(exc)[:400]})
                REPORT["browsers"].append({
                    "browser": browser_name, "variant": variant, "http_status": status,
                    "title": title, "body_excerpt": body_text,
                    "fullpage_screenshot": str(fullshot) if fullshot and fullshot.exists() else None,
                    "img_tags": count, "valid_element_screenshots": captured,
                    "responses": responses[:250]
                })
                context.close()
            except Exception as exc:
                REPORT["errors"].append({"browser": browser_name, "variant": variant, "stage": "context", "error": str(exc)[:1000]})
        browser.close()

# Prefer a single consistent browser rendering. Deduplicate by source URL and use the largest valid capture.
unique = {}
for item in REPORT["screenshots"]:
    key = item.get("src") or item["screenshot"]
    old = unique.get(key)
    area = item["screenshot_size"][0] * item["screenshot_size"][1]
    old_area = old["screenshot_size"][0] * old["screenshot_size"][1] if old else -1
    if area > old_area:
        unique[key] = item
captures = list(unique.values())

# Match age sizes from the image alt/title/source. Do not guess missing sizes.
chosen = {}
for size in EXPECTED:
    pattern = re.compile(rf"(?<!\d){size}(?!\d)")
    candidates = [x for x in captures if pattern.search(" ".join([x.get("alt",""), x.get("title",""), x.get("src","")]))]
    if candidates:
        chosen[size] = candidates[0]

cover_candidates = [x for x in captures if not re.search(r"(tabela|medida|size|tamanho)", " ".join([x.get("alt",""), x.get("title","")]), re.I)
                    and not any(re.search(rf"(?<!\d){s}(?!\d)", " ".join([x.get("alt",""), x.get("title",""), x.get("src","")])) for s in EXPECTED)]
cover = cover_candidates[0] if cover_candidates else None

ordered = []
if cover:
    ordered.append(cover["screenshot"])
for size in EXPECTED:
    if size in chosen:
        ordered.append(chosen[size]["screenshot"])

pdf_path = OUT / "blusa-moletom-com-capuz-browser-capture.pdf"
if cover and len(chosen) == len(EXPECTED):
    pages = make_pdf(ordered, pdf_path)
    REPORT["pdf"] = {"path": str(pdf_path), "pages": pages, "complete": pages == 9}
else:
    REPORT["pdf"] = {"path": None, "pages": 0, "complete": False,
                     "reason": "A cover and all eight explicitly identified size images were not captured."}

REPORT["summary"] = {
    "browser_attempts": len(REPORT["browsers"]),
    "http_statuses": [x["http_status"] for x in REPORT["browsers"]],
    "valid_screenshot_count": len(captures),
    "cover_found": bool(cover),
    "sizes_found": sorted(chosen.keys()),
    "missing_sizes": [s for s in EXPECTED if s not in chosen],
    "pdf_complete": REPORT["pdf"]["complete"]
}
(OUT / "browser-report.json").write_text(json.dumps(REPORT, ensure_ascii=False, indent=2), encoding="utf-8")
zip_path = Path("marlene-mukai-child-browser-capture.zip")
with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
    for path in OUT.rglob("*"):
        if path.is_file():
            z.write(path, path.relative_to(OUT.parent))
with zipfile.ZipFile(zip_path) as z:
    bad = z.testzip()
    if bad:
        raise RuntimeError(f"ZIP integrity failure: {bad}")
print(json.dumps(REPORT["summary"], ensure_ascii=False, indent=2))
print("REPORT:", OUT / "browser-report.json")
print("ZIP:", zip_path, zip_path.stat().st_size)
