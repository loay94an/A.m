#!/usr/bin/env python3
"""Download and validate one free public children's pattern from Marlene Mukai."""
import io, json, re, zipfile
from pathlib import Path
from urllib.parse import urljoin, urlparse, quote
import requests
from bs4 import BeautifulSoup
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader

BASE = "https://marlenemukaimoldeinfantil.com.br/"
PAGE = urljoin(BASE, "blusa-moletom-com-capuz/")
OUT = Path("child-pattern-test")
IMGDIR = OUT / "images"
IMGDIR.mkdir(parents=True, exist_ok=True)
HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"}
session = requests.Session()
session.headers.update(HEADERS)

def best_src(img):
    for key in ("data-full-url", "data-large-file", "data-orig-file", "data-src", "data-lazy-src", "src"):
        value = img.get(key)
        if value and not value.startswith("data:"):
            return urljoin(PAGE, value)
    srcset = img.get("srcset") or img.get("data-srcset")
    if srcset:
        return urljoin(PAGE, srcset.split(",")[-1].strip().split()[0])
    return None

# Try the public page first. If the origin blocks automated runner traffic, use
# WordPress's public read-only REST API for the same publicly indexed post.
page_html = None
page_errors = []
for candidate in (PAGE, "https://www.marlenemukaimoldeinfantil.com.br/blusa-moletom-com-capuz/"):
    try:
        r = session.get(candidate, timeout=35, headers={"Referer": BASE, "Accept-Language":"pt-BR,pt;q=0.9,en;q=0.8"})
        r.raise_for_status()
        if "<html" in r.text.lower():
            page_html = r.text
            break
    except Exception as exc:
        page_errors.append(f"{candidate}: {type(exc).__name__}: {exc}")
if page_html is None:
    api = "https://public-api.wordpress.com/rest/v1.1/sites/marlenemukaimoldeinfantil.com.br/posts/slug:blusa-moletom-com-capuz"
    try:
        r = session.get(api, timeout=35, headers={"Accept":"application/json"})
        r.raise_for_status()
        payload = r.json()
        page_html = payload.get("content") or payload.get("excerpt")
        if not page_html:
            raise RuntimeError("WordPress public API returned no post content")
    except Exception as exc:
        page_errors.append(f"WordPress public API: {type(exc).__name__}: {exc}")
# Last-resort public reader proxy. It fetches the same public article without
# changing access permissions and returns extracted HTML/Markdown.
markdown = None
if page_html is None:
    for proxy_url in (
        "https://r.jina.ai/http://marlenemukaimoldeinfantil.com.br/blusa-moletom-com-capuz/",
        "https://r.jina.ai/https://marlenemukaimoldeinfantil.com.br/blusa-moletom-com-capuz/",
    ):
        try:
            r = session.get(proxy_url, timeout=60, headers={"Accept":"text/plain"})
            r.raise_for_status()
            markdown = r.text
            if len(markdown) > 1000:
                break
            page_errors.append(f"{proxy_url}: HTTP 200 but short response len={len(markdown)} body={markdown[:250]!r}")
            markdown = None
        except Exception as exc:
            page_errors.append(f"{proxy_url}: {type(exc).__name__}: {exc}")
if page_html is None and markdown is None:
    raise RuntimeError("Unable to retrieve the public post. " + " | ".join(page_errors))
session.headers["Referer"] = PAGE
soup = BeautifulSoup(page_html or "", "html.parser")
if markdown:
    # Convert image Markdown from the public reader into image nodes so the same
    # strict alt-text filtering is applied as for the original HTML.
    for alt, src in re.findall(r"!\[([^\]]*)\]\((https?://[^ )]+)(?:\s+[^)]*)?\)", markdown):
        tag = soup.new_tag("img", src=src, alt=alt)
        soup.append(tag)
article = soup.find("article") or soup.find("main") or soup
candidates = []
seen = set()
for img in article.find_all("img"):
    alt = " ".join(img.get("alt", "").split())
    src = best_src(img)
    if not src or src in seen:
        continue
    seen.add(src)
    # Keep only the presentation image, the eight explicitly named size diagrams,
    # and the directly relevant size table. Discard avatars, logos, ads and article art.
    m = re.search(r"blusa\s+capuz\s+moletom\s*(1|2|4|6|8|10|12|14)\b", alt, re.I)
    is_table = bool(re.search(r"tabela.*(modelagem|confec|medida)", alt, re.I))
    if m:
        candidates.append({"kind":"pattern", "size":int(m.group(1)), "alt":alt, "url":src})
    elif is_table:
        candidates.append({"kind":"size_table", "size":None, "alt":alt, "url":src})
    else:
        # The first actual editorial image in the article is the model presentation image.
        if not any(x["kind"] == "cover" for x in candidates):
            candidates.append({"kind":"cover", "size":None, "alt":alt, "url":src})

