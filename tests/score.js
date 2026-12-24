// Offline evaluation. Labels must be independent, exhaustive and display-oriented.
'use strict';
const fs = require('node:fs');
const R = require('../review');
const T = require('../timeline');

async function score(labels, results, threshold = 0.5, sampled = false) {
  const { video } = labels;
  let { frames } = labels;
  if (!Array.isArray(frames) || !video || !Number.isInteger(video.width) ||
      !Number.isInteger(video.height) || video.width <= 0 || video.height <= 0)
    throw Error('Expected video metadata and exhaustive frame labels');
  if (sampled && labels.schema !== 'clubhead-review-v1') throw Error('Sample mode needs a saved review');
  const grid = T.timeline(sampled ? labels.times : frames.map(f => f.t), video.duration);
  const clip = { file: video, width: video.width, height: video.height, grid };
  const track = new Map();
  const data = new Blob([JSON.stringify(results)]);
  await R.run(R.imported(data, threshold), clip, track, new AbortController().signal, () => {});
  if (sampled) {
    const { merged } = R.restore({ ...clip, club: new Map() }, labels);
    frames = R.sorted(track).map(({ i }) => {
      const mark = merged.get(i);
      if (!mark) throw Error('No review label at sampled frame ' + i);
      return { ...mark, t: grid.times[i], visible: R.reviewed(mark) };
    });
  }
  let visible = 0, located = 0, falsePositives = 0, gaps = 0;
  const errors = [];
  const perFrame = frames.map((f, index) => {
    const i = sampled ? f.i : index;
    const p = track.get(i);
    const detected = p?.state === 'candidate';
    if (!detected) gaps++;
    let errorPx = null;
    if (f.visible === true) {
      visible++;
      R.upright(f.x, f.y, 0);
      if (detected) {
        located++;
        errorPx = Math.hypot((f.x - p.x) * video.width, (f.y - p.y) * video.height);
        errors.push(errorPx);
      }
    } else if (f.visible === false) {
      if (detected) falsePositives++;
    } else throw Error('Every frame needs an explicit visibility label');
    return { i, t: f.t, visible: f.visible, detected, score: p?.confidence, errorPx, reason: p ? p.reason : 'No sample' };
  });
  errors.sort((a, b) => a - b);
  const percentile = n => errors[Math.ceil(n * errors.length) - 1] ?? null;
  const hidden = frames.length - visible;
  const middle = Math.floor(errors.length / 2);
  const median = errors.length ? (errors[middle] + errors[Math.floor((errors.length - 1) / 2)]) / 2 : null;
  return {
    scope: sampled ? 'Sampled frames only, including explicit misses' : 'All labeled frames',
    condition: labels.condition, threshold, frames: frames.length, visible, hidden,
    visibleCoverage: visible ? located / visible : null, visibleMisses: visible - located,
    falsePositives, hiddenFalsePositiveRate: hidden ? falsePositives / hidden : null,
    gaps, gapRate: gaps / frames.length, medianErrorPx: median, p95ErrorPx: percentile(0.95),
    processingSeconds: Number.isFinite(results.processingSeconds) ? results.processingSeconds : null,
    perFrame
  };
}
module.exports = score;
if (require.main === module) {
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const [, , labels, results, threshold = '0.5'] = process.argv;
  Promise.resolve().then(() => score(read(labels), read(results), Number(threshold), process.argv.includes('--sampled')))
    .then(report => console.log(JSON.stringify(report, null, 2)))
    .catch(error => { console.error('Evaluation failed:', error.message); process.exitCode = 1; });
}
