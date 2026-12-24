'use strict';
const $ = id => document.getElementById(id);
const canvas = $('frame'), ctx = canvas.getContext('2d');
const raw = document.createElement('canvas'), rctx = raw.getContext('2d', { willReadFrequently: true });
const R = SwingReview;
const clips = { own: null, ref: null };
let active = 'own', job = null, retry = null, playback = 0;
const current = () => clips[active];
const target = () => $('target').value;
const status = message => { $('status').textContent = message; };
const hasEdits = c => c.club.size || c.ball.size || c.scale.length || c.metres || Object.keys(c.phases).length;
const green = '#a8ff93';

function controls() {
  const c = current();
  for (const el of document.querySelectorAll('input, select, button')) {
    el.disabled = !!job || (!c && !['ownFile', 'refFile'].includes(el.id));
  }
  $('stop').disabled = !job;
  $('retry').disabled = !!job || !retry;
  $('progress').hidden = !job;
  if (!c || job) return;
  $('fps').disabled = c.grid.indexed || !!hasEdits(c);
  $('undo').disabled = !c.undo[target()].length;
  $('saveReview').disabled = $('loadReview').disabled = $('trim').disabled = !c.grid.indexed;
  $('exportVideo').disabled = !c.grid.indexed || ![...c.club.values()].some(R.reviewed);
  $('auto').disabled = target() === 'scale';
  $('confirmPoint').disabled = $('markAbsent').disabled = $('nextReview').disabled = target() === 'scale';
}

async function processLocal(label, task) {
  if (job) return;
  navigation?.abort();
  current()?.video.pause();
  job = new AbortController();
  const { signal } = job;
  retry = null;
  controls();
  $('progress').removeAttribute('value');
  status(label + '…');
  function progress(n, total) {
    $('progress').max = total;
    $('progress').value = n;
    status(label + ' · ' + n + ' / ' + total);
  }
  try {
    const message = await task(signal, progress);
    status(message);
  } catch (error) {
    status(signal.aborted ? 'Cancelled. No results applied.' : label + ' failed. ' + error.message);
    retry = () => processLocal(label, task);
  } finally {
    job = null; draw(); update();
  }
}
$('stop').onclick = () => job?.abort();
$('retry').onclick = () => retry?.();

function waitFor(video, event, signal, action) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => finish(Error('Decoder timed out')), 10000);
    const done = () => finish();
    const fail = () => finish(Error('Cannot decode this video. Try H.264 MP4'));
    const abort = () => finish(signal.reason);
    function finish(error) {
      clearTimeout(timer);
      video.removeEventListener(event, done);
      video.removeEventListener('error', fail);
      signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve();
    }
    video.addEventListener(event, done);
    video.addEventListener('error', fail);
    signal.addEventListener('abort', abort);
    try { action(); } catch (error) { finish(error); }
  });
}

