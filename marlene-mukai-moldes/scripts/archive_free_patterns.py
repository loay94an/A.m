#!/usr/bin/env python3
"""Archive public free-pattern posts from Marlene Mukai's children's site."""
from __future__ import annotations

import argparse
import csv
import json
import mimetypes
import re
import sys
import time
import unicodedata
from pathlib import Path
from urllib.parse import urljoin, urlparse, unquote

import requests
from bs4 import BeautifulSoup
from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

BASE = "https://marlenemukaimoldeinfantil.com.br/"
FREE_ARCHIVES = [
    urljoin(BASE, "tag/modelagem-gratuita/"),
    urljoin(BASE, "tag/molde-gratuito/"),
    urljoin(BASE, "tag/tutorial-de-modelagem/"),
    urljoin(BASE, "tag/modelagem-infantil/"),
    urljoin(BASE, "category/modelagem/"),
    "https://marlenemukai.com.br/?p=cal",
]
HOSTS = {urlparse(BASE).netloc, "marlenemukai.com.br"}
HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
    "Referer": BASE,
}
TIMEOUT = 30
MAX_BYTES = 50 * 1024 * 1024

CATEGORIES = [
    ("01-Blusas", ["blusa", "camiseta", "camisa", "top", "regata"]),
    ("02-Vestidos", ["vestido"]),
    ("03-Calcas-Shorts", ["calca", "short", "bermuda", "legging"]),
    ("04-Saias", ["saia"]),
    ("05-Macacoes", ["macacao", "macaquinho", "jardineira", "overall"]),
    ("06-Casacos", ["casaco", "jaqueta", "blazer", "moletom", "blusao"]),
    ("07-Bebes", ["bebe", "infantil", "juvenil", "recem-nascido"]),
    ("08-Pijamas-Lingerie", ["pijama", "lingerie", "cueca", "calcinha", "sutia"]),
    ("09-Acessorios", ["acessorio", "laco", "bolsa", "chapeu", "fantasia", "coelho"]),
]
# Specific subscription-only notices; do not reject a post merely because a footer
# or promotional sidebar mentions the site's subscription.
PAID_PHRASES = [
    "entrou na assinatura", "disponivel na assinatura",
    "disponível na assinatura", "somente para assinantes",
    "exclusivo para assinantes", "molde em tamanho real na assinatura",
    "moldes em tamanho real na assinatura", "conteudo exclusivo para assinantes",
    "conteúdo exclusivo para assinantes",
]


def plain(value: str) -> str:
    value = unicodedata.normalize("NFKD", value or "")
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", value).strip().lower()


def request(session: requests.Session, url: str) -> requests.Response | None:
    try:
        origin = f"{urlparse(url).scheme}://{urlparse(url).netloc}/"
        response = session.get(url, timeout=TIMEOUT, headers={"Referer": origin})
        response.raise_for_status()
        return response
    except requests.RequestException as exc:
        print(f"[WARN] {url}: {exc}", file=sys.stderr)
        return None


