// 절차적 사운드 (WebAudio). 첫 클릭 때 init().
let ctx, master, noiseBuf, amb = {};
export const A = { get ctx() { return ctx; } };

export function init() {
  if (ctx) { ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain(); master.gain.value = .9;
  const comp = ctx.createDynamicsCompressor(); master.connect(comp); comp.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0); let b = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b = (b + .02 * w) / 1.02; d[i] = w * .5 + b * 3; }
  ambience();
  loadStep();
}
// 괴물 발소리 (public/sfx/monster_step.mp3): 녹음 안의 발 디딤 지점을 잘라 한 걸음씩 재생
const STEP_AT = [.1, .49, 2.11, 4.06, 6.15, 8.19, 8.47, 12.53, 12.72];
let stepBuf = null, biteBuf = null;
const loadBuf = async url => { try { const r = await fetch(url); return await ctx.decodeAudioData(await r.arrayBuffer()); } catch (e) { console.warn('효과음을 못 불러옴 — 합성음 사용', url, e); return null; } };
async function loadStep() {
  [stepBuf, biteBuf] = await Promise.all([loadBuf('/sfx/monster_step.mp3'), loadBuf('/sfx/monster_bite.mp3')]);
}
// 괴물이 깨무는 소리 (public/sfx/monster_bite.mp3). x,z 를 주면 그 위치에서, 없으면 바로 귀 앞에서
export function bite(g = 1, x, z) {
  if (!ctx) return;
  const dest = x == null ? master : panner(x, 1, z, 2.5, 1.2);
  if (!biteBuf) { crunch(g); return; }
  const s = ctx.createBufferSource(), gn = ctx.createGain();
  s.buffer = biteBuf; s.playbackRate.value = .88 + Math.random() * .2; gn.gain.value = Math.min(2.2, 1.6 * g);
  s.connect(gn); gn.connect(dest); s.start();
}
const now = () => ctx.currentTime;
function noise(dur, { type = 'lowpass', f = 800, q = 1, g = .5, at = 0, dest, decay = true, attack = .005 } = {}) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
  const gn = ctx.createGain(); const t = now() + at;
  gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(g, t + attack);
  if (decay) gn.gain.exponentialRampToValueAtTime(.0001, t + dur); else gn.gain.setValueAtTime(g, t + dur);
  s.connect(fl); fl.connect(gn); gn.connect(dest ?? master); s.start(t, Math.random()); s.stop(t + dur + .05);
  return { s, fl, gn };
}
function tone(f, dur, { type = 'sine', g = .3, at = 0, dest, f2, attack = .005 } = {}) {
  const o = ctx.createOscillator(); o.type = type; const t = now() + at;
  o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  const gn = ctx.createGain(); gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(g, t + attack); gn.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(gn); gn.connect(dest ?? master); o.start(t); o.stop(t + dur + .05);
  return o;
}
function panner(x, y, z, ref = 2, roll = 1.4) {
  const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 60;
  p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; p.connect(master); return p;
}

export function listener(x, y, z, fx, fz) {
  if (!ctx) return; const l = ctx.listener, t = now();
  if (l.positionX) { l.positionX.setValueAtTime(x, t); l.positionY.setValueAtTime(y, t); l.positionZ.setValueAtTime(z, t); l.forwardX.setValueAtTime(fx, t); l.forwardY.setValueAtTime(0, t); l.forwardZ.setValueAtTime(fz, t); l.upX.setValueAtTime(0, t); l.upY.setValueAtTime(1, t); l.upZ.setValueAtTime(0, t); }
  else { l.setPosition(x, y, z); l.setOrientation(fx, 0, fz, 0, 1, 0); }
}

