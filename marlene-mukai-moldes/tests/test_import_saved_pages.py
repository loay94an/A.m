import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "scripts" / "import_saved_pages.py"
spec = importlib.util.spec_from_file_location("import_saved_pages", SCRIPT)
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)


class OfflineImportTest(unittest.TestCase):
    def test_local_asset_resolves_only_inside_input_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            page = root / "post" / "page.html"
            media = root / "post" / "assets" / "pattern.jpg"
            page.parent.mkdir()
            media.parent.mkdir()
            media.write_bytes(b"image")
            self.assertEqual(importer.local_asset("assets/pattern.jpg", page, root), media)
            self.assertIsNone(importer.local_asset("../../outside.jpg", page, root))
            self.assertIsNone(importer.local_asset("https://example.com/pattern.jpg", page, root))


if __name__ == "__main__":
    unittest.main()
