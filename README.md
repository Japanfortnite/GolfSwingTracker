# Golf Swing Tracker

Trace the clubhead in your own golf swing video and export a replay with the path drawn over it. The browser app runs locally. Your footage stays on your device, and you can start with a phone video and a mouse. No account, sensor or API key is required.

**Status — experimental.** Manual review is the core workflow. Automatic suggestions can lose the clubhead, especially near impact. Check them before exporting.

## What you can do

| Goal | How it works |
| --- | --- |
| Trace a swing | Pause, click the clubhead and step through the video. Track the ball separately if you want. |
| Correct the path | Ask the local tracker for suggestions, confirm or move each point, and mark hidden frames. The line breaks across gaps. |
| Review tempo | Mark address, the top of the backswing and impact to compare backswing and downswing times. |
| Compare two swings | Load your own reference clip and overlay its reviewed path in purple. Match the club, camera angle and framing first. |
| Pick up later | Save a review file and reopen it alongside the same original indexed video. |
| Share a replay | Export a silent WebM from a supported browser or use the [macOS helper](#optional-native-mp4-export-on-macos) for an MP4 at normal or quarter speed. |

The export shows the active swing and its reviewed clubhead trail. It excludes the reference video. There is no bundled pro footage, automatic side-by-side synchronization, calibrated clubhead speed or 3D analysis.

## Run locally

With Git and Python 3 installed, run these commands and open [the local app](http://127.0.0.1:8765/) in Zen. If you already have the project open in your terminal, run only the last command. Stop the server with Ctrl-C. No package installation is needed for the web app.

```sh
git clone https://github.com/Japanfortnite/GolfSwingTracker.git
cd GolfSwingTracker
python3 -m http.server 8765 --bind 127.0.0.1
```

This development server exposes the working directory to local clients. Keep private footage, JSON and exports outside it. Keep the server bound to localhost. The main app reads browser File objects and blob URLs. Its content policy blocks network connections and allows local blob media. The server receives requests for static code only. Edits live in memory. Save clubhead marks before reloading or replacing the clip. WebM and review JSON downloads stay wherever your browser saves them. Local JSON includes the source filename, size, timing and positions.

**Separate preview** — The local development file `online-tracker-preview.html` is excluded from the public project. Opening it loads a third-party Hugging Face Space. Choosing footage there transfers it to that service. Its retention, deletion and reliability are unverified. Do not use private videos there. No Space or other cloud provider is selectable from the app. Before adding one, show the named recipient, payload, retention and deletion terms, quotas, costs and failure behavior, and obtain explicit opt-in before transfer. Keep keys off the client and out of Git.

## Review a clip

1. Choose a short video. Try H.264 MP4 or MOV supported by the browser. Check the displayed dimensions, duration, timing mode and upright orientation. A failed load leaves the previous clip in place. The limit is five minutes. HEVC, HDR, slow-motion edits, multiple tracks and some phones' MOV files may fail to decode or index.
2. **Indexed** clips use per-frame presentation times. If you see **estimated** timing, set the real playback FPS (1–240) before marking. The fallback starts at 30 and locks after edits. It cannot recover variable frame times or verify orientation. Keep each clip's own timebase. Avoid comparisons that confuse slow-motion playback with elapsed capture time.
3. Pause, choose Clubhead and click the center. Step frame by frame or use Assist track forward from a reviewed seed. Assist stops at uncertainty, an existing reviewed frame, the selected end or 300 steps. It can follow the background or miss blur, fast motion and occlusion. Cancel discards staged results. Retry repeats the failed or cancelled job. Importing a JSON file is another option below.
4. Amber marks are raw suggestions. Use **Next review** to visit suggestions and explicit gaps. Confirm a visible match, click to correct or use **Not visible**. Unmarked frames also break the trail but are outside the review queue. Inspect the reviewed count against the total. Undo edit reverses recent changes to this target, including corrections and absence. A successful provider run starts a new undo history for that target. Replacing an edited video and clearing a target require confirmation.
5. Green shows the reviewed clubhead through the current frame. Only neighboring reviewed frames connect. There is no gap filling or smoothing. Ball tracing is separate. An optional reference shows its full reviewed club path scaled to the active picture in dashed purple. Use your own licensed footage with similar framing, camera and club. This is a 2D comparison without geometric registration.
6. Mark address, top and impact in chronological order in each clip. Tempo is (top − address) / (impact − top) in playback time. The scale line and length are visual notes. Speed is withheld even with a scale line because plane calibration, camera geometry, actual capture timing and head visibility remain unknown. No 3D motion, spin, distance or coaching diagnosis is inferred.
7. **Save clubhead review** downloads a `clubhead-review-v1` JSON file for an indexed clip. It includes source metadata and presentation times, normalized manual and confirmed clubhead points, and explicit absences. It omits footage, candidates, phase notes, ball, scale and reference data. Keep this file private. To resume, open the same original video, click **Open review** and choose the JSON. Only accept trusted labels. Timing, dimensions, name and size must match, but these checks cannot authenticate the author. Existing manual, confirmed and absent marks win. Restoring can replace pending suggestions. Undo reverses the merge.
8. **Export reviewed WebM** renders the active clip with only the reviewed clubhead path and current reviewed dot. Choose **Export only the reviewed interval** to trim from the first to last reviewed or absent frame, inclusive. This is automatically selected after opening a review. The first exported timestamp becomes zero and subsequent intervals retain source timing. It excludes raw points, ball, scale, reference, audio and other source metadata. Empty spans have no moving marker. Earlier valid trail segments stay visible. Check the downloaded result. Rendering is experimental, re-encodes lossy VP8 and may change colors. It needs localhost or a secure context, WebCodecs VP8 support, indexed timing and at least one reviewed point. Limits per job are 1,800 frames, 2.1 million pixels per frame and 600 million total pixels. Use a shorter source if needed. Stop if the machine heats up.

## Architecture and time alignment

- `index.html`, `style.css` and `app.js` retain the two-clip UI. Each clip has its own video, timing, phase marks and frame-indexed maps. Review uses a canvas up to 640 × 960. Positions use normalized display coordinates with the origin at top left. Playback uses video frame callbacks where available. Seeking targets the middle of the selected presentation interval to reduce boundary ambiguity. Browser seeking and reduced timer precision can still cause errors.
- `timeline.js` reads a bounded MP4/MOV movie box, expands decoding times and composition offsets, recognizes signed reorder offsets in QuickTime version-zero composition tables, handles a simple rate-one edit and checks the track rotation matrix against browser dimensions. It supports one ordinary nonfragmented video track, up to 100,000 frames, a 16 MB movie box, quarter turns and a track duration within 2 ms of browser duration. Complex edits, delayed starts, unequal audio tails and unsupported indexes fall back to an estimated grid. The average FPS display does not drive indexed frame stepping.
- `review.js` owns edits, provider validation and the drawing rules shared with export. A provider has a name and an async generator `frames(clip, signal)`. Yield ascending unique zero-based frame indices with either `{i, state: "candidate", x, y, confidence}` or `{i, state: "gap", reason}`. The patch matcher reports correlation separately as score. Throw on failure and check the AbortSignal. Results are staged before commit. Automatic runs cannot overwrite manual, confirmed or absent marks. Explicit user corrections can. No smoothed series is generated.
- `export.js` passes upright, display-sized canvas frames with original presentation times rounded to microseconds to WebCodecs. The WebM muxer checks frame count, order and timestamps and includes seek cues. Rotation is baked into the pixels. Encoded dimensions can swap for portrait footage. This is a new silent file, without the original container's rotation tag. The browser keeps the encoded result in memory.
- `tracker.js` is the existing local patch matcher. `swingtrace_candidates.py` is an optional separate detector. Neither is trained or validated by this app.

### Optional native MP4 export on macOS

A Mac with Swift and AVFoundation can render the first through last saved clubhead marks, even if the browser cannot encode the clip. This helper accepts a single video track up to 2.1 million pixels and an interval of at most 300 frames. It verifies decoded presentation times against the saved review, preserves the track transform, starts the output at zero, and encodes a silent H.264 MP4. It re-encodes colors and discards other tracks and metadata. Use a new output filename. If interrupted or a thermal warning occurs, do not rely on any partial output.

```sh
work=$(mktemp -d)
swiftc -module-cache-path "$work/cache" render_review.swift -o "$work/render"
"$work/render" /path/to/VIDEO.MOV /path/to/clubhead.review.json /path/to/reviewed.mp4
"$work/render" /path/to/VIDEO.MOV /path/to/clubhead.review.json /path/to/slow.mp4 --quarter-speed
```

The optional quarter-speed copy multiplies presentation times by four for inspection. Use the original timing for phase measurements. No smoothing or interpolation is applied. A frame without a reviewed point has no marker, and the trail restarts at the next reviewed point.

## Provider choice and cost

Public documentation and code reviewed on 2026-12-17. Pricing and quotas can change. No external service was invoked on footage. No provider has demonstrated reliable end-to-end automatic clubhead tracking here.

| Route | Input and output | Limits, rights and operating cost |
| --- | --- | --- |
| Manual + local matcher, default | Browser video and a clicked point. Emits raw candidates or stops with a review gap. | No API fee, external quota, network worker or new dependencies. Local CPU, battery and time. Needs manual recovery and review. |
| [SwingTrace](https://github.com/nishsm/golf-club-detection-swingtrace) via local JSON | Video alone. The helper takes [class 1](https://github.com/nishsm/golf-club-detection-swingtrace/blob/main/src/swingtrace/detect.py) box centers or gaps. It omits upstream shaft-based estimates, filling and smoothing. | Local Python, weights and substantial CPU. No metered calls or hosted quota. [Model card](https://huggingface.co/nishsm/golf-club-detection-swingtrace) and code declare AGPL-3.0. No measured cost per swing. |
| [AICaddy](https://github.com/oswinkil-git/AICaddy-A-Golf-Club-Tracer), driver-specific alternative | [Script](https://github.com/oswinkil-git/AICaddy-A-Golf-Club-Tracer/blob/main/main.py) takes a hardcoded video, no seed, calls YOLO tracking and writes a fixed 30 fps AVI. It joins historical points across misses and can skip detections without IDs. | BSD-3-Clause project, separate weight provenance and Ultralytics rights need review. Self-host Python, weights, CPU/GPU and temporary frame storage. No hosted quota or verified cost per job. Do not run as-is. It removes its frames directory. An adapter would need raw frame IDs, scores, explicit gaps and source times. Code review only. |
| [SAM2 Space](https://huggingface.co/spaces/yonigozlan/Segment-Anything-2-video-tracking/blob/main/app.py), excluded | Interactive video and point/box prompts. Clicks use Gradio SelectData. No verified documented coordinate API for this workflow. A rendered mask is insufficient for the review map. | Prior handoff reports two ZeroGPU worker failures and no validated MP4. No queue workaround. Space code, model and service terms would require a separate review. SpatialTrackerV2 example segmentation also does not establish clubhead tracking. |

[Hugging Face ZeroGPU](https://huggingface.co/docs/hub/spaces-zerogpu) lists 2 minutes daily unauthenticated, 5 free, 40 PRO/Team and 60 Enterprise. Eligible paid users can extend at USD 1 per 10 GPU minutes with prepaid credits. Larger allocations can consume more quota. Queuing and failures remain possible. [Dedicated T4 small](https://huggingface.co/docs/hub/spaces-gpus) lists USD 0.40 per running hour, about USD 288 for 720 hours before other costs. No throughput or suitability guarantee. A hosted product would also need authentication, isolated job storage, deletion, cancellation, retries and spend controls.

This project has no declared distribution license. Review [AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.en.html), including corresponding source and remote network use obligations for modified software, before distributing or offering a service. [Ultralytics](https://www.ultralytics.com/license) offers enterprise terms by quote. Verify code, model, training data and third-party dependency rights independently. Do not assume separation by JSON or a vendor license clears all rights. No weights are included in Git.

## Optional local detector

The public repository excludes `.venv-swingtrace` and `models/swingtrace-best.pt`. On a new machine, only after dependency and license approval, create an isolated Python 3.10 environment with `python3.10 -m venv .venv-swingtrace`, install with `.venv-swingtrace/bin/python -m pip install -r requirements-swingtrace.txt` and obtain trusted compatible SwingTrace weights separately. Model checkpoints can execute code. The local checkpoint SHA-256 observed here is `fcda5469a9cede0d4745d15dc797cd2ebcca4bda8b4e7e717b0b8c00a56d8744`. This identifies the file, without authenticating it.

Previous full inference reportedly reached about 96 °C. Start with a few frames, monitor load and temperature, use Ctrl-C to stop and let the machine cool. The helper requests offline mode, disables YOLO dependency auto-install, limits OpenCV and Torch threads and rejects ranges above 30 frames by default before loading the model. `--max-frames` is a work limit, not a thermal safeguard. Do not increase it without a resource plan. Use a new output path. Example for a short interval on a known constant-rate source:

```sh
.venv-swingtrace/bin/python swingtrace_candidates.py /path/to/VIDEO.MOV \
  --weights models/swingtrace-best.pt --start 0 --end 0.1 --output /path/to/new-candidates.json
```

Load that video and import the resulting `swingtrace-candidates-v1` JSON. It uses decoded dimensions, `video.fps`, frame number / FPS and upright coordinates. Single head boxes above the detector floor of 0.25 include a score. Missing or multiple detections become gaps. Verify decoder orientation. VFR, mismatched dimensions, duration and differing frame grids can invalidate these results. Never relabel an average-rate file as timestamped.

### Timestamped SwingTrace checks

For a variable-rate source, first open the original in the app and save a review. It can be empty. Pass that file to the detector for its time index. This path reads no labels for inference. It requires the decoder to return the matching dimensions and frame count and a presentation time within 0.1 ms of the indexed frame. A mismatch stops the run. The output is timed `clubhead-candidates-v1` JSON. The original constant-rate mode remains available.

```sh
.venv-swingtrace/bin/python swingtrace_candidates.py /path/to/VIDEO.MOV \
  --weights models/swingtrace-best.pt --output /path/to/check.json \
  --timeline /path/to/clubhead.review.json --frames 0,5,10 --pause 0.7
```

Indices are zero-based. Subtract one from the frame number displayed in the player. Choose increasing, unique indices or use a short interval with `--start` inclusive and `--end` exclusive instead. The default rest between predictions is 0.25 seconds. The optional `--region X Y WIDTH HEIGHT` specifies one fixed rectangle in upright source pixels. Include the entire swing with margin. The helper maps detections back into full-frame coordinates and rejects boxes touching the crop boundary. No individual crop improved coverage in the short comparison below.

### Other local providers

For indexed clips, use `clubhead-candidates-v1`. Provide the actual source name and byte size, duration in seconds, coordinate-space dimensions and clockwise quarter turn **from those coordinates into the displayed frame**. Use 0 for already upright output. Each sample needs a source presentation start within 10 microseconds. Use normalized coordinates and a finite score in [0, 1], or a null x for a gap. The default cutoff of 0.5 is a review heuristic, not a calibrated probability. Files above 16 MB, duplicate frames and mismatched metadata are rejected. Metadata checks cannot authenticate content. Example shape with illustrative values:

```json
{
  "schema": "clubhead-candidates-v1",
  "video": {"name":"swing.mp4","size":12345,"width":1280,"height":720,"rotation":0,"duration":1},
  "samples": [{"t":0,"x":0.4,"y":0.7,"confidence":0.75},{"t":0.033333333,"x":null}],
  "processingSeconds": 0.8
}
```

## Tests and validation

From the project root, with Node 21 or compatible:

```sh
for file in app.js tracker.js timeline.js review.js export.js; do node --check "$file" || exit 1; done
node --test tests/*.test.js
```

The macOS integration check uses Swift/AVFoundation, an isolated Zen profile and three generated eight-frame square animations. Use a fresh temporary directory. The loopback harness serves only the test assets, accepts text results locally and exits after the test or timeout. Look for two PASS lines per clip and no FAIL in the terminal or screenshot. No real videos are needed.

```sh
work=$(mktemp -d)
mkdir "$work/profile"
swiftc -module-cache-path "$work/cache" tests/fixture.swift -o "$work/fixture"
"$work/fixture" "$work/swing.mp4" 30
"$work/fixture" "$work/fast.mp4" 240
"$work/fixture" "$work/rotated.mp4" 120 rotate vfr
/usr/bin/python3 tests/browser.py "$work" &
server=$!
sleep 1
/Applications/Zen.app/Contents/MacOS/zen -headless -new-instance -no-remote \
  -profile "$work/profile" -window-size 1080,880 -screenshot "$work/results.png" \
  http://127.0.0.1:18765/tests/browser.html
wait "$server"
```

The harness substitutes a capture of the download URL, then decodes the WebM in Zen and checks dimensions, duration, source and overlay pixels, missing spans and candidate exclusion. It also checks manual marking, assist, independent clip rates, import, review protection, cancellation, retry, saving a review, restoring, trimming and undo. The first run exposed wrong pixels on WebM seek. Adding seek cues and awaiting seek completion fixed the synthetic round trip. The test does not verify browser download permissions, audio, long exports or performance on phones.

### One local swing check and remaining validation

A user-provided portrait HEVC MOV with a 90° track transform exposed a QuickTime timestamp issue. After the fix, all 101 presentation times checked matched the decoder. A 96-frame swing interval was annotated visually before running inference. It contained 95 estimated positions and one occluded frame. Both silent MP4s (original and quarter speed) were decoded and checked for timing and marker placement. The manual estimates are separate from detector output. Zen loaded the source and restored the saved review. No private footage or annotation files were added to the repository.

A bounded check sampled the same nine frames twice at a 0.5 cutoff. The fixed 900 × 900 region was chosen after viewing the swing. Each pass found 4 of 8 visible heads, left 5 of 9 frames as gaps, and made no detection on the one hidden frame. Median error on the four returned points was about 1.9 source pixels for full-frame inference and 0.7 for the crop. Visual labeling uncertainty can exceed that difference. Elapsed times were 19.6 and 19.4 seconds including initialization, seeks and 0.7-second rests. This single selected sample cannot establish accuracy, performance per swing or superiority of either option.

For a sparse diagnostic, save visual marks independently of model results, then run the command below. It scores only the sample records returned, including explicit nulls. A sampled frame without a label is rejected. Do not use this mode to measure full-clip coverage.

```sh
node tests/score.js /path/to/clubhead.review.json /path/to/check.json 0.5 --sampled
```

There is no independently labeled representative validation set here. The earlier smoke test and upstream detection counts cannot establish localization, coverage or reliable tracking. Collect held-out videos with permission across 24/25/30/50/60/120/240 fps, variable rates, portrait/landscape, face-on and down-the-line cameras, backgrounds, lighting, compression, club types, blur, partial exits and occlusion. Record capture and playback rates separately. Label every frame's visibility and upright clubhead center independently of the candidates. Keep the source and annotations outside this directory.

For each clip prepare a JSON file with `video` containing the matching name, size, display width, display height and duration, a `condition` description, and a `frames` array in presentation order. Each item is `{"t":0,"visible":true,"x":0.4,"y":0.7}` or `{"t":0.033333333,"visible":false}`. Include all frames. Run the same scoring command for each raw candidate file before corrections:

```sh
node tests/score.js /path/to/labels.json /path/to/candidates.json 0.5
```

The report lists each detected visible frame's Euclidean error in display pixels, median and p95, visible coverage (including misplaced detections), missed visible frames, false positives on invisible frames, gaps over all frames including omitted samples and provider-reported wall time when available. A missing denominator or time is null. Record outright failures and cancellations separately with elapsed time and reason. Do not pool only successful clips. Compare by condition, predefine tolerances, measure correction time and recovery around impact, and verify output alignment on real phones before release.
