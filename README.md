# Golf Swing Tracker

Trace your clubhead and export a replay with the path drawn over your swing. Videos stay on your device. No account or sensor required.

- Step through frames, correct tracking suggestions and mark gaps.
- Compare your path and tempo with a reference swing.
- Save your review and export a silent WebM. On macOS, you can also export a quarter-speed MP4.

**Automatic tracking is experimental.** Review each suggestion before exporting.

## Run locally

With Git and Python 3 installed, run

```sh
git clone https://github.com/Japanfortnite/GolfSwingTracker.git
cd GolfSwingTracker
python3 -m http.server 8765 --bind 127.0.0.1
```

Open [the app](http://127.0.0.1:8765/), choose a video, pause and click the clubhead.

[Full guide, export instructions and tests](GUIDE.md)
