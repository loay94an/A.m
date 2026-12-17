#!/usr/bin/env python3
"""Build a categorized archive from user-saved HTML pages and their local media.

This offline importer never contacts the source website. Put saved .html/.htm pages
and their accompanying media in one input directory (subfolders are supported).
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import mimetypes
import shutil
import sys
import zipfile
from pathlib import Path
from urllib.parse import unquote, urlparse

from bs4 import BeautifulSoup
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import archive_free_patterns as core  # noqa: E402


def local_asset(raw: str, page: Path, root: Path) -> Path | None:
    parsed = urlparse(raw)
    if parsed.scheme in ("http", "https", "data"):
        return None
    raw_path = unquote(parsed.path if parsed.scheme == "file" else raw.split("#")[0].split("?")[0])
    if not raw_path:
        return None
    # A leading slash in saved HTML is usually a site-root URL, not a
    # filesystem-root path. Resolve it under the saved input directory.
    relative = raw_path.lstrip("/\\\\")
    candidate = (root / relative).resolve() if raw_path.startswith("/") else (page.parent / relative).resolve()
    try:
        candidate.relative_to(root.resolve())
    except ValueError:
        return None
    if candidate.is_file():
        return candidate
    # Browsers sometimes save assets in a sibling folder or rewrite URL paths.
    matches = list(root.rglob(Path(raw_path).name))
    if len(matches) == 1 and matches[0].is_file():
        resolved = matches[0].resolve()
        try:
            resolved.relative_to(root.resolve())
        except ValueError:
            return None
        return resolved
    return None


def extract_local_assets(body: BeautifulSoup, page: Path, root: Path):
    images, pdfs = [], []
    for img in body.select("img"):
        values = [img.get("data-src"), img.get("data-lazy-src"), img.get("data-original"), img.get("src")]
        if img.get("srcset"):
            values.append(img["srcset"].split(",")[-1].strip().split(" ")[0])
        for value in values:
            if value:
                asset = local_asset(value, page, root)
                if asset and asset not in images:
                    try:
                        with Image.open(asset) as im:
                            im.verify()
                        images.append(asset)
                    except Exception:
                        pass
                    break
    for a in body.select("a[href]"):
        href = a.get("href", "")
        if urlparse(href).path.lower().endswith(".pdf"):
            asset = local_asset(href, page, root)
            if asset and asset not in pdfs and asset.read_bytes()[:5] == b"%PDF-":
                pdfs.append(asset)
    return images, pdfs


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="Folder containing saved HTML pages and media")
    parser.add_argument("--output", type=Path, default=Path("output"))
    parser.add_argument("--zip", type=Path, default=Path("marlene-mukai-free-patterns.zip"))
    args = parser.parse_args()
    root = args.input.resolve()
    output = args.output.resolve()
    if not root.is_dir():
        parser.error(f"Input folder does not exist: {root}")
    pages = sorted([*root.rglob("*.html"), *root.rglob("*.htm")])
    if not pages:
        raise RuntimeError("No saved .html/.htm pages found; save pages with their media first.")
    for folder, _ in core.CATEGORIES:
        (output / folder).mkdir(parents=True, exist_ok=True)
    for folder in ("PDF", "PDF-ORIGINAL", "CATALOGO"):
        (output / folder).mkdir(parents=True, exist_ok=True)

    catalog, used = [], set()
    for idx, page in enumerate(pages, 1):
        soup = BeautifulSoup(page.read_text(encoding="utf-8", errors="replace"), "html.parser")
        title_node = soup.select_one("h1.entry-title, article h1, h1, title")
        title = title_node.get_text(" ", strip=True) if title_node else page.stem
        body = soup.select_one(".entry-content, .post-content, article, body") or soup
        body_text = body.get_text(" ", strip=True)
        if any(phrase in core.plain(body_text) for phrase in core.PAID_PHRASES):
            print(f"[SKIP] Subscription-only page: {title}")
            continue
        tags = [a.get_text(" ", strip=True) for a in soup.select(".post-tags a, .entry-meta a[rel=tag], a[rel=tag]")]
        categories = core.classify(title, tags)
        slug = core.slugify(page.stem)
        if slug in used:
            slug = f"{slug}-{idx}"
        used.add(slug)
        images, pdfs = extract_local_assets(body, page, root)
        saved_images, original_pdfs = [], []
        for n, source in enumerate(images, 1):
            ext = source.suffix.lower() or mimetypes.guess_extension(mimetypes.guess_type(source.name)[0] or "") or ".img"
            dest = output / categories[0] / slug / f"{slug}-{n:02d}{ext}"
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, dest)
            saved_images.append(dest)
        for n, source in enumerate(pdfs, 1):
            dest = output / "PDF-ORIGINAL" / slug / f"{slug}-{n:02d}.pdf"
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, dest)
            original_pdfs.append(str(dest.relative_to(output)))
        generated = output / "PDF" / f"{slug}-referencia.pdf"
        generated_ok = core.make_reference_pdf(saved_images, generated) if saved_images else False
        catalog.append({
            "title": title, "saved_page": str(page.relative_to(root)), "tags": tags,
            "categories": categories, "images_downloaded": len(saved_images),
            "image_files": [str(p.relative_to(output)) for p in saved_images],
            "image_sha256": [digest(p) for p in saved_images],
            "original_pdfs": original_pdfs,
            "original_pdf_sha256": [digest(output / p) for p in original_pdfs],
            "reference_pdf": str(generated.relative_to(output)) if generated_ok else "",
            "pdf_scale_note": "Reference PDF generated from source images; 1:1 physical scale is not verified.",
        })
        print(f"[{idx}/{len(pages)}] {title}: {len(saved_images)} image(s), {len(original_pdfs)} original PDF(s)")

    if not catalog:
        raise RuntimeError("No eligible pattern pages were imported; refusing to create an empty ZIP.")
    (output / "CATALOGO" / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
    fields = ["title", "saved_page", "tags", "categories", "images_downloaded", "original_pdfs", "reference_pdf", "pdf_scale_note"]
    with (output / "CATALOGO" / "catalog.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for item in catalog:
            row = item.copy()
            row["tags"] = ", ".join(row["tags"])
            row["categories"] = ", ".join(row["categories"])
            row["original_pdfs"] = ", ".join(row["original_pdfs"])
            writer.writerow({k: row.get(k, "") for k in fields})

    zip_path = args.zip.resolve()
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for file in sorted(output.rglob("*")):
            if file.is_file():
                z.write(file, file.relative_to(output))
    with zipfile.ZipFile(zip_path) as z:
        bad = z.testzip()
        if bad:
            raise RuntimeError(f"ZIP integrity check failed at {bad}")
    print(f"[DONE] {len(catalog)} page(s); ZIP verified: {zip_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
