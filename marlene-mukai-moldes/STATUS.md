# Current status — 2026-12-17

## Completed in this update
- Expanded the browser capture utility to collect up to 1,200 published WordPress posts through the public REST API.
- Added public sitemap discovery fallback (`wp-sitemap.xml`, `sitemap_index.xml`, and post sitemaps), followed by public index-page fallback.
- Added capture of original image variants from `src`, `srcset`, lazy-load attributes, WordPress featured-media metadata, linked full-resolution images, CSS background images, and PDFs linked or embedded via `iframe`, `embed`, or `object`.
- Documented a complete-model rule based on the user's sample PDF: preserve presentation image, all pattern pages/size grades, instructions, original full PDF, title, and source URL; a cover image alone is not a complete model.
- Rewrites captured image/PDF references to local paths inside the ZIP so the offline importer can associate each saved page with its downloaded files.
- Tightened subscriber-only filtering to avoid excluding free articles merely because they mention subscriptions.
- Added Node.js syntax validation for the browser capture script to GitHub Actions.

## Verification
- Latest full workflow: **run #31 passed** — [GitHub Actions run](https://github.com/loay94an/A.m/actions/runs/50055233827).
- Passed: browser JavaScript syntax check, Python compilation, local asset path-safety test, end-to-end sample ZIP test, and all offline unit tests.
- The source website's public archive pages are discoverable, but GitHub Actions' direct HTTP requests previously received 403 responses.
- The browser capture utility has not yet been run in the user's browser. Therefore, no real site images/PDFs have been downloaded into a final archive yet.

## Remaining
1. Run the updated browser bookmarklet on public model pages and verify the newly added linked-image/embedded-PDF capture against real articles.
2. Upload `marlene-mukai-captura-browser.zip` to this conversation.
3. Run the offline importer, inspect all files/categories, verify the ZIP, and then report actual pattern counts.
4. Generate reference PDFs only where no original PDF exists; do not claim 1:1 scale without measurement verification.

## Important
- Code changes are committed, but real-site media collection remains unverified until the browser capture ZIP is produced and inspected.

<!-- Previous pending steps superseded by the list above.
1. Run the browser bookmarklet on a public page from the source website.
2. Upload `marlene-mukai-captura-browser.zip` to this conversation.
3. Run the offline importer, inspect all files/categories, verify the ZIP, and then report actual pattern counts.
4. Generate reference PDFs only where no original PDF exists; do not claim 1:1 scale without measurement verification.
-->

Do not bypass login, subscription, CAPTCHA, anti-bot controls, or HTTP 403 restrictions.
