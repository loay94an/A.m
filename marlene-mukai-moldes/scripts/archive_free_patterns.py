#!/usr/bin/env python3
"""Archive public free-pattern posts without bypassing access controls."""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import time
from pathlib import Path
from urllib.parse import urljoin, urlparse, unquote

import requests
from bs4 import BeautifulSoup
from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

BASE = "https://marlenemukaimoldeinfantil.com.br/"
FREE_ARCHIVE = urljoin(BASE, "tag/modelagem-gratuita/")
HEADERS = {"User-Agent": "PersonalPatternArchive/1.0 (respectful public-page downloader)"}
TIMEOUT = 25
MAX_BYTES = 40 * 1024 * 1024

CATEGORIES = [
    ("01-Blusas", ["blusa", "camiseta", "camisa", "top", "regata"]),
    ("02-Vestidos", ["vestido", "vestidinho"]),
    ("03-Calcas-Shorts", ["calça", "calca", "short", "bermuda"]),
    ("04-Saias", ["saia"]),
    ("05-Macacoes", ["macacão", "macacao", "macaquinho", "jardineira", "overall"]),
    ("06-Casacos", ["casaco", "jaqueta", "blazer", "poncho", "moletom", "blusão"]),
    ("07-Bebes", ["bebê", "bebe", "recém-nascido", "recem-nascido"]),
    ("08-Pijamas-Lingerie", ["pijama", "lingerie", "cueca", "calcinha", "sutiã"]),
    ("09-Acessorios", ["acessório", "acessorio", "laço", "laco", "bolsa", "chapéu", "chapeu"]),
]
PAID_TERMS = [
    "assinatura", "somente para assinantes", "exclusivo para assinantes",
    "área de membros", "area de membros", "conteúdo pago", "conteudo pago",
    "compre agora", "comprar molde", "adquira o molde", "acesso exclusivo",
    "moldes a venda", "moldes à venda",
]
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".gif", ".tif", ".tiff")


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "").lower()).strip()


def get(session: requests.Session, url: str) -> requests.Response | None:
    try:
        r = session.get(url, timeout=TIMEOUT)
        r.raise_for_status()
        return r
    except requests.RequestException as exc:
        print(f"[WARN] {url}: {exc}", file=sys.stderr)
        return None


def discover_posts(session: requests.Session, max_posts: int | None) -> list[str]:
    found: list[str] = []
    seen_pages: set[str] = set()
    page = FREE_ARCHIVE
    while page and page not in seen_pages:
        seen_pages.add(page)
        response = get(session, page)
        if not response:
            break
        soup = BeautifulSoup(response.text, "html.parser")
        for a in soup.select("article a[href], .post a[href], h2 a[href], h3 a[href]"):
            href = urljoin(BASE, a.get("href", "").split("#")[0])
            parsed = urlparse(href)
            if parsed.netloc.endswith("marlenemukaimoldeinfantil.com.br") and parsed.path not in ("", "/") and "/tag/" not in parsed.path and "/category/" not in parsed.path and "/page/" not in parsed.path:
                if href not in found:
                    found.append(href)
                    if max_posts and len(found) >= max_posts:
                        return found
        nxt = soup.select_one("a.next, a.next.page-numbers, a[rel=next]")
        page = urljoin(page, nxt.get("href")) if nxt and nxt.get("href") else None
        time.sleep(0.5)
    return found


def slugify(s: str) -> str:
    s = unquote(s).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:90] or "pattern"


def classify(text: str) -> list[str]:
    t = norm(text)
    cats = [folder for folder, terms in CATEGORIES if any(term in t for term in terms)]
    return cats or ["10-Outros"]


def image_urls(soup: BeautifulSoup, page_url: str) -> list[str]:
    urls: list[str] = []
    for img in soup.select("article img, .entry-content img, .post-content img, img"):
        candidates = [
            img.get("data-src"), img.get("data-lazy-src"), img.get("data-original"),
            img.get("src"), img.get("srcset", "").split(",")[-1].strip().split(" ")[0] if img.get("srcset") else None,
        ]
        for candidate in candidates:
            if not candidate:
                continue
            url = urljoin(page_url, candidate.strip())
            if urlparse(url).scheme in ("http", "https") and url not in urls:
                urls.append(url)
                break
    return urls