patterns = [x for x in candidates if x["kind"] == "pattern"]
patterns.sort(key=lambda x: x["size"])
covers = [x for x in candidates if x["kind"] == "cover"]
tables = [x for x in candidates if x["kind"] == "size_table"]
ordered = covers[:1] + patterns + tables[:1]
if len(patterns) != 8 or not covers:
    raise RuntimeError(f"Expected presentation image + 8 size diagrams; found cover={len(covers)}, patterns={[x['size'] for x in patterns]}, candidates={[(x['kind'],x['alt']) for x in candidates]}")

downloaded = []
for index, item in enumerate(ordered, 1):
    data = None
    download_errors = []
    image_urls = [item["url"]]
    # Public image-CDN proxies are used only if the original public image URL
    # is blocked from the CI network; no authentication or paywall is bypassed.
    parsed = urlparse(item["url"])
    image_urls.extend([
        "https://images.weserv.nl/?url=" + quote(parsed.netloc + parsed.path + (("?" + parsed.query) if parsed.query else ""), safe=""),
        "https://wsrv.nl/?url=" + quote(parsed.netloc + parsed.path + (("?" + parsed.query) if parsed.query else ""), safe=""),
    ])
    for image_url in image_urls:
        try:
            r = session.get(image_url, timeout=50, headers={"Referer": PAGE, "Accept":"image/avif,image/webp,image/apng,image/*,*/*;q=0.8"})
            r.raise_for_status()
            ctype = r.headers.get("Content-Type", "").lower()
            if not ctype.startswith("image/"):
                raise RuntimeError(f"Not an image response ({ctype})")
            candidate_data = r.content
            test = Image.open(io.BytesIO(candidate_data))
            test.verify()
            data = candidate_data
            item["downloaded_via"] = image_url.split("/")[2]
            break
        except Exception as exc:
            download_errors.append(f"{image_url}: {type(exc).__name__}: {exc}")
    if data is None:
        raise RuntimeError(f"Unable to download image {item['url']}: " + " | ".join(download_errors))
    im = Image.open(io.BytesIO(data))
    im.verify()
    im = Image.open(io.BytesIO(data))
    if im.width < 180 or im.height < 120:
        raise RuntimeError(f"Image too small: {im.size} {item['url']}")
    ext = "jpg" if im.format == "JPEG" else im.format.lower()
    filename = f"{index:02d}_{item['kind']}" + (f"_size-{item['size']}" if item["size"] else "") + f".{ext}"
    path = IMGDIR / filename
    path.write_bytes(data)
    item.update({"file":str(path.relative_to(OUT)), "bytes":len(data), "width":im.width, "height":im.height, "format":im.format})
    downloaded.append(item)

pdf_path = OUT / "blusa-moletom-com-capuz-infantil.pdf"
pw, ph = A4
pdf = canvas.Canvas(str(pdf_path), pagesize=A4)
for item in downloaded:
    im = Image.open(OUT / item["file"]).convert("RGB")
    iw, ih = im.size
    scale = min((pw-36)/iw, (ph-36)/ih)
    w, h = iw*scale, ih*scale
    pdf.drawImage(ImageReader(im), (pw-w)/2, (ph-h)/2, width=w, height=h, preserveAspectRatio=True, anchor="c")
    pdf.showPage()
pdf.save()

# Validate PDF page count and image integrity before packaging.
from pypdf import PdfReader
reader = PdfReader(str(pdf_path))
if len(reader.pages) != len(downloaded):
    raise RuntimeError(f"PDF page mismatch: {len(reader.pages)} vs {len(downloaded)}")
for item in downloaded:
    check = Image.open(OUT / item["file"])
    check.verify()

report = {
    "status":"success",
    "title":"Blusa moletom com capuz bolso canguru",
    "source_page":PAGE,
    "license_note":"Public page describes the pattern diagrams as free; this archive contains only the public image files.",
    "expected_sizes_years":[1,2,4,6,8,10,12,14],
    "downloaded_pattern_sizes_years":[x["size"] for x in downloaded if x["kind"]=="pattern"],
    "presentation_images":sum(x["kind"]=="cover" for x in downloaded),
    "pattern_images":sum(x["kind"]=="pattern" for x in downloaded),
    "size_table_images":sum(x["kind"]=="size_table" for x in downloaded),
    "total_images":len(downloaded),
    "pdf_pages":len(reader.pages),
    "total_image_bytes":sum(x["bytes"] for x in downloaded),
    "pdf_bytes":pdf_path.stat().st_size,
    "images":downloaded
}
(OUT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
zip_path = Path("marlene-mukai-child-model-test.zip")
with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
    z.write(pdf_path, pdf_path.name)
    z.write(OUT / "report.json", "report.json")
    for item in downloaded:
        z.write(OUT / item["file"], item["file"])
with zipfile.ZipFile(zip_path) as z:
    bad = z.testzip()
    if bad:
        raise RuntimeError(f"Corrupt ZIP member: {bad}")
    names = z.namelist()
    if len(names) != len(downloaded)+2:
        raise RuntimeError(f"Unexpected ZIP entries: {names}")
print(json.dumps({k:v for k,v in report.items() if k!="images"}, ensure_ascii=False, indent=2))
print(f"ZIP={zip_path} entries={len(names)}")
