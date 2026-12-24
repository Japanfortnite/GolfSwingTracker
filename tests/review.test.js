const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../review');
const T = require('../timeline');
const E = require('../export');
const grid = T.timeline(Array.from({ length: 8 }, (_, i) => i / 30), 8 / 30);
const clip = { file: { name: 'test.mp4', size: 300 }, width: 160, height: 90, grid };
const metadata = { ...clip.file, width: 160, height: 90, fps: 30, duration: grid.duration };
const sample = i => ({ t: i / 30, x: 0.25, y: 0.75, confidence: 0.7 });
const json = (samples, video = metadata, schema = 'swingtrace-candidates-v1') =>
  R.imported(new Blob([JSON.stringify({ schema, video, samples })]), 0.5);
function run(provider, track = new Map(), controller = new AbortController(), progress = () => {}) {
  return R.run(provider, clip, track, controller.signal, progress);
}

test('frame starts, centers, boundaries and last frame at ordinary and high FPS', () => {
  for (const fps of [24, 25, 30000 / 1001, 30, 50, 60, 120, 240]) {
    const g = T.estimate(1, fps);
    g.times.forEach((t, i) => {
      assert.equal(g.index(t), i);
      assert.equal(g.index(g.middle(i)), i);
    });
    assert.equal(g.index(1), g.count - 1);
  }
  assert.throws(() => T.estimate(1, NaN));
  assert.throws(() => T.estimate(1, 241));
  assert.throws(() => T.timeline([0, 0.01, 0.01], 0.05));
  assert.throws(() => T.timeline([0, 0.02], 0.01));
});

test('VFR keeps the longer frame and rejects legacy average FPS', async () => {
  const grid = T.timeline([0, 0.03, 0.08, 0.1], 4 / 30);
  assert.equal(grid.index(0.079), 1);
  assert.equal(grid.index(0.08), 2);
  const m = { ...metadata, duration: grid.duration, rotation: 0 };
  const track = new Map();
  const apply = provider => R.run(provider, { ...clip, grid }, track, new AbortController().signal, () => {});
  await assert.rejects(apply(json([sample(0)], m)), /constant FPS/);
  await apply(json([{ ...sample(0), t: 0.08 }], m, 'clubhead-candidates-v1'));
  assert.equal(track.get(2).state, 'candidate');
  await assert.rejects(apply(json([{ ...sample(0), t: 0.075 }], m, 'clubhead-candidates-v1')), /aligned/);
});

test('quarter turns, normalized scaling and rotated import', async () => {
  const expected = [[40, 27], [112, 22.5], [120, 63], [48, 67.5]];
  for (const [n, [x, y]] of expected.entries()) {
    const p = R.pixel(R.upright(0.25, 0.3, n * 90), 160, 90);
    assert.ok(Math.hypot(p.x - x, p.y - y) < 1e-9);
  }
  const track = new Map();
  await run(json([sample(0)], { ...metadata, width: 90, height: 160, rotation: 90 }, 'clubhead-candidates-v1'), track);
  assert.deepEqual(R.pixel(track.get(0), 640, 360), { x: 160, y: 90 });
  assert.throws(() => R.upright(1, 1, 45));
  await assert.rejects(T.read(new Blob(['malformed']), 100, 100, 1));
});

test('review, override, undo and reimport keep all three protected states', async () => {
  const track = new Map();
  await run(json([0, 1, 2, 3].map(sample)), track);
  R.edit(track, 0, 'confirmed');
  R.edit(track, 1, 'manual', { x: 0.8, y: 0.1 });
  R.edit(track, 2, 'absent');
  const undo = R.edit(track, 2, 'manual', { x: 0, y: 0 });
  assert.equal(track.get(2).state, 'manual');
  undo();
  const result = await run(json([0, 1, 2, 3].map(i => ({ ...sample(i), confidence: 0.2 }))), track);
  assert.equal(result.skipped, 3);
  assert.deepEqual(R.sorted(track).map(p => p.state), ['confirmed', 'manual', 'absent', 'gap']);
  assert.equal(track.get(1).x, 0.8);
  assert.throws(() => R.edit(track, 3, 'confirmed'));
  await run(json([{ ...sample(3), confidence: 0.5 }, { t: 4 / 30, x: null }]), track);
  assert.equal(track.get(3).state, 'candidate');
  assert.equal(track.get(4).state, 'gap');
});

