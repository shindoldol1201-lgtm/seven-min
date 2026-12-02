// 절차적 텍스처 + 로우폴리 모델
import * as THREE from '/lib/three.module.js';
import { PIXEL } from './style.js';

export const M = (color, o = {}) => new THREE.MeshStandardMaterial({
  color, roughness: o.r ?? 0.85, metalness: o.m ?? 0, emissive: o.e ?? 0x000000, emissiveIntensity: o.ei ?? 1,
  map: o.map ?? null, transparent: !!o.t, opacity: o.o ?? 1, side: o.side ?? THREE.FrontSide, depthWrite: o.dw ?? true,
});
export const Glow = (color, o = 1) => new THREE.MeshBasicMaterial({ color, transparent: o < 1, opacity: o, fog: false });

function canvasTex(w, h, draw, rep = [1, 1], down = 4) {
  let c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  if (PIXEL && down > 1) { // 도트: 작은 캔버스로 줄여서 텍셀을 크게
    const s = document.createElement('canvas'); s.width = Math.max(8, w / down | 0); s.height = Math.max(8, h / down | 0);
    const x = s.getContext('2d'); x.imageSmoothingEnabled = true; x.drawImage(c, 0, 0, s.width, s.height); c = s;
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = PIXEL ? 1 : 4;
  if (PIXEL) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestMipmapNearestFilter; }
  return t;
}
function grime(x, w, h, n, a, dark = '0,0,0') {
  for (let i = 0; i < n; i++) {
    x.fillStyle = `rgba(${dark},${Math.random() * a})`;
    const r = Math.random() * 18 + 2; x.beginPath(); x.arc(Math.random() * w, Math.random() * h, r, 0, 7); x.fill();
  }
}
export const tex = {
  wall: () => canvasTex(256, 384, (x, w, h) => {
    x.fillStyle = '#7d8a78'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#4d5a4c'; x.fillRect(0, h * .66, w, h * .34);
    x.fillStyle = '#2f3630'; x.fillRect(0, h * .65, w, 6);
    grime(x, w, h, 220, .08);
    for (let i = 0; i < 18; i++) { // 흘러내린 얼룩
      const sx = Math.random() * w; const g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(40,30,20,0)'); g.addColorStop(.5, 'rgba(40,30,20,.18)'); g.addColorStop(1, 'rgba(40,30,20,0)');
      x.fillStyle = g; x.fillRect(sx, Math.random() * h * .3, 2 + Math.random() * 4, h * .7);
    }
  }),
  floor: () => canvasTex(256, 256, (x, w, h) => {
    const n = 4, s = w / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { x.fillStyle = (i + j) % 2 ? '#8f8c80' : '#a19d8f'; x.fillRect(i * s, j * s, s, s); }
    x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = 2; for (let i = 0; i <= n; i++) { x.beginPath(); x.moveTo(i * s, 0); x.lineTo(i * s, h); x.moveTo(0, i * s); x.lineTo(w, i * s); x.stroke(); }
    grime(x, w, h, 120, .12);
  }, [W2(), H2()]),
  ceil: () => canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#9b9a92'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * .15})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    x.strokeStyle = '#555'; x.lineWidth = 3; x.strokeRect(0, 0, w, h);
    grime(x, w, h, 30, .2, '60,40,20');
  }),
  sign: (text, bg = '#0f7a3a', fg = '#e8ffe8') => canvasTex(512, 160, (x, w, h) => {
    x.fillStyle = bg; x.fillRect(0, 0, w, h); x.fillStyle = fg; x.font = 'bold 84px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, w / 2, h / 2 + 4);
  }, [1, 1], 2),
  hand: () => canvasTex(128, 128, (x, w, h) => {
    x.fillStyle = 'rgba(120,0,0,.9)'; x.translate(64, 76);
    x.beginPath(); x.ellipse(0, 10, 24, 28, 0, 0, 7); x.fill();
    for (const [a, l] of [[-0.7, 30], [-0.25, 42], [0.05, 46], [0.35, 40], [1.0, 28]]) { x.save(); x.rotate(a); x.fillRect(-6, -l - 10, 12, l); x.beginPath(); x.arc(0, -l - 10, 6, 0, 7); x.fill(); x.restore(); }
    x.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 40; i++) { x.beginPath(); x.arc(Math.random() * 100 - 50, Math.random() * 100 - 60, Math.random() * 4, 0, 7); x.fill(); }
    x.globalCompositeOperation = 'source-over'; x.fillStyle = 'rgba(120,0,0,.7)'; for (let i = 0; i < 5; i++) x.fillRect(Math.random() * 40 - 20, 30, 3, 20 + Math.random() * 30);
  }),
  fire: () => { // 애니메이션용 (프레임마다 다시 그림)
    const c = document.createElement('canvas'); c.width = 64; c.height = 128;
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.userData.draw = time => {
      const x = c.getContext('2d'); x.clearRect(0, 0, 64, 128);
      for (let i = 0; i < 14; i++) {
        const px = 32 + Math.sin(time * 6 + i * 1.7) * 14 * Math.random(), py = 128 - (((time * 90 + i * 37) % 128));
        const r = 20 * (py / 128) + 4;
        const g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, 'rgba(255,240,180,.9)'); g.addColorStop(.4, 'rgba(255,140,30,.6)'); g.addColorStop(1, 'rgba(200,30,0,0)');
        x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill();
      }
      t.needsUpdate = true;
    };
    return t;
  },
  noise: () => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter;
    t.userData.draw = () => { const x = c.getContext('2d'), d = x.createImageData(64, 64); for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; } x.putImageData(d, 0, 0); t.needsUpdate = true; };
    t.userData.draw();
    return t;
  },
};
import { W, H, CELL } from '/shared/map.js';
function W2() { return W * CELL / 2; } function H2() { return H * CELL / 2; }

