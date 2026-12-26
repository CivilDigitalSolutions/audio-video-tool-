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
- **This was measured, not assumed.** During the security review, a worker loaded from its own URL could contact another site; the same worker started from `blob:` could not. `tests/e2e/security.spec.ts` guards it.
- **Cache names carry the app's name.** All GitHub Pages sites on one account share an origin, so generic names could let one app delete another's files.
- **The app refuses to run in a frame.** The `frame-ancestors` rule only works as a header, which Pages cannot send.
- **Install scripts are switched off** in `.npmrc`. Nothing in this project needs them, and they are a common way for a compromised package to run code. This also stops npm running `prebuild` style steps, so the scripts in `package.json` call each step directly.
- **Three moderate `npm audit` warnings are accepted for now.** They are in the `glob` package that Workbox uses while building, which only reads this project's own files and is not in the published app. Forcing a newer `minimatch` underneath it was tried and reverted: the service worker silently stopped storing the app's scripts and offline use broke. `scripts/check-dist.mjs` now fails the build if that happens.
- **CSV cells that look like formulas get a leading apostrophe.** Excel cells are always typed as text. File names and on-screen text come from outside, so they are not trusted.
- **Detector models are committed** in `vendor/models` (5 MB in total) so builds do not depend on a download. Whisper weights are too large to commit, so the build downloads them.

## Engines

- **Engine folders carry package versions**, so an update never mixes new code with an old cached WASM file.
- **The VAD package and Transformers.js use different ONNX Runtime versions**, so each has its own folder.
- **`numThreads` is 1 everywhere**, because Pages cannot send the headers that multithreaded WASM needs.
- **MediaPipe gets one worker per detector.** Its ES module loader can only start once in each worker.
- **EfficientDet-Lite2 (int8) instead of Lite0.** On the test video, Lite0 int8 scored a clearly visible person at 0.30 and Lite2 scored 0.89, for 3 MB more.
- **Tesseract runs in its own worker**, started and cancelled through `src/engines/ocr.ts`. It cannot be nested inside this app's workers without loading its code twice.
- **Engine files are stored by the page before an engine starts**, not only by the service worker, which may not be in control yet on a first visit.

## Speech and transcription

- **Speech goes to Whisper in groups.** The brief was one detected region at a time. Tested on a known clip, that cut sentences at every breath and "ask not" became "and not". Regions less than 2 seconds apart now go together, up to 28 seconds, and long silences are still left out. Accuracy improved and it runs fewer passes.
- **Language detection is written here**, because Transformers.js falls back to English instead. It reads the model's first prediction for the longest of the first five chunks. One language is used for the whole file.
- **The Whisper files are hosted on this site**, at the owner's request, so users' browsers contact nobody else. This replaces the original brief, which had them downloaded from Hugging Face.
  - The build downloads fixed versions and stops if any file does not match the SHA-256 in `scripts/models.mjs`. The hashes were checked against the ones Hugging Face publishes.
  - All 18 files are included, about 450 MB, because phones, computers and browsers with WebGPU need different versions. GitHub Pages allows 1 GB for a site.
  - GitHub Actions keeps a copy between builds, so most deployments do not need Hugging Face at all.
  - The security policy now allows connections to this site only, so a mistake in the code or a library cannot bring Hugging Face back.
- **Music.** A region must contain at least one moment that scores 0.85 or more on Medium sensitivity. Of five openly licensed music clips measured, this rejects two that the threshold alone lets through. The others still have passages that score as speech, so music can be transcribed as invented words. A low speech confidence is a useful sign of it.

## Confidence

- **Called confidence, never accuracy**, on screen and in every export. The tools cannot know when they are wrong.
- **Whisper's scores are collected here**, because Transformers.js does not report them. A line's score is the average probability of its tokens before any rules are applied, including the ones that force timestamps.
- **The 70% cut-off was chosen by testing.** Both models transcribed 108 clips from a small public LibriSpeech sample: 36 as recorded, 36 with noise added and 36 with heavy noise.

  | At 70%, including the repeat check | Whisper tiny | Whisper base |
  | --- | --- | --- |
  | Lines at least 20% wrong that were flagged | 98% | 88% |
  | Fully correct lines that were flagged | 0% | 9% |
  | Wrong words in flagged lines | 86% | 68% |
  | Wrong words in unflagged lines | 7% | 12% |
  | Unflagged lines with any mistake | 39% | 57% |

- **What that test does not cover:** it is English read aloud, with artificial noise, and a small sample. The cut-off may suit other languages, accents and conversations less well.
- **Repeated text is flagged separately.** When Whisper loops, it is very confident: the four longest loops scored 88% to 93% with nearly every word wrong. A line is flagged if under half its six-character pieces are different, or if three lines in a row are the same. In the test this found 11 lines and all were wrong. Their score is hidden and left out of the average.
- **Editing a line removes its score and flag**, because both described the original words.
- **The speech score is the average over a section, not the peak.** The peak is close to 100% for most music too.

## Media

- **Audio is kept as 16-bit samples**, which halves memory. Two hours takes about 230 MB.
- **Files over 200 MB skip `decodeAudioData`** and are read in pieces, because it needs the whole file in memory.
- **Limits:** 30 minutes or 500 MB on phones, 2 hours or 2 GB on computers, and half that on computers reporting 4 GB of memory or less. They are warnings and the user can continue.
- **Recordings are re-wrapped after stopping.** Browsers write them without a duration or index, so players cannot jump around in them.

## Interface and exports

- **PDF, Excel and CSV** were added during the build at the owner's request.
- **PDF text in other scripts is drawn as pictures** using the device's own fonts. This covers every language without shipping large font files, but that text cannot be selected or searched. Latin text can.
- **Updates are handled by hand-written code.** The plugin's helper reloads every open tab, which could interrupt an analysis in another one.

## Testing

- **CI replaces only the Whisper worker**, by answering the request for its script. The files tested are the files deployed.
- **`npm run test:model`** runs real Whisper tiny and base, including offline. It also runs in CI, now that the build holds the models.
