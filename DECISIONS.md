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
  - All 24 files are included, about 800 MB, because browsers with and without WebGPU need different versions. The whole site is 910 MB and GitHub Pages allows 1 GB, so there is no room for another model.
  - GitHub Actions keeps a copy between builds, so most deployments do not need Hugging Face at all.
  - The security policy now allows connections to this site only, so a mistake in the code or a library cannot bring Hugging Face back.
- **Music.** A region must contain at least one moment that scores 0.85 or more on Medium sensitivity. Of five openly licensed music clips measured, this rejects two that the threshold alone lets through. The others still have passages that score as speech, so music can be transcribed as invented words. A low speech confidence is a useful sign of it.

## Choice of Whisper versions

The owner reported poor transcripts. Word error rates were measured on 50 LibriSpeech clips, half with added noise:

| Encoder, decoder | Clear | Noisy |
| --- | --- | --- |
| tiny q8, q8 (used at first) | 25.6% | 246% (loops) |
| tiny q4, q8 (used now) | 12.8% | 88% |
| base q8, q8 (used at first) | 10.9% | 50% |
| base q4, q8 (used now without WebGPU) | 8.9% | 48% |
| base q4, q4 (used now with WebGPU) | 8.7% | 44% |
| base, uncompressed | 9.4% | 41% |
| small q4, q8 (added) | 7.0% | 29% |

- **The first encoder was the wrong choice.** The q4 encoder is smaller and makes fewer mistakes. The gain is large for tiny. For base it is slight, and small enough to be chance: in a browser check of 11 noisy clips, base did no better than before.
- **Small was added** as the option for difficult recordings.
- **Base is now the default everywhere** except devices reporting 4 GB of memory or less, because tiny is unusable with much noise.
- WebGPU accuracy and speed have not been measured on a real graphics chip.

## Confidence

- **Called confidence, never accuracy**, on screen and in every export. The tools cannot know when they are wrong.
- **Whisper's scores are collected here**, because Transformers.js does not report them. A line's score is the average probability of its tokens before any rules are applied, including the ones that force timestamps.
- **The 75% cut-off was chosen by testing.** Each model transcribed 108 clips from a small public LibriSpeech sample: 36 as recorded, 36 with noise added and 36 with heavy noise.

  | At 75%, including the repeat check | Tiny | Base | Small |
  | --- | --- | --- | --- |
  | Lines at least 20% wrong that were flagged | 97% | 93% | 88% |
  | Fully correct lines that were flagged | 38% | 18% | 9% |
  | Wrong words in flagged lines | 86% | 57% | 54% |
  | Wrong words in unflagged lines | 10% | 9% | 8% |
  | Unflagged lines with any mistake | 44% | 54% | 45% |

- **What that test does not cover:** it is English read aloud, with artificial noise, and a small sample. The cut-off may suit other languages, accents and conversations less well.
- **Repeated text is flagged separately.** When Whisper loops, it is very confident: most loops scored 84% to 92% with nearly every word wrong. A line is flagged if under half its six-character pieces are different, or if three lines in a row are the same. In the test this found 9 lines and all were wrong. Their score is hidden and left out of the average.
- **Editing a line removes its score and flag**, because both described the original words.
- **The speech score is the average over a section, not the peak.** The peak is close to 100% for most music too.

## Media

- **Audio is kept as 16-bit samples**, which halves memory. Two hours takes about 230 MB.
- **Files over 200 MB skip `decodeAudioData`** and are read in pieces, because it needs the whole file in memory.
- **Limits:** 30 minutes or 500 MB on phones, 2 hours or 2 GB on computers, and half that on computers reporting 4 GB of memory or less. They are warnings and the user can continue.
- **Recordings are re-wrapped after stopping.** Browsers write them without a duration or index, so players cannot jump around in them.

## CCTV scans

Added after the original brief, at the owner's request. It finds when people are in view. Matching faces is still out of scope.

