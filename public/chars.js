// 유기적인 캐릭터·괴물·소품. 캡슐 대신 굵기가 변하는 곡선 팔다리, 관절, 손가락, 얼굴 굴곡.
import * as THREE from '/lib/three.module.js';
import { RoundedBoxGeometry } from '/jsm/geometries/RoundedBoxGeometry.js';
import { mergeVertices, mergeGeometries } from '/jsm/utils/BufferGeometryUtils.js';
import { PBR } from './pbr.js';
import { GLTFLoader } from '/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from '/jsm/utils/SkeletonUtils.js';

// Blender 로 만든 매끈한 몸(스킨 메시 + 뼈). tools/build_chars.py 로 생성. 실패하면 예전 절차적 모델로.
let GLB = null;
if (!/[?&]oldchars/.test(location.search)) {
  try {
    const L = new GLTFLoader();
    const [h, m] = await Promise.all([L.loadAsync('/models/human.glb'), L.loadAsync('/models/monster.glb')]);
    GLB = { human: h.scene, monster: m.scene };
  } catch (e) { console.warn('캐릭터 모델 로드 실패, 기본 모델 사용', e); }
}
// 소품 (tools/build_props.py): 둥근 모서리·부드러운 음영
let PROPS = null;
if (!/[?&]oldprops/.test(location.search)) {
  try { PROPS = (await new GLTFLoader().loadAsync('/models/props.glb')).scene; }
  catch (e) { console.warn('소품 모델 로드 실패, 기본 모델 사용', e); }
}
// 이름으로 소품 복제 (모양은 공유), 재질은 이름별로 교체. 없으면 null.
export function prop(name, matOf) {
  const src = PROPS?.getObjectByName(name); if (!src) return null;
  const o = src.clone(); o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1);
  o.traverse(m => { if (m.isMesh) { m.material = matOf(m.material.name) ?? m.material; m.castShadow = m.receiveShadow = true; } });
  return o;
}
const shared = {};
const sm = (k, f) => shared[k] ??= f();

// 템플릿 복제 → 재질 교체 → 뼈 목록
function rigged(tpl, matOf) {
  const root = SkeletonUtils.clone(tpl), bones = {};
  root.traverse(o => {
    if (o.isBone) bones[o.name] = o;
    if (o.isMesh) { o.material = matOf(o.material.name); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; }
  });
  root.updateMatrixWorld(true);
  return { root, bones };
}
// 예전 관절(피벗) 회전을 뼈에 옮긴다. 피벗 회전 q 는 모델 축 기준이므로 뼈의 기본 자세 W 로 바꿔서 적용.
function driver(g, bones, pairs) {
  const items = pairs.map(([p, n]) => { const b = bones[n], W = b.getWorldQuaternion(new THREE.Quaternion()); return { p, b, rest: b.quaternion.clone(), W, Wi: W.clone().invert() }; });
  const t = new THREE.Quaternion();
  const sync = () => { for (const it of items) { t.copy(it.Wi).multiply(it.p.quaternion).multiply(it.W); it.b.quaternion.copy(it.rest).multiply(t); } };
  // 장면 행렬 갱신 직전에 맞춰 준다 (g 의 첫 자식이라 뼈보다 먼저 불림)
  const s = new THREE.Object3D(); s.updateMatrixWorld = function (f) { sync(); THREE.Object3D.prototype.updateMatrixWorld.call(this, f); };
  g.add(s); g.children.unshift(g.children.pop());
}
// 모델 좌표에 만든 물체를 뼈에 붙인다
const stick = (bone, obj) => { bone.attach(obj); return obj; };
const P = () => new THREE.Object3D();

const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const Mat = (o = {}) => new THREE.MeshStandardMaterial({
  color: o.color ?? 0xffffff, roughness: o.r ?? .8, metalness: o.m ?? 0, envMapIntensity: (o.env ?? .08) * .35,
  map: o.tex?.map ?? null, bumpMap: o.tex?.bumpMap ?? null, bumpScale: o.bump ?? 1.5, roughnessMap: o.tex?.roughnessMap ?? null,
  emissive: o.e ?? 0, emissiveIntensity: o.ei ?? 1, side: o.side ?? THREE.FrontSide, transparent: !!o.t, opacity: o.o ?? 1, flatShading: false,
});

// 곡선을 따라 반지름이 변하는 관(tube). radii 는 [t, r] 쌍. sx/sz 로 단면을 납작하게.
export function organic(points, radii, o = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => p.isVector3 ? p : V(...p)));
  const seg = o.seg ?? 24, rad = o.radial ?? 18;
  const g = new THREE.TubeGeometry(curve, seg, 1, rad, false);
  const pos = g.attributes.position, P = new THREE.Vector3(), q = new THREE.Vector3();
  const rAt = t => { for (let i = 1; i < radii.length; i++) if (t <= radii[i][0]) { const a = radii[i - 1], b = radii[i], f = (t - a[0]) / (b[0] - a[0]); const s = f * f * (3 - 2 * f); return a[1] + (b[1] - a[1]) * s; } return radii[radii.length - 1][1]; };
  for (let i = 0; i <= seg; i++) {
    const t = i / seg; curve.getPointAt(t, P); const r = rAt(t);
    for (let j = 0; j <= rad; j++) {
      const k = i * (rad + 1) + j; q.fromBufferAttribute(pos, k).sub(P).multiplyScalar(r);
      q.x *= o.sx ?? 1; q.z *= o.sz ?? 1;
      if (o.bumps) q.multiplyScalar(1 + o.bumps(t, j / rad));
      pos.setXYZ(k, P.x + q.x, P.y + q.y, P.z + q.z);
    }
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, o.mat); m.castShadow = true; m.receiveShadow = true;
  // 끝 마개
  if (o.caps !== false) for (const t of [0, 1]) { const c = new THREE.Mesh(new THREE.SphereGeometry(rAt(t) * 1.0, rad, 10), o.mat); c.scale.set(o.sx ?? 1, 1, o.sz ?? 1); curve.getPointAt(t, c.position); c.castShadow = true; m.add(c); }
  return m;
}
// 세로축 회전체 (몸통 등). prof = [[r, y], ...]
function lathe(prof, mat, sx = 1, sz = 1, segs = 28, bumps) {
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), segs);
  if (bumps) { const p = g.attributes.position, v = new THREE.Vector3(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const a = Math.atan2(v.x, v.z), d = bumps(a, v.y); v.x *= 1 + d; v.z *= 1 + d; p.setXYZ(i, v.x, v.y, v.z); } }
  g.scale(sx, 1, sz); g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; return m;
}
function pivot(parent, pos) { const p = new THREE.Group(); p.position.set(...pos); parent.add(p); return p; }

