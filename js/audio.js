// All the sound: music is synthesized and pre-rendered at load (ambient drone, tension, chase, escape),
// SFX are a mix of real CC0 recordings (sounds/) and synthesis (metal footsteps, buzz, heartbeat).
const SR = 44100;
let ctx = null, master, musicBus, sfxBus, comp, verbSend, verb;
const buffers = {}, loops = {};
let muted = false;
export const A = { ready: false, vol: { master: 0.9, music: 0.7, sfx: 1 } };

function noiseBuf(c, secs, brown) {
  const b = c.createBuffer(2, Math.floor(secs * c.sampleRate), c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let last = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; } }
  return b;
}
function impulse(c, secs, decay) {
  const b = c.createBuffer(2, Math.floor(secs * c.sampleRate), c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < d.length; i++) { const t = i / d.length; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (t < 0.002 ? t / 0.002 : 1); } }
  return b;
}
const midi = n => 440 * Math.pow(2, (n - 69) / 12);

// ------------------------------- music (offline render) -------------------------------
async function render(secs, fn) {
  const c = new OfflineAudioContext(2, Math.floor(secs * SR), SR);
  const out = c.createGain(); out.connect(c.destination);
  const rv = c.createConvolver(); rv.buffer = impulse(c, 4.5, 2.2); const rg = c.createGain(); rg.gain.value = 0.55; rv.connect(rg); rg.connect(out);
  fn(c, out, rv, secs);
  return await c.startRendering();
}
function tone(c, dest, type, f, t0, dur, vol, a = 0.01, r = 0.3, det = 0) {
  const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det;
  const g = c.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + a); g.gain.setValueAtTime(vol, t0 + Math.max(a, dur - r)); g.gain.linearRampToValueAtTime(0, t0 + dur);
  o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + dur + 0.05); return { o, g };
}
function metalRing(c, dest, t0, base, vol, decay) {
  const n = c.createBufferSource(); n.buffer = noiseBuf(c, 0.05, false);
  const g = c.createGain(); g.gain.value = vol;
  n.connect(g);
  for (const k of [1, 2.76, 5.4, 8.93]) {
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = base * k * (0.98 + Math.random() * 0.04); bp.Q.value = 90;
    const eg = c.createGain(); eg.gain.setValueAtTime(3 / k, t0); eg.gain.exponentialRampToValueAtTime(0.001, t0 + decay / Math.sqrt(k));
    g.connect(bp); bp.connect(eg); eg.connect(dest);
  }
  n.start(t0);
}
function boom(c, dest, t0, vol, f0 = 70) {
  const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f0 * 1.8, t0); o.frequency.exponentialRampToValueAtTime(f0 * 0.5, t0 + 0.6);
  const g = c.createGain(); g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.9);
  o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + 1);
  const n = c.createBufferSource(); n.buffer = noiseBuf(c, 0.3, true); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 300;
  const ng = c.createGain(); ng.gain.setValueAtTime(vol * 0.8, t0); ng.gain.exponentialRampToValueAtTime(0.001, t0 + 0.3);
  n.connect(lp); lp.connect(ng); ng.connect(dest); n.start(t0);
}