function ambience() {
  const g = ctx.createGain(); g.gain.value = .06; g.connect(master);
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 180; s.connect(f); f.connect(g); s.start();
  const o = ctx.createOscillator(); o.frequency.value = 43; const og = ctx.createGain(); og.gain.value = .25; o.connect(og); og.connect(g); o.start();
  const o2 = ctx.createOscillator(); o2.frequency.value = 43.6; o2.connect(og); o2.start();
  const lfo = ctx.createOscillator(); lfo.frequency.value = .07; const lg = ctx.createGain(); lg.gain.value = 120; lfo.connect(lg); lg.connect(f.frequency); lfo.start();
  // 형광등 웅웅
  const hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 120; const hf = ctx.createBiquadFilter(); hf.type = 'bandpass'; hf.frequency.value = 240; hf.Q.value = 8;
  const hg = ctx.createGain(); hg.gain.value = .015; hum.connect(hf); hf.connect(hg); hg.connect(master); hum.start();
  amb = { g, f, hum: hg };
  // 긴장 드론: 괴물이 가까울수록 커진다
  { const tg = ctx.createGain(); tg.gain.value = 0; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320; lp.connect(tg); tg.connect(master);
    for (const [fq, ty] of [[55, 'sawtooth'], [58.3, 'sawtooth'], [110.6, 'triangle']]) { const o = ctx.createOscillator(); o.type = ty; o.frequency.value = fq; const og = ctx.createGain(); og.gain.value = .22; o.connect(og); og.connect(lp); o.start(); }
    const tr = ctx.createOscillator(); tr.frequency.value = 5.5; const trg = ctx.createGain(); trg.gain.value = 120; tr.connect(trg); trg.connect(lp.frequency); tr.start();
    amb.tension = tg; }
  // 지속음: 불, 물, 잡음
  for (const k of ['fire', 'rain', 'static']) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = k === 'fire' ? 'bandpass' : 'highpass'; fl.frequency.value = k === 'fire' ? 900 : k === 'rain' ? 2500 : 3000; fl.Q.value = .8;
    const gn = ctx.createGain(); gn.gain.value = 0; src.connect(fl); fl.connect(gn); gn.connect(master); src.start();
    amb[k] = gn;
  }
}
export function setLevel(k, v) { if (ctx && amb[k]) amb[k].gain.setTargetAtTime(v, now(), .15); }
export function setAmbienceMood(mood) {
  if (!ctx) return;
  if (mood === 'fire') { amb.f.frequency.setTargetAtTime(260, now(), 1); amb.hum.gain.setTargetAtTime(0, now(), .5); }
  else { amb.f.frequency.setTargetAtTime(180, now(), 1); amb.hum.gain.setTargetAtTime(.015, now(), .5); }
}

