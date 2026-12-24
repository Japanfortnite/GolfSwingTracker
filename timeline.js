// Media times in seconds. Frame i owns [pts[i], pts[i+1]).
(function (root) {
  'use strict';
  function check(ok, reason) { if (!ok) throw Error(reason); }

  function timeline(times, duration, indexed = true) {
    const count = times.length;
    check(count > 0 && count <= 100000 && times[0] === 0 && Number.isFinite(duration) &&
      times.every((t, i) => Number.isFinite(t) && (i + 1 === count ? duration : times[i + 1]) - t >= 0.001),
    'Invalid or unsupported frame times');
    const fps = count / duration;
    check(fps >= 0.99 && fps <= 240.5, 'Expected 1–240 fps');
    function index(t) {
      let lo = 0, hi = count;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] <= t + 1e-7) lo = mid;
        else hi = mid;
      }
      return lo;
    }
    const middle = i => (times[i] + (times[i + 1] ?? duration)) / 2;
    return { times, duration, count, fps, index, middle, indexed };
  }

  function estimate(duration, fps) {
    check(Number.isFinite(fps) && fps >= 1 && fps <= 240, 'Enter 1–240 fps');
    const count = Math.ceil(duration * fps - 1e-6);
    check(count > 0 && count <= 100000, 'Unsupported clip length');
    // The browser may include an audio tail. This grid is for manual review only.
    const grid = timeline(Array.from({ length: count }, (_, i) => i / fps), count / fps, false);
    grid.duration = duration;
    grid.middle = i => (grid.times[i] + (grid.times[i + 1] ?? duration)) / 2;
    return grid;
  }

  // Bounded ISO BMFF reader. Skip media payloads and reject complex edits.
  async function read(file, width, height, duration) {
    const bytes = async (start, n) => new DataView(await file.slice(start, start + n).arrayBuffer());
    function box(view, pos, limit) {
      check(view.byteLength >= 8, 'Incomplete video metadata');
      const type = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + 4, 4));
      let size = view.getUint32(0), header = 8;
      if (size === 1) { size = Number(view.getBigUint64(8)); header = 16; }
      else if (!size) size = limit - pos;
      check(size >= header && size <= limit - pos, 'No supported MP4/MOV index');
      return { type, start: pos + header, end: pos + size };
    }
    let moov, quickTime = false;
    for (let pos = 0, n = 0; pos < file.size && n < 512; n++) {
      const b = box(await bytes(pos, 16), pos, file.size);
      if (b.type === 'ftyp' && b.end - b.start >= 4)
        quickTime = (await bytes(b.start, 4)).getUint32(0) === 0x71742020; // 'qt  '
      if (b.type === 'moov') { moov = b; break; }
      pos = b.end;
    }
    check(moov && moov.end - moov.start <= 16e6, 'No small MP4/MOV index');
    const view = await bytes(moov.start, moov.end - moov.start);
    function children(parent, type) {
      const result = [];
      for (let pos = parent.start, n = 0; pos < parent.end; n++) {
        check(n < 4096, 'Too many metadata boxes');
        const b = box(new DataView(view.buffer, pos, parent.end - pos), pos, parent.end);
        if (b.type === type) result.push(b);
        pos = b.end;
      }
      return result;
    }
    function one(parent, type) {
      const boxes = children(parent, type);
      check(boxes.length === 1, 'Missing or duplicate ' + type);
      return boxes[0];
    }
    const data = b => new DataView(view.buffer, b.start, b.end - b.start);
    const movie = { start: 0, end: view.byteLength };
    check(!children(movie, 'mvex').length, 'Fragmented video');
    const tracks = children(movie, 'trak').filter(track =>
      data(one(one(track, 'mdia'), 'hdlr')).getUint32(8) === 0x76696465);
    check(tracks.length === 1, 'Expected one video track');
    const track = tracks[0], media = one(track, 'mdia');
    const tk = data(one(track, 'tkhd')), matrix = tk.getUint8(0) ? 52 : 40;
    const transform = [0, 4, 12, 16].map(offset => tk.getInt32(matrix + offset) / 65536);
    const rotation = ['1,0,0,1', '0,1,-1,0', '-1,0,0,-1', '0,-1,1,0'].indexOf(transform.join(',')) * 90;
    const w = tk.getUint32(matrix + 36) / 65536, h = tk.getUint32(matrix + 40) / 65536;
    check(rotation >= 0 && width === (rotation % 180 ? h : w) && height === (rotation % 180 ? w : h),
      'Check orientation and display dimensions');
    const header = data(one(media, 'mdhd'));
    const scale = header.getUint32(header.getUint8(0) ? 20 : 12);
    check(scale > 0, 'Invalid timescale');
    const table = one(one(media, 'minf'), 'stbl');
    function expand(b, offsets) {
      const v = data(b), rows = v.getUint32(4), result = [];
      check(rows <= 100000 && v.byteLength === 8 + 8 * rows, 'Invalid time table');
      for (let i = 8; i < v.byteLength; i += 8) {
        const count = v.getUint32(i);
        // Some iPhone QuickTime movies store negative reorder offsets in v0 ctts.
        // Keep ISO v0 offsets unsigned. The presentation grid is still validated below.
        const signed = offsets && (v.getUint8(0) === 1 || quickTime);
        const value = signed ? v.getInt32(i + 4) : v.getUint32(i + 4);
        check(count && count + result.length <= 100000 && (offsets || value), 'Invalid sample run');
        for (let j = 0; j < count; j++) result.push(value);
      }
      return result;
    }
    const deltas = expand(one(table, 'stts'), false);
    const composition = children(table, 'ctts');
    const offsets = composition.length ? expand(one(table, 'ctts'), true) : null;
    check(!offsets || offsets.length === deltas.length, 'Incomplete composition times');
    let start = 0;
    if (children(track, 'edts').length) {
      const edit = data(one(one(track, 'edts'), 'elst')), wide = edit.getUint8(0);
      check(edit.getUint32(4) === 1 && edit.getInt32(wide ? 24 : 16) === 65536, 'Complex video edits');
      start = wide ? Number(edit.getBigInt64(16)) : edit.getInt32(12);
      check(start >= 0, 'Delayed video start');
    }
    let clock = 0;
    const times = deltas.map((delta, i) => {
      const pts = clock + (offsets?.[i] ?? 0) - start;
      clock += delta;
      return pts / scale;
    }).sort((a, b) => a - b);
    check(Math.abs(clock / scale - duration) <= 0.002, 'Track and playback durations differ');
    return { ...timeline(times, clock / scale), rotation };
  }

  // Rebase to the first retained frame, without replacing uneven frame intervals.
  function interval(grid, first, last) {
    if (!grid.indexed || !Number.isInteger(first) || !Number.isInteger(last) ||
        first < 0 || last < first || last >= grid.count) throw Error('Invalid export interval');
    const origin = grid.times[first];
    const times = grid.times.slice(first, last + 1).map(t => t - origin);
    const duration = (grid.times[last + 1] ?? grid.duration) - origin;
    return { times, duration, count: times.length, indexed: true, fps: times.length / duration };
  }

  const api = { timeline, estimate, read, interval };
  if (typeof module !== 'undefined') module.exports = api;
  else root.SwingTime = api;
})(globalThis);
