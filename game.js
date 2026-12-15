// PROTOTYPE - NOT FOR PRODUCTION
// Curve Kick: the game itself (moved out of index.html so the page can forbid any inline script).
'use strict';
// Curve Kick: a two-player penalty duel. The keeper picks a dive spot in secret, the striker swipes
// a shot, and a bent swipe curves it. Play vs the computer, pass one phone, or use two phones
// through the home server (server.py).

// ---- Built to be checked ----------------------------------------------------------------
const params = new URLSearchParams(location.search);
const tune = new Proxy({}, { get: (_, k) => CONFIG[k].value }); // live: tune.speed is CONFIG.speed.value
const STEP = 1 / 60;            // simulation step in seconds; motion is per second, never per frame
const W = 1280, H = 720;        // logical size
const FONT = '"Trebuchet MS", "Arial Rounded MT Bold", Verdana, sans-serif';
const TITLE = 'Curve Kick';
const KEY_HELP = 'Keys: 1-6 dive  ·  arrows aim  ·  A / D curve  ·  Space shoot  ·  P pause  ·  M mute';
const clock = window.GAME_CLOCK || { now: () => performance.now() / 1000 }; // a check may inject one
const CHEAP = params.get('render') === 'cheap';
let seed;
function rng() { // mulberry32; every gameplay random call reads this, never Math.random
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const events = [];

// ---- Screen ---------------------------------------------------------------------------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const ui = document.getElementById('ui');
function fit() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  const r = s * (devicePixelRatio || 1);
  canvas.width = Math.round(W * r); canvas.height = Math.round(H * r);
  canvas.style.width = Math.round(W * s) + 'px'; canvas.style.height = Math.round(H * s) + 'px';
  const top = Math.max(0, Math.floor((innerHeight - H * s) / 2));
  canvas.style.marginTop = top + 'px';
  ui.style.left = Math.max(0, (innerWidth - W * s) / 2) + 'px'; ui.style.top = top + 'px';
  ui.style.transform = `scale(${s})`;
  ctx.setTransform(r, 0, 0, r, 0, 0); ctx.imageSmoothingEnabled = true;
}
addEventListener('resize', fit); fit();
function text(s, x, y, size, c, align = 'center', bold = false) {
  ctx.fillStyle = c; ctx.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`; ctx.textAlign = align;
  ctx.textBaseline = 'middle'; ctx.fillText(s, x, y);
}
/** Bold text with a dark outline: readable over grass, sky and crowd. */
function textO(s, x, y, size, c, align = 'center', line = '#14213d') {
  ctx.font = `bold ${size}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, size / 7); ctx.strokeStyle = line;
  ctx.strokeText(s, x, y); ctx.fillStyle = c; ctx.fillText(s, x, y);
}
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = t => 1 - (1 - t) * (1 - t);

// ---- Full screen (the button sits bottom-left on every screen) ----------------------------
const FS = { x: 44, y: 676, r: 28 };
const fsAble = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
function toggleFull() {
  if (isFull()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) return;
  if (navigator.userActivation && !navigator.userActivation.isActive) return; // only from a real tap or key
  const p = req.call(el, { navigationUI: 'hide' });
  const lock = () => { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); };
  if (p && p.then) p.then(lock).catch(() => {}); else lock();
}
addEventListener('fullscreenchange', fit);

// ---- Input: keys by position (event.code), OS key repeat ignored ------------------------
const down = new Set(), hit = new Set();
const pressed = code => hit.has(code);
addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return; // typing a name
  startAudio();
  if (scene === 'start') { e.preventDefault(); beginFromStart(); return; } // the key press itself opens full screen
  if (!e.repeat) { down.add(e.code); hit.add(e.code); }
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', e => down.delete(e.code));
addEventListener('pointerdown', () => startAudio());
addEventListener('blur', () => down.clear());

// Touch and mouse: a short press is a tap, a longer drag is a swipe (logical coordinates).
const taps = [], swipes = [];
let drag = null;
function toL(e) {
  const b = canvas.getBoundingClientRect();
  return { x: (e.clientX - b.left) / b.width * W, y: (e.clientY - b.top) / b.height * H };
}
canvas.addEventListener('pointerdown', e => {
  e.preventDefault(); startAudio();
  drag = { pts: [toL(e)] };
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* fine */ }
});
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = toL(e), l = drag.pts[drag.pts.length - 1];
  if (Math.hypot(p.x - l.x, p.y - l.y) > 3) drag.pts.push(p);
});
canvas.addEventListener('pointerup', e => {
  if (!drag) return;
  const p = toL(e), d = drag; drag = null; d.pts.push(p);
  const a = d.pts[0];
  if (scene === 'start') { beginFromStart(); return; }
  if (Math.hypot(p.x - a.x, p.y - a.y) < tune.minSwipe) {
    // full screen must start inside the touch itself, so it is handled here, not in the step
    if (scene === 'title' && fsAble && !isFull() && e.pointerType === 'touch' && MENU.some(b => inBtn(b, a))) toggleFull();
    if (fsAble && Math.hypot(a.x - FS.x, a.y - FS.y) < FS.r + 10) { toggleFull(); return; }
    taps.push(a);
  } else swipes.push(d.pts);
});
canvas.addEventListener('pointercancel', () => { drag = null; });

// ---- Audio: started on first input, mute on M --------------------------------------------
let audio = null, muted = false;
function startAudio() {
  if (!audio) {
    const ac = window.GAME_AUDIO || new (window.AudioContext || window.webkitAudioContext)();
    const out = ac.createGain(); out.gain.value = muted ? 0 : tune.volume;
    out.connect(ac.destination);
    const buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = buf.getChannelData(0);
    let n = 12345; // noise for the crowd; sound only, not gameplay
    for (let i = 0; i < d.length; i++) { n = (n * 1103515245 + 12345) & 0x7fffffff; d[i] = n / 0x3fffffff - 1; }
    audio = { ac, out, noise: buf };
  }
  if (audio.ac.state === 'suspended') audio.ac.resume();
}
function setMuted(m) { muted = m; if (audio) audio.out.gain.value = m ? 0 : tune.volume; }
addEventListener('tune', () => setMuted(muted));
function tone(freq, dur, type = 'square', vol = 0.3, delay = 0, slide = 0) {
  if (!audio || muted) return;
  const t = audio.ac.currentTime + delay, o = audio.ac.createOscillator(), g = audio.ac.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(audio.out); o.start(t); o.stop(t + dur);
}
function noise(dur, vol, freq, delay = 0) {
  if (!audio || muted) return;
  const t = audio.ac.currentTime + delay, s = audio.ac.createBufferSource(), f = audio.ac.createBiquadFilter(), g = audio.ac.createGain();
  s.buffer = audio.noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
  g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.2);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(audio.out); s.start(t); s.stop(t + dur);
}
const sfx = {
  tap() { tone(700, 0.06, 'sine', 0.25); },
  whistle() { tone(2300, 0.12, 'square', 0.06); tone(2300, 0.3, 'square', 0.06, 0.16); },
  kick() { tone(140, 0.18, 'sine', 0.7, 0, 50); noise(0.08, 0.3, 1500); },
  goal() { noise(1.8, 0.5, 900); [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 'triangle', 0.25, 0.05 + i * 0.1)); },
  save() { tone(160, 0.2, 'triangle', 0.5); noise(1.0, 0.3, 500, 0.05); tone(440, 0.5, 'sine', 0.15, 0.1, 280); },
  miss() { noise(0.9, 0.25, 400); tone(330, 0.25, 'sawtooth', 0.12, 0.05); tone(247, 0.4, 'sawtooth', 0.12, 0.3); },
  win() { [523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'square', 0.12, i * 0.13)); noise(2.5, 0.45, 900); },
};

// ---- The elves' tune: an original 8-bit loop for the intro --------------------------------
// Four bars (C, F, G, C), 16 steps each: a pulse-wave lead, a triangle bass, noise drums, and
// squeaky "yip-yip" calls that slide up at the end of bars 2 and 4. Written for this game.
const TUNE = {
  lead: [ // [step in the 64-step loop, MIDI note, length in steps, slide-up to note (optional)]
    [0, 67, 2], [2, 72, 2], [4, 76, 2], [6, 79, 2], [8, 76, 2], [10, 72, 2], [12, 74, 4],
    [16, 77, 2], [18, 81, 2], [20, 77, 2], [22, 72, 2], [24, 69, 4], [28, 96, 1, 100], [29, 100, 1, 103], [30, 103, 2, 108],
    [32, 79, 2], [34, 83, 2], [36, 86, 2], [38, 83, 2], [40, 79, 2], [42, 81, 2], [44, 83, 4],
    [48, 84, 3], [51, 79, 1], [52, 76, 2], [54, 72, 2], [56, 67, 2], [58, 72, 2], [60, 96, 1, 100], [61, 100, 1, 103], [62, 108, 2, 112],
  ],
  bass: [36, 43, 36, 43, 41, 48, 41, 48, 43, 50, 43, 50, 36, 43, 36, 43], // one per beat
};
let music = null;
const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);
function startMusic() {
  if (!audio || music) return;
  const ac = audio.ac, bus = ac.createGain();
  bus.gain.value = tune.musicVolume; bus.connect(audio.out); // through the mute
  const n = 32, re = new Float32Array(n), im = new Float32Array(n); // a 25% pulse: the classic 8-bit lead
  for (let i = 1; i < n; i++) re[i] = (2 / (i * Math.PI)) * Math.sin(i * Math.PI * 0.25) * 2;
  const pulse = ac.createPeriodicWave(re, im);
  music = { ac, bus, pulse, step: 0, next: ac.currentTime + 0.08 };
  music.timer = setInterval(scheduleMusic, 25);
}
function stopMusic(fade = 0.4) {
  if (!music) return;
  const m = music; music = null; clearInterval(m.timer);
  m.bus.gain.setTargetAtTime(0, m.ac.currentTime, fade / 3);
  setTimeout(() => m.bus.disconnect(), fade * 1000 + 500);
}
function musicNote(t, freq, dur, wave, vol, slideTo) {
  const m = music, o = m.ac.createOscillator(), g = m.ac.createGain();
  if (typeof wave === 'string') o.type = wave; else o.setPeriodicWave(wave);
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.setValueAtTime(vol, t + dur * 0.7); g.gain.linearRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(m.bus); o.start(t); o.stop(t + dur + 0.02);
}
function musicDrum(t, kind) {
  const m = music;
  if (kind === 'kick') { musicNote(t, 150, 0.12, 'sine', 0.9, 45); return; }
  const s = m.ac.createBufferSource(), f = m.ac.createBiquadFilter(), g = m.ac.createGain();
  s.buffer = audio.noise; f.type = kind === 'hat' ? 'highpass' : 'bandpass'; f.frequency.value = kind === 'hat' ? 7000 : 1800;
  const dur = kind === 'hat' ? 0.04 : 0.12, vol = kind === 'hat' ? 0.25 : 0.5;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(m.bus); s.start(t, (t * 7.3) % 1.5); s.stop(t + dur);
}
function scheduleMusic() {
  const m = music; if (!m) return;
  const sp = 60 / tune.musicTempo / 4; // one step is a 16th note
  while (m.next < m.ac.currentTime + 0.15) {
    const s = m.step % 64, t = m.next;
    for (const [at, note, len, slide] of TUNE.lead) if (at === s) musicNote(t, midiHz(note), len * sp * 0.92, m.pulse, slide ? 0.16 : 0.22, slide ? midiHz(slide) : 0);
    if (s % 4 === 0) { const b = TUNE.bass[s / 4]; musicNote(t, midiHz(b), sp * 3.6, 'triangle', 0.55); }
    if (s % 8 === 0) musicDrum(t, 'kick');
    if (s % 8 === 4) musicDrum(t, 'snare');
    if (s % 2 === 1) musicDrum(t, 'hat');
    m.next += sp; m.step++;
  }
}