// 머리: 구를 변형해서 턱, 광대, 눈두덩, 코.
function headGeo(r = .115, gaunt = 0) {
  const g = new THREE.SphereGeometry(r, 40, 30), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const y = v.y / r, z = v.z / r, x = v.x / r;
    v.y *= 1.18;
    if (y < 0) { v.x *= 1 - (-y) * .28; v.z *= 1 - (-y) * .1; }                 // 좁아지는 턱
    if (z > .3 && y > .05 && y < .45) v.z -= r * .06 * Math.exp(-((Math.abs(x) - .38) ** 2) / .02) * (1 + gaunt * 2); // 눈두덩
    if (z > .6 && Math.abs(x) < .18 && y > -.35 && y < .15) v.z += r * .18 * (1 - Math.abs(x) / .18) * Math.exp(-((y + .1) ** 2) / .04) * (1 - gaunt); // 코
    if (gaunt && z > 0 && y < 0 && y > -.6 && Math.abs(x) > .35) v.x *= 1 - gaunt * .12;  // 홀쭉한 뺨
    if (z < -.2 && y > -.2) v.z *= 1.08;                                           // 뒤통수
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals(); return g;
}

function hand(parent, mat, s = 1, long = 1) {
  const palm = new THREE.Mesh(new RoundedBoxGeometry(.075 * s, .09 * s, .03 * s, 3, .012 * s), mat); palm.position.y = -.045 * s; palm.castShadow = true; parent.add(palm);
  for (let f = 0; f < 4; f++) {
    const x = (-.027 + f * .018) * s, L = (.07 - Math.abs(f - 1.3) * .008) * s * long;
    parent.add(organic([[x, -.088 * s, 0], [x, -.088 * s - L * .5, .006], [x, -.088 * s - L, .016 * long]], [[0, .0085 * s], [1, .0065 * s]], { mat, seg: 6, radial: 8 }));
  }
  parent.add(organic([[.036 * s, -.03 * s, .01], [.05 * s, -.06 * s, .022], [.052 * s, -.085 * s, .03]], [[0, .011 * s], [1, .008 * s]], { mat, seg: 6, radial: 8 }));
}

// ---------------- 사람 ----------------
export function human(color, o = {}) { return GLB ? humanGLB(color, o) : humanOld(color, o); }
export function monster() { return GLB ? monsterGLB() : monsterOld(); }

function humanOld(color, o = {}) {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const ghost = o.mat;
  const jacket = ghost ?? Mat({ color: 0xffffff, tex: PBR.fabric(new THREE.Color(color).multiplyScalar(.7).getHex(), 1), r: .85, bump: 1 });
  const pants = ghost ?? Mat({ tex: PBR.fabric(0x2c3038, 2), r: .9, bump: 1 });
  const skin = ghost ?? Mat({ tex: PBR.skin(), r: .6, bump: .6 });
  const hairM = ghost ?? Mat({ color: 0x15100c, r: .55, env: .2 });
  const shoeM = ghost ?? Mat({ color: 0x1a1a1c, r: .5, env: .15 });

  // 골반 + 몸통 (회전체)
  body.add(lathe([[0, .84], [.14, .86], [.165, .92], [.16, 1.0], [.15, 1.08], [.158, 1.16], [.18, 1.28], [.195, 1.38], [.19, 1.43], [.14, 1.47], [.06, 1.5], [0, 1.505]], jacket, 1, .64, 32,
    (a, y) => y > 1.25 && y < 1.44 ? Math.max(0, Math.cos(a)) * .08 : 0));              // 가슴 쪽 볼륨
  // 지퍼 라인 + 칼라
  if (!ghost) { const z = new THREE.Mesh(new THREE.BoxGeometry(.006, .5, .006), Mat({ color: 0x777777, m: .8, r: .3 })); z.position.set(0, 1.2, .122); body.add(z); }
  const collar = new THREE.Mesh(new THREE.TorusGeometry(.065, .018, 10, 24), jacket); collar.rotation.x = Math.PI / 2; collar.position.y = 1.485; collar.scale.set(1.1, 1, .9); body.add(collar);
  // 목, 머리
  body.add(organic([[0, 1.48, 0], [0, 1.56, .01]], [[0, .048], [1, .044]], { mat: skin, seg: 4, radial: 14 }));
  const head = new THREE.Mesh(headGeo(), skin); head.position.set(0, 1.66, .01); head.castShadow = true; body.add(head);
  if (!ghost) {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(.122, 32, 20, 0, Math.PI * 2, 0, Math.PI * .52), hairM); hair.scale.set(1.04, 1.18, 1.12); hair.position.set(0, .015, -.02); hair.rotation.x = -.7; head.add(hair);
    for (const ex of [-.04, .04]) { const e = new THREE.Mesh(new THREE.SphereGeometry(.0085, 12, 8), Mat({ color: 0x0c0a08, r: .15, env: .5 })); e.position.set(ex, .016, .1); head.add(e); }
    const brow = Mat({ color: 0x1a120c, r: .8 });
    for (const sx of [-1, 1]) { const b = new THREE.Mesh(new RoundedBoxGeometry(.034, .008, .01, 1, .003), brow); b.position.set(sx * .04, .043, .1); b.rotation.z = -sx * .12; head.add(b); }
    const lip = new THREE.Mesh(new RoundedBoxGeometry(.034, .007, .01, 1, .003), Mat({ color: 0x8a4a40, r: .5 })); lip.position.set(0, -.06, .098); head.add(lip);
    for (const sx of [-1, 1]) { const ear = new THREE.Mesh(new THREE.SphereGeometry(.022, 12, 8), skin); ear.scale.set(.45, 1, .8); ear.position.set(sx * .112, 0, -.005); head.add(ear); }
  }
  // 팔: 어깨 → 팔꿈치 → 손
  const arm = (sx) => {
    const sh = pivot(body, [sx * .215, 1.43, 0]);
    { const d = new THREE.Mesh(new THREE.SphereGeometry(.068, 18, 14), jacket); d.position.set(sx * .205, 1.42, 0); d.castShadow = true; body.add(d); }
    sh.add(organic([[0, 0, 0], [sx * .01, -.15, .005], [0, -.29, 0]], [[0, .058], [.5, .05], [1, .044]], { mat: jacket, seg: 10 }));
    const el = pivot(sh, [0, -.29, 0]);
    el.add(organic([[0, 0, 0], [0, -.13, .005], [0, -.25, 0]], [[0, .045], [.3, .044], [.85, .036], [1, .04]], { mat: jacket, seg: 10 }));
    el.add(organic([[0, -.24, 0], [0, -.27, 0]], [[0, .028], [1, .026]], { mat: skin, seg: 2, radial: 12 }));
    const wr = pivot(el, [0, -.27, 0]); hand(wr, skin);
    return { sh, el, wr };
  };
  const L = arm(-1), R = arm(1);
  // 다리: 엉덩이 → 무릎 → 발
  const leg = (sx) => {
    const hip = pivot(body, [sx * .095, .9, 0]);
    hip.add(organic([[0, .02, 0], [0, -.2, .01], [0, -.42, 0]], [[0, .085], [.4, .075], [1, .058]], { mat: pants, seg: 10 }));
    const kn = pivot(hip, [0, -.42, 0]);
    kn.add(organic([[0, 0, 0], [0, -.2, -.012], [0, -.4, 0]], [[0, .057], [.35, .055], [.9, .04], [1, .042]], { mat: pants, seg: 10 }));
    const shoe = new THREE.Mesh(new RoundedBoxGeometry(.1, .075, .27, 4, .035), shoeM); shoe.position.set(0, -.44, .045); shoe.castShadow = true; kn.add(shoe);
    const sole = new THREE.Mesh(new RoundedBoxGeometry(.104, .02, .275, 2, .008), ghost ?? Mat({ color: 0xd8d4c8, r: .7 })); sole.position.set(0, -.475, .045); kn.add(sole);
    return { hip, kn };
  };
  const LL = leg(-1), RL = leg(1);
  // 손전등
  const fl = new THREE.Group(); R.wr.add(fl); fl.position.set(0, -.08, .03);
  const flb = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .17, 20), ghost ?? Mat({ color: 0x202224, m: .7, r: .35, env: .4 })); flb.rotation.x = Math.PI / 2; fl.add(flb);
  const flh = new THREE.Mesh(new THREE.CylinderGeometry(.03, .022, .05, 20), ghost ?? Mat({ color: 0x2a2c2e, m: .8, r: .3, env: .4 })); flh.rotation.x = Math.PI / 2; flh.position.z = .1; fl.add(flh);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(.026, 20), ghost ?? new THREE.MeshBasicMaterial({ color: 0xfff6dd })); lens.position.z = .126; fl.add(lens);

  g.traverse(m => { if (m.isMesh && ghost) { m.castShadow = false; } });
  g.userData = { body, legL: LL.hip, legR: RL.hip, kneeL: LL.kn, kneeR: RL.kn, armL: L.sh, armR: R.sh, elbowL: L.el, elbowR: R.el, head, phase: Math.random() * 6, crouch: 0, flash: fl };
  return g;
}