def safe_download(session: requests.Session, url: str, dest: Path) -> bool:
    if Path(urlparse(url).path).suffix.lower() not in IMAGE_EXTS:
        return False
    r = get(session, url)
    if not r or len(r.content) > MAX_BYTES:
        return False
    content_type = r.headers.get("Content-Type", "").lower()
    if not content_type.startswith("image/"):
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(r.content)
    try:
        with Image.open(dest) as im:
            im.verify()
    except Exception:
        dest.unlink(missing_ok=True)
        return False
    return True


def make_reference_pdf(images: list[Path], target: Path) -> bool:
    if not images:
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(target), pageCompression=1)
    for path in images:
        try:
            with Image.open(path) as im:
                width_px, height_px = im.size
                # Reference scale only: 96 dpi conversion, not verified physical pattern scale.
                page_w, page_h = width_px * 72 / 96, height_px * 72 / 96
                c.setPageSize((page_w, page_h))
                c.drawImage(ImageReader(im.convert("RGB")), 0, 0, width=page_w, height=page_h, preserveAspectRatio=True)
                c.showPage()
        except Exception as exc:
            print(f"[WARN] PDF page {path}: {exc}", file=sys.stderr)
    c.save()
    return target.exists() and target.stat().st_size > 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path("output"))
    parser.add_argument("--max-posts", type=int)
    parser.add_argument("--delay", type=float, default=1.0)
    args = parser.parse_args()

    session = requests.Session()
    session.headers.update(HEADERS)
    output = args.output
    output.mkdir(parents=True, exist_ok=True)
    for folder, _ in CATEGORIES:
        (output / folder).mkdir(exist_ok=True)
    (output / "10-Outros").mkdir(exist_ok=True)
    (output / "PDF").mkdir(exist_ok=True)
    (output / "CATALOGO").mkdir(exist_ok=True)

    posts = discover_posts(session, args.max_posts)
    print(f"[INFO] Discovered {len(posts)} candidate posts from the free-pattern archive.")
    catalog: list[dict] = []
    for index, url in enumerate(posts, 1):
        response = get(session, url)
        if not response:
            continue
        soup = BeautifulSoup(response.text, "html.parser")
        title_el = soup.select_one("h1.entry-title, article h1, h1")
        title = title_el.get_text(" ", strip=True) if title_el else urlparse(url).path.strip("/")
        body = soup.select_one(".entry-content, article") or soup
        text = body.get_text(" ", strip=True)
        if any(term in norm(text) for term in PAID_TERMS):
            print(f"[SKIP] Possible paid/subscriber content: {title}")
            continue
        # Require free archive provenance plus a visible modeling/pattern signal.
        if not any(k in norm(text + " " + title) for k in ("molde", "modelagem", "esquema de modelagem")):
            print(f"[SKIP] No pattern signal: {title}")
            continue

        slug = slugify(urlparse(url).path.strip("/").split("/")[-1])
        folders = classify(title + " " + text[:2500])
        downloaded: list[Path] = []
        for n, image_url in enumerate(image_urls(body, url), 1):
            ext = Path(urlparse(image_url).path).suffix.lower()
            if ext not in IMAGE_EXTS:
                continue
            filename = f"{slug}-{n:02d}{ext}"
            # Store each post's originals under every detected category.
            for folder in folders:
                dest = output / folder / slug / filename
                if safe_download(session, image_url, dest):
                    downloaded.append(dest)
                    break
            time.sleep(max(0.2, args.delay))
        pdf_name = f"{slug}.pdf"
        pdf_ok = make_reference_pdf(downloaded, output / "PDF" / pdf_name) if downloaded else False
        catalog.append({
            "title": title, "url": url, "categories": folders,
            "images_downloaded": len(downloaded),
            "image_files": [str(p.relative_to(output)) for p in downloaded],
            "reference_pdf": f"PDF/{pdf_name}" if pdf_ok else "",
            "pdf_scale_note": "Reference PDF at 96 dpi; physical 1:1 scale is NOT verified.",
        })
        print(f"[{index}/{len(posts)}] {title}: {len(downloaded)} image(s)")
        time.sleep(max(0.2, args.delay))

    (output / "CATALOGO" / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
    with (output / "CATALOGO" / "catalog.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=["title", "url", "categories", "images_downloaded", "reference_pdf", "pdf_scale_note"])
        writer.writeheader()
        for item in catalog:
            row = item.copy()
            row["categories"] = ", ".join(row["categories"])
            writer.writerow({k: row.get(k, "") for k in writer.fieldnames})
    print(f"[DONE] {len(catalog)} free-pattern post(s) processed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