// 괴물 발소리 (위치)
export function monsterStep(x, z, loud = 1) {
  if (!ctx) return; const p = panner(x, .1, z, 2.5, 1.1);
  if (stepBuf) {
    const s = ctx.createBufferSource(), g = ctx.createGain(), t = now(), len = .38;
    s.buffer = stepBuf; s.playbackRate.value = .92 + Math.random() * .14;
    g.gain.setValueAtTime(Math.min(1.6, 1.1 * loud), t); g.gain.setValueAtTime(Math.min(1.6, 1.1 * loud), t + len * .6); g.gain.linearRampToValueAtTime(0, t + len);
    s.connect(g); g.connect(p); s.start(t, Math.max(0, STEP_AT[(Math.random() * STEP_AT.length) | 0] - .02), len + .02);
    tone(55, .2, { g: .25 * loud, dest: p, f2: 38 });   // 바닥 울림을 살짝 보강
    return;
  }
  noise(.18, { f: 260, g: .9 * loud, dest: p });
  tone(62, .22, { g: .55 * loud, dest: p, f2: 40 });
  if (Math.random() < .3) noise(.12, { type: 'bandpass', f: 1800, q: 4, g: .12 * loud, at: .05, dest: p }); // 뼈 소리
}
export function step(soft = 1) { if (!ctx) return; noise(.09, { f: 500 + Math.random() * 200, g: .09 * soft }); }
export function otherStep(x, z, soft = 1) { if (!ctx) return; noise(.09, { f: 600, g: .25 * soft, dest: panner(x, .1, z, 1.5, 1.6) }); }
export function heartbeat(v) {
  if (!ctx) return;
  tone(52, .16, { g: .5 * v, f2: 38 }); tone(48, .18, { g: .38 * v, f2: 34, at: .2 });
}
export function stinger() {
  if (!ctx) return;
  for (const f of [233, 247, 349, 370, 523]) { const o = tone(f, 1.8, { type: 'sawtooth', g: .05, attack: .02 }); o.detune.setValueAtTime(0, now()); o.detune.linearRampToValueAtTime(-90, now() + 1.8); }
  noise(1.2, { type: 'highpass', f: 3000, g: .15 });
}
export function scream() {
  if (!ctx) return;
  const ws = ctx.createWaveShaper(); const c = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 128 - 1; c[i] = Math.tanh(x * 6); } ws.curve = c; ws.connect(master);
  const g = ctx.createGain(); g.gain.value = .5; g.connect(ws);
  tone(1400, 1.3, { type: 'sawtooth', g: .6, f2: 180, dest: g }); tone(1490, 1.3, { type: 'square', g: .3, f2: 150, dest: g });
  noise(1.4, { type: 'bandpass', f: 2200, q: .7, g: 1, dest: g });
  tone(60, 1.5, { g: .8, f2: 30 });
}
export function glitch() {
  if (!ctx) return;
  const n = noise(2.2, { type: 'bandpass', f: 4000, q: 2, g: .5, attack: .02 }); n.fl.frequency.exponentialRampToValueAtTime(120, now() + 2);
  for (let i = 0; i < 14; i++) tone(200 + Math.random() * 1800, .05, { type: 'square', g: .1, at: i * .12 + Math.random() * .05 });
  tone(90, 2.2, { type: 'sawtooth', g: .2, f2: 30 });
}
export function alarm(dur = 5) { if (!ctx) return; for (let i = 0; i < dur * 4; i++) tone(i % 2 ? 660 : 880, .22, { type: 'square', g: .045, at: i * .25 }); }
export function chime() { if (!ctx) return; tone(659, 1.2, { g: .18, attack: .02 }); tone(523, 1.6, { g: .18, at: .55, attack: .02 }); noise(5, { type: 'bandpass', f: 1500, q: 1, g: .02, at: .3, decay: false }); }
export function boom(x, z) { if (!ctx) return; const p = x == null ? master : panner(x, 2, z, 6, .6); noise(2.5, { f: 140, g: 1.4, dest: p }); tone(38, 2, { g: .9, dest: p, f2: 24 }); noise(1.5, { type: 'bandpass', f: 1200, g: .25, at: .1, dest: p }); }
export function clank(x, z, ok = true) {
  if (!ctx) return; const p = panner(x, 1.2, z, 3, 1);
  tone(ok ? 320 : 180, .25, { type: 'square', g: .15, dest: p, f2: ok ? 240 : 90 }); noise(.2, { type: 'bandpass', f: 2600, q: 3, g: .4, dest: p });
  if (!ok) noise(.6, { type: 'highpass', f: 5000, g: .25, at: .05, dest: p }); // 스파크
  else tone(880, .5, { g: .08, at: .2, dest: p });
}
export function creak(x, z) { if (!ctx) return; const p = panner(x, 1.2, z, 2, 1.2); const o = tone(180, .5, { type: 'sawtooth', g: .05, dest: p, f2: 260 }); noise(.4, { type: 'bandpass', f: 900, q: 6, g: .15, dest: p }); }
export function slam(x, z) { if (!ctx) return; const p = panner(x, 1.2, z, 3, 1); noise(.3, { f: 600, g: 1.2, dest: p }); tone(90, .3, { g: .6, dest: p, f2: 50 }); }
export function exitOpen() { if (!ctx) return; tone(70, 3, { type: 'sawtooth', g: .12, f2: 40, attack: .3 }); noise(4, { type: 'highpass', f: 800, g: .12, at: 1, attack: 1 }); tone(523, 2, { g: .06, at: 1.5 }); tone(784, 2, { g: .05, at: 1.7 }); }
export function sensorBeep() { if (!ctx) return; for (let i = 0; i < 3; i++) tone(1320, .09, { type: 'square', g: .05, at: i * .16 }); }
export function sensorPlace() { if (!ctx) return; tone(880, .08, { type: 'square', g: .04 }); tone(1320, .1, { type: 'square', g: .04, at: .1 }); }
export function whisper() { if (!ctx) return; const n = noise(1.6, { type: 'bandpass', f: 2400, q: 8, g: .2, attack: .3 }); n.fl.frequency.linearRampToValueAtTime(1600, now() + 1.6); }