// ---------------- 괴물 ----------------
function monsterOld() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const skin = Mat({ tex: PBR.flesh(), r: .62, bump: 2.5, env: .06 });
  const dark = Mat({ color: 0x0a0605, r: .9 });
  const gown = Mat({ tex: PBR.cloth([110, 128, 130], 3), r: .95, side: THREE.DoubleSide, bump: 1 });
  const bone = (t, a, at) => .35 * Math.exp(-((t - at) ** 2) / .002);   // 관절 툭 튀어나옴
  // 다리: 길고 가는, 무릎이 튀어나온
  const leg = sx => {
    const hip = pivot(body, [sx * .12, 1.36, 0]);
    hip.add(organic([[0, .03, 0], [0, -.32, .02], [0, -.66, 0]], [[0, .075], [.3, .06], [.95, .04], [1, .05]], { mat: skin, seg: 16, bumps: t => bone(t, 0, .97) }));
    const kn = pivot(hip, [0, -.66, 0]);
    kn.add(organic([[0, 0, 0], [0, -.33, -.03], [0, -.64, 0]], [[0, .046], [.15, .04], [.8, .026], [1, .03]], { mat: skin, seg: 16 }));
    // 길쭉한 맨발
    kn.add(organic([[0, -.65, -.02], [0, -.68, .08], [0, -.69, .2]], [[0, .035], [.6, .03], [1, .018]], { mat: skin, sx: 1.5, seg: 8 }));
    return { hip, kn };
  };
  const LL = leg(-1), RL = leg(1);
  // 몸통: 앙상한 갈비뼈, 꺾인 등
  const torso = pivot(body, [0, 1.36, 0]); torso.rotation.x = .75;
  const rib = (a, y) => y > .2 && y < .62 ? Math.max(0, Math.cos(a)) * .09 * Math.pow(Math.max(0, Math.sin((y - .2) * 38)), 4) : 0;
  const spine = (a, y) => Math.max(0, -Math.cos(a)) * .12 * Math.pow(Math.max(0, Math.sin(y * 60)), 6);
  torso.add(lathe([[0, -.04], [.12, 0], [.105, .12], [.1, .22], [.13, .36], [.15, .5], [.15, .6], [.12, .7], [.07, .76], [0, .78]], skin, 1, .62, 36, (a, y) => rib(a, y) + spine(a, y) - (y > .1 && y < .25 ? Math.max(0, Math.cos(a)) * .12 : 0)));
  // 찢어진 환자복
  const gw = lathe([[.125, .1], [.12, .2], [.15, .38], [.165, .52], [.16, .62]], gown, 1, .66, 28, (a, y) => (Math.sin(a * 7) * .03) + (a > 1.2 || a < -1.2 ? 0 : -.5));
  gw.position.y = -.02; torso.add(gw);
  const sh = sx => { const d = new THREE.Mesh(new THREE.SphereGeometry(.05, 16, 12), skin); d.position.set(sx * .17, .64, 0); torso.add(d); };
  sh(-1); sh(1);
  // 목 → 머리 (옆으로 꺾임)
  const neck = pivot(torso, [0, .74, .02]); neck.rotation.z = .45; neck.rotation.x = -.5;
  neck.add(organic([[0, 0, 0], [0, .1, .015], [0, .19, .02]], [[0, .042], [1, .036]], { mat: skin, seg: 8, bumps: (t, a) => Math.abs(Math.sin(a * Math.PI * 4)) * .08 }));
  const head = new THREE.Mesh(headGeo(.12, .8), skin); head.scale.set(.88, 1.22, .98); head.position.set(0, .3, .02); head.castShadow = true; neck.add(head);
  // 움푹 꺼진 눈구멍 + 희미한 눈
  for (const ex of [-.04, .04]) {
    const sock = new THREE.Mesh(new THREE.SphereGeometry(.024, 16, 12), dark); sock.scale.set(1.1, 1.35, .45); sock.position.set(ex, .016, .093); head.add(sock);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(.0045, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe8c0, fog: false })); eye.position.set(ex, .01, .1); head.add(eye);
  }
  // 벌어진 턱 + 이빨
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(.04, 16, 12), dark); mouth.scale.set(.9, 1.7, .5); mouth.position.set(0, -.07, .085); head.add(mouth);
  const toothM = Mat({ color: 0xd8cfb4, r: .4 });
  for (let i = 0; i < 7; i++) { const t = new THREE.Mesh(new THREE.ConeGeometry(.005, .018, 6), toothM); t.position.set(-.024 + i * .008, -.012, .1); t.rotation.x = Math.PI; head.add(t); }
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(.05, 20, 14, 0, Math.PI * 2, Math.PI * .5, Math.PI * .5), skin); jaw.scale.set(.9, 1.4, 1); jaw.position.set(0, -.13, .03); jaw.rotation.x = .25; head.add(jaw);
  // 팔: 바닥에 닿을 듯 긴
  const arm = sx => {
    const s = pivot(torso, [sx * .19, .64, 0]);
    s.add(organic([[0, 0, 0], [sx * .02, -.34, .02], [0, -.66, 0]], [[0, .042], [.5, .034], [.95, .028], [1, .034]], { mat: skin, seg: 16, bumps: t => bone(t, 0, .97) }));
    const el = pivot(s, [0, -.66, 0]);
    el.add(organic([[0, 0, 0], [0, -.33, .02], [0, -.62, 0]], [[0, .03], [.85, .022], [1, .026]], { mat: skin, seg: 16 }));
    const wr = pivot(el, [0, -.62, 0]); hand(wr, skin, 1.25, 2.6);
    return { s, el };
  };
  const L = arm(-1), R = arm(1);
  g.userData = { body, legL: LL.hip, legR: RL.hip, kneeL: LL.kn, kneeR: RL.kn, armL: L.s, armR: R.s, elbowL: L.el, elbowR: R.el, torso, neck, head, phase: 0 };
  return g;
}

