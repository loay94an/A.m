import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "scripts" / "archive_free_patterns.py"
spec = importlib.util.spec_from_file_location("archive_free_patterns", SCRIPT)
archive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive)


class ArchiveHelpersTest(unittest.TestCase):
    def test_slugify_removes_accents_and_punctuation(self):
        self.assertEqual(archive.slugify("Vestido com 3 babados!"), "vestido-com-3-babados")

    def test_classify_finds_garment_type(self):
        self.assertIn("02-Vestidos", archive.classify("Vestido godê infantil", []))
        self.assertIn("03-Calcas-Shorts", archive.classify("Calça com elástico", []))
        self.assertIn("04-Saias", archive.classify("Saia godê", []))

    def test_collect_assets_extracts_images_and_original_pdfs(self):
        from bs4 import BeautifulSoup
        html = """
        <div class="entry-content">
          <img src="/uploads/pattern.jpg" />
          <a href="/uploads/original.pdf">PDF original</a>
          <a href="https://example.org/not-a-site-pdf.pdf">external PDF</a>
        </div>
        """
        soup = BeautifulSoup(html, "html.parser")
        images, pdfs = archive.collect_assets(soup, archive.BASE + "post/")
        self.assertEqual(images, [archive.BASE + "uploads/pattern.jpg"])
        self.assertEqual(pdfs, [archive.BASE + "uploads/original.pdf"])


if __name__ == "__main__":
    unittest.main()
