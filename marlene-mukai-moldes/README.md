# Marlene Mukai — Free Pattern Archive

This isolated folder supports two routes:

1. **Direct public download** using `scripts/archive_free_patterns.py`. It may be blocked by the source host; it never bypasses access controls.
2. **Offline import** using `scripts/import_saved_pages.py` for pages and media that you have saved through your browser or otherwise obtained with permission.

## Offline import (works without website access)

Save each relevant public pattern post as an HTML file and choose the browser option to save/download its associated images and files. Keep the saved HTML pages and their media together in one folder (subfolders are fine). Then run:

```bash
python -m pip install -r requirements.txt
python scripts/import_saved_pages.py --input /path/to/saved-pages --output output --zip marlene-mukai-free-patterns.zip
```

The importer works entirely offline. It:
- reads saved HTML pages and finds local image and PDF references;
- skips pages containing explicit subscriber-only notices;
- verifies image files and original PDF signatures;
- sorts patterns into garment categories;
- preserves source images and original PDFs, generates clearly-labelled reference PDFs, and writes JSON/CSV catalogs;
- creates and integrity-checks a ZIP.

If your browser saves assets in a separate folder, put that folder under the same input directory. The importer deliberately does not fetch remote URLs referenced by the HTML.

## Categories

- `01-Blusas`, `02-Vestidos`, `03-Calcas-Shorts`, `04-Saias`, `05-Macacoes`
- `06-Casacos`, `07-Bebes`, `08-Pijamas-Lingerie`, `09-Acessorios`, `10-Outros`
- `PDF` (reference PDFs), `PDF-ORIGINAL` (original PDFs), `CATALOGO`

Generated reference PDFs preserve the source image but **do not guarantee physical 1:1 print scale**. Do not distribute archived copyrighted material; respect the site's terms and rights holders.