function ambientMusic(c, out, rv, L) {
  // low drone with a slow-breathing filter
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 160; lp.Q.value = 6;
  const lfo = c.createOscillator(); lfo.frequency.value = 1 / 10; const lg = c.createGain(); lg.gain.value = 70; lfo.connect(lg); lg.connect(lp.frequency); lfo.start();
  const dg = c.createGain(); dg.gain.value = 0.22; lp.connect(dg); dg.connect(out); dg.connect(rv);
  for (const [f, d] of [[43.65, 0], [43.65, 9], [65.4, -6], [87.3, 4], [92.5, -3]]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d; o.connect(lp); o.start(); }
  // air
  const n = c.createBufferSource(); n.buffer = noiseBuf(c, L, true); const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 500; nf.Q.value = 0.6; const ng = c.createGain(); ng.gain.value = 0.05; n.connect(nf); nf.connect(ng); ng.connect(out); n.start();
  // metal resonances and distant booms
  for (let t = 1.5; t < L - 5; t += 3 + Math.random() * 5) {
    const p = c.createStereoPanner(); p.pan.value = Math.random() * 2 - 1; p.connect(rv); p.connect(out);
    metalRing(c, p, t, 120 + Math.random() * 260, 0.06, 4 + Math.random() * 3);
  }
  for (const t of [6, 22, 31]) boom(c, rv, t, 0.25, 55);
  // high, sour glassy tones
  for (let t = 4; t < L - 8; t += 9) tone(c, rv, 'sine', midi(84 + [0, 1, 6][Math.floor(Math.random() * 3)]), t, 7, 0.018, 3, 3, Math.random() * 20);
}
function tensionMusic(c, out, rv, L) {
  for (const n of [74, 75, 81, 82]) {
    const { o } = tone(c, rv, 'sawtooth', midi(n), 0, L, 0.014, 2, 0.01, (Math.random() - 0.5) * 18);
    const v = c.createOscillator(); v.frequency.value = 5 + Math.random(); const vg = c.createGain(); vg.gain.value = 9; v.connect(vg); vg.connect(o.detune); v.start();
  }
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
  for (const n of [62, 63]) tone(c, lp, 'triangle', midi(n), 0, L, 0.05, 1, 0.01);
  lp.connect(out); lp.connect(rv);
  for (let t = 0; t < L; t += 1.6) boom(c, out, t, 0.18, 48);
}
function chaseMusic(c, out, rv, L) {
  const bpm = 150, sp = 60 / bpm / 4; // 16th
  const steps = Math.floor(L / sp);
  const kick = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0];
  const notes = [50, 50, 53, 50, 52, 50, 49, 50, 50, 50, 55, 50, 53, 52, 49, 46];
  const bassF = c.createBiquadFilter(); bassF.type = 'lowpass'; bassF.frequency.value = 900; bassF.Q.value = 4; const bg = c.createGain(); bg.gain.value = 0.5; bassF.connect(bg); bg.connect(out);
  for (let i = 0; i < steps; i++) {
    const t = i * sp, s = i % 16, bar = Math.floor(i / 16);
    if (kick[s]) boom(c, out, t, 0.6, 60);
    if (s === 4 || s === 12) { metalRing(c, out, t, 340, 0.18, 0.5); metalRing(c, rv, t, 340, 0.08, 1.2); }
    if (s % 2 === 1 && bar % 2 === 1) { const p = c.createStereoPanner(); p.pan.value = s < 8 ? -0.6 : 0.6; p.connect(out); metalRing(c, p, t, 2100, 0.03, 0.12); }
    const n = notes[s] - (bar % 4 === 3 ? 2 : 0);
    tone(c, bassF, 'sawtooth', midi(n - 12), t, sp * 0.9, 0.16, 0.005, 0.05);
    tone(c, bassF, 'sawtooth', midi(n - 12), t, sp * 0.9, 0.12, 0.005, 0.05, 12);
  }
  // shrieking strings that climb
  const bars = steps / 16;
  for (let b = 0; b < bars; b += 2) {
    const t0 = b * 16 * sp, d = 32 * sp;
    for (const n of [86, 87, 93]) {
      const { o } = tone(c, rv, 'sawtooth', midi(n + (b % 4 === 2 ? 1 : 0)), t0, d, 0.012, d * 0.7, 0.1);
      o.frequency.linearRampToValueAtTime(midi(n + 2), t0 + d);
    }
  }
}
function escapeMusic(c, out, rv, L) {
  for (const n of [57, 64, 69, 71, 76]) tone(c, rv, 'triangle', midi(n), 0.2, L - 0.2, 0.035, 4, 4, (Math.random() - 0.5) * 8);
  for (const n of [45, 52]) tone(c, out, 'sine', midi(n), 0, L, 0.06, 3, 4);
}

// ------------------------------- runtime -------------------------------
const SOUNDS = { metal_hit: 5, metal_fall: 5, hit_bone: 10, v_pant: 11, v_scream_m: 6, bodyfall: 4, door_bang: 9, creak: 1, z_yell: 6 };
async function loadSamples() {
  const jobs = [];
  for (const k in SOUNDS) for (let i = 0; i < SOUNDS[k]; i++) jobs.push(fetch(`sounds/${k}_${i}.mp3`).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b)).then(buf => { (buffers[k] = buffers[k] || [])[i] = buf; }).catch(() => { }));
  await Promise.all(jobs);
}