// ---------------- 새 효과음 ----------------
export function glass(x, z) {
  if (!ctx) return; const p = panner(x, .2, z, 3, .9);
  noise(.5, { type: 'highpass', f: 3500, g: .9, dest: p });
  for (let i = 0; i < 9; i++) tone(2500 + Math.random() * 4000, .12 + Math.random() * .25, { type: 'triangle', g: .12, at: Math.random() * .25, dest: p });
  noise(.15, { f: 400, g: .5, dest: p });
}
export function knock(x, z) {
  if (!ctx) return; const p = panner(x, 1.4, z, 2, 1);
  for (let i = 0; i < 3; i++) { noise(.12, { f: 300, g: .9, at: i * .42, dest: p }); tone(85, .14, { g: .5, at: i * .42, dest: p, f2: 60 }); }
}
export function valveSqueal(x, z, dur = 3) {
  if (!ctx) return; const p = panner(x, 1.2, z, 4, .7);
  const o = tone(420, dur, { type: 'sawtooth', g: .07, dest: p, f2: 260, attack: .2 });
  noise(dur, { type: 'bandpass', f: 1800, q: 6, g: .25, dest: p, attack: .2 });
  for (let i = 0; i < dur * 3; i++) tone(140, .08, { type: 'square', g: .08, at: i * .33, dest: p });
}
export function steamHiss(x, z, dur = 2.5) { if (!ctx) return; const p = panner(x, 1.5, z, 3, 1); noise(dur, { type: 'highpass', f: 2500, g: .5, dest: p, attack: .05 }); }
export function breath(x, z) {
  if (!ctx) return; const p = panner(x, 1.8, z, 1.5, 1.3);
  const a = noise(1.1, { type: 'bandpass', f: 500, q: 2.5, g: .55, dest: p, attack: .35 }); a.fl.frequency.linearRampToValueAtTime(300, now() + 1.1);
  noise(.9, { type: 'bandpass', f: 380, q: 3, g: .4, at: 1.2, dest: p, attack: .1 });
  tone(70, 1.2, { type: 'sawtooth', g: .05, dest: p, f2: 55, attack: .3 });
}
export function farScream(x, z) {
  if (!ctx) return; const p = panner(x, 2, z, 8, .5);
  tone(900, 1.8, { type: 'sawtooth', g: .08, f2: 300, dest: p, attack: .1 }); tone(950, 1.6, { type: 'square', g: .04, f2: 280, dest: p, attack: .1 });
  noise(1.6, { type: 'bandpass', f: 1400, q: 1.5, g: .2, dest: p, attack: .1 });
}
export function whoosh() { if (!ctx) return; const n = noise(.6, { type: 'bandpass', f: 300, q: 1.2, g: .45, attack: .15 }); n.fl.frequency.exponentialRampToValueAtTime(2400, now() + .5); tone(40, .7, { g: .4, f2: 28 }); }
export function hit() { if (!ctx) return; noise(.25, { f: 900, g: 1.2 }); tone(70, .5, { g: .9, f2: 30 }); }
// 먹히는 소리: 우두둑 씹는 소리 / 젖은 소리 / 낮은 그르렁
export function crunch(g = 1) {
  if (!ctx) return;
  for (let i = 0; i < 5; i++) noise(.05 + Math.random() * .05, { type: 'bandpass', f: 1400 + Math.random() * 2400, q: 2, g: .9 * g, at: i * (.025 + Math.random() * .03) });
  noise(.35, { type: 'lowpass', f: 380, g: .7 * g, attack: .02 });
  tone(55 + Math.random() * 20, .4, { type: 'square', g: .25 * g, f2: 32 });
}
export function growl(dur = 2.6) {
  if (!ctx) return;
  const o = tone(52, dur, { type: 'sawtooth', g: .35, attack: .2 }); const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = 13; lg.gain.value = 14; l.connect(lg); lg.connect(o.frequency); l.start(); l.stop(now() + dur);
  noise(dur, { type: 'bandpass', f: 260, q: 3, g: .5, attack: .2 });
}