test('malformed provider, mismatches and partial failures never commit', async () => {
  const track = new Map();
  for (const bad of [{ confidence: 1.1 }, { confidence: null }, { x: -1 }, { t: 0 }, { t: 1 }]) {
    await assert.rejects(run(json([sample(0), { ...sample(1), ...bad }]), track));
    assert.equal(track.size, 0);
  }
  for (const bad of [{ name: 'other' }, { height: 100 }, { fps: 60 }, { duration: null }]) {
    await assert.rejects(run(json([sample(0)], { ...metadata, ...bad }), track));
  }
  await assert.rejects(run({ async *frames() {
    yield { i: 0, state: 'gap', reason: 'miss' };
    throw Error('worker unavailable');
  } }, track), /worker unavailable/);
  assert.equal(track.size, 0);
});

test('cancellation discards staged imports and an in-flight assist', async () => {
  const track = new Map(), controller = new AbortController();
  await assert.rejects(run(json([sample(0), sample(1)]), track, controller, () => controller.abort()), /abort/i);
  assert.equal(track.size, 0);
  const stop = new AbortController();
  const provider = R.assisted({ patch: () => ({}) }, { state: 'manual', i: 0 }, 2, async i => {
    if (i === 1) stop.abort();
  });
  await assert.rejects(run(provider, track, stop), /abort/i);
  assert.equal(track.size, 0);
});

test('overlay only connects adjacent reviewed frames up to current time', () => {
  const track = new Map();
  for (const i of [0, 1, 3, 5, 6]) R.edit(track, i, 'manual', { x: i / 10, y: 0.5 });
  track.set(2, { state: 'candidate' });
  const lines = [], dots = [];
  const ctx = { canvas: { width: 100, height: 80 }, save() {}, restore() {}, beginPath() {},
    stroke() {}, fill() {}, moveTo() {}, lineTo: x => lines.push(x), arc: x => dots.push(x) };
  R.overlay(ctx, track, 4, 'green');
  assert.deepEqual(lines, [10]);
  assert.deepEqual(dots, []);
  R.overlay(ctx, track, 6, 'green');
  assert.deepEqual(lines, [10, 10, 60]);
  assert.deepEqual(dots, [60]);
});

test('export rejects estimated timing, excess work and missing/reordered output', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(E.render({ ...clip, grid: T.estimate(1, 30) }, null, signal), /timing/);
  await assert.rejects(E.render({ ...clip, height: 4000, width: 4000 }, null, signal), /limit/);
  const chunks = grid.times.map(t => ({ timestamp: Math.round(t * 1e6), key: true, data: new Uint8Array(2) }));
  assert.equal(E.mux(160, 90, grid, chunks).type, 'video/webm');
  assert.throws(() => E.mux(160, 90, grid, chunks.slice(1)), /Missing/);
  assert.throws(() => E.mux(160, 90, grid, chunks.reverse()), /mistimed/);
});

test('scoring includes missed labels, false positives, confidence gaps and per-frame error', async () => {
  const score = require('./score');
  const frames = grid.times.map((t, i) => ({ t, visible: i < 4, x: 0.5, y: 0.75 }));
  const results = { video: metadata, samples: [sample(0), sample(1), { ...sample(2), confidence: 0.2 }, sample(4)],
    schema: 'swingtrace-candidates-v1', processingSeconds: 2 };
  const report = await score({ video: metadata, frames }, results);
  assert.equal(report.visibleCoverage, 0.5);
  assert.equal(report.hiddenFalsePositiveRate, 0.25);
  assert.equal(report.gapRate, 5 / 8);
  assert.equal(report.p95ErrorPx, 40);
  assert.equal(report.perFrame[0].errorPx, 40);
  assert.equal(report.perFrame[2].errorPx, null);
  assert.equal(report.processingSeconds, 2);
});

test('patch provider stops on an uncertain frame or protected mark', async () => {
  const make = () => R.assisted({ patch: () => ({}), match: (_, i) => i === 2
    ? { ok: false, reason: 'ambiguous' } : { ok: true, x: 30, y: 21, score: 0.92 } },
  { i: 0, x: 0.1, y: 0.1, state: 'manual' }, 7, async i => i);
  const track = new Map();
  const apply = () => R.run(make(), { ...clip, w: 300, h: 210 }, track, new AbortController().signal, () => {});
  assert.equal((await apply()).last, 2);
  assert.equal(track.get(1).x, 0.1);
  assert.equal(track.get(2).reason, 'ambiguous');
  R.edit(track, 1, 'absent');
  assert.equal((await apply()).skipped, 1);
  assert.equal(track.get(1).state, 'absent');
});