// ---- The pitch: fixed camera behind the striker, facing the goal --------------------------
const GROUND = 410, GW = 300, GH = 235, GCX = 640;     // goal line y, goal half-width, goal height
const KS = 1.3;                                         // keeper size, to match the goal
const BALL0 = { x: 640, y: 636 };                       // penalty spot on screen
const TEAM = {
  blue: { name: 'GREEN', main: '#2e9e44', dark: '#1b6b2c', light: '#a6eba9' }, // Pedro's green (key kept as 'blue')
  red: { name: 'RED', main: '#e53935', dark: '#a41f1c', light: '#ffb0a8' },
  yellow: { name: 'YELLOW', main: '#ffd600', dark: '#c79a00', light: '#fff3a0' }, // Milan's solo jersey
};
const other = p => (p === 'blue' ? 'red' : 'blue');
// Six dive spots: top row 1-3, bottom row 4-6, left to right. u: -1..1 across, v: 0..1 up.
const SPOTS = [
  { u: -0.62, v: 0.72 }, { u: 0, v: 0.78 }, { u: 0.62, v: 0.72 },
  { u: -0.62, v: 0.25 }, { u: 0, v: 0.22 }, { u: 0.62, v: 0.25 },
];
const SPOT_NAMES = ['top left', 'top middle', 'top right', 'low left', 'low middle', 'low right'];
const goalX = u => GCX + u * GW;
const goalY = v => GROUND - v * GH;
function zoneAt(x, y) { // which of the 6 goal zones a tap is in, or -1
  if (x < GCX - GW - 40 || x > GCX + GW + 40 || y < GROUND - GH - 40 || y > GROUND + 40) return -1;
  const col = clamp(Math.floor((x - (GCX - GW)) / (2 * GW / 3)), 0, 2);
  const row = y < GROUND - GH / 2 ? 0 : 1;
  return row * 3 + col;
}

// Background drawn once: sky, stands and crowd, boards, striped grass, pitch lines.
const bg = document.createElement('canvas');
(function drawBackground() {
  bg.width = W * 2; bg.height = H * 2;
  const g = bg.getContext('2d'); g.scale(2, 2);
  let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; // look only
  const sky = g.createLinearGradient(0, 0, 0, 120); sky.addColorStop(0, '#4fb8ff'); sky.addColorStop(1, '#bfe8ff');
  g.fillStyle = sky; g.fillRect(0, 0, W, 120);
  g.fillStyle = '#ffffff';
  [[160, 40], [520, 28], [980, 46], [1180, 22]].forEach(([x, y]) => {
    g.beginPath(); g.arc(x, y, 18, 0, 7); g.arc(x + 22, y - 8, 22, 0, 7); g.arc(x + 46, y, 17, 0, 7); g.fill();
  });
  g.fillStyle = '#26315e'; g.fillRect(0, 60, W, 160);
  g.fillStyle = '#3b4a8c'; g.fillRect(0, 60, W, 8);
  const shirt = ['#e53935', '#2f6fe4', '#ffd54f', '#ffffff', '#66bb6a', '#ff8a65', '#ab47bc', '#29b6f6'];
  const skin = ['#f2c7a5', '#d9a37a', '#a8714b', '#7a4a2c', '#ffdcc0'];
  for (let row = 0; row < 9; row++) {
    const y = 78 + row * 15;
    g.fillStyle = row % 3 === 2 ? '#1c244a' : '#2f3b72'; g.fillRect(0, y + 6, W, 9);
    for (let x = 6 + (row % 2) * 7; x < W; x += 14) {
      g.fillStyle = shirt[Math.floor(r() * shirt.length)];
      g.beginPath(); g.ellipse(x, y + 10, 6, 5, 0, Math.PI, 0); g.fill();
      g.fillStyle = skin[Math.floor(r() * skin.length)];
      g.beginPath(); g.arc(x, y + 2, 4, 0, 7); g.fill();
      if (r() < 0.12) { g.fillStyle = shirt[Math.floor(r() * shirt.length)]; g.fillRect(x - 6, y - 8, 12, 5); }
    }
  }
  const boards = ['#ffd54f', '#e53935', '#ffffff', '#2f6fe4', '#66bb6a'];
  for (let i = 0; i < 10; i++) {
    g.fillStyle = boards[i % boards.length]; g.fillRect(i * 128, 214, 128, 22);
    g.fillStyle = 'rgba(0,0,0,0.18)';
    for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(i * 128 + 34 + k * 30, 225, 6, 0, 7); g.fill(); }
  }
  g.fillStyle = '#1a1a2e'; g.fillRect(0, 236, W, 3);
  // Christmas: snow on the stand roof, fairy lights along the boards, a tree in each corner
  g.fillStyle = '#ffffff';
  g.beginPath(); g.moveTo(0, 58);
  for (let x = 0; x <= W; x += 32) g.quadraticCurveTo(x + 16, 72 + (x / 32 % 2) * 4, x + 32, 62);
  g.lineTo(W, 52); g.lineTo(0, 52); g.closePath(); g.fill();
  g.strokeStyle = '#1a1a2e'; g.lineWidth = 2; g.beginPath();
  for (let x = 0; x <= W; x += 4) g.lineTo(x, 211 + Math.sin(x / 40) * 4);
  g.stroke();
  const bulbs = ['#ff4d4d', '#ffd54f', '#4cd964', '#4fb8ff', '#ff8ad8'];
  for (let i = 0, x = 10; x < W; x += 40, i++) {
    g.fillStyle = bulbs[i % bulbs.length]; g.beginPath(); g.ellipse(x, 216 + Math.sin(x / 40) * 4, 4, 6, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.beginPath(); g.arc(x - 1, 214 + Math.sin(x / 40) * 4, 1.5, 0, 7); g.fill();
  }
  for (const tx of [70, 1210]) {
    g.fillStyle = '#6b3f1e'; g.fillRect(tx - 6, 214, 12, 22);
    for (let j = 0; j < 3; j++) {
      const ty = 216 - j * 34, tw = 46 - j * 11;
      g.fillStyle = '#1f7a35'; g.beginPath(); g.moveTo(tx - tw, ty); g.lineTo(tx, ty - 50); g.lineTo(tx + tw, ty); g.closePath(); g.fill();
      g.strokeStyle = '#0f4a1f'; g.lineWidth = 3; g.stroke();
      g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(tx - 8, ty - 44); g.lineTo(tx, ty - 50); g.lineTo(tx + 8, ty - 44); g.closePath(); g.fill();
      g.fillStyle = bulbs[j]; g.beginPath(); g.arc(tx - tw / 2, ty - 8, 4.5, 0, 7); g.arc(tx + tw / 2.4, ty - 14, 4.5, 0, 7); g.fill();
    }
    g.fillStyle = '#ffd54f'; g.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 5 : 12; g.lineTo(tx + Math.cos(a) * r, 98 + Math.sin(a) * r); }
    g.closePath(); g.fill();
  }
  let y = 239, h = 10, k = 0;
  while (y < H) { g.fillStyle = k % 2 ? '#3fae49' : '#4cbf55'; g.fillRect(0, y, W, h + 1); y += h; h *= 1.22; k++; }
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 4; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(0, GROUND); g.lineTo(W, GROUND); g.stroke();
  // penalty box sides run off the bottom of the screen; six-yard box in front of the goal
  g.beginPath(); g.moveTo(GCX - GW - 260, GROUND); g.lineTo(GCX - GW - 520, H); g.moveTo(GCX + GW + 260, GROUND); g.lineTo(GCX + GW + 520, H); g.stroke();
  g.beginPath(); g.moveTo(GCX - GW - 70, GROUND); g.lineTo(GCX - GW - 100, GROUND + 52); g.lineTo(GCX + GW + 100, GROUND + 52); g.lineTo(GCX + GW + 70, GROUND); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); g.ellipse(BALL0.x, BALL0.y + 14, 10, 4, 0, 0, 7); g.fill();
})();

// ---- Figures, drawn in code: chunky cartoon, dark outline ---------------------------------
const INK = '#1b1b2f';
function blob(fill, path, lw = 4) { ctx.beginPath(); path(); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.stroke(); }
function limb(x1, y1, x2, y2, w, c) {
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK; ctx.lineWidth = w + 7; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

/** A limb in striped elf tights: c1 with three c2 bands. */
function stripedLimb(x1, y1, x2, y2, w, c1, c2) {
  limb(x1, y1, x2, y2, w, c1);
  ctx.strokeStyle = c2; ctx.lineWidth = w; ctx.lineCap = 'butt';
  for (const t of [0.2, 0.5, 0.8]) {
    const ax = lerp(x1, x2, t - 0.07), ay = lerp(y1, y2, t - 0.07), bx = lerp(x1, x2, t + 0.07), by = lerp(y1, y2, t + 0.07);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  }
  ctx.lineCap = 'round';
}
/** An elf shoe at (x, y) with a curled toe and a gold bell; dir 1 curls right, -1 left. */
function elfShoe(x, y, dir, c, tilt = 0) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
  blob(c, () => { ctx.moveTo(-12 * dir, 6); ctx.quadraticCurveTo(-14 * dir, -8, 2 * dir, -7); ctx.quadraticCurveTo(18 * dir, -6, 22 * dir, -16); ctx.quadraticCurveTo(22 * dir, 4, 6 * dir, 7); ctx.closePath(); }, 3);
  blob('#ffd54f', () => ctx.arc(23 * dir, -18, 4.5, 0, 7), 2);
  ctx.restore();
}
/** An elf hat: cone from the brim at (0, by) with its tip flopping toward dir, fur brim and pompom. */
function elfHat(by, w, h, dir, c, dark) {
  const tipX = dir * w * 0.9, tipY = by - h;
  blob(c, () => { ctx.moveTo(-w, by); ctx.quadraticCurveTo(-w * 0.4, by - h * 0.8, tipX, tipY); ctx.quadraticCurveTo(w * 0.3, by - h * 0.55, w, by); ctx.closePath(); });
  ctx.strokeStyle = dark; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-w * 0.2, by - 6); ctx.quadraticCurveTo(0, by - h * 0.5, tipX * 0.7, tipY + 8); ctx.stroke();
  blob('#ffffff', () => ctx.roundRect(-w - 4, by - 7, 2 * w + 8, 14, 7), 3);
  blob('#ffffff', () => ctx.arc(tipX, tipY, 9, 0, 7), 3);
}
/** A pointy elf ear sticking out sideways; dir -1 left, 1 right. */
function elfEar(x, y, dir) {
  blob('#f2c7a5', () => { ctx.moveTo(x, y - 7); ctx.lineTo(x + dir * 22, y - 16); ctx.lineTo(x, y + 7); ctx.closePath(); }, 3);
}
/** An elf tunic: a flared top with a zigzag hem, a black belt and a gold buckle. */
function elfTunic(top, bot, wTop, wBot, beltY, c) {
  blob(c, () => {
    ctx.moveTo(-wTop, top); ctx.lineTo(wTop, top); ctx.lineTo(wBot, bot);
    const n = 6; for (let i = 1; i <= n; i++) ctx.lineTo(wBot - (2 * wBot) * (i - 0.5) / n, bot + (i % 2 ? 9 : 0)), ctx.lineTo(wBot - (2 * wBot) * i / n, bot);
    ctx.closePath();
  });
  blob('#1b1b2f', () => ctx.rect(-wTop - 2 - (wBot - wTop) * (beltY - top) / (bot - top), beltY - 5, 2 * (wTop + 2 + (wBot - wTop) * (beltY - top) / (bot - top)), 10), 2);
  blob('#ffd54f', () => ctx.rect(-8, beltY - 7, 16, 14), 2);
}

