# LUNERA STUDIO — iPad native development preview 0.1
Base: LUNERA MULTIPLAYER web v1.3.14, commit 606cebf86f51641b91bb466f8f16cc7830e39192. Original phone branch and deployment are untouched.

Open the LUNERAStudio.swiftpm folder in the free Swift Playgrounds app on iPadOS 18 or newer. The archive includes all baseline HTML, catalog, engines, icons, fonts and bundled BGM (~509 MB of audio/art, total assets ~544 MB before compression). The first build needs the Apple tools and may need an Internet connection. No paid SDK, API, cloud, or developer membership is configured. This is source, not an IPA, and has not been compiled against an Apple SDK or tested on device.

Native additions:
- Vision OCR via WebKit bridge. Coordinates normalized for the original overlay renderer. Japanese vertical/stylized OCR accuracy is unverified.
- Apple TranslationSession, explicit prepare language downloads, native per-sentence translation and existing checkpoints. Language pair availability and offline cold launch need device testing. The old Web model code is retained for browser fallback; native manga path does not require the 641 MB M2M100 model.
- Native AVPlayer and persistent Stream Vault for authorized HTTPS MP4/MP3 etc, HLS VOD via AVAssetDownloadURLSession, local media file imports. No DRM bypass. HLS background completion after process termination and offline playback need device validation.
- Read-only local asset handler including byte-range response; BGM files are bundled. Custom scheme WebKit storage/Cache API/worker support is not yet verified. Existing browser-only features (archive extraction, video captioning, storage migration, two-page reader, media session, file picker, SW cache) require native parity tests. No existing phone files are migrated or deleted.

Acceptance: build and launch, airplane-mode restart, browse imported images/archives, swipe/two page/webtoon, native OCR and Japanese-to-Korean new page, resume interrupted translation, local audio next/previous, native video, direct file save and replay offline, supported HLS VOD save and replay offline. No final-release claim until all pass. No automatic downloads or publishing.

## 0.2
Translation and OCR checkpoint records now use native app-support files with SHA-256 derived names and atomic writes, rather than depending on the custom WebKit origin's IndexedDB. Translation checks actual Apple installed-language availability before execution; language downloads are explicitly prepared. Native SDK compilation remains unverified.

## 0.3 — playback continuity
Bundled viewer v1.3.15 adds 30-second skips and loaded-item-only resume checkpoints every five seconds while playing. Native Stream Vault adds previous/next saved media, 5/15/30-second jumps, playback rate selection and per-file position checkpoints. Bundled JavaScript syntax checked; Apple SDK build, actual native resume, HLS and device playback remain unverified. Existing iPhone production deployment and main remain untouched.

## 0.4 — MULTIPLEX
Bundled viewer v1.4.0 adds the same independent local Hall of Destiny module as the phone branch: daily zodiac, random lucky numbers, and three-card tarot. All logic and styling are bundled in HTML. 225 isolated logic checks and JS syntax passed; actual iPadOS build, WebKit display and offline cold launch remain unverified. Not a direct migration of the public site's original fortune source; full saju is not yet implemented.
