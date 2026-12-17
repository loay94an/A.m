# Current status — 2026-12-17

## Completed
- Fixed the downloader's malformed HTTP header dictionary and expanded archive discovery.
- Added offline unit tests for core parsing/classification helpers.
- Added `scripts/import_saved_pages.py`: offline import of user-saved HTML pages and local media, classification, original-PDF/image verification, reference PDF generation, SHA-256 inventory, JSON/CSV catalogs, ZIP creation, and ZIP integrity check.
- Updated the usage guide with the offline import workflow.

## Verification and limitations
- Earlier offline GitHub Actions tests passed on commit `1d1cdcfa34c360ac2c16418792e57f64d7dc00e5`.
- The live downloader was blocked with HTTP 403 on all five archive URLs from GitHub Actions.
- No original site images/PDFs have been retrieved by the runner; no real pattern ZIP is available yet.
- The new offline importer has been added but still requires execution against a real folder of browser-saved pages/media before its output can be called complete.
- Reference PDFs are image-preserving print references; physical 1:1 scale is not verified.

## Next step
Provide or place saved public HTML pages and their accompanying media in one folder, then run the offline importer. Do not bypass logins, paywalls, anti-bot controls, or other access restrictions.