function flashlight(ghost) {
  const outer = new THREE.Group(), fl = new THREE.Group(); outer.add(fl); outer.userData.inner = fl;
  const flb = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .17, 20), ghost ?? Mat({ color: 0x202224, m: .7, r: .35, env: .4 })); flb.rotation.x = Math.PI / 2; fl.add(flb);
  const flh = new THREE.Mesh(new THREE.CylinderGeometry(.03, .022, .05, 20), ghost ?? Mat({ color: 0x2a2c2e, m: .8, r: .3, env: .4 })); flh.rotation.x = Math.PI / 2; flh.position.z = .1; fl.add(flh);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(.026, 20), ghost ?? new THREE.MeshBasicMaterial({ color: 0xfff6dd })); lens.position.z = .126; fl.add(lens);
  return fl;
}

// ---------------- 사람 (Blender 모델) ----------------
function humanGLB(color, o = {}) {
  const g = new THREE.Group(), body = new THREE.Group();
  const ghost = o.mat;
  const M = {
    jacket: ghost ?? Mat({ color: 0xffffff, tex: PBR.fabric(new THREE.Color(color).multiplyScalar(.7).getHex(), 1), r: .85, bump: 1 }),
    pants: ghost ?? Mat({ tex: PBR.fabric(0x2c3038, 2), r: .9, bump: 1 }),
    skin: ghost ?? Mat({ tex: PBR.skin(), r: .55, bump: .4 }),
    shoe: ghost ?? Mat({ color: 0x1a1a1c, r: .5, env: .15 }),
  };
  const { root, bones } = rigged(GLB.human, n => M[n] ?? M.jacket);
  body.add(root);
  const H = bones.head;
  if (!ghost) {
    const at = (mesh, x, y, z) => { mesh.position.set(x, y, z); return stick(H, mesh); };
    const hairM = Mat({ color: 0x15100c, r: .55, env: .2 });
    const hair = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 22, 0, Math.PI * 2, 0, Math.PI * .55), hairM);
    hair.scale.set(.097, .102, .108); hair.rotation.x = -.75; at(hair, 0, 1.672, -.006);
    const eyeM = Mat({ color: 0x0c0a08, r: .15, env: .5 }), white = Mat({ color: 0xd8d2c8, r: .3 });
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.SphereGeometry(.013, 14, 10), white); w.scale.set(1.2, .75, .5); at(w, sx * .036, 1.682, .098);
      at(new THREE.Mesh(new THREE.SphereGeometry(.0075, 12, 8), eyeM), sx * .036, 1.682, .103);
      const b = new THREE.Mesh(new RoundedBoxGeometry(.034, .008, .012, 1, .003), Mat({ color: 0x1a120c, r: .8 })); b.rotation.z = -sx * .12; at(b, sx * .037, 1.704, .099);
      const ear = new THREE.Mesh(new THREE.SphereGeometry(.022, 14, 10), M.skin); ear.scale.set(.45, 1, .75); at(ear, sx * .088, 1.668, -.008);
    }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(.016, 14, 10), M.skin); nose.scale.set(.85, 1.3, 1); at(nose, 0, 1.66, .103);
    const lip = new THREE.Mesh(new RoundedBoxGeometry(.032, .008, .012, 1, .003), Mat({ color: 0x8a4a40, r: .5 })); at(lip, 0, 1.618, .096);
  }
  const fl = flashlight(ghost); fl.position.set(.29, .79, .04); stick(bones.handR, fl);
  g.add(body);
  const u = { body, legL: P(), legR: P(), kneeL: P(), kneeR: P(), armL: P(), armR: P(), elbowL: P(), elbowR: P(), head: H, phase: Math.random() * 6, crouch: 0, flash: fl };
  driver(g, bones, [[u.legL, 'thighL'], [u.legR, 'thighR'], [u.kneeL, 'shinL'], [u.kneeR, 'shinR'], [u.armL, 'upperarmL'], [u.armR, 'upperarmR'], [u.elbowL, 'forearmL'], [u.elbowR, 'forearmR']]);
  g.userData = u;
  return g;
}

