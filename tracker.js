(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SwingMatcher = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const R = 4;
  const gray = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  function patch(data, w, h, x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x < R || y < R || x >= w - R || y >= h - R) return null;
    const values = [];
    for (let dy = -R; dy <= R; dy += 2)
      for (let dx = -R; dx <= R; dx += 2) values.push(gray(data, ((y + dy) * w + x + dx) * 4));
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const centered = values.map(v => v - mean);
    return { centered, energy: centered.reduce((a, v) => a + v * v, 0) };
  }
  function correlation(a, b) {
    if (!a || !b || a.energy < 300 || b.energy < 300) return -1;
    let dot = 0;
    for (let i = 0; i < a.centered.length; i++) dot += a.centered[i] * b.centered[i];
    return dot / Math.sqrt(a.energy * b.energy);
  }
  function change(prev, next, w, h, x, y) {
    if (!prev || x < R || y < R || x >= w - R || y >= h - R) return 0;
    let sum = 0, n = 0;
    for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) {
      const i = ((y + dy) * w + x + dx) * 4;
      sum += Math.abs(gray(prev, i) - gray(next, i)); n++;
    }
    return sum / n;
  }
  function match(prev, next, w, h, point, template) {
    if (!template || template.energy < 300) return { ok: false, reason: 'Low contrast around the point' };
    const radius = 72, cx = Math.round(point.x), cy = Math.round(point.y), candidates = [];
    for (let y = Math.max(R, cy - radius); y <= Math.min(h - R - 1, cy + radius); y++)
      for (let x = Math.max(R, cx - radius); x <= Math.min(w - R - 1, cx + radius); x++) {
        const score = correlation(template, patch(next, w, h, x, y));
        if (score >= 0) candidates.push({ x, y, score });
      }
    candidates.sort((a, b) => b.score - a.score);
    if (!candidates.length) return { ok: false, reason: 'No usable match' };
    const best = candidates[0];
    const rival = candidates.find(c => Math.hypot(c.x - best.x, c.y - best.y) >= 10);
    const margin = rival ? best.score - rival.score : 1;
    const movement = change(prev, next, w, h, best.x, best.y);
    if (best.score < 0.82) return { ok: false, reason: 'Appearance changed or blurred' };
    if (margin < 0.05) return { ok: false, reason: 'Several locations look similar' };
    if (Math.abs(best.x - cx) >= radius - 1 || Math.abs(best.y - cy) >= radius - 1)
      return { ok: false, reason: 'Match reached the search boundary' };
    if (movement < 3) return { ok: false, reason: 'Match may be stationary background' };
    return { ok: true, x: best.x, y: best.y, score: best.score, margin, movement };
  }
  return { patch, match };
});