function limb(parent, r, len, mat, pos) {
  const pivot = new THREE.Group(); pivot.position.set(...pos); parent.add(pivot);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len - 2 * r, 3, 8), mat); m.position.y = -len / 2; m.castShadow = true; pivot.add(m);
  return pivot;
}

// 플레이어 / 복제체 / 잔상
export function human(color, o = {}) {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const top = o.mat ?? M(new THREE.Color(color).multiplyScalar(.75), { r: .9 });
  const pants = o.mat ?? M(0x26282e), skin = o.mat ?? M(0xc49a7c, { r: .7 });
  const legL = limb(body, .085, .86, pants, [-.11, .9, 0]), legR = limb(body, .085, .86, pants, [.11, .9, 0]);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.2, .42, 4, 10), top); torso.position.y = 1.25; torso.scale.z = .72; torso.castShadow = true; body.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.13, 14, 10), skin); head.position.y = 1.68; head.scale.set(1, 1.12, 1.05); body.add(head);
  if (!o.mat) { const hair = new THREE.Mesh(new THREE.SphereGeometry(.135, 14, 10), M(0x18120e)); hair.position.set(0, 1.72, -.02); hair.scale.set(1.02, .9, 1.05); body.add(hair); }
  const armL = limb(body, .065, .64, top, [-.28, 1.48, 0]), armR = limb(body, .065, .64, top, [.28, 1.48, 0]);
  // 환자복 줄무늬 느낌의 손전등
  const fl = new THREE.Mesh(new THREE.CylinderGeometry(.03, .04, .2, 8), M(0x222222)); fl.rotation.x = Math.PI / 2; fl.position.set(0, -.62, .08); armR.add(fl);
  g.userData = { body, legL, legR, armL, armR, head, phase: Math.random() * 6, crouch: 0, flash: fl };
  return g;
}