- **Footage is read in pieces with Mediabunny and WebCodecs**, never loaded whole. In a one-hour test, memory stayed level. If that route cannot open a file, the browser's own player is tried.
- **Whole pictures are preferred.** A video stores a full picture every second or so and only changes in between. Using a full one near the time wanted avoids decoding the rest.
- **Close-ups instead of the whole picture.** On real footage of people about 48 pixels tall, a close-up found 70 people at 40% or more, against 30 for the whole picture, in about the same time. The whole picture and its four quarters are still checked at the start and every 60 seconds.
- **Pictures are compared with the last one checked, not the last one seen**, so slow changes add up and are noticed.
- **On-screen clocks are learned and ignored**, because they would otherwise force a check every second.
- **A sighting is a stretch with anyone in view.** Gaps of up to 5 seconds are joined, and stretches over 5 minutes are split. Following individuals would imply more certainty than the tool has.
- **Matching a person from a photo was asked for and turned down**, including for police use. Reviewers get faster ways to look for themselves instead.
- **Objects are found by type, never from a picture.** The list is the 80 types the detectors were trained on.
- **Each type has its own sightings**, so a parked car cannot hide a person arriving. An object that has not moved for a minute is listed on its own for as long as it stays.
- **Two detectors.** EfficientDet-Lite2 looks for people, as it is fast. RF-DETR nano looks for objects. It takes about a second a look, but at the same rate of false alarms it recognised 39 of 45 clear photos of objects where EfficientDet recognised 23. Larger models did little better and there is no room to host them.
- **All close-ups are square.** Both detectors squash pictures into a square. With wide close-ups, 18 of 40 people 40 pixels tall were found, and with square ones 39.
- **Movement is judged against the camera's own noise.** A fixed limit missed most people in the dark. The limit now falls on a clean picture and rises on a noisy one.
- **A person scoring under 60% must be found in two pictures at normal sensitivity**, as bollards can score 45%.
- **Movement not yet looked at for objects waits its turn**, and an object is only dropped once its place has been looked at again. Without this, objects vanished when someone walked past.
- **Pieces of things cut off by the edge of a close-up are ignored** when looking for objects. The corner of a van was taken for a car.
- **An object must be found in two pictures at normal sensitivity.** One find is often a mistake. After the first, the next picture is checked closely at the same place.
- **A chosen area is applied while scanning**, not afterwards, so the picture kept is of someone in that area. It also skips movement elsewhere.
- **Decisions never delete a sighting.** Earlier versions had a Remove button. Now a false alarm is marked "False alarm" and stays in the record.
- **Exports hold what the filter shows and say so**, with the total. A time filter counts the sightings it hides because their file has no start time.
- **Fingerprints use `hash-wasm`**, because the browser's own SHA-256 needs the whole file in memory. A file added back to a saved scan must match its fingerprint.
- **Clips copy the compressed pictures unchanged**, from one picture stored whole to just before another. Cutting anywhere else damaged the last picture. In a test on H.264, all 140 pictures decoded exactly as in the original.
- **The log is not tamper-proof**, and reports say so. That would need a server or signing keys.
- **Damaged parts are skipped and reported**, as recorders often leave them after a power cut.
- **Pictures are saved only if the user presses Save.** JSON, CSV and Excel exports leave them out. The PDF includes them.

Tested with real pedestrian footage (OpenCV's `vtest.avi`, not included here) placed into empty scenes at known times:

| Test | People present | Found | False alarms |
| --- | --- | --- | --- |
| 1 hour, 720p, VP8, running clock | 6 times, 3 to 60 seconds | 6 | 0 |
| 10 minutes, 1080p, darkened, noisy, people about 45 pixels tall | 4 times, 4 to 30 seconds | 4 | 0 |

Then with 40 people cut from COCO validation photos, shown one at a time for 5 seconds on an empty scene:

| Height and light | Version 1.2.0 | Version 1.3.0 |
| --- | --- | --- |
| 40 pixels, daylight | 25 | 40 |
| 28 pixels, daylight | 18 | 38 |
| 40 pixels, dark and noisy | 12 | 24 |

Neither version listed anyone while the scene was empty, but a sighting can run up to 10 seconds past the moment someone leaves.

Objects were tested with 45 objects of 9 types from the same photos. These were not used while tuning. All 80 types were looked for at once.

| Longest side | Version 1.2.0 | Version 1.3.0 |
| --- | --- | --- |
| 160 pixels | 22 | 27 |
| 80 pixels | 16 | 19 |
| 40 pixels | 3 | 12 |
| Entries of another type, all sizes | 59 | 74 |

It did well on bananas, dogs, bicycles, bottles and umbrellas, and badly on knives, handbags and backpacks. In the one-hour recording, looking for 7 types, version 1.2.0 listed 9 sightings of which about 3 were real. Version 1.3.0 listed 4: a real backpack twice, and two small things carried in the hand that may be bags.

On a 4-core machine without a graphics chip, the hour took about 4 and a half minutes for people and 7 minutes for people and 7 types of object. Clips made to be busy throughout took about twice as long as before with all 80 types. Short H.264 clips in MP4, MKV and TS gave matching results in Electron, because the test browser has no H.264. H.265 could not be tested.

This is a small test in one location. Other cameras, night vision, animals, vehicles and weather have not been tested.

## Interface and exports

- **PDF, Excel and CSV** were added during the build at the owner's request.
- **PDF text in other scripts is drawn as pictures** using the device's own fonts. This covers every language without shipping large font files, but that text cannot be selected or searched. Latin text can.
- **Updates are handled by hand-written code.** The plugin's helper reloads every open tab, which could interrupt an analysis in another one.

## Testing

- **CI replaces only the Whisper worker**, by answering the request for its script. The files tested are the files deployed.
- **`npm run test:model`** runs real Whisper tiny, base and small, including offline. It also runs in CI, now that the build holds the models.