// ---------------- 괴물 (Blender 모델) ----------------
function monsterGLB() {
  const g = new THREE.Group(), body = new THREE.Group();
  // 물에 불은 시체 같은 잿빛 피부 (살짝 젖은 광택)
  const skin = Mat({ tex: PBR.flesh(), color: 0x9aa59c, r: .8, bump: 3.2, env: .06 });
  const dark = Mat({ color: 0x050303, r: .9 });
  const { root, bones } = rigged(GLB.monster, () => skin);
  body.add(root);
  const H = bones.head, Y0 = 1.36;
  const EZ = -.01, MZ = -.005, TZ = -.003, LZ = .001; // 얼굴 표면 위치 보정 (build_chars.py 의 eyeZ/mouthZ 기준)
  const at = (bone, mesh, x, y, z) => { mesh.position.set(x, y, z); return stick(bone, mesh); };
  // 깊고 검은 눈구멍 속 바늘 끝 같은 눈빛
  const eyeM = new THREE.MeshBasicMaterial({ color: 0xfff2c8, fog: false });
  for (const sx of [-1, 1]) {
    const sock = new THREE.Mesh(new THREE.SphereGeometry(.019, 16, 12), dark); sock.scale.set(1.1, 1.25, .6); at(H, sock, sx * .032, 2.448, .074 + EZ);
    at(H, new THREE.Mesh(new THREE.SphereGeometry(.0042, 10, 8), eyeM), sx * .031, 2.444, .086 + EZ);
  }
  // 양 볼까지 찢어진 입 + 바늘 같은 누런 이빨 두 줄
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(.02, 20, 12), dark); mouth.scale.set(2.5, 1.6, .5); at(H, mouth, 0, 2.358, .062 + MZ);
  const toothM = Mat({ color: 0xbfae86, r: .35 }), gumM = Mat({ color: 0x3a0c0c, r: .5 }), lowTeeth = [];
  const curve = x => -x * x * 6;   // 얼굴 곡면을 따라 뒤로
  for (let i = 0; i < 11; i++) {
    const x = -.045 + i * .009, up = x * x * 6;
    const t = new THREE.Mesh(new THREE.ConeGeometry(.0032, .016 + ((i * 7) % 3) * .006, 5), toothM); t.rotation.x = Math.PI; t.rotation.z = x * 3;
    at(H, t, x, 2.382 + up, .093 + TZ + curve(x));
    const b = new THREE.Mesh(new THREE.ConeGeometry(.003, .014 + ((i * 5) % 3) * .005, 5), toothM); b.rotation.z = -x * 3;
    at(H, b, x + .004, 2.334 + up, .088 + LZ + curve(x)); lowTeeth.push(b);
  }
  const gum = new THREE.Mesh(new THREE.TorusGeometry(.04, .004, 6, 20, Math.PI), gumM); gum.rotation.z = Math.PI; gum.scale.set(1.15, .25, 1); at(H, gum, 0, 2.392, .086 + TZ);
  // 길고 젖은 검은 머리카락 (일부는 얼굴 앞으로 늘어진다)
  {
    const hairM = Mat({ color: 0x08080a, r: .45, env: .5 });
    const geos = [], rnd = (i, k) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    const C = new THREE.Vector3(0, 2.45, -.02);
    for (let i = 0; i < 110; i++) {
      const front = i < 14;                                   // 앞머리 몇 가닥
      const th = front ? -Math.PI / 2 + (rnd(i, 1) - .5) * 1.1 : Math.PI / 2 + (rnd(i, 1) - .5) * Math.PI * 1.45;   // +z 가 얼굴
      const ph = front ? .35 + rnd(i, 2) * .25 : .25 + rnd(i, 2) * .95;
      const dir = new THREE.Vector3(Math.cos(th) * Math.sin(ph), Math.cos(ph), -Math.sin(th) * Math.sin(ph));
      const r0 = C.clone().add(dir.clone().multiply(new THREE.Vector3(.095, .13, .12)));
      const len = front ? .3 + rnd(i, 3) * .18 : .4 + rnd(i, 3) * .45, out = dir.clone().setY(0).normalize();
      const pts = [];
      for (let k = 0; k <= 8; k++) {
        const t = k / 8, sag = Math.min(1, t * 3);
        pts.push(r0.clone().addScaledVector(out, .035 * sag + (front ? .02 : .0) * t).add(new THREE.Vector3((rnd(i, k + 5) - .5) * .02 * t, -len * t * t * .4 - len * t * .6 + dir.y * .03 * (1 - sag), (rnd(i, k + 9) - .5) * .02 * t)));
      }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, .0022 + rnd(i, 4) * .0022, 3, false);
      geos.push(tube);
    }
    const hair = new THREE.Mesh(mergeGeometries(geos), hairM); hair.castShadow = true; stick(H, hair);
  }
  // 손끝의 검은 갈고리 발톱
  const clawM = Mat({ color: 0x14100c, r: .3, env: .3 });
  for (const [s, sx] of [['L', -1], ['R', 1]]) {
    const hb = bones['hand' + s]; if (!hb) continue;
    for (let f = 0; f < 4; f++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(.0065, .07, 6), clawM); c.rotation.x = Math.PI * .82;
      at(hb, c, sx * (.233 + f * .015 + .006), Y0 - 1.13 + Math.abs(f - 1.5) * .025, .11);
    }
  }
  // 먹는 연출용: 입 벌리기 (뼈 공간에서의 '아래' 방향을 미리 구해 둔다)
  body.updateMatrixWorld(true);
  const down = new THREE.Vector3(0, -1, 0).applyQuaternion(H.getWorldQuaternion(new THREE.Quaternion()).invert()).divideScalar(H.getWorldScale(new THREE.Vector3()).x);
  const mouthS = mouth.scale.clone(), teethP = lowTeeth.map(t => t.position.clone());
  const openMouth = v => { mouth.scale.set(mouthS.x * (1 + v * .3), mouthS.y * (1 + v * 2.8), mouthS.z * (1 + v * .6)); lowTeeth.forEach((t, i) => t.position.copy(teethP[i]).addScaledVector(down, v * .065)); };
  g.add(body);
  const u = { body, legL: P(), legR: P(), kneeL: P(), kneeR: P(), armL: P(), armR: P(), elbowL: P(), elbowR: P(), torso: P(), neck: P(), head: H, phase: 0, openMouth };
  u.torso.rotation.x = .75; u.neck.rotation.z = .45; u.neck.rotation.x = -.5;
  driver(g, bones, [[u.legL, 'thighL'], [u.legR, 'thighR'], [u.kneeL, 'shinL'], [u.kneeR, 'shinR'], [u.torso, 'spine'], [u.neck, 'neck'], [u.armL, 'upperarmL'], [u.armR, 'upperarmR'], [u.elbowL, 'forearmL'], [u.elbowR, 'forearmR']]);
  g.userData = u;
  return g;
}