function loadFile(key, input) {
  const file = input.files[0];
  input.value = '';
  if (!file || (clips[key] && hasEdits(clips[key]) && !confirm('Replace this clip and discard its in-memory review?'))) return;
  processLocal('Reading video', async signal => {
    if (!file.size || (file.type && !file.type.startsWith('video/') && !/\.(mov|mp4|m4v|webm)$/i.test(file.name)))
      throw Error('Choose a video file');
    const video = document.createElement('video');
    video.muted = video.playsInline = true;
    video.preload = 'auto';
    const url = URL.createObjectURL(file);
    try {
      await waitFor(video, 'loadeddata', signal, () => { video.src = url; });
      const { videoWidth: width, videoHeight: height, duration } = video;
      if (!width || !height || !Number.isFinite(duration) || duration <= 0 || duration > 300)
        throw Error('Choose a playable clip up to 5 minutes');
      let grid, warning;
      try { grid = await SwingTime.read(file, width, height, duration); }
      catch (error) { grid = SwingTime.estimate(duration, 30); warning = error.message; }
      signal.throwIfAborted();
      const factor = Math.min(1, 640 / width, 960 / height);
      const clip = {
        video, file, url, width, height, duration, grid, warning, i: 0,
        w: Math.round(width * factor), h: Math.round(height * factor),
        club: new Map(), ball: new Map(), scale: [], metres: '', phases: {}, trim: false,
        undo: { club: [], ball: [], scale: [] }, end: grid.duration
      };
      video.onpause = () => {
        if (current() !== clip || !video.paused) return;
        playback++;
        $('play').textContent = 'Play';
        if (!video.seeking && !job) clip.i = clip.grid.index(video.currentTime);
        draw();
      };
      video.onseeked = () => { if (current() === clip) draw(); };
      video.onerror = () => { if (current() === clip) status('Video decode failed'); };
      if (clips[key]) URL.revokeObjectURL(clips[key].url);
      clips[key] = clip;
      activate(key);
      return grid.indexed ? 'Check orientation, then click the clubhead.' : 'Estimated timing. Set actual FPS before marking.';
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  });
}
$('ownFile').onchange = e => loadFile('own', e.target);
$('refFile').onchange = e => loadFile('ref', e.target);
$('ownClip').onclick = () => activate('own');
$('refClip').onclick = () => activate('ref');

function activate(key) {
  if (!clips[key]) return status('Choose that video first');
  navigation?.abort();
  current()?.video.pause();
  retry = null;
  active = key;
  const c = current();
  $('ownClip').classList.toggle('active', key === 'own');
  $('refClip').classList.toggle('active', key === 'ref');
  $('clipName').textContent = key === 'own' ? 'Your swing' : 'Reference swing';
  $('play').textContent = 'Play';
  $('scaleMetres').value = c.metres;
  $('endTime').value = c.end;
  $('trim').checked = c.trim;
  canvas.width = raw.width = c.w;
  canvas.height = raw.height = c.h;
  status('Pause and click to mark or correct');
  draw(); update();
}

function draw() {
  const c = current();
  if (!c || c.video.readyState < 2 || c.video.seeking) return;
  const { i, w, h } = c;
  ctx.drawImage(c.video, 0, 0, w, h);
  const other = clips[active === 'own' ? 'ref' : 'own'];
  if (other) R.overlay(ctx, other.club, Infinity, '#cbaaff', true);
  for (const [kind, colour] of [['club', green], ['ball', '#ffad56']]) {
    R.overlay(ctx, c[kind], i, colour);
    const p = c[kind].get(i);
    if (p?.state === 'candidate') {
      ctx.fillStyle = '#ffcf5c'; ctx.beginPath(); ctx.arc(p.x * w, p.y * h, 4, 0, 2 * Math.PI); ctx.fill();
    }
    if (R.reviewed(p) || p?.state === 'candidate') {
      ctx.strokeStyle = 'white'; ctx.lineWidth = 2; ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, Math.max(11, w * 0.023), 0, 2 * Math.PI); ctx.stroke();
    }
  }
  ctx.strokeStyle = ctx.fillStyle = '#74c9ff'; ctx.lineWidth = 2;
  for (const p of c.scale) {
    ctx.beginPath(); ctx.arc(p.x * w, p.y * h, 3, 0, 2 * Math.PI); ctx.fill();
  }
  if (c.scale.length === 2) {
    ctx.beginPath(); ctx.moveTo(c.scale[0].x * w, c.scale[0].y * h);
    ctx.lineTo(c.scale[1].x * w, c.scale[1].y * h); ctx.stroke();
  }
  $('seek').value = i;
  $('time').textContent = c.grid.times[i].toFixed(4) + ' s';
  const p = target() === 'scale' ? null : c[target()].get(i);
  const score = p?.confidence ?? p?.score;
  $('frameState').textContent = 'Frame ' + (i + 1) + ' / ' + c.grid.count + ' · ' +
    (target() === 'scale' ? 'Scale line' : p?.reason || p?.state || 'Unmarked') +
    (score === undefined ? '' : ' · ' + p.provider + ' score ' + score.toFixed(2));
}

async function seek(c, i, signal) {
  signal.throwIfAborted();
  c.video.pause();
  c.i = Math.max(0, Math.min(i, c.grid.count - 1));
  const t = c.grid.middle(c.i);
  if (c.video.seeking || Math.abs(c.video.currentTime - t) > 0.00001) {
    await waitFor(c.video, 'seeked', signal, () => { c.video.currentTime = t; });
  }
  signal.throwIfAborted();
  if (c.video.readyState < 2 || c.grid.index(c.video.currentTime) !== c.i) throw Error('Frame seek failed');
  draw();
}
let navigation;
function go(i) {
  navigation?.abort();
  navigation = new AbortController();
  const { signal } = navigation;
  seek(current(), i, signal).catch(error => { if (!signal.aborted) status(error.message); });
}
$('seek').oninput = e => go(Number(e.target.value));
$('prev').onclick = () => go(current().i - 1);
$('next').onclick = () => go(current().i + 1);
$('play').onclick = async () => {
  const c = current(), video = c.video;
  if (!video.paused) return video.pause();
  try {
    await video.play();
    if (current() !== c || video.paused) return;
    $('play').textContent = 'Pause';
    const session = ++playback;
    function tick(now, metadata) {
      if (session !== playback || current() !== c || video.paused) return;
      c.i = c.grid.index(metadata?.mediaTime ?? video.currentTime);
      draw();
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(tick);
      else requestAnimationFrame(tick);
    }
    tick();
  } catch (error) { status(error.message); }
};