/** The elf striker, seen from behind. (x, y) is between the feet; k is the kick, 0 standing to 1 done. */
function drawStriker(x, y, team, k = 0, s = 1) {
  const solo = state.mode === 'solo' && team === 'blue'; // solo: Milan's yellow number 14
  const T = TEAM[solo ? 'yellow' : team];
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(10, 0, 60, 13, 0, 0, 7); ctx.fill();
  stripedLimb(-14, -82, -20, -12, 16, T.main, '#ffffff');
  elfShoe(-20, -6, -1, T.dark);
  const sw = k < 0.35 ? -k / 0.35 : -1 + (k - 0.35) / 0.65 * 2;
  const fx = lerp(22, 62, clamp((sw + 1) / 2, 0, 1)) + (sw < 0 ? sw * -10 : 0);
  const fy = sw < 0 ? -10 + sw * 22 : lerp(-10, -86, clamp(sw, 0, 1));
  const kx = (14 + fx) / 2 + 6, ky = (-82 + fy) / 2 + 6;
  stripedLimb(14, -82, kx, ky, 16, T.main, '#ffffff');
  stripedLimb(kx, ky, fx, fy, 16, T.main, '#ffffff');
  elfShoe(fx, fy + 2, 1, T.dark, sw > 0 ? -0.4 * sw : 0);
  elfTunic(-166, -90, 30, 40, -112, T.main);
  ctx.save(); ctx.translate(0, -140);
  if (solo) { // a black 14 on the back
    ctx.font = `bold 40px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#111111'; ctx.fillText('14', 0, 2);
  } else { // a gold star on the back instead of a number
    blob('#ffd54f', () => { for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 6 : 14; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath(); }, 2.5);
  }
  ctx.restore();
  limb(-30, -158, -50, -112, 14, T.main); limb(-50, -122, -54, -104, 12, '#f2c7a5');
  limb(30, -158, 50, -112, 14, T.main); limb(50, -122, 54, -104, 12, '#f2c7a5');
  blob('#f2c7a5', () => ctx.roundRect(-8, -178, 16, 16, 4), 3);
  elfEar(-17, -188, -1); elfEar(17, -188, 1);
  blob('#c8662a', () => ctx.arc(0, -190, 20, 0, 7)); // ginger hair from behind
  ctx.save(); ctx.translate(0, -196); elfHat(0, 22, 62, 1, T.main, T.dark); ctx.restore();
  ctx.restore();
}

/**
 * The keeper, facing us. (x, y) is the hips. pose: 'ready' arms wide, 'up' arms over the head,
 * 'low' arms down to the grass. angle tips the whole body for a side dive.
 */
function drawKeeper(x, y, team, pose = 'ready', angle = 0, s = 1) {
  const T = TEAM[team];
  ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(s, s);
  const legSpread = pose === 'low' ? 30 : 18;
  stripedLimb(-10, 0, -legSpread, 44, 14, T.main, '#ffffff');
  stripedLimb(10, 0, legSpread, 44, 14, T.main, '#ffffff');
  elfShoe(-legSpread - 2, 50, -1, T.dark);
  elfShoe(legSpread + 2, 50, 1, T.dark);
  elfTunic(-52, 8, 24, 32, -16, T.main);
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(-12, -52); ctx.lineTo(0, -40); ctx.lineTo(12, -52); ctx.closePath(); ctx.fill(); // collar
  const hands = pose === 'up' ? [[-16, -104], [16, -104]] : pose === 'low' ? [[-52, 6], [52, 6]] : [[-50, -66], [50, -66]];
  for (const [i, [hx, hy]] of hands.entries()) {
    const sx = i ? 22 : -22;
    limb(sx, -46, hx, hy, 12, T.main);
    blob('#d4ff3a', () => ctx.ellipse(hx, hy, 12, 14, 0, 0, 7), 3);
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(hx - 6, hy - 4); ctx.lineTo(hx + 6, hy - 4); ctx.stroke();
  }
  elfEar(-15, -68, -1); elfEar(15, -68, 1);
  blob('#f2c7a5', () => ctx.arc(0, -68, 17, 0, 7));
  ctx.fillStyle = 'rgba(255,110,110,0.55)'; ctx.beginPath(); ctx.arc(-10, -62, 4, 0, 7); ctx.arc(10, -62, 4, 0, 7); ctx.fill(); // rosy cheeks
  blob('#c8662a', () => { ctx.arc(0, -74, 16, Math.PI * 1.1, Math.PI * 1.9); ctx.closePath(); }, 2); // fringe
  ctx.save(); ctx.translate(0, -82); elfHat(0, 19, 48, -1, T.main, T.dark); ctx.restore();
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.arc(-6, -68, 2.6, 0, 7); ctx.arc(6, -68, 2.6, 0, 7); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.beginPath();
  if (pose === 'ready') ctx.arc(0, -62, 6, 0.2, Math.PI - 0.2); else ctx.ellipse(0, -59, 4, 5, 0, 0, 7);
  ctx.stroke();
  ctx.restore();
}

/** The ball: white with black patches, spun by rot. */
function drawBall(x, y, r, rot = 0, alpha = 1) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y);
  ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.save(); ctx.clip(); ctx.rotate(rot); ctx.fillStyle = '#20202a';
  const pent = (cx, cy, rr) => { ctx.beginPath(); for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * 2 * Math.PI / 5; ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } ctx.closePath(); ctx.fill(); };
  pent(0, 0, r * 0.38);
  for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * 2 * Math.PI / 5 + Math.PI / 5; pent(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95, r * 0.32); }
  ctx.restore();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.lineWidth = Math.max(2, r / 7); ctx.strokeStyle = INK; ctx.stroke();
  ctx.restore();
}

/** A little elf head with a hat, for the makers' credit on the title. */
function drawElfHead(x, y, team, s = 1) {
  const T = TEAM[team];
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  elfEar(-15, 0, -1); elfEar(15, 0, 1);
  blob('#f2c7a5', () => ctx.arc(0, 0, 18, 0, 7));
  ctx.fillStyle = 'rgba(255,110,110,0.55)'; ctx.beginPath(); ctx.arc(-10, 6, 4, 0, 7); ctx.arc(10, 6, 4, 0, 7); ctx.fill();
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(-6, -1, 2.8, 0, 7); ctx.arc(6, -1, 2.8, 0, 7); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 5, 7, 0.2, Math.PI - 0.2); ctx.stroke();
  ctx.save(); ctx.translate(0, -14); elfHat(0, 20, 46, team === 'blue' ? -1 : 1, T.main, T.dark); ctx.restore();
  ctx.restore();
}

/** Gentle snow over the stadium: looks only, from the clock of the screen, never gameplay. */
function drawSnow() {
  const t = (state && state.t) || 0;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 70; i++) {
    const sp = 18 + (i * 37) % 30, x = ((i * 193.7) + Math.sin(t * 0.8 + i) * 18 + t * 6) % W;
    const y = ((i * 97.3) + t * sp) % (H + 20) - 10, r = 1.5 + (i % 3);
    ctx.beginPath(); ctx.arc(x < 0 ? x + W : x, y, r, 0, 7); ctx.fill();
  }
}

/** A cartoon pointing hand for the swipe lesson; the fingertip is at (x, y). */
function drawHand(x, y, alpha = 1) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y);
  blob('#ffe0c4', () => ctx.roundRect(-9, -2, 18, 42, 9));
  blob('#ffe0c4', () => ctx.roundRect(-24, 26, 50, 52, 16));
  blob('#ffe0c4', () => ctx.roundRect(18, 34, 18, 26, 9));
  ctx.strokeStyle = INK; ctx.lineWidth = 2.5;
  for (const k of [-12, 0, 12]) { ctx.beginPath(); ctx.moveTo(k, 30); ctx.lineTo(k, 40); ctx.stroke(); }
  blob('#ffffff', () => ctx.ellipse(0, 5, 5, 4, 0, 0, 7), 2);
  ctx.restore();
}

/** The goal: net in perspective, then white posts. bulge pushes the net out where a goal went in. */
function drawGoal(bulge) {
  const L = GCX - GW, R = GCX + GW, T = GROUND - GH, d = 36, back = 22, bot = GROUND - 30;
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.moveTo(L, T); ctx.lineTo(R, T); ctx.lineTo(R - d, T + back); ctx.lineTo(R - d, bot); ctx.lineTo(L + d, bot); ctx.lineTo(L + d, T + back); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.5;
  for (let x = L + d; x <= R - d + 0.1; x += (R - L - 2 * d) / 20) { ctx.beginPath(); ctx.moveTo(x, T + back); ctx.lineTo(x, bot); ctx.stroke(); }
  for (let y = T + back; y <= bot + 0.1; y += (bot - T - back) / 9) { ctx.beginPath(); ctx.moveTo(L + d, y); ctx.lineTo(R - d, y); ctx.stroke(); }
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    ctx.beginPath(); ctx.moveTo(L, lerp(T, GROUND, t)); ctx.lineTo(L + d, lerp(T + back, bot, t)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(R, lerp(T, GROUND, t)); ctx.lineTo(R - d, lerp(T + back, bot, t)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(lerp(L, R, t), T); ctx.lineTo(lerp(L + d, R - d, t), T + back); ctx.stroke();
  }
  if (bulge) {
    const gr = ctx.createRadialGradient(bulge.x, bulge.y, 2, bulge.x, bulge.y, bulge.r);
    gr.addColorStop(0, 'rgba(255,255,255,0.65)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(bulge.x, bulge.y, bulge.r, 0, 7); ctx.fill();
  }
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK; ctx.lineWidth = 17;
  ctx.beginPath(); ctx.moveTo(L, GROUND); ctx.lineTo(L, T); ctx.lineTo(R, T); ctx.lineTo(R, GROUND); ctx.stroke();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 12;
  ctx.beginPath(); ctx.moveTo(L, GROUND); ctx.lineTo(L, T); ctx.lineTo(R, T); ctx.lineTo(R, GROUND); ctx.stroke();
}

/** A big rounded button on the canvas. */
function drawButton(b, label, sub, fill) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.roundRect(b.x - b.w / 2, b.y - b.h / 2 + 6, b.w, b.h, b.h / 2); ctx.fill();
  ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, b.h / 2); ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.stroke();
  if (sub) { text(label, b.x, b.y - 11, 32, INK, 'center', true); text(sub, b.x, b.y + 20, 19, INK, 'center', true); }
  else text(label, b.x, b.y + 1, 32, INK, 'center', true);
}
const inBtn = (b, p) => Math.abs(p.x - b.x) < b.w / 2 && Math.abs(p.y - b.y) < b.h / 2;

const MUTE = { x: 1236, y: 676, r: 28 };
function drawCorners() { // the mute and full-screen buttons
  ctx.fillStyle = 'rgba(20,33,61,0.7)'; ctx.beginPath(); ctx.arc(MUTE.x, MUTE.y, MUTE.r, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath();
  ctx.moveTo(MUTE.x - 14, MUTE.y - 6); ctx.lineTo(MUTE.x - 6, MUTE.y - 6); ctx.lineTo(MUTE.x + 4, MUTE.y - 15);
  ctx.lineTo(MUTE.x + 4, MUTE.y + 15); ctx.lineTo(MUTE.x - 6, MUTE.y + 6); ctx.lineTo(MUTE.x - 14, MUTE.y + 6); ctx.closePath(); ctx.fill();
  ctx.lineWidth = 3;
  if (muted) { ctx.strokeStyle = '#ff5a4f'; ctx.beginPath(); ctx.moveTo(MUTE.x + 9, MUTE.y - 9); ctx.lineTo(MUTE.x + 19, MUTE.y + 9); ctx.moveTo(MUTE.x + 19, MUTE.y - 9); ctx.lineTo(MUTE.x + 9, MUTE.y + 9); ctx.stroke(); }
  else { ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(MUTE.x + 6, MUTE.y, 9, -0.9, 0.9); ctx.stroke(); ctx.beginPath(); ctx.arc(MUTE.x + 6, MUTE.y, 15, -0.9, 0.9); ctx.stroke(); }
  if (!fsAble) return;
  ctx.fillStyle = 'rgba(20,33,61,0.7)'; ctx.beginPath(); ctx.arc(FS.x, FS.y, FS.r, 0, 7); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  const o = isFull() ? -1 : 1, a = 13, b = 6; // corners point out to grow, in to shrink
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const cx = FS.x + sx * (o > 0 ? a : b), cy = FS.y + sy * (o > 0 ? a : b);
    ctx.beginPath(); ctx.moveTo(cx - sx * o * 8, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy - sy * o * 8); ctx.stroke();
  }
}

// ---- Two phones: moves go through the home server (server.py) ------------------------------
const net = { id: null, key: null, me: null, since: 0, busy: false, joined: false, gone: false, lastOk: 0, inbox: [],
  setup: null, names: { blue: '', red: '' } };
async function apiPost(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}
function netSend(ev, tries = 6) {
  if (!net.id) return;
  apiPost('/api/send', { id: net.id, key: net.key, event: ev })
    .then(d => { if (d.gone) net.gone = true; })
    .catch(() => { if (tries > 1) setTimeout(() => netSend(ev, tries - 1), 400); });
}
function netPollLoop() {
  if (net.id && !net.busy) {
    net.busy = true;
    const q = new URLSearchParams({ id: net.id, key: net.key, since: net.since });
    fetch('/api/room?' + q, { cache: 'no-store' }).then(r => r.json()).then(d => {
      if (d.gone) { net.gone = true; return; }
      net.joined = d.joined; net.since += d.events.length; net.inbox.push(...d.events); net.lastOk = clock.now();
    }).catch(() => {}).finally(() => { net.busy = false; });
  }
  setTimeout(netPollLoop, tune.netPoll * 1000);
}
function netLeave() { net.id = null; net.key = null; net.me = null; net.since = 0; net.joined = false; net.gone = false; net.inbox.length = 0; net.setup = null; net.names = { blue: '', red: '' }; }
netPollLoop();

// ---- The match ---------------------------------------------------------------------------
let scene, state, lobby = { stage: 'off', t: 0, msg: '' };
const setup = { mode: 'local', shots: 0, names: { blue: '', red: '' } };
function reset(mode = 'local', matchId = 0, shots = Math.round(tune.shotsEach), names = { blue: '', red: '' }) {
  seed = (Number(params.get('seed')) || CONFIG.seed) + matchId * 7919;
  state = {
    t: 0, score: 0, gained: '', mode, matchId, N: shots, names: { ...names },
    me: mode === 'net' ? net.me : (mode === 'cpu' || mode === 'solo') ? 'blue' : null,
    first: matchId % 2 ? 'red' : 'blue',       // each rematch, the other player shoots first
    k: 0, shots: { blue: [], red: [] },          // 'goal' | 'save' | 'miss'
    diveBy: {}, shotBy: {},                      // each shot's dive and kick, by shot number
    phase: 'keeper', pt: 0, dive: -1, shot: null, trail: [], parts: [],
    aim: { u: 0, v: 0.35, c: 0, used: false }, winner: null, rematchSent: false,
  };
}
function startMatch(mode, matchId, shots, names) {
  reset(mode, matchId, shots, names); scene = 'play'; beginShot();
  events.push({ type: 'start', mode, shots });
}
const striker = () => (state.mode === 'solo' ? 'blue' : state.k % 2 === 0 ? state.first : other(state.first));
const keeper = () => other(striker());
const goals = p => state.shots[p].filter(r => r === 'goal').length;
const mine = p => state.me === p;
/** The name to show for a side: what the player typed, or a stand-in. */
function nameOf(p) {
  const n = (state.names[p] || '').trim();
  if (state.mode === 'cpu' || state.mode === 'solo') return p === 'blue' ? (n || 'YOU') : state.mode === 'solo' ? 'RODRIGO' : 'COMPUTER';
  return n || TEAM[p].name;
}
const isYou = p => nameOf(p) === 'YOU';
function setPhase(p) { state.phase = p; state.pt = 0; }

function beginShot() {
  const s = striker();
  state.dive = -1; state.shot = null; state.trail = []; state.aim = { u: 0, v: 0.35, c: 0, used: false };
  if (state.mode === 'local') setPhase('keeper');
  else if (state.mode === 'cpu' || state.mode === 'solo') {
    if (s === 'red') setPhase('keeper');
    else { state.diveBy[state.k] = Math.floor(rng() * 6); setPhase('aim'); sfx.whistle(); }
  } else {
    if (mine(s)) { setPhase('aim'); sfx.whistle(); } else setPhase('keeper');
    tryLaunch();
  }
}
function pickDive(i) {
  state.diveBy[state.k] = i; sfx.tap();
  if (state.mode === 'local') setPhase('pass');
  else if (state.mode === 'cpu') setPhase('cpuShoot');
  else { netSend({ t: 'dive', m: state.matchId, k: state.k, dive: i }); if (!tryLaunch()) setPhase('wait'); }
}
function takeShot(s) {
  state.shotBy[state.k] = s;
  if (state.mode === 'net') netSend({ t: 'shot', m: state.matchId, k: state.k, u: s.u, v: s.v, curve: s.curve });
  if (!tryLaunch()) setPhase('wait');
}
function cpuShot() {
  return { u: (rng() * 2 - 1) * tune.cpuSpread, v: 0.08 + rng() * 0.85, curve: (rng() * 2 - 1) * tune.cpuCurve };
}
function tryLaunch() { // the shot flies once both the dive and the kick are known
  if (state.phase === 'flight' || state.phase === 'result') return false;
  const d = state.diveBy[state.k], s = state.shotBy[state.k];
  if (d === undefined || !s) return false;
  state.dive = d; launch(s); return true;
}

/** Turn a finger path into a shot: where it lands in the goal (u, v) and how much it curves. */
function readSwipe(pts) {
  const a = pts[0], b = pts[pts.length - 1];
  const dx = b.x - a.x, dy = a.y - b.y; // dy: up the screen, toward the goal
  if (dy < tune.minSwipe * 0.6) return null;
  const len = Math.hypot(dx, dy);
  const nx = dy / len, ny = dx / len;
  let dev = 0;
  for (const p of pts) { const d = (p.x - a.x) * nx + (p.y - a.y) * ny; if (Math.abs(d) > Math.abs(dev)) dev = d; }
  const curve = clamp(dev / len * tune.curveGain, -1, 1);
  const aimX = BALL0.x + dx * (BALL0.y - (GROUND - GH / 2)) / dy;
  const u = clamp((aimX - GCX) / GW * tune.aimGain - curve * tune.curveShift, -2.5, 2.5);
  const v = clamp((len - tune.powerMin) / tune.powerLen, 0.04, 2.5);
  return { u, v, curve };
}

let shotsSinceOpen = 0; // real shots since the game was opened: the finger lesson is only for the first
function launch({ u, v, curve }) {
  if (state.mode !== 'intro') shotsSinceOpen++;
  const sp = SPOTS[state.dive];
  const inGoal = Math.abs(u) <= 0.97 && v <= 0.97;
  const reach = tune.keeperReach * (1 - Math.min(1, Math.abs(curve)) * tune.curveBeat);
  const d = Math.hypot(u - sp.u, (v - sp.v) * 0.9);
  const outcome = !inGoal ? 'miss' : d < reach ? 'save' : 'goal';
  state.shot = { u, v, curve, Lx: goalX(u), Ly: goalY(v), bulge: curve * tune.bulgePx, outcome };
  state.trail = [];
  setPhase('flight');
  sfx.kick();
  events.push({ type: 'shot', striker: striker(), u, v, curve, outcome });
}

function ballAt(t) {
  const s = state.shot;
  return {
    x: lerp(BALL0.x, s.Lx, t) + s.bulge * 4 * t * (1 - t),
    y: lerp(BALL0.y, s.Ly, t) - Math.sin(Math.PI * Math.min(t, 1)) * 34,
    r: lerp(22, 12, Math.min(t, 1.2)),
  };
}
const KICK_DELAY = 0.12; // the foot reaches the ball, then the ball goes (animation, not tuning)
function flightT() { return Math.max(0, state.pt - KICK_DELAY) / tune.flightTime; }

function afterShot() {
  const s = striker(), N = state.N;
  state.shots[s].push(state.shot.outcome);
  state.score = goals('blue');
  const b = state.shots.blue.length, r = state.shots.red.length, gb = goals('blue'), gr = goals('red');
  let win = null;
  if (state.mode === 'solo') return b >= N ? 'blue' : null; // practice: it ends after your N shots
  if (b <= N && r <= N && !(b === N && r === N)) { if (gb > gr + (N - r)) win = 'blue'; else if (gr > gb + (N - b)) win = 'red'; }
  else if (b === r) { if (gb !== gr) win = gb > gr ? 'blue' : 'red'; }
  return win;
}

function nextShot() {
  const win = afterShot();
  if (win) {
    state.winner = win;
    state.gained = state.mode === 'solo' ? `${goals('blue')} GOAL${goals('blue') === 1 ? '' : 'S'} OUT OF ${state.N}!`
      : isYou(win) ? 'YOU WIN!' : `${nameOf(win).toUpperCase()} WINS!`;
    for (let i = 0; i < 90; i++) confetti(rng() * W, -20 - rng() * 200, TEAM[win].main);
    sfx.win(); scene = 'results'; state.pt = 0;
    events.push({ type: 'win', winner: win });
    return;
  }
  state.k++;
  beginShot();
}

function confetti(x, y, c) {
  state.parts.push({ x, y, vx: (rng() - 0.5) * 300, vy: rng() * 120 - 260, c, life: 2 + rng(), a: rng() * 6 });
}
function updateParts(dt) {
  for (const p of state.parts) { p.vy += 500 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; p.a += dt * 8; }
  state.parts = state.parts.filter(p => p.life > 0 && p.y < H + 30);
}

/** Moves from the other phone (and our own, echoed back): applied in order, every step. */
function processNet() {
  while (net.inbox.length) {
    const e = net.inbox.shift();
    if (e.t === 'setup') { net.setup = { shots: e.shots }; net.names.blue = e.name; continue; }
    if (e.t === 'name') { net.names.red = e.name; continue; }
    if (!state || state.mode !== 'net' || (scene !== 'play' && scene !== 'results')) continue;
    if (e.t === 'rematch') { if (e.m === state.matchId + 1) startMatch('net', e.m, state.N, state.names); continue; }
    if (e.m !== state.matchId) continue;
    if (e.t === 'dive') state.diveBy[e.k] = e.dive;
    if (e.t === 'shot') state.shotBy[e.k] = { u: e.u, v: e.v, curve: e.curve };
  }
  if (state && state.mode === 'net' && scene === 'play') {
    state.names.blue = net.names.blue; state.names.red = net.names.red;
    if (['keeper', 'aim', 'wait'].includes(state.phase)) tryLaunch();
  }
}

function updatePlay(dt) {
  state.t += dt; state.pt += dt; updateParts(dt);
  const ph = state.phase;
  const go = () => taps.length > 0 || pressed('Enter') || pressed('Space');
  if (ph === 'keeper') {
    let pick = -1;
    for (let i = 0; i < 6; i++) if (pressed('Digit' + (i + 1)) || pressed('Numpad' + (i + 1))) pick = i;
    for (const p of taps) { const z = zoneAt(p.x, p.y); if (z >= 0) pick = z; }
    if (pick >= 0) pickDive(pick);
  } else if (ph === 'pass') {
    if (state.pt > 0.35 && go()) { sfx.whistle(); setPhase('aim'); }
  } else if (ph === 'cpuShoot') {
    if (state.pt > tune.cpuDelay) takeShot(cpuShot());
  } else if (ph === 'aim') {
    const a = state.aim;
    const L = down.has('ArrowLeft'), R = down.has('ArrowRight'), U = down.has('ArrowUp'), D = down.has('ArrowDown');
    const CA = down.has('KeyA'), CD = down.has('KeyD');
    if (L || R || U || D || CA || CD) a.used = true;
    a.u = clamp(a.u + ((R ? 1 : 0) - (L ? 1 : 0)) * tune.keyAimSpeed * dt, -1.4, 1.4);
    a.v = clamp(a.v + ((U ? 1 : 0) - (D ? 1 : 0)) * tune.keyAimSpeed * dt, 0.04, 1.3);
    a.c = clamp(a.c + ((CD ? 1 : 0) - (CA ? 1 : 0)) * tune.keyCurveSpeed * dt, -1, 1);
    if (pressed('Space') || pressed('Enter')) { takeShot({ u: a.u, v: a.v, curve: a.c }); return; }
    for (const pts of swipes) { const s = readSwipe(pts); if (s) { takeShot(s); return; } }
  } else if (ph === 'flight') {
    const t = flightT();
    if (t > 0) { const b = ballAt(Math.min(t, 1)); state.trail.push({ x: b.x, y: b.y }); }
    if (t >= 1) {
      const o = state.shot.outcome;
      sfx[o]();
      if (o === 'goal') for (let i = 0; i < 50; i++) confetti(state.shot.Lx, state.shot.Ly, TEAM[striker()].main);
      setPhase('result');
    }
  } else if (ph === 'result') {
    if (state.pt > tune.resultTime || (state.pt > 0.7 && go())) nextShot();
  }
}

// ---- Drawing the match --------------------------------------------------------------------
function keeperPose() {
  const base = { x: GCX, y: GROUND - 56 * KS, pose: 'ready', angle: 0 };
  const ph = state.phase;
  if (!(ph === 'flight' || ph === 'result') || state.dive < 0) { base.y += Math.sin(state.t * 3) * 2; return base; }
  const p = ph === 'result' ? 1 : ease(clamp((state.pt - KICK_DELAY - tune.diveStart) / tune.diveTime, 0, 1));
  if (p <= 0) return base;
  const sp = SPOTS[state.dive], high = sp.v > 0.5;
  let x, y, angle = 0, pose;
  if (sp.u === 0) { x = GCX; y = high ? base.y - 52 * KS : GROUND - 36 * KS; pose = high ? 'up' : 'low'; }
  else {
    x = GCX + sp.u * GW * 0.72; y = high ? goalY(sp.v) + 40 : GROUND - 40;
    angle = Math.sign(sp.u) * (high ? 1.0 : 1.45); pose = 'up';
  }
  return { x: lerp(base.x, x, p), y: lerp(base.y, y, p) - Math.sin(Math.PI * p) * 26, pose: p > 0.15 ? pose : 'ready', angle: angle * p };
}

function ballNow() {
  const ph = state.phase, s = state.shot;
  if (ph !== 'flight' && ph !== 'result') return { x: BALL0.x, y: BALL0.y, r: 22, rot: 0, alpha: 1 };
  const t = flightT();
  if (ph === 'flight') { const b = ballAt(Math.min(t, 1)); return { ...b, rot: t * 12 * (s.curve >= 0 ? -1 : 1), alpha: 1 }; }
  const rt = state.pt, end = ballAt(1);
  if (s.outcome === 'goal') {
    const a = clamp((rt - 0.25) / 0.5, 0, 1);
    return { x: end.x, y: lerp(end.y, GROUND - 34, a * a), r: 11, rot: 12, alpha: 1 };
  }
  if (s.outcome === 'save') {
    const a = clamp(rt / 0.6, 0, 1), dir = Math.sign(s.Lx - GCX) || 1;
    return { x: end.x + dir * 130 * a, y: lerp(end.y, 500, a) - Math.sin(Math.PI * a) * 80, r: lerp(12, 18, a), rot: 12 - a * 10, alpha: 1 };
  }
  const b = ballAt(1 + Math.min(rt, 0.5) * 0.9);
  return { ...b, r: Math.max(5, b.r), rot: 12 + rt * 10, alpha: clamp(1 - rt * 1.5, 0, 1) };
}

function drawHUD() {
  const N = state.N;
  ctx.fillStyle = 'rgba(20,33,61,0.82)';
  ctx.beginPath(); ctx.roundRect(GCX - 370, 8, 740, 70, 18); ctx.fill();
  const side = (p, x, align) => {
    const T = TEAM[p];
    textO(`${nameOf(p).toUpperCase()}  ${goals(p)}`, x, 32, 28, T.light, align);
    const list = state.shots[p], n = Math.max(N, list.length);
    const gap = n > 10 ? 18 : 26;
    for (let i = 0; i < n; i++) {
      const cx = align === 'left' ? x + 10 + i * gap : x - 10 - i * gap, cy = 62, r = list[i];
      ctx.beginPath(); ctx.arc(cx, cy, gap > 20 ? 9 : 7, 0, 7);
      ctx.fillStyle = r === 'goal' ? '#4cd964' : r ? '#ff5a4f' : 'rgba(255,255,255,0.18)'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    }
    if (striker() === p && scene === 'play') drawBall(align === 'left' ? x - 20 : x + 20, 32, 11, 0);
  };
  side('blue', GCX - 335, 'left');
  if (state.mode !== 'solo') side('red', GCX + 335, 'right');
  const round = Math.floor(state.k / 2) + 1;
  text(state.mode === 'solo' ? `Shot ${Math.min(state.k + 1, N)} of ${N}` : round > N ? 'SUDDEN DEATH' : `Round ${round} of ${N}`, GCX, 32, 20, '#ffd54f', 'center', true);
  if (state.mode === 'net' && net.lastOk && clock.now() - net.lastOk > 4) textO('Connection lost: checking...', GCX, 100, 24, '#ff8a80');
}

function drawPitch(withHud = true) {
  ctx.drawImage(bg, 0, 0, W, H);
  const ph = state.phase, s = state.shot;
  let bulge = null;
  if (ph === 'result' && s && s.outcome === 'goal') bulge = { x: s.Lx, y: s.Ly, r: 16 + 32 * clamp(state.pt / 0.25, 0, 1) };
  drawGoal(bulge);
  const kp = keeperPose(), b = ballNow();
  const behind = ph === 'result' && s && s.outcome === 'goal';
  if (behind) drawBall(b.x, b.y, b.r, b.rot, b.alpha);
  drawKeeper(kp.x, kp.y, keeper(), kp.pose, kp.angle, KS);
  if (state.trail.length > 1) {
    const tr = state.trail, fade = ph === 'result' ? clamp(1 - (state.pt - 1) / 1, 0, 1) : 1;
    for (let i = 1; i < tr.length; i++) {
      ctx.strokeStyle = `rgba(255,238,120,${0.75 * fade * i / tr.length})`;
      ctx.lineWidth = lerp(20, 9, i / tr.length); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(tr[i - 1].x, tr[i - 1].y); ctx.lineTo(tr[i].x, tr[i].y); ctx.stroke();
    }
  }
  const k = ph === 'flight' ? clamp(state.pt / 0.35, 0, 1) : ph === 'result' ? 1 : 0;
  if (!behind && b.y > 560) { drawStriker(568, 712, striker(), k); drawBall(b.x, b.y, b.r, b.rot, b.alpha); }
  else { if (!behind) drawBall(b.x, b.y, b.r, b.rot, b.alpha); drawStriker(568, 712, striker(), k); }
  for (const p of state.parts) {
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-6, -3, 12, 6);
    ctx.fillStyle = '#ffd54f'; ctx.fillRect(-6, -3, 4, 6); ctx.restore();
  }
  drawSnow();
  if (withHud) drawHUD();
  drawCorners();
}

function drawZones(only = -1) {
  const pulse = 0.5 + 0.5 * Math.sin(state.t * 5);
  for (let i = 0; i < 6; i++) {
    if (only >= 0 && i !== only) continue;
    const sp = SPOTS[i], x = goalX(sp.u), y = goalY(sp.v);
    ctx.fillStyle = `rgba(212,255,58,${only >= 0 ? 0.55 : 0.22 + 0.2 * pulse})`;
    ctx.beginPath(); ctx.arc(x, y, 46, 0, 7); ctx.fill();
    ctx.setLineDash([8, 6]); ctx.lineWidth = 3; ctx.strokeStyle = '#ffffff'; ctx.stroke(); ctx.setLineDash([]);
    blob('#d4ff3a', () => ctx.ellipse(x, y - 2, 14, 16, 0, 0, 7), 3);
    if (only < 0) textO(String(i + 1), x + 30, y + 28, 17, '#ffffff');
  }
}

function drawLesson() {
  const T = 2.0, t = (state.pt % T) / T;
  const ex = goalX(0.55), ey = goalY(0.55);
  const p = q => ({ x: lerp(BALL0.x, ex, q) - Math.sin(Math.PI * q) * 130, y: lerp(BALL0.y, ey, q) });
  const end = Math.min(t / 0.6, 1);
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 10; ctx.lineCap = 'round'; ctx.setLineDash([2, 18]);
  ctx.beginPath(); for (let q = 0; q <= end; q += 0.02) { const a = p(q); q === 0 ? ctx.moveTo(a.x, a.y) : ctx.lineTo(a.x, a.y); } ctx.stroke();
  ctx.setLineDash([]);
  const f = p(end);
  drawHand(f.x, f.y, t < 0.85 ? 1 : (1 - t) / 0.15);
}

function drawPrompts() {
  const ph = state.phase, S = striker(), K = keeper(), m = state.mode;
  const top = (a, b, col) => { textO(a, W / 2, 110, 32, col); if (b) textO(b, W / 2, 146, 22, '#ffffff'); };
  if (ph === 'keeper') {
    ctx.fillStyle = 'rgba(20,33,61,0.35)'; ctx.fillRect(0, 84, W, 82);
    if (m === 'local') top(`${nameOf(K).toUpperCase()} IN GOAL: tap where you will dive!`, `${nameOf(S)}: no peeking!`, TEAM[K].light);
    else if (m === 'cpu') top('You are in goal: tap where you will dive!', 'The computer is lining up a shot...', TEAM[K].light);
    else top('You are in goal: tap where you will dive!', `${nameOf(S)} is lining up a shot...`, TEAM[K].light);
    drawZones();
  } else if (ph === 'aim') {
    if (m === 'local') top(`${nameOf(S).toUpperCase()}: swipe the ball at the goal!`, 'Bend your swipe to curve it', TEAM[S].light);
    else top('Your shot! Swipe the ball at the goal', 'Bend your swipe to curve it', TEAM[S].light);
    if (drag && drag.pts.length > 1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); drag.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
    } else if (shotsSinceOpen < tune.tutorialShots && !state.aim.used) drawLesson(); // only the very first shot
    if (state.aim.used) {
      const a = state.aim, x = goalX(a.u), y = goalY(a.v);
      ctx.strokeStyle = 'rgba(255,238,120,0.7)'; ctx.lineWidth = 4; ctx.setLineDash([10, 10]);
      ctx.beginPath(); for (let q = 0; q <= 1.001; q += 0.05) { const px = lerp(BALL0.x, x, q) + a.c * tune.bulgePx * 4 * q * (1 - q), py = lerp(BALL0.y, y, q) - Math.sin(Math.PI * q) * 34; q ? ctx.lineTo(px, py) : ctx.moveTo(px, py); } ctx.stroke();
      ctx.setLineDash([]); ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(x, y, 14, 0, 7); ctx.moveTo(x - 22, y); ctx.lineTo(x + 22, y); ctx.moveTo(x, y - 22); ctx.lineTo(x, y + 22); ctx.stroke();
    }
  } else if (ph === 'cpuShoot') {
    top('The computer is shooting...', 'Watch the ball!', TEAM[S].light);
  } else if (ph === 'wait') {
    if (mine(S)) top('Shot taken!', `Waiting for ${nameOf(K)} to pick a dive...`, TEAM[S].light);
    else {
      top(`You dive ${SPOT_NAMES[state.diveBy[state.k]]}!`, `Waiting for ${nameOf(S)} to shoot...`, TEAM[K].light);
      drawZones(state.diveBy[state.k]);
    }
  } else if (ph === 'result') {
    const o = state.shot.outcome, pop = ease(clamp(state.pt / 0.25, 0, 1));
    const word = o === 'goal' ? 'GOAL!' : o === 'save' ? 'SAVED!' : 'MISS!';
    const col = o === 'goal' ? '#ffd54f' : o === 'save' ? '#d4ff3a' : '#ff8a80';
    ctx.save(); ctx.translate(960, 486); ctx.rotate(-0.06); ctx.scale(pop * 1.1, pop * 1.1);
    textO(word, 0, 0, 104, col);
    ctx.restore();
    const over = state.shot.v > 0.97 && Math.abs(state.shot.u) <= 0.97;
    const who = o === 'goal' ? (isYou(S) ? 'You score!' : `${nameOf(S)} scores!`)
      : o === 'save' ? (isYou(K) ? 'What a save!' : `Saved by ${nameOf(K)}!`) : over ? 'Over the bar!' : 'Just wide! So close.';
    if (state.pt > 0.3) textO(who, 960, 562, 30, '#ffffff');
    if (state.pt > 0.7 && m !== 'intro') textO('Tap for the next shot', 960, 608, 24, '#ffd54f');
  }
}

// ---- Menu, setup and lobby ----------------------------------------------------------------
const MENU = [
  { x: 400, y: 380, w: 440, h: 92, mode: 'solo', label: 'SOLO', sub: 'penalty practice', fill: '#fff3c4' },
  { x: 880, y: 380, w: 440, h: 92, mode: 'cpu', label: '1 PLAYER', sub: 'against the computer', fill: '#a6eba9' },
  { x: 400, y: 498, w: 440, h: 92, mode: 'local', label: '2 PLAYERS', sub: 'one phone, pass it over', fill: '#ffd54f' },
  { x: 880, y: 498, w: 440, h: 92, mode: 'net', label: '2 PLAYERS', sub: 'two phones, same Wi-Fi', fill: '#ffb0a8' },
];
const $ = id => document.getElementById(id);
const stored = k => { try { return localStorage.getItem('curvekick.' + k) || ''; } catch (_) { return ''; } };
const store = (k, v) => { try { localStorage.setItem('curvekick.' + k, v); } catch (_) { /* private mode */ } };
const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} .'-]/gu, '').slice(0, 12).trim();

function openSetup(mode) {
  setup.mode = mode;
  if (!setup.shots) setup.shots = Math.round(tune.shotsEach);
  $('ui-title').textContent = mode === 'solo' ? 'Solo: penalty practice' : mode === 'cpu' ? '1 player' : mode === 'local' ? '2 players, one phone' : '2 players, two phones';
  $('lab-a').textContent = mode === 'local' ? 'Green player' : 'Your name';
  $('row-b').hidden = mode !== 'local';
  $('name-a').value = mode === 'solo' ? (stored('solo') || 'Milan') : stored(mode === 'local' ? 'blue' : 'me');
  $('name-b').value = stored('red');
  $('name-a').placeholder = mode === 'local' ? 'GREEN' : 'YOU';
  $('name-b').placeholder = 'RED';
  $('sh-val').textContent = setup.shots;
  $('btns-start').hidden = mode === 'net';
  $('btns-net').hidden = mode !== 'net';
  $('ui-note').textContent = mode === 'net' ? 'One phone taps HOST and picks the shots. The other taps JOIN.' : '';
  ui.hidden = false; scene = 'setup';
}
function closeSetup() { ui.hidden = true; document.activeElement && document.activeElement.blur && document.activeElement.blur(); }
function readNames() {
  const a = cleanName($('name-a').value), b = cleanName($('name-b').value);
  if (setup.mode === 'local') { store('blue', a); store('red', b); return { blue: a, red: b }; }
  store(setup.mode === 'solo' ? 'solo' : 'me', a); return { blue: a, red: '' };
}
$('sh-minus').onclick = () => { setup.shots = Math.max(1, setup.shots - 1); $('sh-val').textContent = setup.shots; sfx.tap(); };
$('sh-plus').onclick = () => { setup.shots = Math.min(10, setup.shots + 1); $('sh-val').textContent = setup.shots; sfx.tap(); };
$('b-back').onclick = () => { closeSetup(); scene = 'title'; sfx.tap(); };
$('b-start').onclick = () => { const names = readNames(); closeSetup(); sfx.tap(); startMatch(setup.mode, 0, setup.shots, names); };
$('b-host').onclick = () => { const n = readNames(); closeSetup(); sfx.tap(); goLobby('hosting', n.blue); };
$('b-join').onclick = () => { const n = readNames(); closeSetup(); sfx.tap(); goLobby('joining', n.blue); };
for (const id of ['name-a', 'name-b']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

function goLobby(stage, myName) {
  netLeave(); scene = 'lobby'; lobby = { stage, t: 0, msg: '', myName };
  const fail = () => { lobby.stage = 'error'; };
  if (location.protocol === 'https:') { lobby.stage = 'away'; return; } // the online copy has no home server
  if (stage === 'hosting') {
    apiPost('/api/host', {}).then(d => {
      net.id = d.id; net.key = d.key; net.me = 'blue'; net.lastOk = clock.now();
      netSend({ t: 'setup', m: 0, shots: setup.shots, name: myName });
    }).catch(fail);
  } else {
    apiPost('/api/join', {}).then(d => {
      if (d.error) { lobby.stage = 'nogame'; return; }
      net.id = d.id; net.key = d.key; net.me = 'red'; net.lastOk = clock.now();
      netSend({ t: 'name', m: 0, name: myName });
    }).catch(fail);
  }
}
const LOBBY_BACK = { x: W / 2, y: 600, w: 260, h: 66 };
const LOBBY_RETRY = { x: W / 2, y: 500, w: 340, h: 76 };

const scenes = {
  figures: {
    update(dt) { state.t += dt; },
    draw() {
      ctx.drawImage(bg, 0, 0, W, H);
      ctx.fillStyle = 'rgba(20,33,61,0.55)'; ctx.fillRect(0, 0, W, H);
      drawStriker(170, 420, 'blue', 0); textO('Elf striker (from behind)', 170, 460, 22, '#fff');
      drawStriker(420, 420, 'red', 0.6); textO('Elf striker kicking', 420, 460, 22, '#fff');
      drawKeeper(660, 340, 'red', 'ready'); textO('Elf keeper ready', 660, 460, 22, '#fff');
      drawKeeper(890, 360, 'blue', 'up', 1.1); textO('Elf keeper diving', 890, 460, 22, '#fff');
      drawBall(1060, 380, 30, 0.4); textO('Ball', 1060, 460, 22, '#fff');
      drawHand(1180, 330); textO('Swipe hand', 1190, 460, 22, '#fff');
      textO('Curve Kick: everyone on the pitch', W / 2, 80, 36, '#ffd54f');
    },
  },
  title: {
    update() {
      state.t += STEP;
      // Enter: quick start, 2 players on one phone with the default shots (keyboard)
      if (pressed('Enter') || pressed('Space')) { sfx.tap(); startMatch('local', 0, Math.round(tune.shotsEach), { blue: '', red: '' }); return; }
      if (pressed('Digit1')) return openSetup('solo');
      if (pressed('Digit2')) return openSetup('cpu');
      if (pressed('Digit3')) return openSetup('local');
      if (pressed('Digit4')) return openSetup('net');
      for (const p of taps) for (const b of MENU) if (inBtn(b, p)) { sfx.tap(); return openSetup(b.mode); }
    },
    draw() {
      ctx.drawImage(bg, 0, 0, W, H);
      drawGoal(null);
      drawKeeper(GCX, GROUND - 56 * KS + Math.sin(state.t * 3) * 3, 'red', 'ready', 0, KS);
      drawStriker(568, 712, 'blue', 0); drawBall(BALL0.x, BALL0.y, 22, 0);
      ctx.fillStyle = 'rgba(20,33,61,0.72)'; ctx.fillRect(0, 0, W, H);
      drawSnow();
      textO('CURVE KICK', W / 2, 96, 84, '#ffd54f');
      text('Bend it past your dad, or dive and stop it!', W / 2, 160, 28, '#ffffff', 'center', true);
      // the makers: Pedro (green) and Rodrigo (red), with a little elf each
      drawElfHead(250, 118, 'blue', 1.25); textO('Pedro', 250, 186, 24, TEAM.blue.light);
      drawElfHead(1030, 118, 'red', 1.25); textO('Rodrigo', 1030, 186, 24, TEAM.red.light);
      textO('A game made by Pedro and Rodrigo, the Christmas elves, for Milan', W / 2, 222, 24, '#ffffff');
      text('Keeper taps a dive spot  ·  Striker swipes, bend it to curve', W / 2, 282, 22, '#d6e4ff');
      for (const b of MENU) drawButton(b, b.label, b.sub, b.fill);
      text(KEY_HELP + '  ·  1-4 pick a mode  ·  Enter quick start', W / 2, 594, 16, '#9fb3d9');
      drawCorners();
    },
  },
  setup: { // the name and shots form is HTML over the canvas
    update() { state.t += STEP; },
    draw() { ctx.drawImage(bg, 0, 0, W, H); drawGoal(null); ctx.fillStyle = 'rgba(20,33,61,0.6)'; ctx.fillRect(0, 0, W, H); drawCorners(); },
  },
  lobby: {
    update(dt) {
      lobby.t += dt; state.t += dt;
      for (const p of taps) {
        if (inBtn(LOBBY_BACK, p)) { netLeave(); scene = 'title'; sfx.tap(); return; }
        if ((lobby.stage === 'nogame' || lobby.stage === 'error') && inBtn(LOBBY_RETRY, p)) { sfx.tap(); return goLobby(lobby.stage === 'nogame' ? 'joining' : 'hosting', lobby.myName); }
      }
      if (pressed('Escape')) { netLeave(); scene = 'title'; return; }
      if (net.gone) { lobby.stage = 'error'; return; }
      const ready = net.me === 'blue' ? net.joined && net.setup : net.me === 'red' && net.setup;
      if (ready) startMatch('net', 0, net.setup.shots, net.names);
    },
    draw() {
      ctx.drawImage(bg, 0, 0, W, H); drawGoal(null);
      ctx.fillStyle = 'rgba(20,33,61,0.78)'; ctx.fillRect(0, 0, W, H);
      const dots = '.'.repeat(1 + Math.floor(lobby.t * 2) % 3);
      textO('2 PLAYERS, TWO PHONES', W / 2, 120, 50, '#ffd54f');
      if (lobby.stage === 'hosting') {
        textO(net.id ? `Waiting for the other phone${dots}` : `Making a game${dots}`, W / 2, 250, 40, '#ffffff');
        text('On the other phone, open this same address:', W / 2, 330, 26, '#d6e4ff', 'center', true);
        textO(location.host || 'this page', W / 2, 380, 40, '#a6eba9');
        text('then tap 2 PLAYERS on two phones, and JOIN.', W / 2, 430, 26, '#d6e4ff', 'center', true);
        text('You are GREEN and shoot first.', W / 2, 500, 24, '#ffffff', 'center', true);
      } else if (lobby.stage === 'joining') {
        textO(`Joining${dots}`, W / 2, 300, 44, '#ffffff');
      } else if (lobby.stage === 'nogame') {
        textO('No game to join yet', W / 2, 260, 44, '#ffffff');
        text('Tap HOST on the other phone first, then try again.', W / 2, 330, 26, '#d6e4ff', 'center', true);
        drawButton(LOBBY_RETRY, 'TRY AGAIN', '', '#ffd54f');
      } else if (lobby.stage === 'away') {
        textO('Two phones play through the computer', W / 2, 240, 40, '#ffffff');
        text('At home, with the computer on, open the game on both phones', W / 2, 320, 26, '#d6e4ff', 'center', true);
        text("from the computer's address (http://...:8765), not from the app.", W / 2, 356, 26, '#d6e4ff', 'center', true);
        text('Here you can play SOLO, 1 PLAYER, or 2 PLAYERS on one phone.', W / 2, 440, 24, '#ffd54f', 'center', true);
      } else {
        textO('Could not reach the home server', W / 2, 250, 40, '#ff8a80');
        text('Two phones need the game running on the computer (server.py),', W / 2, 320, 24, '#d6e4ff', 'center', true);
        text('and both phones on the same Wi-Fi.', W / 2, 356, 24, '#d6e4ff', 'center', true);
        drawButton(LOBBY_RETRY, 'TRY AGAIN', '', '#ffd54f');
      }
      drawButton(LOBBY_BACK, 'BACK', '', '#ffffff');
      drawCorners();
    },
  },
  play: {
    update(dt) {
      if (state.mode !== 'net' && (pressed('KeyP') || pressed('Escape'))) { scene = 'pause'; return; }
      if (state.mode === 'net' && net.gone) { scene = 'gone'; return; }
      updatePlay(dt);
    },
    draw() {
      const ph = state.phase, S = TEAM[striker()], K = keeper();
      if (ph === 'pass') { // the cover: hides the keeper's pick while the phone changes hands
        const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, S.main); g.addColorStop(1, S.dark);
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        drawBall(W / 2, 200, 60, state.t);
        textO(`${nameOf(striker()).toUpperCase()}, YOUR SHOT!`, W / 2, 330, 68, '#ffffff');
        text(`${nameOf(K)} has picked a secret dive spot.`, W / 2, 410, 30, '#ffffff', 'center', true);
        text(`Give the phone to ${nameOf(striker())}.`, W / 2, 452, 30, '#ffffff', 'center', true);
        if (state.pt > 0.35) textO('Tap when ready', W / 2, 560, 38, '#ffd54f');
        drawCorners();
        return;
      }
      drawPitch();
      drawPrompts();
    },
  },
  pause: {
    update() { if (pressed('KeyP') || pressed('Escape') || taps.length) scene = 'play'; },
    draw() {
      scenes.play.draw();
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(0, 0, W, H);
      textO('Paused', W / 2, H / 2 - 20, 64, '#ffffff');
      text('P or tap to carry on', W / 2, H / 2 + 40, 26, '#ffffff', 'center', true);
    },
  },
  gone: {
    update() { if (taps.length || pressed('Enter')) { netLeave(); scene = 'title'; } },
    draw() {
      drawPitch();
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, 0, W, H);
      textO('The other phone left the game', W / 2, H / 2 - 20, 48, '#ffffff');
      text('Tap to go back to the menu', W / 2, H / 2 + 40, 26, '#ffffff', 'center', true);
    },
  },
  results: {
    update(dt) {
      state.t += dt; state.pt += dt; updateParts(dt);
      if (state.pt < 1) return;
      for (const p of taps) if (inBtn(RES_MENU, p)) { netLeave(); scene = 'title'; sfx.tap(); return; }
      if (pressed('Escape')) { netLeave(); scene = 'title'; return; }
      if (pressed('Enter') || pressed('Space') || taps.length) {
        sfx.tap();
        if (state.mode === 'net') { if (!state.rematchSent) { state.rematchSent = true; netSend({ t: 'rematch', m: state.matchId + 1 }); } }
        else startMatch(state.mode, state.matchId + 1, state.N, state.names);
      }
    },
    draw() {
      drawPitch(false);
      const T = TEAM[state.winner];
      ctx.fillStyle = 'rgba(20,33,61,0.84)'; ctx.beginPath(); ctx.roundRect(200, 140, 880, 440, 30); ctx.fill();
      const pop = ease(clamp(state.pt / 0.4, 0, 1));
      ctx.save(); ctx.translate(W / 2, 220); ctx.scale(pop, pop); textO(state.gained, 0, 0, state.gained.length > 14 ? 64 : 80, T.light); ctx.restore();
      if (state.mode === 'solo') { // one ball per shot: scored balls bright, missed ones faded
        const list = state.shots.blue, gap = Math.min(70, 640 / list.length);
        list.forEach((r, i) => drawBall(W / 2 + (i - (list.length - 1) / 2) * gap, 306, 24, i, r === 'goal' ? 1 : 0.3));
      } else textO(`${nameOf('blue').toUpperCase()} ${goals('blue')}  -  ${goals('red')} ${nameOf('red').toUpperCase()}`, W / 2, 310, 44, '#ffffff');
      const lost = other(state.winner);
      const g = goals('blue'), N = state.N;
      const line = state.mode === 'solo' ? (g === N ? 'Perfect! Rodrigo could not stop a single one!' : g * 2 >= N ? 'Great shooting! Can you score them all?' : 'Keep practising, Rodrigo is a tricky keeper!')
        : state.mode === 'cpu' ? (state.winner === 'blue' ? 'You beat the computer!' : 'The computer wins this time. Try again!')
        : `Good game, ${nameOf(lost)}! Want revenge?`;
      text(line, W / 2, 368, 26, '#d6e4ff', 'center', true);
      if (state.pt > 1) {
        textO(state.rematchSent ? 'Waiting for the other phone...' : 'Tap for a rematch', W / 2, 440, 34, '#ffd54f');
        drawButton(RES_MENU, 'MENU', '', '#ffffff');
      }
    },
  },
};
const RES_MENU = { x: W / 2, y: 520, w: 220, h: 60 };

// ---- The opening: Pedro and Rodrigo present their game with a little match ----------------
// A scripted 2-shots-each match (Pedro green shoots first). Each line: the keeper's dive spot
// and the shot (u across, v up, curve), chosen so it plays goal, goal, goal, save: Pedro wins 2-1.
const INTRO_SHOTS = [
  { dive: 3, shot: { u: 0.7, v: 0.74, curve: -0.85 }, say: 'Pedro bends it toward the top corner...' },
  { dive: 2, shot: { u: -0.62, v: 0.3, curve: 0.7 }, say: 'Rodrigo curls one low to the left...' },
  { dive: 5, shot: { u: -0.74, v: 0.8, curve: 0.9 }, say: 'Pedro again, with a giant curve!' },
  { dive: 5, shot: { u: 0.56, v: 0.3, curve: -0.5 }, say: 'Rodrigo has to score...' },
];
const INTRO_CREDITS = 6.8, INTRO_AIM = 0.65, INTRO_RESULT = 1.0, INTRO_END = 6.4, INTRO_FLIGHT = 1.6, INTRO_READ = 4.4; // seconds (animation, not tuning)
let intro = { stage: 'credits', t: 0 };
function startIntro() {
  reset('intro', 0, 2, { blue: 'Pedro', red: 'Rodrigo' });
  intro = { stage: 'credits', t: 0 }; scene = 'intro';
  startMusic();
}
function endIntro() { reset(); scene = 'title'; } // the tune keeps playing through the menu and the matches
// ---- Keep the phone's screen on while the game is open -------------------------------------
// The Wake Lock API works on https and localhost; over the home Wi-Fi (plain http) phones refuse
// it, so the fallback plays a tiny silent looping video of the game, which keeps Android awake.
let wake = { lock: null, video: null };
function keepAwake() {
  if (navigator.wakeLock && window.isSecureContext) {
    navigator.wakeLock.request('screen').then(l => { wake.lock = l; l.addEventListener('release', () => { wake.lock = null; }); })
      .catch(awakeVideo);
  } else awakeVideo();
}
function awakeVideo() {
  if (!canvas.captureStream) return;
  if (!wake.video) {
    const v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.setAttribute('playsinline', '');
    v.setAttribute('aria-hidden', 'true');
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;';
    v.srcObject = canvas.captureStream(2);
    document.body.appendChild(v); wake.video = v;
  }
  const p = wake.video.play(); if (p && p.catch) p.catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && scene !== 'start' && !wake.lock) keepAwake(); // phones drop it when hidden
});

/** The first tap or key: full screen (needs that very tap), sound on, screen kept on, then the intro. */
function beginFromStart() {
  if (scene !== 'start') return;
  if (fsAble && !isFull()) toggleFull();
  startAudio(); keepAwake(); startIntro();
}
scenes.start = {
  update() {
    state.t += STEP;
    if (pressed('Enter') || pressed('Space') || taps.length) beginFromStart(); // a check driving window.game
  },
  draw() {
    ctx.drawImage(bg, 0, 0, W, H); drawGoal(null);
    drawKeeper(GCX, GROUND - 56 * KS + Math.sin(state.t * 3) * 3, 'red', 'ready', 0, KS);
    drawStriker(568, 712, 'blue', 0); drawBall(BALL0.x, BALL0.y, 22, 0);
    drawSnow();
    ctx.fillStyle = 'rgba(20,33,61,0.6)'; ctx.fillRect(0, 0, W, H);
    drawElfHead(390, 250, 'blue', 2); drawElfHead(890, 250, 'red', 2);
    const s = 1 + 0.06 * Math.sin(state.t * 4);
    ctx.save(); ctx.translate(W / 2, 400); ctx.scale(s, s);
    ctx.fillStyle = '#ffd54f'; ctx.beginPath(); ctx.roundRect(-210, -46, 420, 92, 46); ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = INK; ctx.stroke();
    text('TAP TO START', 0, 2, 44, INK, 'center', true);
    ctx.restore();
    text('Sound on!  The game opens in full screen.', W / 2, 490, 24, '#ffffff', 'center', true);
  },
};
function introShot() { // the next scripted shot: the keeper has picked, the finger starts its swipe
  state.dive = INTRO_SHOTS[state.k].dive; state.shot = null; state.trail = [];
  setPhase('aim'); sfx.whistle();
}
/** The scripted swipe: the finger traces a bent path from the ball toward where the shot goes. */
function introSwipe(q) {
  const s = INTRO_SHOTS[state.k].shot, ex = goalX(s.u), ey = goalY(s.v);
  return { x: lerp(BALL0.x, lerp(BALL0.x, ex, 0.5), q) + s.curve * 90 * 4 * q * (1 - q), y: lerp(BALL0.y, lerp(BALL0.y, ey, 0.55), q) };
}
scenes.intro = {
  update(dt) {
    intro.t += dt;
    // only the small SKIP button (or Escape on a keyboard) skips: other taps keep a phone awake safely
    if (taps.some(p => inBtn(SKIP, p)) || pressed('Escape')) { sfx.tap(); return endIntro(); }
    if (intro.stage === 'credits') {
      state.t += dt;
      if (intro.t > INTRO_CREDITS) { intro.stage = 'match'; introShot(); }
    } else if (intro.stage === 'match') {
      if (state.phase === 'aim') {
        state.t += dt; state.pt += dt;
        if (state.pt > INTRO_AIM) launch(INTRO_SHOTS[state.k].shot);
      } else if (state.phase === 'flight') updatePlay(dt * INTRO_FLIGHT); // the elves' shots fly a bit faster
      else if (state.phase === 'result') {
        state.t += dt; state.pt += dt; updateParts(dt);
        if (state.pt > INTRO_RESULT) {
          state.shots[striker()].push(state.shot.outcome);
          if (state.k + 1 < INTRO_SHOTS.length) { state.k++; introShot(); }
          else { // stay on the last shot, so the save stays on screen behind the ending
            intro.stage = 'end'; intro.t = 0; sfx.win();
            for (let i = 0; i < 90; i++) confetti(rng() * W, -20 - rng() * 200, i % 2 ? TEAM.blue.main : TEAM.red.main);
          }
        }
      }
    } else {
      state.t += dt; updateParts(dt);
      if (intro.t > INTRO_END) endIntro();
    }
  },
  draw() {
    const fade = (t0, t1, t) => clamp(Math.min((t - t0) / 0.4, (t1 - t) / 0.4), 0, 1);
    if (intro.stage === 'credits') {
      ctx.drawImage(bg, 0, 0, W, H); drawGoal(null);
      drawKeeper(GCX, GROUND - 56 * KS + Math.sin(state.t * 3) * 3, 'red', 'ready', 0, KS);
      drawStriker(568, 712, 'blue', 0); drawBall(BALL0.x, BALL0.y, 22, 0);
      drawSnow();
      ctx.fillStyle = 'rgba(20,33,61,0.72)'; ctx.fillRect(0, 0, W, H);
      const t = intro.t;
      let a = fade(0, 3.4, t);
      if (a > 0) {
        ctx.globalAlpha = a;
        drawElfHead(470, 250, 'blue', 2.2); drawElfHead(810, 250, 'red', 2.2);
        textO('Pedro', 470, 340, 40, TEAM.blue.light); textO('Rodrigo', 810, 340, 40, TEAM.red.light);
        textO('the Christmas elves, present...', W / 2, 430, 44, '#ffffff');
        ctx.globalAlpha = 1;
      }
      a = fade(3.4, INTRO_CREDITS + 0.4, t);
      if (a > 0) {
        ctx.globalAlpha = a;
        textO('a game they made', W / 2, 290, 56, '#ffffff');
        textO('for Milan', W / 2, 380, 76, '#ffd54f');
        ctx.globalAlpha = 1;
      }
    } else {
      drawPitch(intro.stage === 'match');
      if (intro.stage === 'match') {
        const ph = state.phase, line = INTRO_SHOTS[state.k];
        if (ph === 'aim') {
          textO(line.say, W / 2, 112, 32, TEAM[striker()].light);
          const q = clamp((state.pt - 0.1) / (INTRO_AIM - 0.2), 0, 1);
          if (q > 0) {
            ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            ctx.beginPath(); for (let i = 0; i <= 20; i++) { const p = introSwipe(q * i / 20); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); } ctx.stroke();
          }
        } else if (ph === 'flight') textO(line.say, W / 2, 112, 32, TEAM[striker()].light);
        else drawPrompts();
      } else {
        ctx.fillStyle = `rgba(20,33,61,${0.75 * clamp(intro.t / 0.5, 0, 1)})`; ctx.fillRect(0, 0, W, H);
        const pop = ease(clamp(intro.t / 0.4, 0, 1));
        if (intro.t < INTRO_READ) { // long enough to read out loud
          ctx.save(); ctx.translate(W / 2, 250); ctx.scale(pop, pop); textO('PEDRO WINS 2 - 1!', 0, 0, 72, TEAM.blue.light); ctx.restore();
          textO('Rodrigo wants a rematch... but first:', W / 2, 350, 34, '#ffffff');
          textO("it's your turn, Milan!", W / 2, 410, 48, '#ffd54f');
          drawElfHead(250, 300, 'blue', 2); drawElfHead(1030, 300, 'red', 2);
        } else {
          const z = ease(clamp((intro.t - INTRO_READ) / 0.5, 0, 1));
          ctx.save(); ctx.translate(W / 2, 330); ctx.scale(0.5 + z * 0.5, 0.5 + z * 0.5); textO('CURVE KICK', 0, 0, 110, '#ffd54f'); ctx.restore();
        }
        for (const p of state.parts) {
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-6, -3, 12, 6); ctx.restore();
        }
      }
    }
    // the small SKIP button, top right
    ctx.fillStyle = 'rgba(20,33,61,0.75)'; ctx.beginPath(); ctx.roundRect(SKIP.x - SKIP.w / 2, SKIP.y - SKIP.h / 2, SKIP.w, SKIP.h, SKIP.h / 2); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.stroke();
    text('SKIP', SKIP.x - 12, SKIP.y + 1, 22, '#ffffff', 'center', true);
    ctx.fillStyle = '#ffffff';
    for (const dx of [26, 38]) { ctx.beginPath(); ctx.moveTo(SKIP.x + dx - 6, SKIP.y - 8); ctx.lineTo(SKIP.x + dx + 4, SKIP.y); ctx.lineTo(SKIP.x + dx - 6, SKIP.y + 8); ctx.closePath(); ctx.fill(); }
  },
};
const SKIP = { x: 1188, y: 112, w: 140, h: 48 };

// ---- Loop: fixed step, frame time clamped ---------------------------------------------
function step() {
  if (pressed('KeyM')) { setMuted(!muted); hit.delete('KeyM'); }
  for (let i = taps.length - 1; i >= 0; i--) { // the speaker button, on every screen
    const p = taps[i];
    if (Math.hypot(p.x - MUTE.x, p.y - MUTE.y) < MUTE.r + 10) { setMuted(!muted); taps.splice(i, 1); }
  }
  processNet();
  scenes[scene].update(STEP); hit.clear(); taps.length = 0; swipes.length = 0;
}
let last, acc = 0, ALPHA = 1;
function tick() {
  const now = clock.now();
  acc += Math.min(now - last, 0.25); last = now;
  while (acc >= STEP) { step(); acc -= STEP; }
  ALPHA = acc / STEP;
  drawFrame();
}
function drawFrame() { scenes[scene].draw(); }
function frame() { tick(); requestAnimationFrame(frame); }
function timer() { if (document.visibilityState === 'visible' && clock.now() - last > 0.1) tick(); }

// ---- What a check can read and drive (?manual=1 stops the loop; players never see it) ----
window.game = {
  get scene() { return scene; },
  get state() { return state; },
  press(code) { hit.add(code); },
  hold(code, on) { on ? down.add(code) : down.delete(code); },
  get events() { return events; },
  step(n = 1, draw = true, alpha = 1) {
    for (let i = 0; i < n; i++) step();
    if (draw) { ALPHA = alpha; drawFrame(); }
  },
};

reset();
// the app icon, drawn by the game itself: ?scene=icon shows it alone, for the icon files
function drawIcon(c2) {
  const g = c2.createLinearGradient(0, 0, 0, 512); g.addColorStop(0, '#1d4e89'); g.addColorStop(0.55, '#2e9e44'); g.addColorStop(1, '#1b6b2c');
  c2.fillStyle = g; c2.fillRect(0, 0, 512, 512);
  c2.fillStyle = 'rgba(255,255,255,0.12)'; for (let i = 0; i < 8; i++) c2.fillRect(0, 300 + i * 30, 512, 15);
  drawElfHead(165, 215, 'blue', 2.6); drawElfHead(347, 215, 'red', 2.6); drawBall(256, 395, 58, 0.4);
}
if (params.get('scene') === 'icon') {
  canvas.width = canvas.height = 512; ctx.setTransform(1, 0, 0, 1, 0, 0); drawIcon(ctx);
  const c = document.createElement('canvas'), n = Math.min(1024, Math.max(16, +params.get('size') || 512)); c.width = c.height = n;
  c.getContext('2d').drawImage(canvas, 0, 0, 512, 512, 0, 0, n, n);
  document.body.innerHTML = ''; c.style.cssText = 'position:fixed;left:0;top:0'; document.body.appendChild(c);
  throw new Error('icon only'); // stop the game here: this page is only the icon
}
// online (https), keep a copy on the phone so the game opens with no computer and no Wi-Fi
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
scene = params.get('scene') || 'start';
if (!Object.prototype.hasOwnProperty.call(scenes, scene)) scene = 'start'; // only real scenes from the address
if (scene === 'play') beginShot();
if (scene === 'intro') startIntro();
last = clock.now();
if (params.get('manual') === '1') drawFrame();
else { requestAnimationFrame(frame); setInterval(timer, 50); }