export function animateWalk(h, speed, dt, monsterLike = false) {
  const u = h.userData;
  const k = Math.min(1, speed / 3);
  u.phase += dt * (monsterLike ? 1.8 : 2.4) * Math.max(speed, .01) * (k > .02 ? 1 : 0);
  const sw = Math.sin(u.phase) * .6 * k;
  const knee = ph => Math.max(0, Math.sin(ph + 1.2)) * 1.0 * k;
  u.legL.rotation.x = sw; u.legR.rotation.x = -sw;
  if (u.kneeL) { u.kneeL.rotation.x = knee(u.phase); u.kneeR.rotation.x = knee(u.phase + Math.PI); }
  if (monsterLike) {
    u.torso.rotation.x = .75; u.neck.rotation.x = -.5; u.openMouth?.(0);
    u.armL.rotation.x = -.45 - sw * .4 + Math.sin(u.phase * 3.1) * .05; u.armR.rotation.x = -.45 + sw * .4;
    if (u.elbowL) { u.elbowL.rotation.x = -.35 - Math.sin(u.phase * 1.3) * .1; u.elbowR.rotation.x = -.5; }
    u.neck.rotation.z = .45 + Math.sin(u.phase * .7) * .15 + (Math.random() < .01 ? (Math.random() - .5) * .8 : 0);
    u.legL.rotation.x -= .38; u.legR.rotation.x -= .38;                          // 무릎을 굽힌 채 웅크린 자세
    if (u.kneeL) { u.kneeL.rotation.x += .7; u.kneeR.rotation.x += .7; }
    u.body.position.y = -.16 + Math.abs(Math.sin(u.phase)) * .05 * k;
  } else {
    u.armL.rotation.x = -sw * .7; u.armR.rotation.x = u.flashOn ? -1.25 : sw * .7;
    const fi = u.flash?.userData.inner; if (fi) fi.rotation.x = u.flashOn ? 1.4 : .2;
    if (u.elbowL) { u.elbowL.rotation.x = -.25 - Math.max(0, -sw) * .4; u.elbowR.rotation.x = u.flashOn ? -.15 : -.25 - Math.max(0, sw) * .4; }
    u.body.position.y = -u.crouch * .42 + Math.abs(Math.sin(u.phase)) * .03 * k;
    u.legL.rotation.x += -u.crouch * 1.15; u.legR.rotation.x += -u.crouch * .95;
    if (u.kneeL) { u.kneeL.rotation.x += u.crouch * 1.9; u.kneeR.rotation.x += u.crouch * 1.7; }
    u.body.rotation.x = u.crouch * .3;
  }
}