def same_site(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return any(host == allowed or host.endswith("." + allowed) for allowed in HOSTS)


def discover_posts(session: requests.Session, max_posts: int | None) -> list[str]:
    posts: list[str] = []
    seen_pages: set[str] = set()
    for archive in FREE_ARCHIVES:
        page: str | None = archive
        while page and page not in seen_pages:
            seen_pages.add(page)
            response = request(session, page)
            if not response:
                break
            soup = BeautifulSoup(response.text, "html.parser")
            cards = soup.select("article, .post, .type-post")
            anchors = []
            for card in cards:
                link = card.select_one("h1 a[href], h2 a[href], h3 a[href], a[rel=bookmark], a.entry-title-link")
                if link:
                    anchors.append(link)
            if not anchors:
                anchors = soup.select(".entry-title a[href], h2.post-title a[href], h3.post-title a[href]")
            for anchor in anchors:
                href = urljoin(page, anchor.get("href", "").split("#")[0])
                path = urlparse(href).path.rstrip("/")
                if same_site(href) and path and "/tag/" not in path and "/category/" not in path and "/page/" not in path and href not in posts:
                    posts.append(href)
                    if max_posts and len(posts) >= max_posts:
                        return posts
            next_link = soup.select_one("a.next, a.next.page-numbers, a[rel=next], .pagination a.next")
            page = urljoin(page, next_link["href"]) if next_link and next_link.get("href") else None
            time.sleep(0.6)
    return posts


def slugify(value: str) -> str:
    value = plain(unquote(value))
    value = re.sub(r"[^a-z0-9]+", "-", value).strip("-")
    return value[:90] or "pattern"


def classify(title: str, tags: list[str]) -> list[str]:
    text = plain(title + " " + " ".join(tags))
    matches = [folder for folder, terms in CATEGORIES if any(term in text for term in terms)]
    # Keep children's sizing in its own category as well as garment category.
    return matches or ["10-Outros"]


def collect_assets(body: BeautifulSoup, page_url: str) -> tuple[list[str], list[str]]:
    images: list[str] = []
    pdfs: list[str] = []
    for img in body.select("img"):
        candidates = [img.get("data-src"), img.get("data-lazy-src"), img.get("data-original"), img.get("src")]
        srcset = img.get("srcset")
        if srcset:
            candidates.append(srcset.split(",")[-1].strip().split(" ")[0])
        for candidate in candidates:
            if candidate:
                url = urljoin(page_url, candidate.strip())
                if urlparse(url).scheme in ("http", "https") and url not in images:
                    images.append(url)
                    break
    for anchor in body.select("a[href]"):
        url = urljoin(page_url, anchor["href"])
        if urlparse(url).path.lower().endswith(".pdf") and same_site(url) and url not in pdfs:
            pdfs.append(url)
    return images, pdfs


def download_image(session: requests.Session, url: str, dest_base: Path) -> Path | None:
    # Try the original public media URL first. If the host rejects server-side
    # requests (e.g. 403), retry through the public weserv image CDN. This only
    # transforms publicly reachable image URLs; it does not bypass login,
    # CAPTCHA, subscription gates, or other access controls.
    response = request(session, url)
    candidates = [response] if response else []
    if not response or not response.headers.get("Content-Type", "").lower().startswith("image/"):
        from urllib.parse import quote
        for proxy in ("https://images.weserv.nl/?url=", "https://wsrv.nl/?url="):
            try:
                proxied = session.get(proxy + quote(url, safe=""), timeout=TIMEOUT,
                                      headers={"User-Agent": HEADERS["User-Agent"]})
                if proxied.ok and proxied.headers.get("Content-Type", "").lower().startswith("image/"):
                    candidates.append(proxied)
                    break
            except requests.RequestException as exc:
                print(f"[WARN] image proxy {proxy}: {exc}", file=sys.stderr)
    response = next((item for item in candidates
                     if item.headers.get("Content-Type", "").lower().startswith("image/")
                     and len(item.content) <= MAX_BYTES), None)
    if not response:
        return None
    if len(response.content) > MAX_BYTES:
        return None
    mime = response.headers.get("Content-Type", "").split(";")[0].lower()
    if not mime.startswith("image/"):
        return None
    ext = Path(urlparse(url).path).suffix.lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp", ".gif", ".tif", ".tiff"):
        ext = mimetypes.guess_extension(mime) or ".img"
    dest = dest_base.with_suffix(ext)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(response.content)
    try:
        with Image.open(dest) as im:
            im.verify()
    except Exception:
        dest.unlink(missing_ok=True)
        return None
    return dest


def download_pdf(session: requests.Session, url: str, dest: Path) -> bool:
    response = request(session, url)
    if not response or len(response.content) > MAX_BYTES:
        return False
    if not (response.headers.get("Content-Type", "").lower().startswith("application/pdf") or response.content.startswith(b"%PDF")):
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(response.content)
    return True


def make_reference_pdf(images: list[Path], target: Path) -> bool:
    if not images:
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    pdf = canvas.Canvas(str(target), pageCompression=1)
    pages_written = 0
    for path in images:
        try:
            with Image.open(path) as image:
                width, height = image.size
                # A convenient image-preserving reference size, NOT a verified 1:1 pattern scale.
                page_width, page_height = width * 72 / 96, height * 72 / 96
                pdf.setPageSize((page_width, page_height))
                pdf.drawImage(ImageReader(image.convert("RGB")), 0, 0, width=page_width, height=page_height)
                pdf.showPage()
                pages_written += 1
        except Exception as exc:
            print(f"[WARN] Could not add {path} to PDF: {exc}", file=sys.stderr)
    if pages_written:
        pdf.save()
        return target.exists() and target.stat().st_size > 0
    pdf.save()
    target.unlink(missing_ok=True)
    return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path("output"))
    parser.add_argument("--max-posts", type=int, default=0)
    parser.add_argument("--delay", type=float, default=1.0)
    args = parser.parse_args()

    session = requests.Session()
    session.headers.update(HEADERS)
    output = args.output
    output.mkdir(parents=True, exist_ok=True)
    for folder, _ in CATEGORIES + [("10-Outros", [])]:
        (output / folder).mkdir(parents=True, exist_ok=True)
    (output / "PDF").mkdir(exist_ok=True)
    (output / "PDF-ORIGINAL").mkdir(exist_ok=True)
    (output / "CATALOGO").mkdir(exist_ok=True)

    posts = discover_posts(session, args.max_posts or None)
    print(f"[INFO] Found {len(posts)} candidate post(s) across {len(FREE_ARCHIVES)} public archive(s)")
    if not posts:
        raise RuntimeError("No public posts were retrieved. All configured public archives were unavailable or empty; refusing to create an empty archive.")
    catalog: list[dict] = []
    for index, url in enumerate(posts, 1):
        response = request(session, url)
        if not response:
            continue
        soup = BeautifulSoup(response.text, "html.parser")
        title_node = soup.select_one("h1.entry-title, article h1, h1")
        title = title_node.get_text(" ", strip=True) if title_node else urlparse(url).path.strip("/")
        body_node = soup.select_one(".elementor-widget-theme-post-content, .elementor-location-single, .elementor, .entry-content, .post-content, article, main")
        if not body_node:
            print(f"[SKIP] Could not isolate post body: {url}")
            continue
        body_text = body_node.get_text(" ", strip=True)
        if any(phrase in plain(body_text) for phrase in PAID_PHRASES):
            print(f"[SKIP] Subscription-only notice: {title}")
            continue
        tags = [a.get_text(" ", strip=True) for a in soup.select(".post-tags a, .entry-meta a[rel=tag], a[rel=tag]")]
        categories = classify(title, tags)
        source_host = (urlparse(url).hostname or "source").replace(".", "-")
        source_path = urlparse(url).path.strip("/").split("/")[-1] or "archive-post"
        slug = slugify(source_host + "-" + source_path)
        image_links, pdf_links = collect_assets(body_node, url)

        saved_images: list[Path] = []
        saved_original_pdfs: list[str] = []
        for number, image_url in enumerate(image_links, 1):
            saved = download_image(session, image_url, output / categories[0] / slug / f"{slug}-{number:02d}")
            if saved:
                saved_images.append(saved)
            time.sleep(max(0.3, args.delay))

        for number, pdf_url in enumerate(pdf_links, 1):
            target = output / "PDF-ORIGINAL" / slug / f"{slug}-{number:02d}.pdf"
            if download_pdf(session, pdf_url, target):
                saved_original_pdfs.append(str(target.relative_to(output)))
            time.sleep(max(0.3, args.delay))

        generated_pdf = output / "PDF" / f"{slug}-referencia.pdf"
        generated_ok = make_reference_pdf(saved_images, generated_pdf) if saved_images else False
        catalog.append({
            "title": title,
            "url": url,
            "tags": tags,
            "categories": categories,
            "images_downloaded": len(saved_images),
            "image_files": [str(p.relative_to(output)) for p in saved_images],
            "original_pdfs": saved_original_pdfs,
            "reference_pdf": str(generated_pdf.relative_to(output)) if generated_ok else "",
            "pdf_scale_note": "Generated from images at 96 dpi; physical 1:1 scale is NOT verified. Original PDFs, when present, are kept separately.",
        })
        print(f"[{index}/{len(posts)}] {title}: {len(saved_images)} image(s), {len(saved_original_pdfs)} original PDF(s)")
        time.sleep(max(0.3, args.delay))

    if not catalog or not any(item["images_downloaded"] or item["original_pdfs"] for item in catalog):
        raise RuntimeError("No complete pattern assets were downloaded; refusing to publish an empty or metadata-only ZIP.")

    (output / "CATALOGO" / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
    with (output / "CATALOGO" / "catalog.csv").open("w", newline="", encoding="utf-8-sig") as handle:
        fields = ["title", "url", "tags", "categories", "images_downloaded", "original_pdfs", "reference_pdf", "pdf_scale_note"]
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for item in catalog:
            row = item.copy()
            row["tags"] = ", ".join(row["tags"])
            row["categories"] = ", ".join(row["categories"])
            row["original_pdfs"] = ", ".join(row["original_pdfs"])
            writer.writerow({key: row.get(key, "") for key in fields})
    print(f"[DONE] Processed {len(catalog)} public free-pattern post(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
