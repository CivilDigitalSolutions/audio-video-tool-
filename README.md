# Civil Transcribe

Finds the speech in audio and video, transcribes it with timestamps, and can check video for faces, common objects and on-screen text. Everything runs in the browser. Recordings, transcripts and results never leave the device.

**Live site:** https://civildigitalsolutions.github.io/audio-video-tool-/ (the final hyphen is part of the address)

## What it does

- Opens audio or video, or records from the microphone.
- Shows where speech is on a waveform, with the total and percentage.
- Transcribes with Whisper. Click a line to play from there, or edit it.
- Scans hours of CCTV and lists when people appear, with a picture and time for each. It does not identify anyone.
  - Can also look for any of 80 types of object, such as cars, bags, dogs and bananas. Something that stays put is listed once, for as long as it is there.
  - Can watch one area, such as a door, and filter by the recorder's clock.
  - Sightings can be reviewed on a contact sheet, with decisions and notes.
  - Saves clips copied from the original without re-compressing.
  - Reports include a SHA-256 fingerprint of each file and a log of the review.
- For video, optionally marks faces and objects, and reads English on-screen text.
- Shows how confident each tool was, and flags the transcript lines to check first.
- Exports PDF, Excel, CSV, TXT, SRT, VTT and JSON.
- Installs as an app, and works offline once the model you need has been downloaded.

It does not identify people, label who is speaking or detect AI-generated media.

## Set up

You need Node 22.12 or later.

```sh
npm ci
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run build` | Copies the engine files, downloads the Whisper files (about 800 MB, first time only) and checks them, builds to `dist`, then checks it for trackers and secrets |
| `npm run preview` | Serves the build at `http://localhost:4173/audio-video-tool-/` |
| `npm run lint`, `npm run typecheck`, `npm test` | Static checks and unit tests |
| `npm run test:e2e` | Browser tests against the build. Run `npx playwright install chromium` and `npm run build` first |
| `npm run test:model` | Runs real Whisper tiny, base and small, from the build |

To run the browser tests against the live site, set `LIVE_URL` to its address.

## How it is built

```
src/
  app/          screens, state and the controller that runs each analysis
  components/   timeline, transcript, player, panels
  engines/      starts, cancels and talks to each engine
  workers/      speech detection, Whisper, face and object detection
  lib/          decoding, resampling, regions, exports, storage, device checks
scripts/        engine files, licences and build checks
vendor/models/  face and object detection models
```

1. The browser decodes the file to 16 kHz mono. If it cannot, Mediabunny reads it with WebCodecs.
2. Silero VAD finds speech.
3. Nearby speech is grouped into chunks under 30 seconds. Whisper transcribes each chunk, and the chunk's start time is added to its timestamps.
4. For video, frames are sampled at a chosen interval. MediaPipe looks for faces and RF-DETR for objects. Tesseract reads text, skipping frames that have barely changed.
5. For CCTV, `src/engines/footage.ts` reads the file a little at a time. Pictures that have not changed are skipped. Where something moved, MediaPipe looks for people in a close-up of that area. If objects were chosen, RF-DETR, which is slower and more accurate, looks for those.

Each engine runs in its own worker and loads only when needed. Cancelling ends the worker. `src/engines/protocol.ts` defines the messages, and `src/app/controller.ts` holds the logic, separate from React.

The reasons behind these choices are in [DECISIONS.md](DECISIONS.md). Licences are in [THIRD_PARTY.md](THIRD_PARTY.md).

## Running a private copy

The app has no server side, so any web server inside an organisation can host it:

1. Run `npm ci`, then `npm run build`.
2. Serve the `dist` folder at the path `/audio-video-tool-/`, over HTTPS. To use another path, change `BASE` in `vite.config.ts` and `playwright.config.ts` first.
3. Send `.wasm` files as `application/wasm` and `.mjs` files as `text/javascript`.

Nothing in the built app needs the internet. A server that can set headers should also send the Content Security Policy from `vite.config.ts` with `frame-ancestors 'none'` added.

## Choosing a model

| Model | Download | Wrong words, clear speech | Wrong words, noisy speech |
| --- | --- | --- | --- |
| Fastest, Whisper tiny | 40 MB | 13% | 88% |
| Balanced, Whisper base (usual choice) | 72 MB | 9% | 48% |
| Best but slow, Whisper small | 223 MB | 7% | 29% |

