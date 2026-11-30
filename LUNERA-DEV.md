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

## v1.0-dev.3 AI translation/captions
Fixed non-cloneable HTML canvas transfer by sending PNG Blob + explicit dimensions. Native decoder fallback and 4096px longest-side bound; worker cleanup and serialized requests; language-aware reuse, current-page/album guards, honest failed/empty page counters; failed ASR segments no longer marked complete; translation errors surfaced. Added AI model manager home shortcut and OCR warmup verification. JS syntax (worker module imports stripped for parse) and mock serial-worker recovery test passed. External CDN dependencies are not fully bundled; cold offline model inference, real OCR/ASR and iOS remain unverified. No live deployment.

## v1.0-dev.4 Live interpretation mode
6-second current-playhead-first scheduler with ±1s recognition context, cue midpoint ownership, persisted translated-window coverage and no heuristic completion for new auto records; stop and retry when translation is unavailable, reset PCM on video changes. Optional Korean localService voice readout of current Korean cue, disabled by default; no remote voice, no dubbing or source audio removal. JS syntax and six scheduler unit tests passed. Actual speech recognition latency, local voice availability, video decoding, Safari/iOS, offline cold inference and deployment unverified. Whole-file audio decoding remains a memory/startup constraint.

## v1.0-dev.5 Acoustic language lock
Verified pinned Transformers.js 3.7.2 models.js _retrieve_init_tokens defaults to English if no language specified. Added acoustic first-token language probe using Whisper model.generate decoder_input_ids and begin_suppress_tokens; auto live mode passes detected language to ASR and MT, periodic re-probe and two consecutive observations before switch, near-digital-silence skip, supported KO/EN/JA/ZH/ES only. Manual auto ASR also probes initial audio. Syntax and nine isolated mock/policy tests passed; actual model generation, accuracy, code-switching and iOS inference unverified. No new model/API charge, no deployment.

## v1.0-dev.6 Video language preflight
Automatic mode samples 3 distributed 8-second excerpts for videos longer than 16 seconds (one excerpt for short clips), skips near-digital silence, chooses a 2-vote majority or reports uncertainty, stores the language profile per video. Initial playback pauses while a new profile is analyzed, then attempts to resume if previously requested. Existing translated records remain usable. Manual language setting bypasses preflight. Periodic language recheck reduced to roughly 90 seconds or a large seek; two observations required for a switch. JS syntax and nine isolated sample/majority tests passed. Actual acoustic inference, playback gating, iOS, offline behavior and deployment unverified. No new charges.

## v1.1.0 NOCTURNE
Signature navy/silver/gold identity and moon emblem; responsive root dashboard even with empty library, direct comic/video import, music and model manager shortcuts, connection status, revised UI theme. Existing viewer engines retained. JS syntax checked; actual browser layout and playback unverified.

## v1.1.1 Transport controls
Explicit labelled previous/next controls in full and mini music players; compact reader controls replace single playback orb while reader HUD is hidden (respects existing orb preference). Previous always selects prior queue entry; offline skipping bypasses unavailable tracks. JS syntax and 8 queue target tests passed. Safari rendering and real playback remain unverified.

## v1.2.0 — Nocturne Listening Room
Art-first adaptive music layout, atmospheric cover background, warm metallic playback centerpiece, softer navigation and track list. Standard media transport previous/next file moved out of edit-only controls and separated from time skip; queue boundaries and switching protected. Syntax, DOM-source ordering and mocked navigation verified. Actual Safari visual rendering and playback unverified.

## v1.2.1 Home screen installation
Added visible home dashboard install button, native deferred install prompt where supported, Safari share-menu instructions and copyable URL, hide button when standalone. Existing relative PWA manifest verified. JavaScript syntax passed; iOS home screen installation and actual browser behavior not yet verified.

## v1.3.0 Quick library & interpreter preparation
Root dashboard now exposes saved music, playlists, Select, catalog, and per-language model file checks and explicit download preparation. Cached built-in tracks preferred over duplicate catalog streams; offline playlist filters unavailable entries. File checks are not inference verification. Syntax and eight isolated queue tests passed; actual iOS playback, model downloads and rendering remain unverified.

## v1.3.15 — transport and resume
Added 30-second skip to existing 5/10/15-second selector and preference validation. Checkpoints use the actually loaded video instead of the queue index, skip writes during source switches, and save every five seconds while playing. App-shell service-worker cache version bumped; audio/model caches unchanged. Inline script and service-worker syntax plus four isolated resume checks passed. Real Safari/device and live deployment not verified; original main untouched.

## v1.4.0 MULTIPLEX — 운명의 관
Local-only Hall of Destiny: 12 zodiac daily readings (Seoul calendar, deterministic per date and sign), unbiased 6-of-45 random lucky numbers, and 3 unique cards from 22 major arcana with orientations. No fetch, API, third-party assets or payment required by the module. Entertainment only; not prediction. Independent implementation, not the official site's original engine. 225 isolated logic checks and inline JS syntax passed. Device rendering, offline cold launch and deployment remain unverified. Existing music and AI caches untouched.

## v1.4.1 — saved-model manga translation
Fixed Transformers offline-mode flag conflict (local and remote previously both disabled), explicit cache adapter reads complete responses from both known model caches, and fallback to already-downloaded per-language translation packs when direct M2M100 unavailable or throws. Manga translation requests explicitly set offline=true for fallback. 13 mock checks and JS syntax passed; actual Japanese→Korean model inference, CDN runtime cold offline restart, and iOS device behavior remain unverified. No Apple system translation integration in Safari.