export function monster() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const skin = M(0xb8b0a2, { r: .55 }), dark = M(0x2a2420);
  const s = 1.06;
  const legL = limb(body, .06, 1.2 * s, skin, [-.13, 1.25 * s, 0]), legR = limb(body, .06, 1.2 * s, skin, [.13, 1.25 * s, 0]);
  const torso = new THREE.Group(); torso.position.y = 1.25 * s; torso.rotation.x = .55; body.add(torso);
  const t = new THREE.Mesh(new THREE.CapsuleGeometry(.14, .75, 4, 10), skin); t.position.y = .45; t.scale.z = .6; t.castShadow = true; torso.add(t);
  for (let i = 0; i < 4; i++) { const r = new THREE.Mesh(new THREE.BoxGeometry(.26, .015, .05), M(0x6f675c)); r.position.set(0, .42 + i * .09, .07); torso.add(r); }
  // 찢어진 환자복 조각
  const rag = new THREE.Mesh(new THREE.PlaneGeometry(.4, .7), M(0x7d8a8e, { side: THREE.DoubleSide, r: 1 })); rag.position.set(0, .3, -.09); rag.rotation.x = .1; torso.add(rag);
  const neck = new THREE.Group(); neck.position.y = 1.0; neck.rotation.z = .45; neck.rotation.x = -.5; torso.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.14, 14, 10), skin); head.position.y = .16; head.scale.set(.85, 1.35, .95); neck.add(head);
  const eye = Glow(0xfff2d8);
  for (const ex of [-.045, .045]) { const e = new THREE.Mesh(new THREE.SphereGeometry(.024, 8, 6), eye); e.position.set(ex, .03, .118); head.add(e); }
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(.05, .13, .02), dark); mouth.position.set(0, -.07, .12); head.add(mouth);
  const armL = limb(torso, .045, 1.35, skin, [-.21, .85, 0]), armR = limb(torso, .045, 1.35, skin, [.21, .85, 0]);
  for (const a of [armL, armR]) for (let f = -1; f <= 1; f++) { const fg = limb(a, .012, .22, skin, [f * .025, -1.4, 0]); fg.rotation.x = .2; fg.rotation.z = f * .2; }
  g.userData = { body, legL, legR, armL, armR, torso, neck, head, phase: 0 };
  return g;
}

export function animateWalk(h, speed, dt, monsterLike = false) {
  const u = h.userData;
  const k = Math.min(1, speed / 3);
  u.phase += dt * (monsterLike ? 1.8 : 2.4) * Math.max(speed, .01) * (k > .02 ? 1 : 0);
  const sw = Math.sin(u.phase) * .65 * k;
  u.legL.rotation.x = sw; u.legR.rotation.x = -sw;
  if (monsterLike) {
    u.armL.rotation.x = -.6 - sw * .4 + Math.sin(u.phase * 3.1) * .05; u.armR.rotation.x = -.6 + sw * .4;
    u.neck.rotation.z = .45 + Math.sin(u.phase * .7) * .15 + (Math.random() < .01 ? (Math.random() - .5) * .8 : 0);
    u.body.position.y = Math.abs(Math.sin(u.phase)) * .05 * k;
  } else {
    u.armL.rotation.x = -sw * .7; u.armR.rotation.x = u.flashOn ? -1.3 : sw * .7;
    u.body.position.y = -u.crouch * .45 + Math.abs(Math.sin(u.phase)) * .03 * k;
    u.legL.rotation.x += -u.crouch * 1.1; u.legR.rotation.x += -u.crouch * .9;
    u.body.rotation.x = u.crouch * .35;
  }
}

