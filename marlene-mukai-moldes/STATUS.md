# Current status — 2026-12-17

## Completed
- Fixed the malformed HTTP header dictionary in the downloader.
- Expanded discovery to five public archives: `modelagem-gratuita`, `molde-gratuito`, `tutorial-de-modelagem`, `modelagem-infantil`, and `category/modelagem`.
- Added offline unit tests for slug normalization, garment classification, and extraction of image/original-PDF links.
- Separated offline code validation from live website access checks.

## Verification
- Offline GitHub Actions workflow: **passed** on commit `1d1cdcfa34c360ac2c16418792e57f64d7dc00e5`.
- Live download smoke test: **blocked**. GitHub Actions received HTTP 403 from all five public archive URLs.
- No source images or original PDFs were downloaded by the runner.
- No archive ZIP has been generated. Do not label the project complete until actual source files are obtained and the ZIP is inspected.

## Next permitted route
Use source pages/files that the site owner makes publicly accessible to the user or that the user supplies. Do not attempt to evade the site's access controls. Once the original pages or media are available through an authorized route, run the downloader, verify each saved image/PDF, and package the categorized archive.