export async function initAudio(mute) {
  muted = !!mute;
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5;
  master = ctx.createGain(); master.gain.value = muted ? 0 : A.vol.master;
  comp.connect(master); master.connect(ctx.destination);
  musicBus = ctx.createGain(); musicBus.gain.value = A.vol.music; musicBus.connect(comp);
  sfxBus = ctx.createGain(); sfxBus.gain.value = A.vol.sfx; sfxBus.connect(comp);
  verb = ctx.createConvolver(); verb.buffer = impulse(ctx, 2.8, 2.6); // long steel corridor tail
  verbSend = ctx.createGain(); verbSend.gain.value = 0.32; verbSend.connect(verb); verb.connect(sfxBus);
  const [amb, ten, cha, esc] = await Promise.all([render(40, ambientMusic), render(16, tensionMusic), render(60 / 150 * 4 * 16, chaseMusic), render(20, escapeMusic), loadSamples()]);
  for (const [k, b] of [['amb', amb], ['ten', ten], ['chase', cha], ['esc', esc]]) {
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true;
    const g = ctx.createGain(); g.gain.value = 0; s.connect(g); g.connect(musicBus); s.start();
    loops[k] = g;
  }
  // fluorescent buzz bed
  {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 120;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 240; bp.Q.value = 3;
    const g = ctx.createGain(); g.gain.value = 0; o.connect(bp); bp.connect(g); g.connect(sfxBus); o.start();
    loops.buzz = g;
  }
  // heavy breathing / wind noise bed for sprinting
  {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 3, false); n.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.8;
    const g = ctx.createGain(); g.gain.value = 0; n.connect(bp); bp.connect(g); g.connect(sfxBus); n.start();
    loops.wind = g;
  }
  // ventilation: a low rumble of air through the ducts, with a 50 Hz motor hum under it
  {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 4, true); n.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180;
    const o = ctx.createOscillator(); o.frequency.value = 50; const og = ctx.createGain(); og.gain.value = 0.25;
    const g = ctx.createGain(); g.gain.value = 0; n.connect(lp); lp.connect(g); o.connect(og); og.connect(g); g.connect(sfxBus); n.start(); o.start();
    loops.vent = g;
  }
  A.ready = true;
}
export function resume() { if (ctx && ctx.state !== 'running') ctx.resume(); }
export function setVolumes() { if (!ctx) return; master.gain.value = muted ? 0 : A.vol.master; musicBus.gain.value = A.vol.music; sfxBus.gain.value = A.vol.sfx; }
export function setLoop(k, v, ramp = 1) { if (!loops[k]) return; const g = loops[k].gain; g.cancelScheduledValues(ctx.currentTime); g.setTargetAtTime(v, ctx.currentTime, ramp / 3); }

export function listener(cam) {
  if (!ctx) return;
  const L = ctx.listener, p = cam.position, t = ctx.currentTime;
  const f = { x: 0, y: 0, z: -1 }; const e = cam.matrixWorld.elements;
  f.x = -e[8]; f.y = -e[9]; f.z = -e[10];
  if (L.positionX) { L.positionX.setValueAtTime(p.x, t); L.positionY.setValueAtTime(p.y, t); L.positionZ.setValueAtTime(p.z, t); L.forwardX.setValueAtTime(f.x, t); L.forwardY.setValueAtTime(f.y, t); L.forwardZ.setValueAtTime(f.z, t); L.upX.setValueAtTime(0, t); L.upY.setValueAtTime(1, t); L.upZ.setValueAtTime(0, t); }
  else { L.setPosition(p.x, p.y, p.z); L.setOrientation(f.x, f.y, f.z, 0, 1, 0); }
}
function out3d(pos, { muffle = 0 } = {}) {
  if (!pos) return sfxBus;
  const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 1.5; p.rolloffFactor = 1.1; p.maxDistance = 60;
  p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
  if (muffle) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400 - muffle * 1900; lp.connect(p); p.connect(sfxBus); p.connect(verbSend); return lp; }
  p.connect(sfxBus); p.connect(verbSend);
  return p;
}
export function sample(k, { vol = 1, rate = 1, pos = null, muffle = 0, dist = 0 } = {}) {
  if (!ctx || !buffers[k]) return;
  const list = buffers[k].filter(Boolean); if (!list.length) return;
  const s = ctx.createBufferSource(); s.buffer = list[Math.floor(Math.random() * list.length)]; s.playbackRate.value = rate * (0.95 + Math.random() * 0.1);
  const g = ctx.createGain(); g.gain.value = vol;
  let node = g;
  if (dist) { const ws = ctx.createWaveShaper(); const cu = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; cu[i] = Math.tanh(x * (1 + dist * 8)); } ws.curve = cu; g.connect(ws); node = ws; }
  s.connect(g); node.connect(out3d(pos, { muffle })); s.start();
  return s;
}

