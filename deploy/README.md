# LUNERA MULTIPLAYER 무료 정적 배포
Cloudflare Pages Free (no Workers, Functions, paid R2, or paid add-ons).
Repository: skaudtjd1987-bot/manhwa-viewer
Production branch: lunera-multiplayer-dev
Framework preset: None
Build command: python3 deploy/cloudflare_build.py
Build output directory: dist
Root directory: repository root
The build splits the original 32,232,419-byte FFmpeg WASM into 16 MiB chunks; the browser reconstructs it, checks SHA-256, and caches it. All source media files and original main branch remain unchanged.
Disable preview branches if unnecessary. Do not choose a paid plan or add a billing method.
A separate pages.dev origin isolates local file storage and service worker caches from the existing viewer. Actual Cloudflare account connection, deployment and browser verification are not performed by this commit.