// ---------------- 소품 ----------------
export function locker() {
  if (PROPS) {
    const M = sm('locker', () => ({ metal: Mat({ tex: PBR.metal(), m: .55, r: .5, env: .35, bump: .8 }), dark: Mat({ color: 0x08090a, r: .9 }), handle: Mat({ color: 0x9a9a98, m: .9, r: .25, env: .6 }), plate: Mat({ color: 0xcfc6a8, r: .6 }) }));
    const g = new THREE.Group(); g.add(prop('locker', n => M[n])); return g;
  }
  const g = new THREE.Group(), mat = Mat({ tex: PBR.metal(), m: .55, r: .5, env: .35, bump: .8 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(1.7, 2.2, 1.3, 3, .03), mat); body.position.y = 1.1; body.castShadow = body.receiveShadow = true; g.add(body);
  const dark = Mat({ color: 0x08090a, r: .9 }), handleM = Mat({ color: 0x9a9a98, m: .9, r: .25, env: .6 });
  for (const sx of [-.425, .425]) {
    const door = new THREE.Mesh(new RoundedBoxGeometry(.8, 2.1, .03, 2, .01), mat); door.position.set(sx, 1.1, .655); g.add(door);
    for (let i = 0; i < 6; i++) { const s = new THREE.Mesh(new RoundedBoxGeometry(.46, .028, .025, 2, .008), dark); s.position.set(sx, 1.88 - i * .055, .67); g.add(s); }
    const h = new THREE.Mesh(new RoundedBoxGeometry(.035, .18, .05, 2, .012), handleM); h.position.set(sx + (sx < 0 ? .32 : -.32), 1.1, .69); g.add(h);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(.12, .06), Mat({ color: 0xcfc6a8, r: .6 })); plate.position.set(sx, 1.62, .672); g.add(plate);
  }
  return g;
}
export function bed() {
  if (PROPS) {
    const g = new THREE.Group();
    const M = sm('bed', () => ({ frame: Mat({ color: 0xa8aeae, m: .7, r: .35, env: .4 }), wheel: Mat({ color: 0x1a1a1a, r: .6 }), blanket: Mat({ tex: PBR.cloth([120, 140, 160], 4), r: .95, side: THREE.DoubleSide }) }));
    const sheet = Mat({ tex: PBR.cloth(Math.random() < .3 ? [150, 136, 112] : [206, 204, 194], (Math.random() * 9) | 0), r: .95, bump: 1 });
    const mm = n => n === 'sheet' ? sheet : M[n];
    for (const n of ['bed_frame', 'bed_mattress', 'bed_pillow', 'bed_blanket']) g.add(prop(n, mm));
    if (Math.random() < .4) { const st = new THREE.Mesh(new THREE.CircleGeometry(.22, 24), Mat({ color: 0x3a0808, r: .25, env: .3 })); st.rotation.x = -Math.PI / 2; st.position.set((Math.random() - .5) * .4, .695, -.35 + Math.random() * .2); g.add(st); }
    return g;
  }
  const g = new THREE.Group();
  const frame = Mat({ color: 0xa8aeae, m: .7, r: .35, env: .4 });
  const sheet = Mat({ tex: PBR.cloth(Math.random() < .3 ? [150, 136, 112] : [206, 204, 194], (Math.random() * 9) | 0), r: .95, bump: 1 });
  const base = new THREE.Mesh(new RoundedBoxGeometry(1.0, .1, 1.9, 3, .03), frame); base.position.y = .48; g.add(base);
  const mat = new THREE.Mesh(new RoundedBoxGeometry(.94, .18, 1.84, 5, .07), sheet); mat.position.y = .62; mat.castShadow = mat.receiveShadow = true; g.add(mat);
  const pillow = new THREE.Mesh(new RoundedBoxGeometry(.6, .1, .34, 5, .05), sheet); pillow.position.set(0, .76, -.7); pillow.rotation.x = .12; g.add(pillow);
  // 흐트러진 담요
  const bl = new THREE.PlaneGeometry(1.0, 1.1, 24, 24), p = bl.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, Math.sin(x * 9 + y * 3) * .025 + Math.cos(y * 7) * .02 - Math.max(0, Math.abs(x) - .45) * 1.2); }
  bl.computeVertexNormals();
  const blanket = new THREE.Mesh(bl, Mat({ tex: PBR.cloth([120, 140, 160], 4), r: .95, side: THREE.DoubleSide })); blanket.rotation.x = -Math.PI / 2; blanket.position.set(0, .725, .3); blanket.castShadow = blanket.receiveShadow = true; g.add(blanket);
  // 머리판, 난간, 다리 (금속 관)
  const tube = (a, b, r = .018) => { const c = new THREE.LineCurve3(V(...a), V(...b)); const m = new THREE.Mesh(new THREE.TubeGeometry(c, 1, r, 12), frame); m.castShadow = true; g.add(m); };
  for (const z of [-.95, .95]) { tube([-.48, .2, z], [-.48, z < 0 ? 1.15 : .95, z]); tube([.48, .2, z], [.48, z < 0 ? 1.15 : .95, z]); for (let i = 0; i < 4; i++) tube([-.48, .55 + i * (z < 0 ? .18 : .12), z], [.48, .55 + i * (z < 0 ? .18 : .12), z], .012); }
  for (const sx of [-.5, .5]) tube([sx, .85, -.5], [sx, .85, .4], .012);
  for (const [x, z] of [[-.45, -.9], [.45, -.9], [-.45, .9], [.45, .9]]) { tube([x, 0.06, z], [x, .48, z], .02); const w = new THREE.Mesh(new THREE.TorusGeometry(.04, .015, 8, 16), Mat({ color: 0x1a1a1a, r: .6 })); w.position.set(x, .055, z); w.rotation.y = Math.PI / 2; g.add(w); }
  if (Math.random() < .4) { const st = new THREE.Mesh(new THREE.CircleGeometry(.25, 24), Mat({ color: 0x3a0808, r: .25, env: .3 })); st.rotation.x = -Math.PI / 2; st.position.set((Math.random() - .5) * .4, .715, (Math.random() - .5) * .4); g.add(st); }
  return g;
}
export function desk() {
  if (PROPS) {
    const g = new THREE.Group();
    const M = sm('desk', () => ({ wood: Mat({ tex: PBR.wood(), r: .65, env: .15 }), top: Mat({ color: 0xd8d0c0, r: .35, env: .3 }), dark: Mat({ color: 0x1a1816, r: .8 }), case: Mat({ color: 0xcac4b4, r: .5 }), screen: Mat({ color: 0x0a120e, r: .1, env: .6, e: 0x041008 }) }));
    g.add(prop('desk', n => M[n]));
    if (Math.random() < .6) g.add(prop('desk_monitor', n => M[n]));
    for (let i = 0; i < 6; i++) { const pp = new THREE.Mesh(new THREE.BoxGeometry(.21, .002, .3), Mat({ color: 0xe8e4d8, r: .9 })); pp.position.set(-.5 + Math.random() * .4, 1.107 + i * .003, Math.random() * .3 - .15); pp.rotation.y = Math.random() - .5; g.add(pp); }
    return g;
  }
  const g = new THREE.Group(), wood = Mat({ tex: PBR.wood(), r: .65, env: .15 });
  const top = new THREE.Mesh(new RoundedBoxGeometry(2, 1.06, 1.2, 3, .02), wood); top.position.y = .53; top.castShadow = top.receiveShadow = true; g.add(top);
  const counter = new THREE.Mesh(new RoundedBoxGeometry(2.08, .05, 1.3, 3, .02), Mat({ color: 0xd8d0c0, r: .35, env: .3 })); counter.position.y = 1.08; g.add(counter);
  if (Math.random() < .6) {
    const mon = new THREE.Mesh(new RoundedBoxGeometry(.5, .38, .32, 3, .04), Mat({ color: 0xcac4b4, r: .5 })); mon.position.set(.3, 1.3, 0); g.add(mon);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(.38, .27), Mat({ color: 0x0a120e, r: .1, env: .6, e: 0x041008 })); scr.position.set(.3, 1.31, .165); g.add(scr);
  }
  for (let i = 0; i < 6; i++) { const pp = new THREE.Mesh(new THREE.BoxGeometry(.21, .002, .3), Mat({ color: 0xe8e4d8, r: .9 })); pp.position.set(-.5 + Math.random() * .4, 1.11 + i * .003, Math.random() * .3 - .15); pp.rotation.y = Math.random() - .5; g.add(pp); }
  return g;
}