// synthesized steel footstep: a dull thump + ringing plate partials
export function step({ vol = 1, pos = null, heavy = 0, run = 0 } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime, dest = out3d(pos);
  const g = ctx.createGain(); g.gain.value = vol; g.connect(dest);
  const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(95 - heavy * 30, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.08);
  const og = ctx.createGain(); og.gain.setValueAtTime(0.7 + heavy * 0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.12); o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.15);
  const n = ctx.createBufferSource(); n.buffer = stepNoise || (stepNoise = noiseBuf(ctx, 0.08, false));
  const ng = ctx.createGain(); ng.gain.setValueAtTime(0.5 + run * 0.4, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.05); n.connect(ng);
  const base = 260 + Math.random() * 160 - heavy * 90;
  for (const k of [1, 2.3, 4.1, 6.7]) {
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = base * k * (0.97 + Math.random() * 0.06); bp.Q.value = 22;
    const eg = ctx.createGain(); eg.gain.setValueAtTime(1.2 / k, t); eg.gain.exponentialRampToValueAtTime(0.001, t + (0.25 + heavy * 0.2) / Math.sqrt(k));
    ng.connect(bp); bp.connect(eg); eg.connect(g);
  }
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3000; const hg = ctx.createGain(); hg.gain.value = 0.15; ng.connect(hp); hp.connect(hg); hg.connect(g);
  n.start(t);
}
let stepNoise = null;

export function heartbeat(vol) {
  if (!ctx) return; const t = ctx.currentTime;
  for (const [d, v] of [[0, 1], [0.16, 0.7]]) {
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(62, t + d); o.frequency.exponentialRampToValueAtTime(38, t + d + 0.12);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(vol * v, t + d + 0.012); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.18);
    o.connect(g); g.connect(sfxBus); o.start(t + d); o.stop(t + d + 0.2);
  }
}
// a horror "sting": deep hit + screeching cluster
export function sting(vol = 1) {
  if (!ctx) return; const t = ctx.currentTime;
  boom(ctx, sfxBus, t, 0.9 * vol, 40);
  for (const n of [88, 89, 94]) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(midi(n), t); o.frequency.linearRampToValueAtTime(midi(n - 3), t + 2.5);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05 * vol, t + 0.04); g.gain.exponentialRampToValueAtTime(0.001, t + 2.6);
    o.connect(g); g.connect(sfxBus); g.connect(verbSend); o.start(t); o.stop(t + 2.7);
  }
}
export function screech(vol = 1) { // jump scare
  if (!ctx) return; const t = ctx.currentTime;
  const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 1.2, false);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(1800, t); bp.frequency.exponentialRampToValueAtTime(600, t + 1.1); bp.Q.value = 2;
  const g = ctx.createGain(); g.gain.setValueAtTime(0.9 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
  n.connect(bp); bp.connect(g); g.connect(sfxBus); n.start(t);
  for (const f of [700, 740, 1110, 1480]) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 1.1);
    const m = ctx.createOscillator(); m.frequency.value = 37; const mg = ctx.createGain(); mg.gain.value = f * 0.2; m.connect(mg); mg.connect(o.frequency); m.start(t); m.stop(t + 1.2);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.09 * vol, t); og.gain.exponentialRampToValueAtTime(0.001, t + 1.15);
    o.connect(og); og.connect(sfxBus); o.start(t); o.stop(t + 1.2);
  }
  boom(ctx, sfxBus, t, 1.2 * vol, 35);
  sample('z_yell', { vol: 1.4 * vol, rate: 0.75, dist: 0.6 });
}
export function zap(pos) { // a bulb popping
  if (!ctx) return; const t = ctx.currentTime, d = out3d(pos);
  const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.25, false); const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1500; n.connect(hp); hp.connect(g); g.connect(d); n.start(t);
}
export function uiBeep(f = 660, d = 0.08, v = 0.12, type = 'square') { if (!ctx) return; const t = ctx.currentTime; const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + d); o.connect(g); g.connect(sfxBus); o.start(t); o.stop(t + d + 0.02); }
export function flareHiss(pos, secs) {
  if (!ctx) return null; const t = ctx.currentTime;
  const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 2, false); n.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.7;
  const g = ctx.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.setValueAtTime(0.25, t + secs - 1); g.gain.linearRampToValueAtTime(0, t + secs);
  n.connect(bp); bp.connect(g); g.connect(out3d(pos)); n.start(t); n.stop(t + secs + 0.1);
}

