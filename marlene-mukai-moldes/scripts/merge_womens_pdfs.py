#!/usr/bin/env python3
"""Merge all captured women's pattern PDFs into one ordered, lossless PDF."""
import re
from pathlib import Path
from pypdf import PdfReader, PdfWriter

ROOT = Path("women-pattern-archive")
PDF_DIR = ROOT / "PDF"
OUTPUT = Path("Marlene_Mukai_Modelos_Femininos.pdf")

GROUPS = [
    ("01 - Vestidos", re.compile(r"vestido", re.I)),
    ("02 - Blusas, camisas e tops", re.compile(r"blusa|camisa|camiseta|regata|top|cropped|body", re.I)),
    ("03 - Calças, shorts e bermudas", re.compile(r"cal[cç]a|short|bermuda|legging", re.I)),
    ("04 - Saias", re.compile(r"saia", re.I)),
    ("05 - Macacões e macaquinhos", re.compile(r"macac[aã]o|macaquinho", re.I)),
    ("06 - Casacos, jaquetas e blazers", re.compile(r"casaco|jaqueta|blazer|cardigan|colete", re.I)),
    ("07 - Pijamas, lingerie e roupa íntima", re.compile(r"pijama|lingerie|calcinha|suti[aã]", re.I)),
    ("08 - Kimonos, robes e conjuntos", re.compile(r"kimono|robe|conjunto", re.I)),
]
def category(name):
    for label, pattern in GROUPS:
        if pattern.search(name):
            return label
    return "09 - Outros modelos femininos"

def main():
    if not PDF_DIR.exists():
        raise SystemExit("PDF folder missing")
    files = [p for p in PDF_DIR.glob("*.pdf") if p.stat().st_size > 1000]
    if not files:
        raise SystemExit("No model PDFs available")
    files.sort(key=lambda p: (category(p.stem), p.stem.casefold()))
    writer = PdfWriter()
    writer.add_metadata({
        "/Title": "Marlene Mukai - Modelos Femininos",
        "/Subject": "Coleção de moldes femininos gratuitos, organizada por categoria",
        "/Creator": "Marlene Mukai public pattern archive",
    })
    last_group = None
    for path in files:
        group = category(path.stem)
        if group != last_group:
            writer.add_outline_item(group, len(writer.pages))
            last_group = group
        reader = PdfReader(str(path), strict=False)
        if reader.is_encrypted:
            continue
        writer.add_outline_item(path.stem.replace("-", " ").title(), len(writer.pages), is_open=False)
        for page in reader.pages:
            # Preserve embedded image streams; only losslessly compress page content streams.
            try:
                page.compress_content_streams()
            except Exception:
                pass
            writer.add_page(page)
    if not writer.pages:
        raise SystemExit("No readable PDF pages")
    with OUTPUT.open("wb") as f:
        writer.write(f)
    check = PdfReader(str(OUTPUT), strict=False)
    if len(check.pages) != len(writer.pages):
        raise SystemExit("Merged PDF verification failed")
    print(f"[MERGED] models={len(files)} pages={len(check.pages)} bytes={OUTPUT.stat().st_size}", flush=True)

if __name__ == "__main__":
    main()
