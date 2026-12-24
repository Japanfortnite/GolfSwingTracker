(function (root) {
  'use strict';
  const unit = n => Number.isFinite(n) && n >= 0 && n <= 1;
  const reviewed = p => p?.state === 'manual' || p?.state === 'confirmed';
  const protectedFrame = p => reviewed(p) || p?.state === 'absent';
  const pending = p => p?.state === 'candidate' || p?.state === 'gap';
  const sorted = track => [...track.values()].sort((a, b) => a.i - b.i);
  const pixel = (p, width, height) => ({ x: p.x * width, y: p.y * height });
  function upright(x, y, rotation) {
    if (!unit(x) || !unit(y)) throw Error('Expected normalized coordinates');
    switch (rotation) {
      case 0: return { x, y };
      case 90: return { x: 1 - y, y: x };
      case 180: return { x: 1 - x, y: 1 - y };
      case 270: return { x: y, y: 1 - x };
      default: throw Error('Unsupported rotation');
    }
  }

  function edit(track, i, action, point) {
    const before = track.get(i);
    if (action === 'manual') track.set(i, { i, state: action, ...upright(point.x, point.y, 0) });
    else if (action === 'absent') track.set(i, { i, state: action });
    else if (action === 'confirmed' && before?.state === 'candidate') track.set(i, { ...before, state: action });
    else throw Error('Select an amber candidate or click to correct');
    return () => before ? track.set(i, before) : track.delete(i);
  }

  // Keep the timeline even for an empty review, so a detector can use the
  // original presentation times without ever receiving the video from the UI.
  function archive(c) {
    if (!c.grid.indexed) throw Error('Saving a review requires indexed timing');
    const frames = sorted(c.club).filter(protectedFrame).map(({ i, state, x, y }) =>
      state === 'absent' ? { i, state } : { i, state, x, y });
    return {
      schema: 'clubhead-review-v1',
      video: { name: c.file.name, size: c.file.size, width: c.width, height: c.height,
        duration: c.grid.duration, rotation: 0 },
      times: c.grid.times, frames
    };
  }

  function restore(c, data) {
    const v = data?.video, grid = c.grid;
    if (!grid.indexed || data?.schema !== 'clubhead-review-v1' || !v ||
        v.name !== c.file.name || v.size !== c.file.size || v.width !== c.width ||
        v.height !== c.height || v.rotation !== 0 || v.duration !== grid.duration ||
        !Array.isArray(data.times) || data.times.length !== grid.count ||
        data.times.some((t, i) => t !== grid.times[i]) || !Array.isArray(data.frames) ||
        data.frames.length > grid.count) throw Error('Review does not match this indexed video');
    const merged = new Map(c.club);
    let last = -1, first, added = 0;
    for (const p of data.frames) {
      if (!Number.isInteger(p?.i) || p.i <= last || p.i >= grid.count || !protectedFrame(p))
        throw Error('Invalid review frame');
      last = p.i;
      const mark = { i: p.i, state: p.state };
      if (reviewed(p)) Object.assign(mark, upright(p.x, p.y, 0));
      else if (p.x != null || p.y != null) throw Error('Invisible frames cannot have a position');
      if (protectedFrame(c.club.get(p.i))) continue;
      merged.set(p.i, mark);
      first ??= p.i;
      added++;
    }
    return { merged, first, added, skipped: data.frames.length - added };
  }

  // Each provider emits normalized display positions or explicit gaps in frame order.
  // Collect first so failure, cancellation and malformed tails leave the track intact.
  async function run(provider, clip, track, signal, progress) {
    const staged = new Map();
    let last = -1, gaps = 0, skipped = 0;
    signal.throwIfAborted();
    for await (const p of provider.frames(clip, signal)) {
      signal.throwIfAborted();
      if (!Number.isInteger(p.i) || p.i <= last || p.i >= clip.grid.count ||
          !(p.state === 'gap' && p.reason || p.state === 'candidate' && unit(p.x) && unit(p.y) &&
            (p.confidence === undefined || unit(p.confidence)))) throw Error('Invalid provider frame');
      last = p.i;
      if (protectedFrame(track.get(p.i))) {
        skipped++;
        if (provider.stopAtReviewed) break;
      } else {
        staged.set(p.i, { ...p, provider: provider.name });
        if (p.state === 'gap') gaps++;
      }
      progress(p.i, staged.size + skipped);
    }
    signal.throwIfAborted();
    if (last < 0) throw Error('No frames in this range');
    for (const [i, p] of staged) {
      if (!protectedFrame(track.get(i))) track.set(i, p);
    }
    return { added: staged.size - gaps, gaps, skipped, last };
  }

  // SwingTrace v1 uses frame / FPS. Generic imports supply original presentation times.
  function imported(file, threshold) {
    return {
      name: 'Local JSON',
      async *frames(clip, signal) {
        if (file.size > 16e6 || !unit(threshold)) throw Error('Check file size (16 MB max) and threshold');
        const data = JSON.parse(await file.text());
        signal.throwIfAborted();
        const legacy = data?.schema === 'swingtrace-candidates-v1';
        const m = data?.video, samples = data?.samples, grid = clip.grid;
        if ((!legacy && data?.schema !== 'clubhead-candidates-v1') || !m ||
            !Array.isArray(samples) || !samples.length || samples.length > grid.count)
          throw Error('Invalid candidate file or sample count');
        const rotation = legacy ? 0 : m.rotation;
        const swap = rotation === 90 || rotation === 270;
        if (m.name !== clip.file.name || m.size !== clip.file.size ||
            (swap ? m.height : m.width) !== clip.width || (swap ? m.width : m.height) !== clip.height ||
            !Number.isFinite(m.duration) || Math.abs(m.duration - grid.duration) > 0.002 ||
            ![0, 90, 180, 270].includes(rotation)) throw Error('Check source video, duration and orientation');
        if (!legacy && !grid.indexed) throw Error('Timed import needs an indexed clip');
        if (legacy && (!Number.isFinite(m.fps) || m.fps < 1 || m.fps > 240 ||
            grid.times.some((t, i) => Math.abs(t - i / m.fps) > 0.1 / m.fps)))
          throw Error('SwingTrace requires matching constant FPS');
        samples.sort((a, b) => a.t - b.t);
        let n = 0;
        for (const s of samples) {
          if (++n % 256 === 0) await new Promise(resolve => setTimeout(resolve, 0));
          const t = s.t;
          if (!Number.isFinite(t) || t < 0 || t >= grid.duration) throw Error('Invalid sample time');
          const i = grid.index(t + (legacy ? 0.1 / m.fps : 0.00001));
          if (Math.abs(t - grid.times[i]) > (legacy ? 0.1 / m.fps : 0.00001))
            throw Error('Sample not aligned to a frame start');
          if (s.x === null) {
            if (s.y != null) throw Error('Incomplete coordinate pair');
            yield { i, state: 'gap', reason: 'No unambiguous detection' };
          } else {
            const point = upright(s.x, s.y, rotation);
            if (!unit(s.confidence)) throw Error('Missing or invalid confidence');
            if (s.confidence < threshold) yield { i, state: 'gap', reason: 'Below threshold', confidence: s.confidence };
            else yield { i, state: 'candidate', ...point, confidence: s.confidence };
          }
        }
      }
    };
  }

  function assisted(matcher, seed, end, capture) {
    return {
      name: 'Patch matcher', stopAtReviewed: true,
      async *frames(clip, signal) {
        if (!reviewed(seed)) throw Error('Click or confirm a visible starting point first');
        const { w, h } = clip;
        let point = pixel(seed, w, h), previous = await capture(seed.i, signal);
        const template = matcher.patch(previous, w, h, point.x, point.y);
        if (!template) throw Error('Choose a point away from the edge');
        for (let i = seed.i + 1; i <= end; i++) {
          const next = await capture(i, signal);
          signal.throwIfAborted();
          const found = matcher.match(previous, next, w, h, point, template);
          if (!found.ok) { yield { i, state: 'gap', reason: found.reason }; return; }
          yield { i, state: 'candidate', x: found.x / w, y: found.y / h, score: found.score };
          point = found; previous = next;
        }
      }
    };
  }

  function overlay(ctx, track, until, colour, reference = false) {
    const { width, height } = ctx.canvas;
    const size = Math.max(1, Math.min(width, height) / 320);
    ctx.save();
    ctx.lineWidth = 2 * size; ctx.strokeStyle = ctx.fillStyle = colour;
    if (reference) ctx.setLineDash([7 * size, 5 * size]);
    ctx.beginPath();
    for (const [i, p] of track) {
      if (i > until || !reviewed(p)) continue;
      const prev = track.get(i - 1);
      if (reviewed(prev)) {
        ctx.moveTo(prev.x * width, prev.y * height);
        ctx.lineTo(p.x * width, p.y * height);
      }
    }
    ctx.stroke();
    const point = track.get(until);
    if (!reference && reviewed(point)) {
      ctx.beginPath(); ctx.arc(point.x * width, point.y * height, 4 * size, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  const api = { run, imported, assisted, reviewed, protectedFrame, pending, sorted, pixel, upright, edit, overlay,
    archive, restore };
  if (typeof module !== 'undefined') module.exports = api;
  else root.SwingReview = api;
})(globalThis);