$('fps').onchange = e => {
  const c = current();
  if (!c.grid.indexed && !hasEdits(c)) {
    try {
      c.grid = SwingTime.estimate(c.duration, Number(e.target.value));
      c.i = c.grid.index(c.video.currentTime);
      retry = null;
    } catch (error) { status(error.message); }
  }
  update(); draw();
};
$('endTime').onchange = e => { current().end = Number(e.target.value); };
$('target').onchange = () => { retry = null; draw(); update(); };
$('scaleMetres').oninput = e => { current().metres = e.target.value; controls(); };

function editable() {
  const c = current();
  if (!c || job || c.video.seeking || c.video.readyState < 2) return false;
  if (c.video.paused && c.grid.index(c.video.currentTime) !== c.i) {
    go(c.i);
    status('Rechecking frame alignment. Wait for the image, then retry.');
    return false;
  }
  if (!c.video.paused) { c.video.pause(); status('Paused. Check the frame before editing.'); return false; }
  return true;
}
function change(action, point) {
  if (!editable()) return;
  const c = current(), kind = target();
  try {
    if (kind === 'scale') {
      const before = c.scale;
      c.undo.scale.push(() => { c.scale = before; });
      c.scale = before.length === 2 ? [point] : before.concat(point);
    } else c.undo[kind].push(R.edit(c[kind], c.i, action, point));
    retry = null;
    status(action === 'absent' ? 'Not visible. Gap left open.' : 'Reviewed. Step to the next frame.');
    draw(); update();
  } catch (error) { status(error.message); }
}
canvas.addEventListener('click', e => {
  const r = canvas.getBoundingClientRect();
  change('manual', { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
});
$('confirmPoint').onclick = () => change('confirmed');
$('markAbsent').onclick = () => change('absent');
$('undo').onclick = () => {
  if (!editable()) return;
  current().undo[target()].pop()?.();
  retry = null; status('Last edit undone'); draw(); update();
};
$('clearTrack').onclick = () => {
  if (!editable() || !confirm('Clear this target including reviewed marks and gaps?')) return;
  const c = current(), kind = target(), before = c[kind];
  c.undo[kind].push(() => { c[kind] = before; });
  c[kind] = kind === 'scale' ? [] : new Map();
  retry = null; draw(); update();
};
document.querySelectorAll('[data-phase]').forEach(button => {
  button.onclick = () => {
    if (!editable()) return;
    const c = current();
    c.phases[button.dataset.phase] = c.grid.times[c.i];
    update();
  };
});
$('nextReview').onclick = () => {
  const c = current(), items = R.sorted(c[target()]).filter(R.pending);
  if (!items.length) return status('No candidates or explicit gaps to review');
  const item = items.find(p => p.i > c.i) || items[0];
  go(item.i);
  status((item.reason || 'Unverified candidate') + '. Correct, confirm or mark not visible.');
};

function candidates(provider, kind, total) {
  const c = current();
  processLocal(provider.name, async (signal, progress) => {
    const result = await R.run(provider, c, c[kind], signal, (_, n) => {
      if (total) progress(n, total);
      else status('Checking frame ' + n);
    });
    c.undo[kind] = [];
    $('target').value = kind;
    const reason = c[kind].get(result.last)?.reason;
    return result.added + ' candidates · ' + result.gaps + ' gaps · ' + result.skipped +
      ' protected. ' + (reason || 'Review every amber point.');
  });
}
$('auto').onclick = () => {
  if (!editable()) return;
  const c = current(), kind = target(), seed = c[kind].get(c.i);
  if (!R.reviewed(seed)) return status('Click or confirm the starting point first');
  if (!Number.isFinite(c.end) || c.end > c.grid.duration) return status('End time exceeds clip length');
  const end = Math.min(c.grid.index(c.end), c.i + 300);
  if (end <= c.i) return status('Choose a later end time');
  const capture = async (i, signal) => {
    await seek(c, i, signal);
    rctx.drawImage(c.video, 0, 0, c.w, c.h);
    return rctx.getImageData(0, 0, c.w, c.h).data;
  };
  candidates(R.assisted(SwingMatcher, seed, end, capture), kind, end - c.i);
};
$('swingtraceFile').onchange = e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) candidates(R.imported(file, $('threshold').valueAsNumber), 'club');
};

