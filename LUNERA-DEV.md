# LUNERA MULTIPLAYER — 독립 개발판 v1.0-dev.1

Base commit: 8d1b6aa46a08340b8fe1e040145cbd07e5e3b6c7
Source: user-owned manhwa-viewer. Original media, catalog, archive/video engines and caption/OCR workers are retained by Git tree inheritance. No changes to main or production Pages.

## Changes
- Independent LMP app label, OPFS/IDB/localStorage keys and PWA/BGM cache names.
- Image MIME extension normalization, path preservation, native decoder first, bounded data URL fallback, original FFmpeg WASM fallback.
- Temporary viewing if storage backend is unavailable.
- Service worker cleanup, fetch and broadcasts scoped to own app.

## Verification
- JavaScript parse checks (HTML inline script and service worker) passed.
- MIME normalization unit cases: missing HEIC extension, existing PNG, folder path, unknown MIME passed (mock File).
- Real Safari/iPad/iPhone import, offline restart, media playback, and ML inference NOT verified.
- Translation models and JS runtime dependencies require initial download; full cold offline ML execution NOT verified.

## Deployment safety
Do NOT merge into main or change existing GitHub Pages. Deploy this branch to a separate origin only after explicit approval. Original service worker can delete other origin-wide caches; the generic Transformers model cache is also shared across paths on the same origin. A different path alone is not sufficient isolation. No deployment has been performed.

## v1.0-dev.2 LUNERA Edition
414 catalog listings, 251 bundled audio tracks (97 KO, 77 JA, 77 EN), 163 stream-only. Catalog snapshot 2026-11-27. All bundled audio sizes and cover paths match the Git tree. Home edition panel, curated seven-track selection, save missing tracks and play saved-only queue. Full-response cache validation excludes partial/error/HTML/size mismatch. JS parse and 9 isolated unit checks passed; browser, live deployment, iOS, offline playback and ML remain unverified.
