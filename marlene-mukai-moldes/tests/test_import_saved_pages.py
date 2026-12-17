import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

from PIL import Image

SCRIPT = Path(__file__).parents[1] / "scripts" / "import_saved_pages.py"
spec = importlib.util.spec_from_file_location("import_saved_pages", SCRIPT)
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)


class OfflineImportTest(unittest.TestCase):  # offline importer regression coverage
    def test_local_asset_resolves_only_inside_input_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            page = root / "post" / "page.html"
            media = root / "post" / "assets" / "pattern.jpg"
            site_root_media = root / "assets" / "root-pattern.jpg"
            page.parent.mkdir()
            media.parent.mkdir()
            site_root_media.parent.mkdir(parents=True, exist_ok=True)
            media.write_bytes(b"image")
            site_root_media.write_bytes(b"image")
            self.assertEqual(importer.local_asset("assets/pattern.jpg", page, root), media)
            self.assertEqual(importer.local_asset("/assets/root-pattern.jpg", page, root), site_root_media)
            self.assertIsNone(importer.local_asset("../../outside.jpg", page, root))
            self.assertIsNone(importer.local_asset("https://example.com/pattern.jpg", page, root))

    def test_end_to_end_saved_page_creates_catalog_and_valid_zip(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            source = base / "saved"
            post = source / "vestido-infantil"
            assets = post / "assets"
            assets.mkdir(parents=True)
            Image.new("RGB", (120, 180), "white").save(assets / "pattern.png")
            (assets / "pattern.pdf").write_bytes(b"%PDF-1.4\n% offline fixture\n")
            (post / "page.html").write_text(
                '<html><title>Vestido infantil</title><body><article>'
                '<h1 class="entry-title">Vestido infantil</h1>'
                '<div class="entry-content"><img src="assets/pattern.png">'
                '<a href="assets/pattern.pdf">PDF original</a></div>'
                '</article></body></html>',
                encoding="utf-8",
            )
            output = base / "output"
            archive = base / "patterns.zip"
            subprocess.run(
                [sys.executable, str(SCRIPT), "--input", str(source),
                 "--output", str(output), "--zip", str(archive)],
                check=True, capture_output=True, text=True,
            )
            catalog = json.loads((output / "CATALOGO" / "catalog.json").read_text(encoding="utf-8"))
            self.assertEqual(len(catalog), 1)
            self.assertEqual(catalog[0]["images_downloaded"], 1)
            self.assertEqual(len(catalog[0]["original_pdfs"]), 1)
            self.assertTrue((output / catalog[0]["reference_pdf"]).is_file())
            with zipfile.ZipFile(archive) as z:
                self.assertIsNone(z.testzip())
                names = z.namelist()
                self.assertTrue(any(name.startswith("PDF-ORIGINAL/") and name.endswith(".pdf") for name in names))
                self.assertTrue(any(name.endswith("catalog.json") for name in names))


if __name__ == "__main__":
    unittest.main()
