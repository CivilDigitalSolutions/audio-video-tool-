# Third-party software, models and test files

Licences were checked on 26 December 2026. All of them allow this use, including commercial use. The full licence texts are gathered at build time by `scripts/licences.mjs` and published with the app as `licences.txt`.

## Libraries shipped to the browser

| Library | Used for | Licence |
| --- | --- | --- |
| React, React DOM | Interface | MIT |
| Transformers.js (`@huggingface/transformers`) | Running Whisper | Apache-2.0 |
| ONNX Runtime Web | Running Whisper, speech detection and object detection | MIT |
| `@ricky0123/vad-web` | Speech detection | ISC |
| MediaPipe Tasks Vision 0.10.35 | Finding faces, and people on CCTV | Apache-2.0 |
| Tesseract.js and Tesseract.js Core | On-screen text | Apache-2.0 |
| Mediabunny | Reading media files | MPL-2.0, used unmodified |
| idb | Saved results | ISC |
| jsPDF | PDF export | MIT |
| write-excel-file | Excel export | MIT |
| hash-wasm | SHA-256 fingerprints | MIT |
| wasm-feature-detect | Choosing the Tesseract build | Apache-2.0 |
| Workbox, through `vite-plugin-pwa` | Offline use | MIT |

MPL-2.0 asks for the source of any changes made to Mediabunny's own files. This project makes none.

## Models

| Model | Source | Licence | Where it is kept |
| --- | --- | --- | --- |
| Whisper tiny | `onnx-community/whisper-tiny`, commit `ff41770` | Apache-2.0, from `openai/whisper-tiny`. The ONNX copy states no licence of its own | Downloaded from Hugging Face by the build, unmodified, and hosted on this site |
| Whisper base | `onnx-community/whisper-base`, commit `27a07b4` | Apache-2.0 | Downloaded from Hugging Face by the build, unmodified, and hosted on this site |
| Whisper small | `onnx-community/whisper-small`, commit `36050c4` | Apache-2.0, from `openai/whisper-small`. The ONNX copy states no licence of its own | Downloaded from Hugging Face by the build, unmodified, and hosted on this site |
| Silero VAD | Included in `@ricky0123/vad-web` | MIT | Copied into the build |
| BlazeFace short range | Google MediaPipe models | Apache-2.0 | `vendor/models` |
| EfficientDet-Lite2, int8 | Google MediaPipe models | Apache-2.0 | `vendor/models` |
| RF-DETR nano, int8 | `onnx-community/rfdetr_nano-ONNX`, commit `eae21ce` | Apache-2.0 | Downloaded from Hugging Face by the build, unmodified, and hosted on this site |
| Tesseract English data | `@tesseract.js-data/eng` | Apache-2.0 data, MIT package | Copied into the build |

SHA-256 of the committed models:

- `blaze_face_short_range.tflite`: `b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f`
- `efficientdet_lite2.tflite`: `b3f50554cb0ea559e90328845f7d9ba4d13c8bff372914d24e06bc8bb72fa896`

## Test files

These are in `tests/fixtures` and are not part of the app.

| File | Source |
| --- | --- |
| `speech.wav` | President Kennedy's inaugural address, 1961, public domain. Copy from the whisper.cpp project |
| `speech-minute.mp3` | The clip above placed at 5, 26 and 47 seconds in one minute of silence |
| `silence.wav` | Generated |
| `music.ogg` | From "Jazz Trumpet Loops Pack in F 90 bpm" by Mihai Sorohan, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), through the librosa example data. Unchanged |
| `objects.webm` | Made for this project from two scikit-image sample photographs released as CC0: "Chelsea" the cat, and a coffee cup |
| `video-speech.webm`, `video-no-audio.webm`, `video-ac3.mp4` | Made for this project from the speech clip, a generated slide and NASA's public domain portrait of astronaut Eileen Collins |