// a wet, rattling croak: rapid throat clicks (the sound it makes while it watches or runs)
export function croak(pos, vol = 1, secs = 1.1) {
  if (!ctx) return; const t = ctx.currentTime, d = out3d(pos);
  const g = ctx.createGain(); g.gain.value = vol; g.connect(d);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 4; bp.connect(g);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500; lp.connect(g);
  const nb = noiseBuf(ctx, 0.02, false);
  let k = t, rate = 18 + Math.random() * 10;
  while (k < t + secs) {
    const n = ctx.createBufferSource(); n.buffer = nb; n.playbackRate.value = 0.6 + Math.random() * 0.5;
    const e = ctx.createGain(); const env = Math.sin(Math.PI * (k - t) / secs);
    e.gain.setValueAtTime(0.9 * env, k); e.gain.exponentialRampToValueAtTime(0.001, k + 0.018);
    n.connect(e); e.connect(bp); e.connect(lp); n.start(k);
    k += 1 / (rate + Math.sin((k - t) * 9) * 6);
  }
}
// slow, heavy breathing right next to you
export function breath(pos, vol = 1) {
  if (!ctx) return; const t = ctx.currentTime, d = out3d(pos);
  const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 3.2, false);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(500, t); bp.Q.value = 1.6;
  const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
  // in ... out, with a rattle on the out
  g.gain.linearRampToValueAtTime(0.35 * vol, t + 0.9); g.gain.linearRampToValueAtTime(0.02, t + 1.3);
  bp.frequency.linearRampToValueAtTime(900, t + 0.9); bp.frequency.setValueAtTime(380, t + 1.4);
  g.gain.linearRampToValueAtTime(0.5 * vol, t + 1.7); g.gain.exponentialRampToValueAtTime(0.001, t + 3.1);
  n.connect(bp); bp.connect(g); g.connect(d); n.start(t);
  setTimeout(() => croak(pos, 0.5 * vol, 1.2), 1400);
}
// a deep warped stinger for when it is suddenly there
export function glitchHit(vol = 1) {
  if (!ctx) return; const t = ctx.currentTime;
  boom(ctx, sfxBus, t, 1.1 * vol, 32);
  const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.5, false);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.8;
  const g = ctx.createGain(); g.gain.setValueAtTime(0.5 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
  const am = ctx.createOscillator(); am.type = 'square'; am.frequency.value = 31; const ag = ctx.createGain(); ag.gain.value = 0.5 * vol; am.connect(ag); ag.connect(g.gain); am.start(t); am.stop(t + 0.5);
  n.connect(bp); bp.connect(g); g.connect(sfxBus); n.start(t);
  sample('hit_bone', { vol: 1.1 * vol, rate: 0.55 });
}
// a single drop of water landing in a puddle: tiny pitched plink with a long steel echo
export function drip(pos, vol = 1) {
  if (!ctx) return; const t = ctx.currentTime, d = out3d(pos);
  const o = ctx.createOscillator(); o.type = 'sine'; const f = 900 + Math.random() * 900;
  o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 2.2, t + 0.05);
  const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16 * vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  o.connect(g); g.connect(d); g.connect(verbSend); o.start(t); o.stop(t + 0.12);
}

// a foot coming down in standing water
export function splash(vol = 1) {
  if (!ctx) return; const t = ctx.currentTime;
  const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.35, false);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(2200, t); bp.frequency.exponentialRampToValueAtTime(700, t + 0.25); bp.Q.value = 1.2;
  const g = ctx.createGain(); g.gain.setValueAtTime(0.32 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
  n.connect(bp); bp.connect(g); g.connect(sfxBus); g.connect(verbSend); n.start(t);
  for (let i = 0; i < 3; i++) { const o = ctx.createOscillator(); const f = 700 + Math.random() * 900, d = 0.04 + Math.random() * 0.12; o.frequency.setValueAtTime(f, t + d); o.frequency.exponentialRampToValueAtTime(f * 1.8, t + d + 0.04); const og = ctx.createGain(); og.gain.setValueAtTime(0, t + d); og.gain.linearRampToValueAtTime(0.05 * vol, t + d + 0.004); og.gain.exponentialRampToValueAtTime(0.001, t + d + 0.07); o.connect(og); og.connect(sfxBus); o.start(t + d); o.stop(t + d + 0.1); }
}