function download(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

$('saveReview').onclick = () => {
  const data = R.archive(current());
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), 'clubhead.review.json');
  status('Review download requested · ' + data.frames.length + ' clubhead marks and source timing.');
};
$('loadReview').onclick = () => $('reviewFile').click();
$('reviewFile').onchange = e => {
  const file = e.target.files[0], c = current();
  e.target.value = '';
  if (!file) return;
  processLocal('Opening review', async signal => {
    if (file.size > 16e6) throw Error('Review exceeds 16 MB');
    const data = JSON.parse(await file.text());
    signal.throwIfAborted();
    const result = R.restore(c, data);
    if (!result.added) return 'No new review marks. Existing marks kept.';
    if (!confirm('Trust this review file? Add ' + result.added +
        ' reviewed clubhead marks, including any invisible frames. Existing reviewed marks stay protected.')) {
      return 'Review unchanged.';
    }
    await seek(c, result.first, signal);
    signal.throwIfAborted();
    const before = c.club;
    c.undo.club.push(() => { c.club = before; });
    c.club = result.merged;
    $('target').value = 'club';
    $('trim').checked = c.trim = true;
    return result.added + ' restored · ' + result.skipped + ' protected. Check the trail before exporting.';
  });
};
$('trim').onchange = e => {
  current().trim = e.target.checked;
  retry = null; update();
};
function reviewedInterval(c) {
  const frames = R.sorted(c.club).filter(R.protectedFrame);
  return frames.length ? [frames[0].i, frames.at(-1).i] : null;
}
$('exportVideo').onclick = () => {
  const c = current();
  processLocal('Rendering', async (signal, progress) => {
    const [first, last] = c.trim ? reviewedInterval(c) : [0, c.grid.count - 1];
    const grid = SwingTime.interval(c.grid, first, last);
    const surface = document.createElement('canvas');
    surface.width = c.width; surface.height = c.height;
    const output = surface.getContext('2d');
    const blob = await SwingExport.render({ ...c, grid }, async (offset, signal) => {
      const i = first + offset;
      await seek(c, i, signal);
      output.drawImage(c.video, 0, 0, c.width, c.height);
      R.overlay(output, c.club, i, green);
      return surface;
    }, signal, progress);
    signal.throwIfAborted();
    download(blob, 'clubhead-reviewed.webm');
    return 'WebM rendered. Check the downloaded video for alignment.';
  });
};

function card(name, c) {
  if (!c) return '<div class="metric"><strong>' + name + '</strong>No video selected</div>';
  const points = [...c.club.values()];
  const p = c.phases;
  const ratio = p.address < p.top && p.top < p.impact ? ((p.top - p.address) / (p.impact - p.top)).toFixed(2) + ':1' : 'mark in order';
  return '<div class="metric"><strong>' + name + '</strong>Reviewed clubhead · ' +
    points.filter(R.reviewed).length + ' / ' + c.grid.count + '<br>Unmarked · ' + (c.grid.count - points.length) +
    '<br>Not visible · ' + points.filter(p => p.state === 'absent').length +
    '<br>Ball marks · ' + [...c.ball.values()].filter(R.reviewed).length +
    '<br>Backswing / downswing · ' + ratio + '</div>';
}
function update() {
  controls();
  const c = current();
  if (!c) return;
  $('seek').max = c.grid.count - 1;
  $('fps').value = Number(c.grid.fps.toFixed(6));
  const span = reviewedInterval(c);
  $('interval').textContent = span ? '· frames ' + (span[0] + 1) + '–' + (span[1] + 1) : '';
  $('metadata').textContent = c.file.name + ' · ' + c.width + ' × ' + c.height + ' · ' + c.duration.toFixed(3) + ' s · ' +
    (c.grid.indexed ? c.grid.fps.toFixed(3) + ' fps average · ' + c.grid.rotation + '° · indexed frames' :
      c.warning + '. Estimated frame grid. Set FPS before editing. Export unavailable.') +
    ' · Save before reloading';
  $('phases').textContent = ['address', 'top', 'impact'].map(k => k + ' ' +
    (Number.isFinite(c.phases[k]) ? c.phases[k].toFixed(4) + ' s' : '—')).join('  ');
  $('results').innerHTML = card('Your swing', clips.own) + card('Reference', clips.ref);
  const items = target() === 'scale' ? [] : [...c[target()].values()];
  $('reviewState').textContent = items.filter(p => p.state === 'candidate').length + ' raw candidates · ' +
    items.filter(p => p.state === 'gap').length + ' gaps to review';
  $('coach').textContent = 'Review the clubhead through impact one frame at a time. Amber candidates can drift. ' +
    'Gaps break the path. The purple reference shows the full reviewed path scaled to this frame. ' +
    'Phase times use playback seconds. Physical speed, spin and carry are unavailable.';
}
update();
