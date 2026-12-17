#!/usr/bin/env python3
"""Build clean one-model PDFs: model photo as page 1, all pattern-size images after it."""
from __future__ import annotations
import json, re, shutil
from pathlib import Path
from urllib.parse import urlparse
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

ROOT = Path("marlene-mukai-moldes/output")
REPORT = ROOT / "CATALOGO/screenshot-report.json"
PDF_DIR = ROOT / "PDF-MODELOS"
PATTERN_WORDS = ("molde", "moldes", "patron", "pattern", "grade", "tamanho", "medida",
                 "frente", "costas", "manga", "bolso", "recorte", "parte", "peca", "peça")
MODEL_WORDS = ("modelo", "model", "look", "roupa", "vestido", "blusa", "camisa", "foto")

def score(item):
    text = " ".join((item.get("alt", ""), item.get("source_url", ""))).lower()
    p = sum(3 for w in PATTERN_WORDS if w in text)
    m = sum(3 for w in MODEL_WORDS if w in text)
    # First editorial image is commonly the garment/model photo; preserve order as tie-breaker.
    return m - p

def fit_page(pdf, path):
    with Image.open(path) as im:
        im = im.convert("RGB")
        w, h = im.size
        # Use image-proportional page dimensions, with a comfortable maximum A3 sheet.
        max_w, max_h = 1190.55, 841.89
        scale = min(max_w / w, max_h / h, 1.0)
        pw, ph = w * scale, h * scale
        pdf.setPageSize((pw, ph))
        pdf.drawImage(ImageReader(im), 0, 0, width=pw, height=ph, preserveAspectRatio=True, anchor="c")
        pdf.showPage()

def main():
    if not REPORT.exists():
        raise SystemExit("screenshot-report.json is missing")
    records = json.loads(REPORT.read_text(encoding="utf-8"))
    PDF_DIR.mkdir(parents=True, exist_ok=True)
    made = 0
    report = []
    for i, rec in enumerate(records, 1):
        shots = []
        for entry in rec.get("image_screenshots", []):
            p = ROOT / entry.get("file", "")
            if not p.is_file():
                continue
            try:
                with Image.open(p) as im:
                    if im.width < 500 or im.height < 300:
                        continue
                    im.verify()
                shots.append({**entry, "_path": p})
            except Exception:
                continue
        if not shots:
            report.append({"title": rec.get("title", ""), "status": "skipped-no-pattern-images", "pages": 0})
            continue
        # Put the best likely garment/model photo first; remaining pattern sheets retain page order.
        cover = max(range(len(shots)), key=lambda n: (score(shots[n]), -n))
        ordered = [shots[cover]] + [x for n, x in enumerate(shots) if n != cover]
        slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", (urlparse(rec.get("url", "")).path.strip("/").split("/")[-1] or f"model-{i}")).strip("-")[:80]
        target = PDF_DIR / f"{slug or 'model'}.pdf"
        pdf = canvas.Canvas(str(target), pageCompression=1)
        pages = 0
        for entry in ordered:
            try:
                fit_page(pdf, entry["_path"])
                pages += 1
            except Exception:
                pass
        if pages:
            pdf.save()
            made += 1
            report.append({"title": rec.get("title", ""), "pdf": str(target.relative_to(ROOT)),
                           "pages": pages, "cover_image": ordered[0].get("file", "")})
        else:
            pdf.save()
            target.unlink(missing_ok=True)
            report.append({"title": rec.get("title", ""), "status": "skipped-invalid-images", "pages": 0})
    if made:
        # Remove the old metadata-only/reference PDFs so users see only the new model PDFs.
        shutil.rmtree(ROOT / "PDF", ignore_errors=True)
    (ROOT / "CATALOGO/pdf-models-report.json").write_text(
        json.dumps({"pdf_count": made, "models": report}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[PDF MODELS DONE] pdfs={made}; pages={sum(x.get('pages',0) for x in report)}", flush=True)
    if made == 0:
        raise SystemExit("No model PDFs could be assembled from captured pattern images")

if __name__ == "__main__":
    main()
