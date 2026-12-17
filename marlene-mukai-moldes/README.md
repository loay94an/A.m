# Marlene Mukai — Free Pattern Archive

An isolated project directory for indexing and archiving **publicly accessible free** pattern posts from Marlene Mukai's children's-pattern website.

## Scope and safeguards

- Starts from the site's public `modelagem-gratuita` tag archive and follows pagination.
- Downloads only images linked from posts discovered through that free-pattern archive.
- Skips posts/pages that clearly indicate paid, subscriber-only, members-only, or purchase access.
- Preserves downloaded image files and records each source page and original image URL.
- Creates reference PDFs from images where possible. These PDFs preserve the source image without claiming verified 1:1 print scale.
- Does not bypass logins, paywalls, anti-bot controls, or access restrictions. Respect the site's terms and copyright; this is for personal archival/reference use, not redistribution.

## Categories

The downloader classifies each post into one or more folders: blouses, dresses, pants/shorts, skirts, jumpsuits, jackets, baby, sleepwear/lingerie, accessories, or other.

## Run locally

```bash
python -m pip install -r requirements.txt
python scripts/archive_free_patterns.py --output output
```

Optional limits for a test run:

```bash
python scripts/archive_free_patterns.py --output output --max-posts 5
```

Output layout:

```
output/
  01-Blusas/
  02-Vestidos/
  03-Calcas-Shorts/
  04-Saias/
  05-Macacoes/
  06-Casacos/
  07-Bebes/
  08-Pijamas-Lingerie/
  09-Acessorios/
  10-Outros/
  PDF/
  CATALOGO/
```

## GitHub Actions

The workflow can be run manually or weekly. It uploads the generated archive as a workflow artifact. It does not commit downloaded copyrighted source images back into this repository.