// 동작 감지기: 바닥에 세우는 작은 삼각대 장비
export function sensorDevice() {
  const g = new THREE.Group(), dark = Mat({ color: 0x2a2c2e, m: .6, r: .4, env: .4 });
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3, leg = new THREE.Mesh(new THREE.CylinderGeometry(.008, .008, .34, 8), dark);
    leg.position.set(Math.sin(a) * .08, .15, Math.cos(a) * .08); leg.rotation.set(Math.cos(a) * .35, 0, -Math.sin(a) * .35); g.add(leg);
  }
  const body = new THREE.Mesh(new RoundedBoxGeometry(.14, .1, .09, 3, .02), Mat({ color: 0xd8d4c4, r: .45, env: .3 })); body.position.y = .34; body.castShadow = true; g.add(body);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(.03, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), Mat({ color: 0x101012, r: .1, env: 1 })); eye.rotation.x = Math.PI / 2; eye.position.set(0, .34, .045); g.add(eye);
  const led = new THREE.Mesh(new THREE.SphereGeometry(.011, 10, 8), new THREE.MeshBasicMaterial({ color: 0x30ff60, fog: false })); led.position.set(.05, .375, .046); g.add(led);
  const glow = new THREE.PointLight(0xff2020, 0, 3, 2); glow.position.set(0, .45, .1); g.add(glow);
  g.userData = { led, glow };
  return g;
}
export function leverBox(label, signTex) {
  const g = new THREE.Group();
  const paint = Mat({ tex: PBR.metal([84, 92, 78]), m: .5, r: .5, env: .3, bump: .8 });
  const cabP = prop('lever_cab', n => ({ paint, steel: Mat({ color: 0x777777, m: .9, r: .3, env: .5 }), dark: Mat({ color: 0x1c1c1c, m: .6, r: .4 }) })[n]);
  if (cabP) {
    g.add(cabP);
    const warn = new THREE.Mesh(new THREE.PlaneGeometry(.3, .3), Mat({ color: 0xd8b020, r: .6 })); warn.position.set(-.35, .7, .337); warn.rotation.z = Math.PI / 4; g.add(warn);
  } else {
    const cab = new THREE.Mesh(new RoundedBoxGeometry(1.4, 2.0, .6, 3, .04), paint); cab.position.set(0, 1.0, 0); cab.castShadow = cab.receiveShadow = true; g.add(cab);
    const door = new THREE.Mesh(new RoundedBoxGeometry(1.2, 1.2, .03, 2, .01), paint); door.position.set(0, .7, .31); g.add(door);
    for (const x of [-.55, .55]) { const hinge = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, .12, 10), Mat({ color: 0x777777, m: .9, r: .3, env: .5 })); hinge.position.set(x, 1.2, .33); g.add(hinge); }
    const warn = new THREE.Mesh(new THREE.PlaneGeometry(.3, .3), Mat({ color: 0xd8b020, r: .6 })); warn.position.set(-.35, .7, .327); warn.rotation.z = Math.PI / 4; g.add(warn);
  }
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(.9, .28), new THREE.MeshBasicMaterial({ map: signTex })); plate.position.set(0, 1.75, .305); g.add(plate);
  if (!cabP) { const conduit = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, 1.2, 14), Mat({ color: 0x5a5c58, m: .8, r: .4, env: .3 })); conduit.position.set(.5, 2.6, -.1); g.add(conduit); }
  const pivot = new THREE.Group(); pivot.position.set(0, 1.1, .35); g.add(pivot);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, .1, 20), Mat({ color: 0x2a2a2a, m: .8, r: .35 })); base.rotation.x = Math.PI / 2; base.position.set(0, 1.1, .32); if (!cabP) g.add(base);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(.03, .035, .55, 16), Mat({ color: 0x2a2a2a, m: .8, r: .3, env: .4 })); arm.position.y = .25; pivot.add(arm);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(.07, 24, 16), Mat({ color: 0xb02020, r: .3, env: .4 })); knob.position.y = .53; pivot.add(knob);
  pivot.rotation.x = -.5;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(.06, 20, 14), new THREE.MeshBasicMaterial({ color: 0x801010, fog: false })); lamp.position.set(.5, 1.55, .31); g.add(lamp);
  g.userData = { pivot, lamp };
  return g;
}
// 콘크리트 덩어리: 노이즈로 깎은 고세분 구
function rock(r, mat) {
  const geo = mergeVertices(new THREE.IcosahedronGeometry(r, 3)), p = geo.attributes.position, v = new THREE.Vector3(), s = Math.random() * 100;
  const ax = new THREE.Vector3(Math.random() - .5, Math.random() - .5, Math.random() - .5).normalize();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const n = v.clone().normalize();
    let d = 1 + .18 * Math.sin(n.x * 5 + s) * Math.cos(n.y * 4 + s) + .08 * Math.sin(n.z * 11 + s * 2);
    const cut = n.dot(ax); if (cut > .35) d *= 1 - (cut - .35) * .9;                // 깨진 단면
    v.multiplyScalar(d); v.y *= .7; p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; return m;
}
export function rubble() {
  const g = new THREE.Group(), m = Mat({ tex: PBR.concrete(), r: .95, bump: 2 });
  for (let i = 0; i < 16; i++) { const r = rock(.25 + Math.random() * .45, m); r.position.set((Math.random() - .5) * 1.8, Math.random() * 1.8, (Math.random() - .5) * 1.8); r.rotation.set(Math.random() * 3, Math.random() * 3, 0); g.add(r); }
  const rebar = Mat({ color: 0x3a2a20, m: .7, r: .6 });
  for (let i = 0; i < 5; i++) {
    const pts = [V((Math.random() - .5), 1 + Math.random() * 1.5, -1.3)]; for (let k = 1; k < 4; k++) pts.push(pts[k - 1].clone().add(V((Math.random() - .5) * .5, (Math.random() - .5) * .5, .85)));
    const b = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, .012, 6), rebar); b.castShadow = true; g.add(b);
  }
  for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new RoundedBoxGeometry(.15, .15, 2.6, 2, .02), Mat({ color: 0x3a3a3a, m: .6, r: .5, tex: PBR.metal([60, 60, 60]) })); b.position.set((Math.random() - .5), 1 + Math.random() * 1.5, 0); b.rotation.set(Math.random() - .5, Math.random() * 3, Math.random() - .5); b.castShadow = true; g.add(b); }
  return g;
}

// 먹는 자세: w = 덮친 자세 → 엎드려 먹는 자세 블렌드, bite = 물어뜯는 순간(0..1)
export function eatPose(h, t, w, bite = 0) {
  const u = h.userData, L = (a, b) => a + (b - a) * w;
  u.legL.rotation.x = L(-.9, -1.35); u.legR.rotation.x = L(-.5, -1.25);
  if (u.kneeL) { u.kneeL.rotation.x = L(1.1, 2.1); u.kneeR.rotation.x = L(.9, 2.0); }
  u.torso.rotation.x = L(1.0, 1.35) + bite * .18;
  u.armL.rotation.x = L(-1.7, -1.05) + Math.sin(t * 5.3) * .06; u.armR.rotation.x = L(-1.6, -1.15) + Math.sin(t * 4.1 + 1) * .06;
  if (u.elbowL) { u.elbowL.rotation.x = L(-.2, -.75); u.elbowR.rotation.x = L(-.3, -.7); }
  u.neck.rotation.x = L(-.5, -.3) + bite * .15 - (1 - bite) * .1;
  u.neck.rotation.z = .25 + Math.sin(t * 3.7) * .2 + bite * Math.sin(t * 23) * .12;
  u.body.position.y = L(-.1, -.62) + Math.abs(Math.sin(t * 2.4)) * .02;
  u.openMouth?.(.15 + w * .85 * (1 - bite * .85));
}
