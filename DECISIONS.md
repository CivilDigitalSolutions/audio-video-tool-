# Decisions

Choices made while building Civil Transcribe, with the reason for each.

## Project

- **Base path.** The repository is called `audio-video-tool-`, with a final hyphen, so the base path is `/audio-video-tool-/`. Renaming the repository changes the live URL and breaks installed copies.
- **TypeScript 6.0, not 7.** `typescript-eslint` does not support TypeScript 7 yet.
- **Playwright is pinned to 1.63.0** so that cloud development machines and CI use the same browser build.
- **GitHub Actions are pinned to commit hashes**, with the version in a comment, so a moved tag cannot change what runs.

## Privacy and security

- **MediaPipe is pinned to 0.10.35.** Versions 1.0.0 and later send usage metrics to Google (`odml.pa.googleapis.com`), with no documented way to turn this off. That breaks the "no tracking" rule. A unit test holds the pin, and `scripts/check-dist.mjs` fails the build if the logging address appears in the output.
- **Workers start from a small `blob:` script.** A page's `<meta>` security policy does not apply to workers loaded from a URL, and GitHub Pages cannot send the policy as a header. Workers started from a `blob:` URL do inherit it, so the network limits also cover the code that handles media.
- **Detector models are committed** in `vendor/models` (5 MB in total) so builds do not depend on a download. Whisper weights are not committed.

## Engines

- **Engine folders carry package versions**, so an update never mixes new code with an old cached WASM file.
- **The VAD package and Transformers.js use different ONNX Runtime versions**, so each has its own folder.