test('QuickTime version-zero composition offsets may be negative, ISO version-zero stays unsigned', async () => {
  function words(...values) {
    const b = Buffer.alloc(4 * values.length);
    values.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4));
    return b;
  }
  function box(tag, ...parts) {
    const body = Buffer.concat(parts);
    return Buffer.concat([words(body.length + 8), Buffer.from(tag), body]);
  }
  const tkhd = box('tkhd', Buffer.alloc(40),
    words(0, 65536, 0, -65536, 0, 0, 0, 0, 0x40000000, 1920 << 16, 1080 << 16));
  const mdhd = box('mdhd', words(0, 0, 0, 600, 40));
  const hdlr = box('hdlr', words(0, 0), Buffer.from('vide'));
  const stts = box('stts', words(0, 1, 4, 10));
  const ctts = box('ctts', words(0, 4, 1, 0, 1, 20, 1, -10, 1, -10));
  const mdia = box('mdia', mdhd, hdlr, box('minf', box('stbl', stts, ctts)));
  const movie = box('moov', box('trak', tkhd, mdia));
  const read = brand => T.read(new Blob([box('ftyp', Buffer.from(brand)), movie]), 1080, 1920, 40 / 600);
  const qt = await read('qt  ');
  assert.equal(qt.rotation, 90);
  assert.deepEqual(qt.times, [0, 10 / 600, 20 / 600, 30 / 600]);
  await assert.rejects(read('isom'), /frame times/);
});

test('clip interval retains irregular durations, including last frame', () => {
  const grid = T.timeline([0, 0.01, 0.03, 0.04, 0.05], 0.07);
  const segment = T.interval(grid, 1, 3);
  assert.deepEqual(segment.times.map(t => Math.round(t * 1000)), [0, 20, 30]);
  assert.equal(segment.duration, 0.04);
  assert.equal(Math.round(T.interval(grid, 4, 4).duration * 1000), 20);
  assert.throws(() => T.interval(grid, 3, 1));
  assert.throws(() => T.interval(T.estimate(1, 60), 1, 12));
});

test('review archive excludes guesses and restores without overwriting protected marks', () => {
  const club = new Map();
  for (const i of [0, 1, 2, 3]) R.edit(club, i, 'manual', { x: 0.1, y: 0.2 });
  R.edit(club, 4, 'absent');
  club.set(5, { i: 5, state: 'candidate', x: 0.4, y: 0.5 });
  const data = JSON.parse(JSON.stringify(R.archive({ ...clip, club })));
  assert.equal(data.frames.length, 5);
  const other = new Map([
    [0, { i: 0, state: 'absent' }],
    [1, { i: 1, state: 'manual', x: 0.9, y: 0.9 }],
    [2, { i: 2, state: 'confirmed', x: 0.8, y: 0.8 }]
  ]);
  const c = { ...clip, club: other };
  const restored = R.restore(c, data);
  assert.equal(restored.added, 2);
  assert.equal(restored.skipped, 3);
  assert.equal(restored.first, 3);
  assert.equal(restored.merged.get(4).state, 'absent');
  for (const [i, mark] of other) assert.equal(restored.merged.get(i), mark);
  assert.throws(() => R.restore(c, { ...data, times: data.times.map(t => t + 0.001) }));
  assert.throws(() => R.restore(c, { ...data, frames: [...data.frames, club.get(5)] }));
  assert.throws(() => R.restore(c, { ...data, frames: [{ i: 0, state: 'manual', x: -1, y: 0.5 }] }));
  assert.equal(other.size, 3);
});

test('sparse scoring counts explicit misses and rejects samples without a label', async () => {
  const score = require('./score');
  const club = new Map();
  for (const i of [0, 1, 2, 3]) R.edit(club, i, 'manual', { x: 0.25, y: 0.75 });
  R.edit(club, 4, 'absent');
  const labels = R.archive({ ...clip, club });
  const results = { schema: 'clubhead-candidates-v1', video: labels.video, samples: [
    sample(0), { ...sample(1), x: 0.5 }, { t: 2 / 30, x: null }, sample(4)
  ] };
  const report = await score(labels, results, 0.5, true);
  assert.equal(report.frames, 4);
  assert.equal(report.medianErrorPx, 20);
  assert.equal(report.falsePositives, 1);
  assert.equal(report.gapRate, 0.25);
  assert.deepEqual(report.perFrame.map(p => p.i), [0, 1, 2, 4]);
  results.samples.push(sample(5));
  await assert.rejects(score(labels, results, 0.5, true), /No review label/);
});