Measured on 50 short clips of English read aloud, half with added noise. Real recordings will differ. Downloads are larger in browsers with WebGPU, but transcription should be faster. Without WebGPU, small usually takes longer than the speech itself, up to several times as long on short clips.

## Confidence

Each tool reports how sure it was. This is **not** accuracy, which can only be measured against a transcript a person has checked.

- **Transcript lines** are flagged when Whisper scored them under 75%, or when the text repeats itself. Whisper is often over 90% confident when it gets stuck repeating a phrase.
- **Lines without a flag can still be wrong.** In testing, about half of them contained at least one wrong word.
- **Speech sections** that score low are often music. In testing, clear speech averaged 79% to 87%, and four music clips averaged 28% to 65%.
- Faces, objects and on-screen text show the detector's own score. No cut-off has been tested for them.

[DECISIONS.md](DECISIONS.md) explains how this was tested.

## Limits

- Transcripts contain mistakes, more so with Whisper tiny, background noise, accents and several people talking at once.
- Music can be mistaken for speech and transcribed as invented words.
- Each file is transcribed in one language.
- On-screen text is read in English only.
- The app warns above 30 minutes on phones and 2 hours on computers.
- In a PDF, text in non-Latin scripts is a picture, so it cannot be selected.
- In a test with people 40 pixels tall, a CCTV scan found all 40 in daylight and 24 of 40 in the dark.
- A CCTV scan can miss people, above all when they are far away, partly hidden, in the dark or in view for less than the chosen interval. A gap does not prove that nobody was there.
- CCTV scans expect a fixed camera. A camera that moves makes every picture count as changed, so scanning is slower.
- Finding objects on CCTV is much less reliable than finding people. In a test it found 27 of 45 objects at 160 pixels across and 12 of 45 at 40 pixels, and it missed nearly every knife, handbag and backpack. Some finds are wrong. It finds types of object, not one particular item.
- The review log and reviewers' names are not verified or protected against deliberate tampering. A fingerprint shows that a file has not changed since it was scanned, and nothing about before then.
- A clip starts and ends at pictures the recorder stored whole, so it is usually a few seconds longer than the sighting.
- Recorders' own formats, such as `.dav`, cannot be opened. Export as MP4 (H.264) instead. H.265 works only if the browser and computer support it.
- A sighting means at least one person was in view. It does not follow or identify anyone.
- Faces that are small, turned away or far from the camera are often missed.

## Browser support

| Browser | Status |
| --- | --- |
| Chrome and Edge, desktop and Android | Supported. Automated tests run in Chromium |
| Safari 17 or later, Firefox | Expected to work, but not tested |

WebGPU is used when the browser offers it. Without it, everything still works, more slowly.

## Privacy and security

- The app contacts only the site it is hosted on, which also holds the speech models. That host is GitHub Pages, which sees your IP address and which files you download.
- A Content Security Policy limits the page and its workers to this site. Tests check that nothing else is contacted and that no request carries data.
- **All GitHub Pages sites on one account share an address.** Another app published from this account could read results saved here. If you publish anything here that you do not fully trust, give this app its own domain.
- Do not upgrade `@mediapipe/tasks-vision` past 0.10.35. Later versions send usage data to Google.

## Hosting it yourself

`dist` is a set of static files, so any web server can host it. No outside organisation is then involved in using the app.

1. Set `BASE` in `vite.config.ts` and `playwright.config.ts` to the folder it will be served from, such as `/`.
2. Run `npm ci` and `npm run build`. This is the only step that contacts Hugging Face.
3. Copy `dist` to the server.

The server must use HTTPS. Browsers block the microphone, offline use and storage without it. It should serve `.wasm` as `application/wasm` and `.mjs` as `text/javascript`.

## Deployment

A push to `main` runs every check, then deploys to GitHub Pages. A failing check stops the deployment. Pull requests run the checks without deploying.

Set up once: in **Settings > Pages**, set **Source** to **GitHub Actions**. On a free GitHub plan the repository must be public.

If you rename the repository, change `BASE` in `vite.config.ts` and `playwright.config.ts`. The live address will change and installed copies will stop updating.
