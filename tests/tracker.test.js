const test = require('node:test');
const assert = require('node:assert/strict');
const tracker = require('../tracker');
const W = 160, H = 140;
function frame(objects, light = 0) {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < a.length; i += 4) { a[i] = a[i + 1] = a[i + 2] = 90 + light; a[i + 3] = 255; }
  for (const [x, y] of objects) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const v = 25 + ((dx + 4) * 37 + (dy + 4) * 61 + (dx + 4) * (dy + 4) * 19) % 180 + light;
    const i = ((y + dy) * W + x + dx) * 4;
    a[i] = a[i + 1] = a[i + 2] = v;
  }
  return a;
}
test('tracks a distinctive moving patch', () => {
  const a = frame([[40, 60]]), b = frame([[53, 60]]);
  const r = tracker.match(a, b, W, H, { x: 40, y: 60 }, tracker.patch(a, W, H, 40, 60));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(Math.hypot(r.x - 53, r.y - 60) <= 1, JSON.stringify(r));
});
test('rejects a static patch instead of claiming motion', () => {
  const a = frame([[40, 60]]);
  const r = tracker.match(a, a, W, H, { x: 40, y: 60 }, tracker.patch(a, W, H, 40, 60));
  assert.equal(r.ok, false);
});
test('rejects ambiguous duplicate patches', () => {
  const a = frame([[40, 60]]), b = frame([[55, 60], [100, 60]]);
  const r = tracker.match(a, b, W, H, { x: 40, y: 60 }, tracker.patch(a, W, H, 40, 60));
  assert.equal(r.ok, false);
});
test('rejects low contrast', () => {
  const a = frame([]), t = tracker.patch(a, W, H, 40, 60);
  assert.equal(tracker.match(a, a, W, H, { x: 40, y: 60 }, t).ok, false);
});
test('finds a moving patch under a uniform light shift', () => {
  const a = frame([[40, 60]]), b = frame([[55, 60]], 12);
  const r = tracker.match(a, b, W, H, { x: 40, y: 60 }, tracker.patch(a, W, H, 40, 60));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(Math.hypot(r.x - 55, r.y - 60) <= 1, JSON.stringify(r));
});