// 소품
export function locker(mat) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.2, 1.3), mat); body.position.y = 1.1; body.castShadow = body.receiveShadow = true; g.add(body);
  const slat = M(0x1a1d1c);
  for (const sx of [-.42, .42]) {
    for (let i = 0; i < 5; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(.5, .025, .02), slat); s.position.set(sx, 1.85 - i * .06, .66); g.add(s); }
    const h = new THREE.Mesh(new THREE.BoxGeometry(.03, .16, .04), M(0x888888, { m: .8, r: .3 })); h.position.set(sx + (sx < 0 ? .3 : -.3), 1.1, .67); g.add(h);
  }
  const seam = new THREE.Mesh(new THREE.BoxGeometry(.015, 2.1, .02), slat); seam.position.set(0, 1.1, .66); g.add(seam);
  return g;
}
export function bed() {
  const g = new THREE.Group();
  const frame = M(0x9aa0a0, { m: .6, r: .4 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.0, .12, 1.9), frame); base.position.y = .5; g.add(base);
  const mat = new THREE.Mesh(new THREE.BoxGeometry(.95, .16, 1.85), M(Math.random() < .3 ? 0x8a7d6a : 0xc8c6bc)); mat.position.y = .64; mat.castShadow = mat.receiveShadow = true; g.add(mat);
  const head = new THREE.Mesh(new THREE.BoxGeometry(1.0, .7, .05), frame); head.position.set(0, .85, -.95); g.add(head);
  for (const [x, z] of [[-.45, -.9], [.45, -.9], [-.45, .9], [.45, .9]]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, .5, 6), frame); l.position.set(x, .25, z); g.add(l); }
  if (Math.random() < .4) { const st = new THREE.Mesh(new THREE.CircleGeometry(.25, 12), M(0x3a0808, { r: .4 })); st.rotation.x = -Math.PI / 2; st.position.set((Math.random() - .5) * .4, .725, (Math.random() - .5) * 1); g.add(st); }
  return g;
}
export function desk() {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(2, 1.1, 1.2), M(0x6b5a48)); top.position.y = .55; top.castShadow = top.receiveShadow = true; g.add(top);
  const counter = new THREE.Mesh(new THREE.BoxGeometry(2.05, .06, 1.3), M(0xd8d0c0)); counter.position.y = 1.12; g.add(counter);
  if (Math.random() < .5) { const mon = new THREE.Mesh(new THREE.BoxGeometry(.5, .35, .3), M(0x1a1a1a)); mon.position.set(.3, 1.33, 0); g.add(mon); }
  return g;
}
export function leverBox(label) {
  const g = new THREE.Group();
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.0, .6), M(0x5c6356, { m: .4, r: .6 })); cab.position.set(0, 1.0, 0); cab.castShadow = true; g.add(cab);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(.9, .28), new THREE.MeshBasicMaterial({ map: tex.sign(label, '#d8c040', '#111') }));
  plate.position.set(0, 1.75, .31); g.add(plate);
  const pivot = new THREE.Group(); pivot.position.set(0, 1.1, .35); g.add(pivot);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(.035, .035, .55, 8), M(0x222222, { m: .7 })); arm.position.y = .25; pivot.add(arm);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(.07, 10, 8), M(0xb02020)); knob.position.y = .53; pivot.add(knob);
  pivot.rotation.x = -.5;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(.06, 10, 8), Glow(0x801010)); lamp.position.set(.5, 1.55, .31); g.add(lamp);
  g.userData = { pivot, lamp };
  return g;
}
export function rubble() {
  const g = new THREE.Group(); const m = M(0x6d675e, { r: 1 });
  for (let i = 0; i < 16; i++) {
    const r = new THREE.Mesh(new THREE.DodecahedronGeometry(.25 + Math.random() * .45, 0), m);
    r.position.set((Math.random() - .5) * 1.8, Math.random() * 1.8, (Math.random() - .5) * 1.8); r.rotation.set(Math.random() * 3, Math.random() * 3, 0); r.castShadow = true; g.add(r);
  }
  for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(.15, .15, 2.6), M(0x3a3a3a, { m: .6 })); b.position.set((Math.random() - .5), 1 + Math.random() * 1.5, 0); b.rotation.set(Math.random() - .5, Math.random() * 3, Math.random() - .5); g.add(b); }
  return g;
}
