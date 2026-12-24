// Single silent VP8 track. One WebM cluster per presentation timestamp so
// signed 16-bit block offsets never truncate long or variable frame intervals.
(function (root) {
  'use strict';
  const number = n => {
    const bytes = [];
    do { bytes.unshift(n % 256); n = Math.floor(n / 256); } while (n);
    return Uint8Array.from(bytes);
  };
  function element(id, ...parts) {
    const payload = new Blob(parts);
    if (payload.size >= 0x0fffffff) throw Error('Export too large');
    return new Blob([number(id), number(0x10000000 + payload.size), payload]);
  }
  const uint = (id, n) => element(id, number(n));
  const micros = t => Math.round(t * 1e6);
  function mux(width, height, grid, chunks) {
    if (chunks.length !== grid.count || !chunks[0].key ||
        chunks.some((c, i) => c.timestamp !== micros(grid.times[i]))) throw Error('Missing or mistimed encoded frames');
    const header = element(0x1a45dfa3, uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4),
      uint(0x42f3, 8), element(0x4282, 'webm'), uint(0x4287, 2), uint(0x4285, 2));
    const duration = new DataView(new ArrayBuffer(8));
    duration.setFloat64(0, micros(grid.duration));
    const info = element(0x1549a966, uint(0x2ad7b1, 1000), element(0x4489, duration),
      element(0x4d80, 'GolfSwingTracker'), element(0x5741, 'GolfSwingTracker'));
    const tracks = element(0x1654ae6b, element(0xae, uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1),
      element(0x86, 'V_VP8'), element(0xe0, uint(0xb0, width), uint(0xba, height))));
    const clusters = chunks.map(c => element(0x1f43b675, uint(0xe7, c.timestamp),
      element(0xa3, Uint8Array.of(0x81, 0, 0, c.key ? 128 : 0), c.data)));
    // Keep cue positions fixed-width so adding the seek head cannot shift offsets.
    const position = (id, value) => {
      const buf = new DataView(new ArrayBuffer(4));
      buf.setUint32(0, value);
      return element(id, buf);
    };
    const seekHead = offset => element(0x114d9b74, element(0x4dbb,
      element(0x53ab, number(0x1c53bb6b)), position(0x53ac, offset)));
    let offset = seekHead(0).size + info.size + tracks.size;
    const entries = [];
    chunks.forEach((chunk, i) => {
      if (chunk.key) entries.push(element(0xbb, uint(0xb3, chunk.timestamp),
        element(0xb7, uint(0xf7, 1), position(0xf1, offset))));
      offset += clusters[i].size;
    });
    const cues = element(0x1c53bb6b, ...entries);
    const segment = element(0x18538067, seekHead(offset), info, tracks, ...clusters, cues);
    return new Blob([header, segment], { type: 'video/webm' });
  }

  async function render(clip, drawFrame, signal, progress) {
    const { width, height, grid } = clip;
    if (!grid.indexed) throw Error('Export needs verified MP4/MOV timing and orientation');
    if (grid.count > 1800 || width * height > 2100000 || width * height * grid.count > 600e6)
      throw Error('Local export limit reached. Try a shorter clip at up to 1080p');
    if (!root.VideoEncoder || !root.VideoFrame) throw Error('WebCodecs unavailable. Use localhost in a supported browser');
    const config = { codec: 'vp8', width, height, bitrate: 6000000, framerate: grid.fps, latencyMode: 'realtime' };
    if (!(await VideoEncoder.isConfigSupported(config)).supported) throw Error('VP8 encoding unavailable');
    const chunks = [];
    let failure;
    const encoder = new VideoEncoder({
      output(chunk) {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        chunks.push({ data, timestamp: chunk.timestamp, key: chunk.type === 'key' });
      },
      error(error) { failure = error; }
    });
    const close = () => { if (encoder.state !== 'closed') encoder.close(); };
    signal.addEventListener('abort', close);
    try {
      signal.throwIfAborted();
      encoder.configure(config);
      for (let i = 0; i < grid.count; i++) {
        const canvas = await drawFrame(i, signal);
        signal.throwIfAborted();
        if (failure) throw failure;
        const timestamp = micros(grid.times[i]);
        const duration = micros(grid.times[i + 1] ?? grid.duration) - timestamp;
        const frame = new VideoFrame(canvas, { timestamp, duration });
        try { encoder.encode(frame, { keyFrame: i % 30 === 0 }); }
        finally { frame.close(); }
        if (encoder.encodeQueueSize >= 4) await encoder.flush();
        progress(i + 1, grid.count);
      }
      await encoder.flush();
      signal.throwIfAborted();
      if (failure) throw failure;
      return mux(width, height, grid, chunks);
    } finally {
      signal.removeEventListener('abort', close);
      close();
    }
  }
  const api = { mux, render };
  if (typeof module !== 'undefined') module.exports = api;
  else root.SwingExport = api;
})(globalThis);
