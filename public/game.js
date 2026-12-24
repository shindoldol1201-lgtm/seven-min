import * as THREE from '/lib/three.module.js';
import { MAP, W, H, CELL, WALL_H, BASE_LOOP, ROOMS, FLOOR, FLOOR_I, FLOORS, ENDING, setFloor, tile, cellOf, center, find, solid, slide, lineOfSight, fmt, isHideSpot } from '/shared/map.js';
import * as S from './audio.js';
import { PIXEL } from './style.js';
import { M, Glow, tex } from './models.js';
import { Mat, human, monster, animateWalk, eatPose, locker, bed, desk, leverBox, rubble, sensorDevice, prop } from './chars.js';
import { PBR } from './pbr.js';
import { buildArch, fixtureHousing, buildWalls } from './arch.js';
const HD = !PIXEL;

const $ = id => document.getElementById(id);
const QS = new URLSearchParams(location.search);
const TEST = QS.has('test'); // 헤드리스 테스트용: 포인터 락 없이 진행
export const MOBILE = QS.has('mobile') || (matchMedia('(pointer: coarse)').matches && !QS.has('desktop'));
if (MOBILE) document.documentElement.classList.add('mobile');
if (PIXEL) document.documentElement.classList.add('pixel');

// ---------------- 렌더러 ----------------
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: !MOBILE, preserveDrawingBuffer: TEST, powerPreference: 'high-performance' });
renderer.setPixelRatio(MOBILE ? Math.min(devicePixelRatio, 1) : Math.min(devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = MOBILE ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const FOG = { base: 0x040506, fire: 0x160904 };
const TX = new Proxy({}, { get: (_, k) => FLOOR.txt?.[k] });   // 층마다 다른 문구 (없으면 기본 문구)
scene.fog = new THREE.FogExp2(FOG.base, .085); scene.background = new THREE.Color(FOG.base);
const camera = new THREE.PerspectiveCamera(72, 1, .05, 90);
scene.add(camera);
const hemi = new THREE.HemisphereLight(0x3a4450, 0x0a0806, .45); scene.add(hemi);
// ---------------- 도트 후처리: 저해상도 렌더 → 톤매핑 → 4×4 디더링 + 색 단계 축소 → 픽셀 그대로 확대 ----------------
const PIX_H = +(QS.get("pix") || (MOBILE ? 160 : 180));
const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
const postScene = new THREE.Scene(), postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const postMat = new THREE.ShaderMaterial({
  uniforms: { tDiffuse: { value: rt.texture }, res: { value: new THREE.Vector2(4, 4) }, exposure: { value: 1.15 }, levels: { value: +(QS.get("lv") || 12) } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 res; uniform float exposure; uniform float levels; varying vec2 vUv;
    vec3 rrt(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 c) {
      const mat3 I = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 O = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      c *= exposure / 0.6; return clamp(O * rrt(I * c), 0., 1.);
    }
    vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - 0.055, step(0.0031308, c)); }
    float b2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
    float bayer(vec2 a) { return b2(0.5 * a) * 0.25 + b2(a); }
    void main() {
      vec2 px = floor(vUv * res);
      vec3 c = toSRGB(aces(texture2D(tDiffuse, (px + 0.5) / res).rgb));
      c = pow(c, vec3(1.08)) * vec3(0.97, 1.0, 0.96);               // 살짝 눌린 대비 + 녹색 기운
      c = floor(c * levels + bayer(px)) / levels;
      gl_FragColor = vec4(c, 1.);
    }`,
  depthTest: false, depthWrite: false,
});
postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat));
// HD: 약한 환경 반사(금속·젖은 바닥 하이라이트) + PC에서만 약한 블룸
let composer = null;
if (HD) {
  import('three/addons/environments/RoomEnvironment.js').then(({ RoomEnvironment }) => {
    const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(renderer), .04).texture;
  });
  if (!MOBILE && !QS.has('nobloom')) Promise.all([
    import('three/addons/postprocessing/EffectComposer.js'), import('three/addons/postprocessing/RenderPass.js'),
    import('three/addons/postprocessing/UnrealBloomPass.js'), import('three/addons/postprocessing/OutputPass.js'),
  ]).then(([{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }]) => {
    const c = new EffectComposer(renderer); c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), .32, .45, .82)); c.addPass(new OutputPass());
    composer = c; resize();
  });
}
function draw() {
  if (!PIXEL) { if (composer) composer.render(); else renderer.render(scene, camera); return; }
  renderer.setRenderTarget(rt); renderer.render(scene, camera);
  renderer.setRenderTarget(null); renderer.render(postScene, postCam);
}
function resize() {
  renderer.setSize(innerWidth, innerHeight, false); if (composer) composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  const h = PIX_H, w = Math.round(h * innerWidth / innerHeight); rt.setSize(w, h); postMat.uniforms.res.value.set(w, h);
}
addEventListener('resize', resize); resize();

// ---------------- 맵 생성 (층마다 다시 만든다) ----------------
const world = { keys: [], keyKey: '', kits: [], kitKey: '', lockers: [], beds: [], levers: {}, fixtures: [], fires: [], rubble: [], hands: [], sensors: new Map(), notes: [], fuses: [], panel: null, exit: null };
const wallMat = Mat({ tex: PBR.wall(), r: .8, bump: 1.6, env: .12 });
const floorMat = Mat({ tex: PBR.floor([W, H]), r: .6, bump: .8, env: .35 });
const ceilMat = Mat({ tex: PBR.ceil([W, H]), r: .9, bump: 1 });
const sootable = [wallMat, floorMat, ceilMat];
const level = new THREE.Group(); scene.add(level);
const DIRS = [[0, 1], [0, -1], [1, 0], [-1, 0]];
const facingOf = (x, y) => { for (const [dx, dy] of DIRS) if (!solid(x + dx, y + dy, {}) || tile(x + dx, y + dy) === 'C' || tile(x + dx, y + dy) === 'F') return [dx, dy]; return [0, 1]; };
const yawOf = ([dx, dy]) => Math.atan2(dx, dy);
// 벽에 붙은 장치: 뒤가 벽인 쪽을 등지고 선다
const wallFacing = (x, y) => DIRS.find(([dx, dy]) => !solid(x + dx, y + dy, {}) && tile(x - dx, y - dy) === '#') ?? facingOf(x, y);
const inRect = (x, y, [a, b, c, d]) => x >= a && x <= c && y >= b && y <= d;
let builtFloor = -1;
world.fireLight = new THREE.PointLight(0xff6a20, 0, 14, 1.6); scene.add(world.fireLight);
world.lightPool = Array.from({ length: 8 }, () => { const l = new THREE.PointLight(0xdfeaff, 0, 12, 1.5); scene.add(l); return l; });
const paperTex = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 160; const x = c.getContext('2d'); x.fillStyle = '#e8e2cf'; x.fillRect(0, 0, 128, 160); x.strokeStyle = 'rgba(40,30,20,.55)'; for (let i = 0; i < 12; i++) { x.beginPath(); x.moveTo(12, 20 + i * 11); x.lineTo(12 + 60 + Math.random() * 44, 20 + i * 11); x.stroke(); } x.fillStyle = 'rgba(120,60,30,.25)'; x.beginPath(); x.arc(90, 120, 22, 0, 7); x.fill(); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();

function buildWorld() {
  if (builtFloor === FLOOR_I) return;
  builtFloor = FLOOR_I;
  level.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  level.clear();
  for (const k of [...(world.kits ?? []), ...(world.keys ?? [])]) scene.remove(k.g);
  Object.assign(world, { keys: [], keyKey: '', kits: [], kitKey: '', lockers: [], beds: [], levers: {}, fixtures: [], fires: [], rubble: [], notes: [], fuses: [], valves: [], steam: [], panel: null, exit: null });
  for (const s of world.sensors.values()) scene.remove(s.g); world.sensors.clear();
  const add = o => { level.add(o); return o; };
  const cells = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (tile(x, y) !== '#') continue;
    let near = false; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const t = tile(x + dx, y + dy); if (t !== '#') near = true; }
    if (near) cells.push([x, y]);
  }
  const walls = buildWalls(cells, wallMat); add(walls); world.walls = walls;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W * CELL, H * CELL), floorMat); floor.rotation.x = -Math.PI / 2; floor.position.set(W * CELL / 2, 0, H * CELL / 2); floor.receiveShadow = true; add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W * CELL, H * CELL), ceilMat); ceil.rotation.x = Math.PI / 2; ceil.position.set(W * CELL / 2, WALL_H, H * CELL / 2); if (!FLOOR.outdoor) add(ceil);

  const deskRoom = ROOMS.find(r => /간호사실|로비|원무과/.test(r.n))?.r;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = tile(x, y), cx = center(x), cz = center(y);
    if (t === 'L') {
      const f = facingOf(x, y), g = locker(); g.position.set(cx - f[0] * .4, 0, cz - f[1] * .4); g.rotation.y = yawOf(f); add(g);
      world.lockers.push({ x, y, f, g, wx: cx, wz: cz });
    } else if (t === 'b') {
      const isDesk = deskRoom && inRect(x, y, deskRoom) && FLOOR.kind !== 'fuses';
      const g = isDesk ? desk() : bed();
      const f = facingOf(x, y); g.position.set(cx, 0, cz); g.rotation.y = yawOf(f) + (isDesk ? 0 : (Math.random() < .5 ? 0 : Math.PI / 2)) + (Math.random() - .5) * .2; add(g);
      world.beds.push({ x, y, f, g, wx: cx, wz: cz, desk: isDesk });
    } else if (t === 'A' || t === 'B') {
      const f = facingOf(x, y), lb = FLOOR.leverLabel?.[t] ?? t, g = leverBox(lb, tex.sign(lb, '#d8c040', '#111'));
      g.position.set(cx - f[0] * .85, 0, cz - f[1] * .85); g.rotation.y = yawOf(f); add(g);
      world.levers[t] = { x, y, f, g, wx: cx, wz: cz };
    } else if (t === 'V') {
      const f = facingOf(x, y), g = leverBox(TX.panelSign ?? '승강기 제어반', tex.sign(TX.panelSign ?? '승강기 제어반', '#c8c8c0', '#111'));
      g.position.set(cx - f[0] * .85, 0, cz - f[1] * .85); g.rotation.y = yawOf(f); g.userData.pivot.visible = false; add(g);
      world.panel = { x, y, f, g, wx: cx, wz: cz };
    } else if (t === 'Q') {
      const f = wallFacing(x, y), g = valveModel(); g.position.set(cx - f[0] * .7, 0, cz - f[1] * .7); g.rotation.y = yawOf(f); add(g);
      world.valves.push({ i: world.valves.length, x, y, f, g, wx: cx, wz: cz, on: false });
    } else if (t === 'K') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .22, 20), Mat({ color: 0xc8c0a0, r: .4, env: .4 })); body.rotation.z = Math.PI / 2; g.add(body);
      for (const s of [-1, 1]) { const cap = new THREE.Mesh(new THREE.CylinderGeometry(.065, .065, .04, 20), Mat({ color: 0xb08030, m: .9, r: .3, env: .6 })); cap.rotation.z = Math.PI / 2; cap.position.x = s * .12; g.add(cap); }
      const glow = new THREE.PointLight(0xffc060, 1.2, 3.5, 2); glow.position.y = .3; g.add(glow);
      const halo = new THREE.Mesh(new THREE.RingGeometry(.25, .32, 32), new THREE.MeshBasicMaterial({ color: 0xffc060, transparent: true, opacity: .35, fog: false, side: THREE.DoubleSide })); halo.rotation.x = -Math.PI / 2; halo.position.y = -.48; g.add(halo);
      g.position.set(cx, .55, cz); add(g);
      world.fuses.push({ i: world.fuses.length, x, y, g, wx: cx, wz: cz });
    } else if (t === 'N') {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(.32, .4), new THREE.MeshStandardMaterial({ map: paperTex, roughness: .9, emissive: 0x1a1608 }));
      p.rotation.set(-Math.PI / 2, 0, Math.random() * 6); p.position.set(cx + (Math.random() - .5) * .6, .012, cz + (Math.random() - .5) * .6); add(p);
      world.notes.push({ i: world.notes.length, x, y, wx: p.position.x, wz: p.position.z, mesh: p });
    } else if (t === 'E') {
      const f = facingOf(x, y), ry = yawOf(f), base = [cx - f[0] * (CELL / 2 - .1), cz - f[1] * (CELL / 2 - .1)];
      const doorM = M(FLOOR.doorColor ?? 0x3f5a48, { m: .5, r: .5 });
      let door = prop('exit_door', n => ({ door: doorM, frame: Mat({ color: 0x2a2e2c, m: .4, r: .5 }), steel: Mat({ color: 0xb0b4b4, m: .85, r: .3, env: .5 }), glass: Mat({ color: 0x1a2622, r: .1, env: .8, e: 0x020604 }) })[n]);
      if (door) { door.position.set(base[0] + f[0] * .02, 0, base[1] + f[1] * .02); }
      else { door = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.3, .15), doorM); door.position.set(base[0], 1.15, base[1]); }
      door.rotation.y = ry; add(door);
      const label = FLOOR.exitSign;
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.1, .34), new THREE.MeshBasicMaterial({ map: tex.sign(label), fog: false })); sign.position.set(base[0] + f[0] * .12, 2.65, base[1] + f[1] * .12); sign.rotation.y = ry; add(sign);
      const glow = new THREE.PointLight(0x30ff70, 1.6, 6, 2); glow.position.set(base[0] + f[0] * .5, 2.5, base[1] + f[1] * .5); add(glow);
      const outside = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 2.3), Glow(FLOOR.outsideColor ?? 0xf4f8ff)); outside.position.set(base[0] - f[0] * .8, 1.15, base[1] - f[1] * .8); outside.rotation.y = ry; outside.visible = false; add(outside);
      const out = new THREE.PointLight(0xf0f4ff, 0, 16, 1.6); out.position.set(base[0] + f[0] * .6, 1.6, base[1] + f[1] * .6); add(out);
      world.exit = { door, outside, out, x, y, f, base };
      if (FLOOR.kind === 'valves' && FLOOR.steam !== false) for (let i = 0; i < 7; i++) {   // 계단실 앞 증기
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTex, transparent: true, opacity: .5, depthWrite: false }));
        sp.scale.set(2.4, 2.4, 1); add(sp); world.steam.push({ sp, ph: Math.random() * 6, bx: base[0] + f[0] * (.6 + Math.random() * 1.4), bz: base[1] + f[1] * (.6 + Math.random() * 1.4) + (Math.random() - .5) * 1.2 });
      }
    } else if (t === 'C') {
      const r = rubble(); r.position.set(cx, 0, cz); r.visible = false; add(r); world.rubble.push(r);
      const crack = new THREE.Mesh(new THREE.PlaneGeometry(CELL, CELL), M(0x2a2622, { t: true, o: .7 })); crack.rotation.x = Math.PI / 2; crack.position.set(cx, WALL_H - .01, cz); add(crack);
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(.01, .01, 1.2, 6), M(0x111111)); wire.position.set(cx + .3, WALL_H - .6, cz); wire.rotation.z = .2; add(wire);
    } else if (t === 'F') {
      const ft = tex.fire();
      for (let i = 0; i < 2; i++) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: ft, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
        sp.scale.set(1.9, 2.6, 1); sp.position.set(cx + (i - .5) * 1, 1.2, cz + (Math.random() - .5) * 1); sp.visible = false; add(sp);
        world.fires.push({ sp, ft });
      }
      const scorch = new THREE.Mesh(new THREE.CircleGeometry(1.3, 16), M(0x0a0806, { t: true, o: 0 })); scorch.rotation.x = -Math.PI / 2; scorch.position.set(cx, .01, cz); add(scorch); world.fires.push({ scorch });
    }
  }
  const fc = find('F'); world.fireAt = fc.length ? [fc.reduce((s, c) => s + center(c[0]), 0) / fc.length, fc.reduce((s, c) => s + center(c[1]), 0) / fc.length] : null;
  if (world.fireAt) world.fireLight.position.set(world.fireAt[0], 1.6, world.fireAt[1]);
  // 엘리베이터 문 (장식)
  if (FLOOR.elev) { const [ex, ey] = FLOOR.elev; const ed = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.4), M(0x8a8f92, { m: .8, r: .35 })); ed.position.set(center(ex), 1.2, ey * CELL + CELL + .01); add(ed);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(.02, 2.4), M(0x111111)); s.position.set(center(ex), 1.2, ey * CELL + CELL + .02); add(s); }
  // 형광등 배치: 복도 따라, 방 가운데, 넓은 방은 격자로
  const spots = [];
  for (const [a] of FLOOR.corr) for (let x = 2; x < 39; x += 4) spots.push([x * CELL, (a + 1) * CELL]);
  for (const r of ROOMS) {
    const w = r.r[2] - r.r[0] + 1, h = r.r[3] - r.r[1] + 1;
    if (w > 12) { for (let x = r.r[0] + 2; x <= r.r[2]; x += 5) for (let y = r.r[1] + 1; y <= r.r[3]; y += 4) spots.push([center(x), center(y)]); }
    else spots.push([(r.r[0] + r.r[2] + 1) / 2 * CELL, (r.r[1] + r.r[3] + 1) / 2 * CELL]);
  }
  if (FLOOR.kind === 'fuses') for (let y = 8; y <= 14; y += 3) for (const x of [1.5, 37.5]) spots.push([(x + .5) * CELL, (y + .5) * CELL]);
  const tubeOn = M(0xffffff, { e: 0xe8f4ff, ei: 1.2 }), tubeOff = M(0x666666);
  buildArch(level, n => tex.sign(n, '#e6e2d6', '#1a1f1c'));
  if (FLOOR.outdoor) spots.length = 0;
  for (const [x, z] of spots) {
    if (solid(cellOf(x), cellOf(z), {})) continue;
    const broken = Math.random() < (FLOOR.dark ? .5 : .3), dead = Math.random() < (FLOOR.dark ? .5 : .12);
    fixtureHousing(level, x, z);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.24, .02, .26), dead ? tubeOff : tubeOn.clone()); mesh.position.set(x, WALL_H - .1, z); add(mesh);
    world.fixtures.push({ x, z, broken, dead, mesh, ph: Math.random() * 10, lvl: 1 });
  }
  $('mapTitle').textContent = `백야병원 ${FLOOR.name} — 비상 대피 도면`;
  applyFloorLook();
}
buildWorld();
// 손전등
const flash = new THREE.SpotLight(0xfff0d8, 34, 26, .46, .5, 1.5);
flash.castShadow = true; flash.shadow.mapSize.set(MOBILE ? 512 : 1024, MOBILE ? 512 : 1024); flash.shadow.camera.near = .2; flash.shadow.bias = -.002;
flash.position.set(.18, -.15, 0); camera.add(flash);
const flashTarget = new THREE.Object3D(); flashTarget.position.set(0, -.4, -6); camera.add(flashTarget); flash.target = flashTarget;
const nvLight = new THREE.PointLight(0x9fff9f, 0, 14, 1.2); camera.add(nvLight);

// ---------------- 상태 ----------------
const me = { id: 0, x: 5, z: 20, yaw: -Math.PI / 2, pitch: 0, y: 1.6, crouch: false, flash: true, stamina: 1, cam: false, batt: 1, alive: true, escaped: false, hidden: null, bob: 0, stepD: 0, noise: 0, color: '#fff' };
const net = { ws: null, T: {}, len: BASE_LOOP, K: 1, dev: false };
const game = { phase: 'lobby', loop: 1, time: 0, recvAt: 0, st: {}, levers: {}, synced: false, players: new Map(), mon: null, mim: null, ghosts: [], shake: 0, deadView: false, names: {} };
const avatars = new Map();
const keys = {};
let locked = false;

// 괴물 / 복제체 / 점프스케어
const monMesh = monster(); monMesh.visible = false; scene.add(monMesh);
const mon = { x: 0, z: 0, ry: 0, tx: 0, tz: 0, try: 0, mv: 0, stepD: 0, last: null, hb: 0, s: 'sleep' };
const jump = monster(); jump.position.set(0, -2.32, -1.12); jump.visible = false; camera.add(jump);
{ // 얼굴이 화면 한가운데 오도록 맞춘다 (모델마다 머리 위치가 다르므로 계산)
  jump.updateMatrixWorld(true); const hp = jump.worldToLocal(jump.userData.head.getWorldPosition(new THREE.Vector3()));
  const want = new THREE.Vector3(0, 0, -.52).sub(jump.position); jump.position.add(want.sub(hp));
  const jl = new THREE.PointLight(0xff7050, 2.2, 2.5, 1.5); jl.position.set(hp.x + .1, hp.y + .05, hp.z + .4); jump.add(jl); }
const eatMesh = monster(); eatMesh.visible = false; scene.add(eatMesh);
const eatLight = new THREE.PointLight(0xb02010, 0, 2.5, 1.6); scene.add(eatLight);
let eat = null; // 잡아먹히는 연출 상태
const noiseTex = tex.noise(), noiseMat = new THREE.MeshBasicMaterial({ map: noiseTex });
let mimMesh = null, mimFor = null;
const mimState = { x: 0, z: 0, ry: 0 };

// ---------------- 네트워크 ----------------
function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  net.ws = ws;
  ws.onmessage = e => onMsg(JSON.parse(e.data));
  ws.onclose = () => { toast('서버 연결이 끊어졌다', '새로고침해서 다시 접속'); };
  return new Promise(r => ws.onopen = r);
}
const send = m => net.ws?.readyState === 1 && net.ws.send(JSON.stringify(m));

function onMsg(m) {
  switch (m.t) {
    case 'welcome': me.maxHp = m.maxHp ?? 3; me.id = m.id; me.color = m.color; net.dev = m.dev; net.len = m.len; net.T = m.T; net.K = m.len / BASE_LOOP; net.lan = m.lan; net.online = m.online; $('joinBox').classList.add('hidden'); $('roomBox').classList.remove('hidden'); break;
    case 'lobby':
      game.phase = m.phase; game.names = Object.fromEntries(m.players.map(p => [p.id, p]));
      $('roomList').innerHTML = m.players.map(p => `<li><span class="dot" style="background:${p.color}"></span>${esc(p.name)}${p.id === me.id ? ' <span class="dim">(나)</span>' : ''}</li>`).join('');
      $('startBtn').textContent = m.phase === 'run' ? '게임 진행 중 — 참가' : `시작 (${m.players.length}명)`;
      $('shareUrl').textContent = net.online && !location.hostname.endsWith('trycloudflare.com') ? net.online : location.hostname.endsWith('trycloudflare.com') ? location.origin : (location.hostname === 'localhost' || location.hostname === '127.0.0.1') && net.lan?.length ? 'http://' + net.lan[0] : location.host;
      break;
    case 'loop': onLoop(m); break;
    case 'chapterEnd': chapterCard('', m.msg, 4200, true); break;
    case 'hurt': onHurt(m); break;
    case 'hurtFx': if (m.id !== me.id) { S.slam(m.x, m.z); S.bite(.8, m.x, m.z); S.scream(); toast(`${nameOf(m.id)} 부상`, '한 번 더 잡히면 위험하다'); } break;
    case 'fuse': { const f = world.fuses[m.i]; if (f) f.g.visible = false; S.sensorPlace(); toast(`${TX.item ?? '퓨즈'} 확보 — ${m.by === me.id ? '나' : nameOf(m.by)}`, `들고 있는 ${TX.item ?? '퓨즈'} ${m.got}개 · ${TX.panel ?? '승강기 제어반(서남쪽)'}에 끼워라`); break; }
    case 'panel': if (world.panel) { S.clank(world.panel.wx, world.panel.wz, true); toast(`${TX.item ?? '퓨즈'} 장착 ${m.n}/${m.total}`, m.n >= m.total ? (TX.done ?? '승강기를 불렀다!') : '아직 부족하다'); } break;
    case 's': onSnap(m); break;
    case 'valveTurn': { const v = world.valves[m.i]; if (v) { S.valveSqueal(v.wx, v.wz, FLOOR.valveHold); if (m.by !== me.id) showSub(`${TX.turnSub ?? '[끼이이익—]'} ${nameOf(m.by)}이(가) ${TX.valve ?? '밸브'}를 ${TX.valve ? '만지' : '돌리'}고 있다`, 3); } break; }
    case 'valve': { const v = world.valves[m.i]; if (v) { setValveVisual(v, true); S.steamHiss(v.wx, v.wz); } toast(`${TX.valve ?? '증기 밸브'} ${m.n}/${m.total} ${TX.valve ? '완료' : '잠김'} — ${m.by === me.id ? '나' : nameOf(m.by)}`, m.n >= m.total ? (TX.allDone ?? '압력이 빠진다!') : '소리가 컸다. 그것이 온다'); break; }
    case 'bottle': onBottle(m); break;
    case 'tp': me.x = m.x; me.z = m.z; me.yaw = m.ry + Math.PI; me.hidden = null; setLockerView(false); break;
    case 'kill': onKill(m); break;
    case 'key': { const k = world.keys[m.i]; if (k) { k.used = true; k.g.visible = false; } S.chime(); toast(`열쇠 조각 ${m.got}/${m.need} — ${m.by === me.id ? '나' : nameOf(m.by)}`, m.got >= m.need ? '비상구 열쇠가 맞춰졌다!' : '아직 부족하다 — 지도(M)의 열쇠 표시를 찾아라'); break; }
    case 'heal': { const k = world.kits[m.i]; if (k) { k.used = true; k.g.visible = false; } if (m.by === me.id) { me.hp = m.hp; S.sensorPlace(); flashScreen('#40ff80', .18); toast('응급 처치', `생명 ${m.hp}/${m.max} — 붕대를 감았다`); } else toast('', `${nameOf(m.by)}이(가) 구급상자를 썼다`); break; }
    case 'eat': onEat(m); break;
    case 'event': onEvent(m.e); break;
    case 'chase': if (m.id === me.id && me.alive) { S.stinger(); pulseHurt(); } break;
    case 'lever': onLever(m); break;
    case 'locker': { const l = spotAt(m.x, m.y); if (l && me.alive) { S.slam(l.wx, l.wz); if (m.hit) S.scream(); } break; }
    case 'hid': { if (m.id === me.id) { me.hidden = [m.x, m.y]; me.hideStart = performance.now(); me.hideLim = (m.lim || 20) * 1000; setLockerView(true); } const l = spotAt(m.x, m.y); if (l) S.creak(l.wx, l.wz); break; }
    case 'unhid': if (m.forced) { const p = game.players.get(m.id); if (p && me.alive) S.slam(p.x, p.z); } break;
    case 'hand': addHand(m); break;
    case 'sensors': onSensors(m); break;
    case 'escaped': if (m.id === me.id) { me.escaped = true; toast('탈출했다', '남은 팀원을 기다리는 중 — 자유 시점'); } else toast(`${nameOf(m.id)} 탈출`); break;
    case 'won': showWon(m); break;
    case 'toast': toast(m.msg); break;
  }
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nameOf = id => esc(game.names[id]?.name ?? '?');
const colorOf = id => game.names[id]?.color ?? '#ccc';

const spotAt = (x, y) => world.lockers.find(l => l.x === x && l.y === y) ?? world.beds.find(l => l.x === x && l.y === y);
function chapterCard(title, body, ms = 5200, black = false) {
  const c = $('chapter'); $('chapT').textContent = title; $('chapB').textContent = body;
  c.classList.toggle('black', black); c.classList.add('on'); clearTimeout(c._t); c._t = setTimeout(() => c.classList.remove('on'), ms);
}
function onHurt(m) {
  cancelValve(); S.bite(1);
  me.hp = m.hp; me.x = m.x; me.z = m.z; me.adren = performance.now() + 3000; me.stamina = 1; me.tired = false;
  S.scream(); S.slam(me.x, me.z); game.shake = 1.1; flashScreen('#a00000', .75); pulseHurt();
  toast(m.by === 'bed' || m.by === 'locker' ? '끌려 나왔다!' : '잡혔다 — 뿌리쳤다!', m.hp <= 1 ? '한 번 더 잡히면 끝이다 · 구급상자(+)를 찾아라' : `생명 ${m.hp} 남음 · 지금 달려라`);
}
function onLoop(m) {
  if (m.floor != null && m.floor !== FLOOR_I) setFloor(m.floor);
  const newFloor = builtFloor !== FLOOR_I; buildWorld();
  game.phase = 'run'; game.loop = m.loop; net.T = m.T; net.len = m.len; net.K = m.len / BASE_LOOP;
  game.time = 0; game.recvAt = performance.now(); game.st = {}; game.levers = {}; game.synced = false;
  $('lobby').classList.add('hidden'); $('won').classList.add('hidden');
  const sp = m.spawns?.[me.id];
  if (sp) { me.x = sp[0]; me.z = sp[1]; me.yaw = sp[2] + Math.PI; me.pitch = 0; }
  Object.assign(me, { alive: true, deadView: false, escaped: false, hidden: null, stamina: 1, batt: 1, flash: true, cam: false, crouch: false, hp: me.maxHp ?? 3, adren: 0, bottles: 2, turning: null });
  if (eat) { eat = null; eatMesh.visible = false; eatLight.intensity = 0; $('hud').classList.remove('eating'); }
  closeNote(); scare.t = 25 + Math.random() * 15;
  setLockerView(false); $('deadBanner').classList.add('hidden'); jump.visible = false;
  resetWorld();
  buildGhosts(m.ghosts);
  if (m.diff && m.diff.n !== game.diffN) { game.diffN = m.diff.n; setTimeout(() => toast(`인원 ${m.diff.n}명 난이도`, m.diff.label), (newFloor || m.loop === 1) ? 9000 : 3600); }
  if ((newFloor || m.loop === 1) && !m.late) {
    chapterCard(FLOOR.intro[0], FLOOR.intro[1], 6000, true);
    setTimeout(() => toast(FLOOR.name, FLOOR_I === 0 ? '눈을 떴다. 계단실이다.' : '바닥에 떨어진 쪽지를 찾아 읽어 봐라 (E)'), 6200);
    if (FLOOR.hint) setTimeout(() => showSub('※ ' + FLOOR.hint, 7), 7200);
  } else if (m.loop > 1 && !m.late) {
    S.glitch(); $('resetBig').textContent = `◀◀ LOOP ${m.loop}`;
    $('resetSmall').textContent = FLOOR_I > 0 ? ['', '', '지난 루프의 잔상이 남아 있다', '괴물이 너희가 숨던 곳을 기억한다'][Math.min(3, m.loop)] || '그것은 계속 배우고 있다' : ['', '', '지난 루프의 잔상이 남아 있다', '괴물이 너희가 숨던 곳을 기억한다', '팀원이 정말 팀원인지 확인해라'][Math.min(4, m.loop)] || '그것은 계속 배우고 있다';
    $('reset').classList.add('on'); setTimeout(() => $('reset').classList.remove('on'), 2300);
    setTimeout(() => toast(`LOOP ${m.loop}`, FLOOR_I === 0 ? '처음 그 계단실. 기억나는 걸 말해라.' : `${FLOOR.name}, 처음 그 자리. 기억나는 걸 말해라.`), 2400);
  } else {
    toast(`백야병원 ${FLOOR.name}`, '게임에 합류했다');
  }
  if (!locked && !TEST && !MOBILE) $('pause').classList.remove('hidden');
}

// ---------------- 구급상자 ----------------
let kitMats = null;
function kitModel() {
  kitMats ??= { box: Mat({ color: 0xd8d6cc, r: .5 }), red: Mat({ color: 0xc01818, r: .45, e: 0x400000, ei: .6 }), metal: Mat({ color: 0x8a8a86, m: .8, r: .3 }) };
  const g = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry(.46, .28, .3), kitMats.box); body.position.y = .14; body.castShadow = true; g.add(body);
  for (const [w, h] of [[.18, .05], [.05, .18]]) { const c = new THREE.Mesh(new THREE.BoxGeometry(w, h, .01), kitMats.red); c.position.set(0, .15, .152); g.add(c); const c2 = c.clone(); c2.rotation.x = -Math.PI / 2; c2.position.set(0, .282, 0); g.add(c2); }
  const handle = new THREE.Mesh(new THREE.TorusGeometry(.07, .012, 8, 20, Math.PI), kitMats.metal); handle.position.y = .28; g.add(handle);
  const glow = new THREE.PointLight(0xff4040, .8, 2.2, 2); glow.position.set(0, .5, .2); g.add(glow);
  return g;
}
function syncKits(kits) {
  if (!kits) return;
  const key = kits.map(k => k[0] + ',' + k[1]).join(';');
  if (key !== world.kitKey) {
    for (const k of world.kits) scene.remove(k.g);
    world.kitKey = key;
    world.kits = kits.map(([x, y], i) => {
      const g = kitModel(), wx = center(x), wz = center(y);
      // 가장 가까운 벽 쪽으로 붙여 놓는다
      const d = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => tile(x + dx, y + dy) === '#') ?? [0, 0];
      g.position.set(wx + d[0] * .85, 0, wz + d[1] * .85); g.rotation.y = Math.atan2(-d[0], -d[1]); scene.add(g);
      return { i, g, wx: g.position.x, wz: g.position.z, used: false };
    });
  }
  for (const k of world.kits) { const used = !!kits[k.i]?.[2]; if (used !== k.used) { k.used = used; k.g.visible = !used; } }
}

// ---------------- 비상구 열쇠 조각 ----------------
let keyMat = null;
function keyModel() {
  keyMat ??= Mat({ color: 0xc8a040, m: .85, r: .3, env: .8, e: 0x302000, ei: .8 });
  const g = new THREE.Group(), k = new THREE.Group(); k.position.y = .6; g.add(k);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.07, .018, 10, 24), keyMat); ring.position.y = .1; k.add(ring);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.014, .014, .22, 10), keyMat); shaft.position.y = -.06; k.add(shaft);
  for (const [y, w] of [[-.14, .06], [-.1, .045]]) { const t = new THREE.Mesh(new THREE.BoxGeometry(w, .022, .016), keyMat); t.position.set(w / 2, y, 0); k.add(t); }
  const glow = new THREE.PointLight(0xffc860, 1.2, 3, 2); glow.position.y = .6; g.add(glow);
  g.userData.spin = k; return g;
}
function syncKeys(keys) {
  if (!keys) return;
  const key = keys.map(k => k[0] + ',' + k[1]).join(';');
  if (key !== world.keyKey) {
    for (const k of world.keys) scene.remove(k.g);
    world.keyKey = key;
    world.keys = keys.map(([x, y], i) => { const g = keyModel(); g.position.set(center(x), 0, center(y)); scene.add(g); return { i, g, wx: center(x), wz: center(y), used: false }; });
  }
  for (const k of world.keys) { const used = !!keys[k.i]?.[2]; if (used !== k.used) { k.used = used; k.g.visible = !used; } }
}

function onSnap(m) {
  game.time = m.time; game.recvAt = performance.now(); game.loop = m.loop;
  const prev = game.st; game.st = m.st; game.levers = m.levers; game.synced = m.synced;
  if (m.st.fire && !prev.fire) applyFire(true);
  if (m.st.collapsed && !prev.collapsed) applyCollapse();
  if (m.st.sprinkled && !prev.sprinkled) applySprinkler();
  if (m.st.exitOpen && !prev.exitOpen) applyExit();
  syncKits(m.st.kits); syncKeys(m.st.keys);
  if (m.st.fuses) for (const f of world.fuses) f.g.visible = !m.st.fuses[f.i];
  if (m.st.valves) for (const v of world.valves) if (v.on !== !!m.st.valves[v.i]) setValveVisual(v, !!m.st.valves[v.i]);
  for (const p of m.players) {
    game.players.set(p.id, p);
    if (p.id === me.id) { if (p.hp != null) me.hp = p.hp; if (!p.al && me.alive) onKill({ id: me.id, by: 'unknown' }); continue; }
    let a = avatars.get(p.id);
    if (!a) {
      const g = human(colorOf(p.id)); scene.add(g);
      const sl = new THREE.SpotLight(0xfff0d8, 0, 20, .45, .5, 1.6); sl.position.set(0, 1.5, .3); const tg = new THREE.Object3D(); tg.position.set(0, .6, 6); g.add(sl, tg); sl.target = tg;
      a = { g, sl, x: p.x, z: p.z, ry: p.ry, stepD: 0 }; avatars.set(p.id, a);
    }
    a.t = p;
  }
  for (const [id, a] of avatars) if (!m.players.some(p => p.id === id)) { scene.remove(a.g); avatars.delete(id); }
  // 괴물
  mon.s = m.mon.s; mon.tx = m.mon.x; mon.tz = m.mon.z; mon.try = m.mon.ry; mon.mv = m.mon.mv; mon.sp = m.mon.sp;
  if (!mon.last) { mon.x = mon.tx; mon.z = mon.tz; mon.ry = mon.try; mon.last = 1; }
  // 복제체
  game.mim = m.mim;
  if (m.mim && (!mimMesh || mimFor !== m.mim.pid)) {
    if (mimMesh) scene.remove(mimMesh);
    mimMesh = human(m.mim.color); mimFor = m.mim.pid; scene.add(mimMesh);
    mimMesh.userData.realMats = []; mimMesh.traverse(o => { if (o.isMesh) mimMesh.userData.realMats.push([o, o.material]); });
    mimState.x = m.mim.x; mimState.z = m.mim.z;
  }
  if (!m.mim && mimMesh) { scene.remove(mimMesh); mimMesh = null; mimFor = null; }
}

function onKill(m) {
  if (m.id !== me.id) {
    toast(`${nameOf(m.id)} — 연락 두절`, { fire: '불길 속으로 사라졌다', collapse: '무너진 천장 아래', locker: '사물함에서 끌려 나왔다', bed: '침대 밑에서 끌려 나왔다', mimic: '팀원인 줄 알았던 것에게', monster: '그것에게 먹혔다' }[m.by] ?? '');
    if (me.alive && m.x != null) S.boom(m.x, m.z);
    if (m.eat) onEat({ id: m.id, x: m.x, z: m.z, ...m.eat });
    return;
  }
  if (!me.alive) return;
  if (m.eat) { me.alive = false; me.hidden = null; setLockerView(false); me.cam = false; onEat({ id: me.id, x: m.x, z: m.z, ...m.eat }); return; }   // 잡히자마자 먹는 연출
  me.alive = false; me.hidden = null; setLockerView(false); me.cam = false;
  const dead = ms => setTimeout(() => {
    me.deadView = true; $('deadBanner').classList.remove('hidden'); toast('사망', '이번 루프에서 당신은 잔류자다');
    me.y = 1.7;
  }, ms);
  if (m.by === 'fire') { flashScreen('#ff7a20', .9); S.scream(); }
  else if (m.by === 'collapse') { flashScreen('#ffffff', 1); S.boom(); game.shake = 1.2; }
  else if (m.by !== 'unknown') {
    S.scream(); game.shake = 1.4; flashScreen('#600000', .6);
  }
  dead(1400);
}

// ---------------- 잡아먹히는 연출 ----------------
const EAT_T = 3.3;
function onEat(m) {
  if (m.id !== me.id) { mon.eatUntil = performance.now() + 3800; mon.eatRy = m.ry; return; }
  jump.visible = false;
  const fwd = [Math.sin(m.ry), Math.cos(m.ry)]; // 괴물 → 나 방향
  const look = new THREE.Vector3(); camera.getWorldDirection(look);
  eat = { t0: performance.now(), x: m.x, z: m.z, ry: m.ry, fwd, look, bites: 0, cam: camera.position.clone() };
  eatMesh.visible = true; eatMesh.rotation.y = m.ry; monMesh.visible = false;
  S.scream(); S.growl(EAT_T); game.shake = .6; flashScreen('#600000', .5);
  $('hud').classList.add('eating');
}
const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
const _hp = new THREE.Vector3(), _tp = new THREE.Vector3(), _lp = new THREE.Vector3();
function updateEat(now) {
  if (!eat) return false;
  const tau = eat.freeze ?? (now - eat.t0) / 1000, [fx, fz] = eat.fwd;
  // 덮칠 때: 1m 뒤에서 튀어나와 몸 위로
  const lunge = ease(tau / .45);
  eatMesh.position.set(eat.x - fx * (1.05 - lunge * .45), 0, eat.z - fz * (1.05 - lunge * .45));
  // 쓰러지는 나: 뒤로 넘어져 바닥에 눕는다
  const fall = ease((tau - .12) / .5);
  const cx = eat.x + fx * .35 * fall, cz = eat.z + fz * .35 * fall, cy = 1.62 - fall * 1.3;
  // 물어뜯기 리듬
  const bt = [1.0, 1.45, 1.85, 2.2, 2.55, 2.85];
  while (eat.bites < bt.length && tau > bt[eat.bites]) {
    eat.bites++; S.bite(.8 + eat.bites * .06); if (eat.bites % 2) S.crunch(.5); game.shake = Math.max(game.shake, .35); flashScreen('#8a0000', .25 + eat.bites * .07);
    if (eat.bites === 1) S.scream();
  }
  let bite = 0; for (const b of bt) { const d = tau - b; if (d > -.18 && d < .25) bite = Math.max(bite, d < 0 ? 1 + d / .18 : 1 - d / .25); }
  eatPose(eatMesh, tau, ease((tau - .3) / .5), bite);
  // 머리가 내 얼굴 위로 오도록 몸 전체를 끌어온다
  eatMesh.updateMatrixWorld(true); eatMesh.userData.head.getWorldPosition(_hp);
  const near = .62 - ease((tau - .6) / 1.6) * .2 - bite * .07;
  _tp.set(cx - fx * near, cy + .3 - bite * .05, cz - fz * near);
  const w = ease((tau - .35) / .5);
  eatMesh.position.x += (_tp.x - _hp.x) * w; eatMesh.position.y += (_tp.y - _hp.y) * w; eatMesh.position.z += (_tp.z - _hp.z) * w;
  eatMesh.updateMatrixWorld(true); eatMesh.userData.head.getWorldPosition(_hp);
  eatLight.intensity = .25 + bite * .7; eatLight.position.set(_hp.x + fx * .5, _hp.y - .1, _hp.z + fz * .5);
  // 카메라: 처음 보던 방향 → 괴물 얼굴
  camera.position.set(cx, cy, cz);
  _lp.copy(eat.cam).addScaledVector(eat.look, 2).lerp(_hp, ease(tau / .3));
  camera.up.set(0, 1, 0); camera.lookAt(_lp); camera.rotateZ(fall * .5 + Math.sin(tau * 9) * .02 * fall);
  if (game.shake > 0) { const s = game.shake * .05; camera.position.x += (Math.random() - .5) * s; camera.position.y += (Math.random() - .5) * s; }
  // 끝: 암전 → 잔류자 시점
  if (tau > EAT_T - .4 && !eat.dark) { eat.dark = true; const f = $('flash'); f.style.transition = 'opacity .35s'; f.style.background = '#000'; f.style.opacity = 1; }
  if (tau > EAT_T) {
    eat = null; eatMesh.visible = false; eatLight.intensity = 0; $('hud').classList.remove('eating');
    me.deadView = true; me.y = 1.7; $('deadBanner').classList.remove('hidden'); toast('사망', '그것이 당신을 먹어 치웠다 — 이번 루프에서 당신은 잔류자다');
    flashScreen('#000', 1);
    return false;
  }
  return true;
}

function onEvent(e) {
  const pos = (x, y) => [center(x), center(y)];
  switch (e) {
    case 'wake': if (me.alive) { S.boom(mon.x, mon.z); S.whisper(); showSub('…어딘가에서 무언가 일어서는 소리가 났다.', 4); } break;
    case 'elevator': { const [x, z] = pos(...(FLOOR.elev ?? [13, 5])); S.boom(x, z); shakeNear(x, z, 30, .8); showSub('[쾅—] 엘리베이터가 추락했다.', 3.5); break; }
    case 'broadcast': S.chime(); setTimeout(() => showSub(FLOOR.broadcastText, 7), 1200); break;
    case 'blackout': S.boom(); toast('정전', '전원이 나갔다 — 손전등에 의지해라'); break;
    case 'blackoutEnd': toast('', '비상 전원이 들어왔다'); break;
    case 'elevCall': S.chime(); toast(...(TX.call ? [TX.call[0], FLOOR.elevWait + TX.call[1]] : ['승강기가 올라오는 중', `${FLOOR.elevWait}초 뒤 서쪽 승강기 홀 — 그때까지 버텨라`])); break;
    case 'shutter': S.alarm(5); game.shake = .6; toast(...(TX.shutter ? [TX.shutter[0], FLOOR.shutterWait + TX.shutter[1]] : ['정문 셔터가 올라가기 시작했다', `${FLOOR.shutterWait}초 — 그것이 소리를 들었다`])); showSub(TX.shutterSub ?? '[철컹— 끼이이익—] 로비 전체에 셔터 소리가 울린다.', 5); break;
    case 'statueBreak': if (me.alive) { S.stinger(); game.shake = .5; showSub('[끼긱—] 그것이 시선을 뿌리치고 달려든다! 계속 쳐다보는 것만으론 못 막는다.', 3.5); } break;
    case 'lured': if (me.alive) showSub('[쨍그랑—] 그것이 홱 고개를 돌려 소리 쪽으로 간다!', 3); break;
    case 'roar': if (me.alive) S.stinger(); break;
    case 'hunt': if (me.alive) { S.whisper(); S.breath(me.x + Math.sin(me.yaw) * 3, me.z + Math.cos(me.yaw) * 3); pulseHurt(); showSub('…그것이 네 냄새를 맡았다. 이쪽으로 온다.', 4); } break;
    case 'steamOff': S.chime(); toast(...(TX.done ? [TX.done[0], FLOOR.valveWait + TX.done[1]] : ['증기 밸브 전부 잠김', `${FLOOR.valveWait}초 뒤 동쪽 계단실 방화문이 열린다 — 버텨라`])); break;
    case 'quake': S.boom(); game.shake = 1.6; showSub('[우르르르—] 건물 전체가 흔들린다. 위층에서 무언가 무너졌다.', 5); for (const f of world.fixtures) if (Math.random() < .3) { f.dead = true; f.mesh.material.emissiveIntensity = 0; } break;
    case 'fire': S.alarm(6); toast('화재 경보', '3층 남측 복도'); break;
    case 'collapse': { const [x, z] = pos(22.5, 6.5); S.boom(x, z); shakeNear(x, z, 25, 1.4); toast('천장 붕괴', '북측 복도가 막혔다'); break; }
    case 'sprinkler': toast('스프링클러 작동', '남측 복도의 불이 꺼져 간다'); break;
    case 'exitOpen': S.exitOpen(); toast(...FLOOR.exitToast); break;
    case 'exitFail': toast('비상구가 열리지 않는다', '레버가 동시에 작동하지 않았다 — 다음 루프'); break;
    case 'syncFail': toast('레버가 원위치로 돌아갔다', '한쪽만으로는 안 된다'); for (const l of Object.values(world.levers)) setLeverVisual(l, false); break;
    case 'mimic': if (me.alive) S.whisper(); break;
  }
}
function onLever(m) {
  const l = world.levers[m.which]; S.clank(l.wx, l.wz, m.ok);
  if (m.shutter) { setLeverVisual(l, true); return; }
  if (m.ok) { setLeverVisual(l, true); toast(`${m.which} 레버 작동`, `${nameOf(m.by)}${m.synced ? ` — 동시 작동 성공! ${fmt(net.T.exitOpen / net.K)}에 비상구가 열린다` : ' — 다른 쪽도 지금!'}`); }
  else {
    sparks(l);
    if (m.by === me.id) toast(m.early ? '레버가 튕겨 나왔다' : '늦었다', m.early ? `아직이다… ${fmt(net.T.syncOpen / net.K)}–${fmt(net.T.syncClose / net.K)} 사이에만 걸린다` : '동시 작동 창이 지났다');
  }
}
function setLeverVisual(l, on) { l.g.userData.pivot.rotation.x = on ? .6 : -.5; l.g.userData.lamp.material.color.set(on ? 0x30ff60 : 0x801010); }
function sparks(l) { const pl = new THREE.PointLight(0x9fd0ff, 8, 6); pl.position.set(l.wx, 1.6, l.wz); scene.add(pl); setTimeout(() => scene.remove(pl), 160); }

// ---------------- 동작 감지기 ----------------
const SENSOR_R = 7;
function placeOf(x, z) {
  const cx = cellOf(x), cy = cellOf(z);
  const r = ROOMS.find(r => cx >= r.r[0] && cx <= r.r[2] && cy >= r.r[1] && cy <= r.r[3]);
  if (r) return r.n;
  return cy <= 7 ? '북측 복도' : cy >= 13 ? '남측 복도' : '복도';
}
function onSensors(m) {
  const ids = new Set(m.list.map(s => s.id));
  for (const [id, s] of world.sensors) if (!ids.has(id)) { scene.remove(s.g); world.sensors.delete(id); }
  for (const d of m.list) {
    let s = world.sensors.get(d.id);
    if (!s) { const g = sensorDevice(); g.position.set(d.x, 0, d.z); g.rotation.y = Math.random() * 6; scene.add(g); s = { g }; world.sensors.set(d.id, s); }
    s.d = d; if (d.on && !s.since) s.since = performance.now(); if (!d.on) s.since = 0;
  }
  if (m.placed === me.id) { S.sensorPlace(); toast('동작 감지기 설치', `괴물이 7m 안에 오면 도면(M)에 빨갛게 뜬다 · 남은 개수 ${m.left}`); }
  else if (m.placed) S.sensorPlace();
  if (m.trip) { const d = m.list.find(s => s.id === m.trip); if (d) { S.sensorBeep(); showSub(`📡 감지기 반응 — ${placeOf(d.x, d.z)} 근처에 무언가 있다`, 4); } }
}
function placeSensor() {
  if (!me.alive || me.escaped) return;
  if (me.hidden) { toast('', '사물함 안에서는 설치할 수 없다'); return; }
  send({ t: 'sensor' });
}

// ---------------- 월드 상태 변화 ----------------
function resetWorld() {
  applyFire(false);
  for (const r of world.rubble) r.visible = false;
  const e = world.exit; if (e) { e.door.visible = true; e.outside.visible = false; e.out.intensity = 0; }
  for (const f of world.fuses) f.g.visible = true;
  for (const v of world.valves) setValveVisual(v, false);
  for (const st of world.steam) st.sp.visible = true;
  for (const l of Object.values(world.levers)) setLeverVisual(l, false);
  for (const h of world.hands) scene.remove(h); world.hands = [];
  for (const s of world.sensors.values()) scene.remove(s.g); world.sensors.clear();
  S.setLevel('rain', 0);
  for (const s of sootable) s.color.set(0xffffff);
  if (FLOOR.dark) scene.fog.density = .105;
  applyFloorLook();
}
// 층별 분위기: 안개 층, 옥상(하늘)
function applyFloorLook() {
  const c = FLOOR.outdoor ? 0x0d1622 : FLOOR.fog ? 0x24282a : FOG.base;
  scene.fog.color.set(c); scene.background.set(c);
  if (FLOOR.fog) scene.fog.density = .1;
  if (FLOOR.outdoor) scene.fog.density = .04;
}
function applyFire(on) {
  for (const f of world.fires) { if (f.sp) f.sp.visible = on; if (f.scorch) f.scorch.material.opacity = on ? .85 : 0; }
  world.fireLight.intensity = on ? 30 : 0;
  scene.fog.color.set(on ? FOG.fire : FOG.base); scene.background.set(on ? FOG.fire : FOG.base);
  scene.fog.density = on ? .1 : .085;
  if (on) for (const s of sootable) s.color.set(0x8a7d72);
  S.setAmbienceMood(on ? 'fire' : 'normal');
}
function applyCollapse() { for (const r of world.rubble) r.visible = true; }
function applySprinkler() {
  for (const f of world.fires) if (f.sp) f.sp.visible = false;
  world.fireLight.intensity = 0; S.setLevel('rain', .12); setTimeout(() => S.setLevel('rain', .02), 8000);
  scene.fog.density = .095;
}
function applyExit() {
  for (const st of world.steam) st.sp.visible = false;
  const e = world.exit; if (!e) return; e.door.visible = false; e.outside.visible = true; e.out.intensity = 40;
}
function shakeNear(x, z, r, amt) { const d = Math.hypot(me.x - x, me.z - z); if (d < r) game.shake = Math.max(game.shake, amt * (1 - d / r)); }

// ---------------- 잔상 ----------------
const ghostMat = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: .16, depthWrite: false, blending: THREE.AdditiveBlending });
function buildGhosts(g) {
  for (const gh of game.ghosts) scene.remove(gh.mesh);
  game.ghosts = [];
  if (!g) return;
  for (const [pid, tr] of Object.entries(g)) {
    const mesh = human('#9fd8ff', { mat: ghostMat }); mesh.traverse(o => { o.castShadow = false; if (o.isMesh && o.material !== ghostMat) o.visible = false; }); scene.add(mesh);
    game.ghosts.push({ pid: +pid, name: tr.name, color: tr.color, pts: tr.pts, mesh, last: null });
  }
}
function trackAt(pts, t) {
  if (!pts.length || t < pts[0][0] - .3) return null;
  if (t > pts[pts.length - 1][0] + .3) return null; // 그 시점에 죽었거나 탈출 → 잔상 끝
  for (let i = 1; i < pts.length; i++) if (pts[i][0] >= t) { const a = pts[i - 1], b = pts[i], f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]); return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, b[3], b[4], b[5]]; }
  return pts[pts.length - 1].slice(1);
}

// ---------------- 손자국 ----------------
const handTex = tex.hand();
function addHand(h) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(.42, .42), new THREE.MeshStandardMaterial({ map: handTex, transparent: true, depthWrite: false, roughness: .5, emissive: 0x200000 }));
  m.position.set(h.x + h.nx * .02, h.y, h.z + h.nz * .02); m.lookAt(h.x + h.nx, h.y, h.z + h.nz); m.rotateZ((Math.random() - .5) * .8);
  scene.add(m); world.hands.push(m);
}

// ---------------- 입력 ----------------
addEventListener('keydown', e => {
  if (e.repeat) return;
  keys[e.code] = true;
  if (game.phase !== 'run') return;
  if (e.code === 'KeyF' && me.alive) me.flash = !me.flash;
  if (e.code === 'KeyC') me.crouch = !me.crouch;
  if (e.code === 'KeyQ') me.cam = !me.cam;
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyG') placeSensor();
  if (e.code === 'KeyR') toggleRun();
  if (e.code === 'KeyT') throwBottle();
  if (e.code === 'KeyM') $('map').classList.toggle('hidden', false), drawMap();
  if (e.code === 'BracketRight' && net.dev) send({ t: 'dev', skip: 30 });
  if (e.code === 'Backslash' && net.dev) send({ t: 'dev', loop: 1 });
  if (e.code === 'Tab') e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'KeyM') $('map').classList.add('hidden'); });
addEventListener('mousedown', e => { if (e.button === 2 && game.phase === 'run') me.cam = true; });
addEventListener('mouseup', e => { if (e.button === 2) me.cam = false; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('blur', () => { for (const k in keys) keys[k] = false; me.cam = false; });
addEventListener('mousemove', e => {
  if (!locked) return;
  me.yaw -= e.movementX * .0022; me.pitch = Math.max(-1.45, Math.min(1.45, me.pitch - e.movementY * .0022));
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === document.body;
  $('pause').classList.toggle('hidden', locked || game.phase !== 'run' || TEST || MOBILE);
});
$('pause').addEventListener('click', () => { S.init(); document.body.requestPointerLock(); });
$('joinBtn').addEventListener('click', join);
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
$('startBtn').addEventListener('click', () => { S.init(); send({ t: 'start' }); grab(); });
$('againBtn').addEventListener('click', () => { send({ t: 'start' }); grab(); });
// 전체화면 / 설치
function toggleFS() {
  const d = document, el = d.documentElement;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else (el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.())?.then?.(() => MOBILE && screen.orientation?.lock?.('landscape').catch(() => {})).catch?.(() => {});
}
$('fsBtn').addEventListener('click', e => { e.stopPropagation(); toggleFS(); });
const updFS = () => { $('fsBtn').textContent = document.fullscreenElement ? '⛶ 창 모드' : '⛶ 전체화면'; };
document.addEventListener('fullscreenchange', updFS);
addEventListener('keydown', e => { if (e.code === 'KeyO' && !e.repeat && document.activeElement?.tagName !== 'INPUT') toggleFS(); });
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').classList.remove('hidden'); });
$('installBtn').addEventListener('click', async e => { e.stopPropagation(); if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('installBtn').classList.add('hidden'); });
addEventListener('appinstalled', () => $('installBtn').classList.add('hidden'));
const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone;
if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone) $('iosHint').style.display = 'block';
if (standalone) $('fsBtn').classList.add('hidden');
if ('serviceWorker' in navigator && !TEST) navigator.serviceWorker.register('/sw.js').catch(() => {});
function grab() {
  if (TEST) return;
  if (MOBILE) { const el = document.documentElement; (el.requestFullscreen?.({ navigationUI: 'hide' }) ?? Promise.resolve()).then(() => screen.orientation?.lock?.('landscape')).catch(() => {}); }
  else document.body.requestPointerLock();
}
async function join() {
  S.init();
  const name = $('name').value.trim() || '환자';
  try { localStorage.setItem('7min-name', name); } catch {}
  await connect(); send({ t: 'join', name });
}
try { $('name').value = localStorage.getItem('7min-name') ?? ''; } catch {}

function nearestInteract() {
  if (!me.alive || me.escaped) return null;
  if (me.hidden) return { kind: 'unhide', label: me.hideBed ? '침대 밑에서 나가기' : '사물함에서 나가기' };
  const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
  let best = null, bd = 1e9;
  const consider = (o, kind, label) => {
    const px = o.wx + o.f[0] * 1.0, pz = o.wz + o.f[1] * 1.0;
    const d = Math.hypot(px - me.x, pz - me.z); if (d > 1.5) return;
    const dx = o.wx - me.x, dz = o.wz - me.z, dl = Math.hypot(dx, dz);
    if ((dx * fx + dz * fz) / dl < .45) return;
    if (d < bd) { bd = d; best = { kind, o, label }; }
  };
  for (const l of world.lockers) consider(l, 'hide', '사물함에 숨기');
  const crouching = me.crouch || keys.ControlLeft;
  for (const b of world.beds) {
    const d = Math.hypot(b.wx - me.x, b.wz - me.z); if (d > CELL * 1.1) continue;
    const dx = b.wx - me.x, dz = b.wz - me.z; if ((dx * fx + dz * fz) / d < .3) continue;
    if (d < bd) { bd = d; best = { kind: 'hide', o: b, label: crouching ? (b.desk ? '책상 밑에 숨기' : '침대 밑에 숨기') : (b.desk ? '웅크려서(C) 책상 밑에 숨기' : '웅크려서(C) 침대 밑에 숨기') }; }
  }
  const near = (o, r = 1.6) => Math.hypot(o.wx - me.x, o.wz - me.z) < r;
  for (const n of world.notes) if (near(n, 1.5)) { const d = Math.hypot(n.wx - me.x, n.wz - me.z); if (d < bd) { bd = d; best = { kind: 'note', o: n, label: `쪽지 읽기 — ${FLOOR.notes[n.i]?.t ?? ''}` }; } }
  for (const k of world.keys) if (!k.used && near(k, 1.6)) { const d = Math.hypot(k.wx - me.x, k.wz - me.z); if (d < bd) { bd = d; best = { kind: 'key', o: k, label: `비상구 열쇠 조각 줍기 (${game.st.keyGot ?? 0}/${game.st.keyNeed ?? 0})` }; } }
  for (const k of world.kits) if (!k.used && near(k, 1.6)) { const d = Math.hypot(k.wx - me.x, k.wz - me.z); if (d < bd) { bd = d; best = { kind: 'kit', o: k, label: (me.hp ?? 3) >= (me.maxHp ?? 3) ? '구급상자 (다쳤을 때 쓰자)' : '구급상자 쓰기 — 생명 +1' }; } }
  for (const f of world.fuses) if (f.g.visible && near(f, 1.7)) { const d = Math.hypot(f.wx - me.x, f.wz - me.z); if (d < bd) { bd = d; best = { kind: 'fuse', o: f, label: TX.pick ?? '퓨즈 줍기' }; } }
  if (world.panel) consider(world.panel, 'panel', game.st.exitAt ? null : (game.st.fuseIn ?? 0) >= world.fuses.length ? (TX.panelCall ?? '승강기 호출') : `${TX.panelAct ?? '퓨즈 끼우기'} (${game.st.fuseIn ?? 0}/${world.fuses.length})`);
  for (const v of world.valves) consider(v, 'valve:' + v.i, game.st.valves?.[v.i] || me.turning ? null : `${TX.valve ?? '증기 밸브'} ${TX.valveAct ?? '잠그기'} (${FLOOR.valveHold}초간 제자리)`);
  for (const [k, l] of Object.entries(world.levers)) consider(l, 'lever:' + k, game.levers[k] != null ? null : FLOOR.kind === 'shutter' ? (TX.leverAct ?? '정문 셔터 올리기') : `${k} 레버 당기기`);
  return best && best.label ? best : null;
}
function openNote(i) {
  const n = FLOOR.notes[i]; if (!n) return;
  $('noteT').textContent = n.t; $('noteB').textContent = n.b; $('noteView').classList.remove('hidden'); me.reading = true; S.creak(me.x, me.z);
}
function closeNote() { $('noteView').classList.add('hidden'); me.reading = false; }
$('noteView').addEventListener('click', closeNote);
$('noteView').addEventListener('touchstart', e => { e.preventDefault(); closeNote(); }, { passive: false });
function interact() {
  if (me.reading) { closeNote(); return; }
  if (!me.alive) { placeHand(); return; }
  const it = nearestInteract(); if (!it) return;
  if (it.kind === 'unhide') { send({ t: 'unhide' }); S.creak(me.x, me.z); return; }
  if (it.kind === 'hide') { if (world.beds.includes(it.o) && !(me.crouch || keys.ControlLeft)) { me.crouch = true; send({ t: 'p', x: me.x, z: me.z, ry: 0, cr: 1, fl: me.flash ? 1 : 0, n: 0, cm: 0 }); } send({ t: 'hide', x: it.o.x, y: it.o.y }); return; }
  if (it.kind === 'note') { openNote(it.o.i); return; }
  if (it.kind === 'fuse') { send({ t: 'pick', i: it.o.i }); return; }
  if (it.kind === 'kit') { send({ t: 'heal', i: it.o.i }); return; }
  if (it.kind === 'key') { send({ t: 'key', i: it.o.i }); return; }
  if (it.kind === 'panel') { send({ t: 'panel' }); return; }
  if (it.kind.startsWith('valve:')) { startValve(+it.kind.slice(6)); return; }
  if (it.kind.startsWith('lever:')) send({ t: 'lever', which: it.kind.slice(6) });
}
const ray = new THREE.Raycaster();
function placeHand() {
  ray.setFromCamera(new THREE.Vector2(0, 0), camera); ray.far = 4;
  const hit = ray.intersectObject(world.walls)[0]; if (!hit) { toast('', '벽 가까이에서 E'); return; }
  const n = hit.face.normal; send({ t: 'hand', x: hit.point.x, y: hit.point.y, z: hit.point.z, nx: n.x, nz: n.z });
}
function setLockerView(on) {
  const l = on ? spotAt(me.hidden[0], me.hidden[1]) : null;
  me.hideBed = !!(l && world.beds.includes(l));
  $('locker').classList.toggle('on', on && !me.hideBed); $('lockerDark').classList.toggle('on', on && !me.hideBed); $('bedView').classList.toggle('on', on && me.hideBed);
  if (on && l) { me.lockerYaw = yawOf(l.f) + Math.PI; me.yaw = me.lockerYaw; me.pitch = 0; }
}

// ---------------- 밸브 · 증기 ----------------
const steamTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 2, 32, 32, 31); g.addColorStop(0, 'rgba(235,240,245,.9)'); g.addColorStop(1, 'rgba(235,240,245,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
function valveModel() {
  const g = new THREE.Group(), iron = Mat({ color: 0x4a4440, m: .8, r: .45, env: .4 }), red = Mat({ color: 0x9a1810, m: .5, r: .4, env: .4 });
  const body = prop('valve', n => ({ iron, gauge: Mat({ color: 0xd8d4c8, r: .3 }) })[n]);
  const wheel = new THREE.Group(); wheel.position.set(0, 1.25, .02); g.add(wheel);
  if (body) { g.add(body); wheel.add(prop('valve_wheel', () => red)); }
  else {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(.09, .09, WALL_H, 16), iron); pipe.position.set(0, WALL_H / 2, -.42); g.add(pipe);
    const stub = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .42, 12), iron); stub.rotation.x = Math.PI / 2; stub.position.set(0, 1.25, -.21); g.add(stub);
    wheel.add(new THREE.Mesh(new THREE.TorusGeometry(.3, .035, 10, 32), red));
    for (const a of [0, Math.PI / 2]) { const sp = new THREE.Mesh(new THREE.BoxGeometry(.6, .04, .04), red); sp.rotation.z = a; wheel.add(sp); }
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(.11, .11, .05, 20), Mat({ color: 0xd8d4c8, r: .3 })); gauge.rotation.x = Math.PI / 2; gauge.position.set(.32, 1.75, -.3); g.add(gauge);
  }
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(.05, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff3020 })); lamp.position.set(-.3, 1.75, -.32); g.add(lamp);
  const glow = new THREE.PointLight(0xff4020, 1.4, 4, 2); glow.position.set(-.3, 1.75, 0); g.add(glow);
  g.userData = { wheel, lamp, glow };
  return g;
}
function setValveVisual(v, on) { v.on = on; v.g.userData.lamp.material.color.set(on ? 0x30ff60 : 0xff3020); v.g.userData.glow.color.set(on ? 0x30ff60 : 0xff4020); if (on) v.g.userData.wheel.rotation.z = 2.4; }
function startValve(i) {
  if (me.turning || !me.alive) return;
  me.turning = { i, t0: performance.now(), x: me.x, z: me.z };
  send({ t: 'valve', i, start: 1 });
}
function cancelValve(msg) {
  if (!me.turning) return;
  send({ t: 'valve', i: me.turning.i, cancel: 1 }); me.turning = null; $('actBox').classList.add('hidden');
  if (msg) toast('', msg);
}

// ---------------- 달리기 모드 ----------------
function toggleRun() {
  if (game.phase !== 'run') return;
  me.runMode = !me.runMode;
  toast('', me.runMode ? '달리기 모드 ON — 한 번 더 누르면 걷기' : '달리기 모드 OFF — 걷기');
}

// ---------------- 유리병 ----------------
const flying = [];
const bottleMat = new THREE.MeshStandardMaterial({ color: 0x3a8a50, roughness: .15, metalness: .1, transparent: true, opacity: .8, emissive: 0x0a2010 });
function throwBottle() {
  if (!me.alive || me.escaped || game.phase !== 'run') return;
  if (me.hidden) { toast('', '숨어 있을 때는 던질 수 없다'); return; }
  if ((me.bottles ?? 0) <= 0) { toast('', '던질 병이 없다 (루프마다 2개)'); return; }
  const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
  const maxD = 4 + 7.5 * Math.max(0, Math.min(1, (me.pitch + .55) / .85));
  let x = me.x, z = me.z, d = 0;
  while (d < maxD) { const nx = x + fx * .25, nz = z + fz * .25; if (solid(cellOf(nx), cellOf(nz), game.st)) break; x = nx; z = nz; d += .25; }
  if (d < 1.5) { toast('', '벽이 너무 가깝다 — 트인 쪽으로 던져라'); return; }
  x -= fx * .3; z -= fz * .3;
  send({ t: 'throw', x: +x.toFixed(2), z: +z.toFixed(2) });
}
function onBottle(m) {
  const b = new THREE.Mesh(new THREE.CylinderGeometry(.04, .05, .24, 10), bottleMat); scene.add(b);
  const d = Math.hypot(m.x - m.fx, m.z - m.fz);
  flying.push({ b, fx: m.fx, fz: m.fz, x: m.x, z: m.z, t0: performance.now(), dur: 350 + d * 45, h: 1 + d * .12 });
  if (m.by === me.id) { me.bottles = m.left; toast('병을 던졌다', `괴물은 깨진 소리를 확인하러 간다 · 남은 병 ${m.left}`); }
}
function updateFlying(now, dt) {
  for (let i = flying.length - 1; i >= 0; i--) {
    const f = flying[i], k = (now - f.t0) / f.dur;
    if (k >= 1) {
      scene.remove(f.b); flying.splice(i, 1); S.glass(f.x, f.z);
      const pl = new THREE.PointLight(0xc0ffd0, 3, 4); pl.position.set(f.x, .3, f.z); scene.add(pl); setTimeout(() => scene.remove(pl), 90);
      if (me.alive && Math.hypot(f.x - me.x, f.z - me.z) < 30) showSub('[쨍그랑—]', 1.5);
      continue;
    }
    f.b.position.set(f.fx + (f.x - f.fx) * k, 1.4 + f.h * 4 * k * (1 - k) - 1.3 * k, f.fz + (f.z - f.fz) * k);
    f.b.rotation.x += dt * 14; f.b.rotation.z += dt * 9;
  }
}

// ---------------- 공포 연출 ----------------
const scare = { t: 30 };
const shadowMat = new THREE.MeshStandardMaterial({ color: 0x3a3530, roughness: 1, metalness: 0 });
const shadowFig = human('#000', { mat: shadowMat });
shadowFig.traverse(o => { o.castShadow = false; if (o.isMesh && o.material !== shadowMat) o.visible = false; });
{ const eyeM = new THREE.MeshBasicMaterial({ color: 0xffe8c0, fog: false }); for (const sx of [-.045, .045]) { const e = new THREE.Mesh(new THREE.SphereGeometry(.03, 8, 6), eyeM); e.position.set(sx, 1.66, .13); shadowFig.add(e); } }
shadowFig.visible = false; scene.add(shadowFig);
let shadowT = 0, shadowV = [0, 0];
const pickOne = a => a[Math.floor(Math.random() * a.length)];
function runScare(kind) {
  if (!me.alive || me.escaped) return;
  const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw), rx = Math.cos(me.yaw), rz = -Math.sin(me.yaw);
  kind ??= pickOne(['knock', 'steps', 'whisper', 'shadow', 'shadow', 'lights', 'scream', 'breath']);
  switch (kind) {
    case 'knock': { const sd = Math.random() < .5 ? 1 : -1; S.knock(me.x + rx * sd * 2.6, me.z + rz * sd * 2.6); break; }
    case 'steps': {
      for (let i = 0; i < 4; i++) setTimeout(() => S.monsterStep(me.x - fx * (7 - i * 1.4), me.z - fz * (7 - i * 1.4), .9), i * 520);
      setTimeout(() => S.breath(me.x - fx * 1.3, me.z - fz * 1.3), 2200); break;
    }
    case 'whisper': S.whisper(); showSub(pickOne([`…${nameOf(me.id)}…`, '…일곱 번째야…', '…거기 있는 거 알아…', '…왜 또 돌아왔어…', '…뒤에…', '…같이 있자…']), 2.6); break;
    case 'shadow': {
      for (let d = 9; d >= 5; d--) {
        const x = me.x + fx * d, z = me.z + fz * d;
        if (solid(cellOf(x), cellOf(z), game.st) || !lineOfSight(me.x, me.z, x, z, game.st)) continue;
        const sd = Math.random() < .5 ? 1 : -1;
        shadowFig.position.set(x, 0, z); shadowFig.rotation.y = Math.atan2(rx * sd, rz * sd);
        shadowV = [rx * sd * 5, rz * sd * 5]; shadowFig.visible = true; shadowT = performance.now() + 700; S.whoosh();
        return;
      }
      return runScare('knock');
    }
    case 'lights': {
      const until = performance.now() + 4500;
      for (const f of world.fixtures) if (Math.hypot(f.x - me.x, f.z - me.z) < 10) f.outUntil = until;
      S.slam(me.x + fx * 4, me.z + fz * 4); setTimeout(() => S.whisper(), 900); break;
    }
    case 'scream': { const a = Math.random() * 6.28; S.farScream(me.x + Math.cos(a) * 22, me.z + Math.sin(a) * 22); break; }
    case 'breath': S.breath(me.x - fx * 1.1 + rx * .5, me.z - fz * 1.1 + rz * .5); break;
  }
}

// ---------------- 이동 ----------------
function movePlayer(dt) {
  if (eat) return;
  if (me.hidden) {
    const l = spotAt(me.hidden[0], me.hidden[1]); if (!l) return;
    me.yaw = Math.max(me.lockerYaw - .6, Math.min(me.lockerYaw + .6, me.yaw)); me.pitch = Math.max(-.3, Math.min(me.hideBed ? .1 : .3, me.pitch));
    if (me.hideBed) camera.position.set(l.wx + l.f[0] * .55, .3, l.wz + l.f[1] * .55);
    else camera.position.set(l.wx + l.f[0] * .25, 1.62, l.wz + l.f[1] * .25);
    me.noise = 0; return;
  }
  const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw), rx = Math.cos(me.yaw), rz = -Math.sin(me.yaw);
  let ix = 0, iz = 0;
  if (keys.KeyW || keys.ArrowUp) { ix += fx; iz += fz; } if (keys.KeyS || keys.ArrowDown) { ix -= fx; iz -= fz; }
  if (keys.KeyD || keys.ArrowRight) { ix += rx; iz += rz; } if (keys.KeyA || keys.ArrowLeft) { ix -= rx; iz -= rz; }
  let analog = 1;
  if (me.stick && (me.stick.x || me.stick.y)) { ix += fx * me.stick.y + rx * me.stick.x; iz += fz * me.stick.y + rz * me.stick.x; analog = Math.min(1, Math.hypot(me.stick.x, me.stick.y)); }
  const il = Math.hypot(ix, iz); if (il > 0) { ix /= il; iz /= il; ix *= analog; iz *= analog; }
  if (!me.alive || me.escaped) { // 잔류자: 자유 비행
    const sp = keys.ShiftLeft || me.runMode ? 9 : 5; me.x += ix * sp * dt; me.z += iz * sp * dt;
    if (keys.Space) me.y += 3 * dt; if (keys.ControlLeft) me.y -= 3 * dt;
    me.y = Math.max(.4, Math.min(WALL_H - .2, me.y));
    me.x = Math.max(0, Math.min(W * CELL, me.x)); me.z = Math.max(0, Math.min(H * CELL, me.z));
    camera.position.set(me.x, me.y, me.z); return;
  }
  const crouch = me.crouch || keys.ControlLeft;
  const sprint = (keys.ShiftLeft || keys.ShiftRight || me.runMode) && il > 0 && !crouch && !me.tired && me.stamina > 0.02;
  const adren = performance.now() < (me.adren ?? 0);
  if (me.reading && il > 0) closeNote();
  const speed = (crouch ? 1.6 : sprint ? 5.1 : 3.0) * (adren && !crouch ? 1.25 : 1);
  if (sprint && !adren) { me.stamina -= dt / 10; me.tired = me.stamina <= .02; } else me.stamina = Math.min(1, me.stamina + dt * (il > 0 ? .16 : .3));
  if (me.tired && me.stamina > .35) me.tired = false;
  const [nx, nz] = slide(me.x, me.z, ix * speed * dt, iz * speed * dt, .32, game.st);
  const moved = Math.hypot(nx - me.x, nz - me.z); me.x = nx; me.z = nz;
  me.noise = moved < .001 ? 0 : crouch ? 0 : sprint ? 2 : 1;
  me.bob += moved * (sprint ? 2.6 : 3.2);
  me.stepD += moved; if (me.stepD > (sprint ? 2.2 : 1.7)) { me.stepD = 0; S.step(crouch ? .3 : sprint ? 1.5 : 1); }
  const eye = crouch ? 1.05 : 1.62; me.y += (eye - me.y) * Math.min(1, dt * 10);
  camera.position.set(me.x, me.y + Math.sin(me.bob) * .035 * Math.min(1, moved * 60), me.z);
}

// ---------------- 도면 ----------------
function drawMap() {
  const c = $('mapC'), x = c.getContext('2d'), s = 20;
  x.fillStyle = '#d9d2bd'; x.fillRect(0, 0, c.width, c.height);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const t = tile(i, j);
    if (t === '#' || t === 'E' || t === 'Q') { x.fillStyle = '#3a342a'; x.fillRect(i * s, j * s, s, s); }
    else if (t === 'L') { x.strokeStyle = '#3a342a'; x.strokeRect(i * s + 3, j * s + 3, s - 6, s - 6); }
    else if (t === 'b') { x.fillStyle = 'rgba(58,52,42,.25)'; x.fillRect(i * s + 2, j * s + 2, s - 4, s - 4); }
  }
  x.font = 'bold 12px sans-serif'; x.textAlign = 'center'; x.fillStyle = '#3a342a';
  for (const r of ROOMS) if (r.n !== '로비') x.fillText(r.n, (r.r[0] + r.r[2] + 1) / 2 * s, (r.r[1] + r.r[3] + 1) / 2 * s + 4);
  for (const [a, , n] of FLOOR.corr) x.fillText(n, 10 * s, (a + 1) * s + 4);
  if (FLOOR.lobbyLabel) x.fillText('로 비', 20 * s, 7.4 * s);
  x.fillStyle = '#b02020'; x.font = 'bold 14px sans-serif';
  for (const [k, l] of Object.entries(world.levers)) x.fillText(FLOOR.kind === 'shutter' ? (TX.mapLever ?? '⚡셔터') : '⚡' + k, center(l.x) / CELL * s, center(l.y) / CELL * s + 5);
  for (const v of world.valves) { x.fillStyle = game.st.valves?.[v.i] ? '#108040' : '#b02020'; x.fillText((game.st.valves?.[v.i] ? '✔' : '⚙') + (TX.valve ? TX.valve.split(' ').pop() : '밸브'), center(v.x) / CELL * s, center(v.y) / CELL * s + 5); }
  x.fillStyle = '#b02020';
  x.save(); x.fillStyle = '#b08010'; for (const k of world.keys) if (!k.used) x.fillText('🔑', k.wx / CELL * s, k.wz / CELL * s + 5); x.restore();
  x.save(); x.fillStyle = '#c01818'; for (const k of world.kits) if (!k.used) x.fillText('✚', k.wx / CELL * s, k.wz / CELL * s + 5); x.restore();
  if (world.panel) x.fillText('⚡제어반', center(world.panel.x) / CELL * s, center(world.panel.y) / CELL * s + 5);
  if (world.exit) { const e = world.exit; x.fillStyle = '#108040'; x.fillText(FLOOR.exitMap, center(e.x + e.f[0] * 2) / CELL * s, center(e.y + e.f[1] * 1.2) / CELL * s + 5); }
  if (FLOOR.elev) { x.fillStyle = '#7a6a50'; x.font = '11px sans-serif'; x.fillText('승강기', (FLOOR.elev[0] + .5) * s, (FLOOR.elev[1] - .5) * s + 4); }
  // 동작 감지기
  const blink = Math.floor(performance.now() / 250) % 2;
  for (const { d } of world.sensors.values()) {
    const sx = d.x / CELL * s, sz = d.z / CELL * s, rr = SENSOR_R / CELL * s;
    x.beginPath(); x.arc(sx, sz, rr, 0, Math.PI * 2);
    x.fillStyle = d.on ? (blink ? 'rgba(220,20,20,.45)' : 'rgba(220,20,20,.25)') : 'rgba(30,110,60,.1)'; x.fill();
    x.strokeStyle = d.on ? '#c01010' : 'rgba(30,110,60,.5)'; x.setLineDash(d.on ? [] : [4, 4]); x.lineWidth = d.on ? 2.5 : 1; x.stroke(); x.setLineDash([]); x.lineWidth = 1;
    x.beginPath(); x.arc(sx, sz, 5, 0, Math.PI * 2); x.fillStyle = d.on ? '#ff2020' : '#1e6e3c'; x.fill(); x.strokeStyle = '#000'; x.stroke();
    if (d.on) { x.fillStyle = '#c01010'; x.font = 'bold 13px sans-serif'; x.fillText('! 감지', sx, sz - rr - 4); }
  }
  // 내 위치
  const px = me.x / CELL * s, pz = me.z / CELL * s;
  x.save(); x.translate(px, pz); x.rotate(-me.yaw + Math.PI); x.fillStyle = me.color; x.strokeStyle = '#000'; x.beginPath(); x.moveTo(0, 8); x.lineTo(6, -6); x.lineTo(-6, -6); x.closePath(); x.fill(); x.stroke(); x.restore();
}

// ---------------- HUD ----------------
let toastT = 0, subT = 0, hurtT = 0;
function toast(a, b = '') { const t = $('toast'); t.innerHTML = `${a}${b ? `<small>${b}</small>` : ''}`; t.style.opacity = 1; toastT = performance.now() + 3200; }
function showSub(s, d = 4) { const e = $('sub'); e.textContent = s; e.style.opacity = 1; subT = performance.now() + d * 1000; }
function pulseHurt() { hurtT = performance.now() + 600; }
function flashScreen(color, o) { const f = $('flash'); f.style.transition = 'none'; f.style.background = color; f.style.opacity = o; requestAnimationFrame(() => { f.style.transition = 'opacity 1.4s'; f.style.opacity = 0; }); }

const tagPool = [];
function tags(list) {
  const root = $('tags');
  while (tagPool.length < list.length) { const d = document.createElement('div'); d.className = 'tag'; root.appendChild(d); tagPool.push(d); }
  const v = new THREE.Vector3();
  tagPool.forEach((d, i) => {
    const t = list[i]; if (!t) { d.style.display = 'none'; return; }
    v.set(t.x, t.y, t.z).project(camera);
    if (v.z > 1 || v.z < -1) { d.style.display = 'none'; return; }
    d.style.display = ''; d.style.left = ((v.x + 1) / 2 * innerWidth) + 'px'; d.style.top = ((1 - v.y) / 2 * innerHeight) + 'px';
    d.className = 'tag' + (t.cls ? ' ' + t.cls : ''); if (d._h !== t.html) { d.innerHTML = t.html; d._h = t.html; }
  });
}

function objective(c) {
  const base = objectiveBase(c), st = game.st, need = st.keyNeed ?? 0, got = st.keyGot ?? 0;
  if (!me.alive || me.escaped || !need || got >= need) return base;
  if (st.exitOpen) return `출구가 잠겨 있다 — 비상구 열쇠 조각을 모아라 (${got}/${need}, 지도의 🔑)`;
  return `${base} · 열쇠 조각 ${got}/${need}`;
}
function objectiveBase(c) {
  const T = Object.fromEntries(Object.entries(net.T).map(([k, v]) => [k, v / net.K]));
  if (!me.alive) return '잔류자 — 괴물은 안 보인다. 팀원을 보고, 손자국(E)으로 길을 알려라';
  if (me.escaped) return '탈출 — 팀원을 기다리는 중';
  const st = game.st, left = st.exitAt ? fmt((st.exitAt - (game.time + (performance.now() - game.recvAt) / 1000)) / net.K) : '';
  if (FLOOR.kind === 'fuses') {
    const nK = world.fuses.length, it = TX.item ?? '퓨즈';
    if (st.exitOpen) return TX.openObj ?? '승강기가 도착했다 — 서쪽 승강기 홀로';
    if (st.exitAt) return `${TX.waitObj ?? '승강기가 올라오는 중'} — ${left} 버텨라`;
    const got = st.fuses?.filter(Boolean).length ?? 0;
    return got > (st.fuseIn ?? 0) ? `${it} ${got}/${nK} 확보 — ${TX.panel ?? '서남쪽 승강기 제어반'}에 끼워라 (장착 ${st.fuseIn ?? 0}/${nK})` : `${TX.find ?? '수술동 어딘가의 퓨즈를 찾아라'} — 장착 ${st.fuseIn ?? 0}/${nK}`;
  }
  if (FLOOR.kind === 'valves') {
    const nV = world.valves.length;
    if (st.exitOpen) return TX.openObj ?? '방화문이 열렸다 — 동쪽 계단실로 올라가라';
    if (st.exitAt) return `${TX.waitObj ?? '증기가 빠지는 중'} — ${left} 버텨라`;
    const n = st.valves?.filter(Boolean).length ?? 0;
    return `${TX.valve ?? '증기 밸브'} ${nV}개를 ${TX.valveAct ?? '잠가'}라 (${n}/${nV}) — ${TX.rooms ?? '보일러실 · 기계실 · 냉동 창고'}`.replace('풀기라', '풀어라').replace('돌리기라', '돌려라');
  }
  if (FLOOR.kind === 'shutter') {
    if (st.exitOpen) return TX.openObj ?? '정문이 열렸다 — 남쪽 현관으로 나가라';
    if (st.exitAt) return `${TX.waitObj ?? '셔터가 올라가는 중'} — ${left} 버텨라`;
    return TX.obj ?? '북쪽 경비실의 정문 셔터 스위치를 올려라';
  }
  if (st.exitOpen) return TX.openObj ?? '비상구가 열렸다 — 동쪽 끝으로 탈출';
  if (game.synced) return `레버 성공 — ${fmt(T.exitOpen)}에 ${TX.exitWhere ?? '동쪽 비상구'}가 열린다. 살아남아라`;
  if (c < T.syncOpen) return `${fmt(T.syncOpen)}–${fmt(T.syncClose)} 사이, ${TX.levers ?? '발전실(A)과 배전실(B)'} 레버를 함께 당겨라`;
  if (c <= T.syncClose) return '지금! 두 레버를 당겨라';
  return '이번 루프는 놓쳤다 — 끝나기 전에 최대한 알아내라';
}

// ---------------- 노이즈 화면 ----------------
const grain = $('grain').getContext('2d'), stat = $('static').getContext('2d'), resetC = $('resetC').getContext('2d');
function noiseCanvas(ctx2, w, h, a = 255) { const d = ctx2.createImageData(w, h); for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = a; } ctx2.putImageData(d, 0, 0); }

// ---------------- 메인 루프 ----------------
let last = performance.now(), sendT = 0, lightT = 0, frame = 0;
const v3 = new THREE.Vector3();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(.05, (now - last) / 1000); last = now; frame++;
  $('hud').style.display = game.phase === 'run' ? '' : 'none';
  $('topBtns').style.display = game.phase === 'run' && $('pause').classList.contains('hidden') ? 'none' : '';
  if (game.phase !== 'run') { draw(); return; }
  const t = game.time + Math.min(.25, (now - game.recvAt) / 1000);
  const clock = t / net.K;

  movePlayer(dt);
  if (!me.hidden) { camera.rotation.set(0, 0, 0); camera.rotation.order = 'YXZ'; camera.rotation.y = me.yaw; camera.rotation.x = me.pitch; }
  else { camera.rotation.order = 'YXZ'; camera.rotation.set(me.pitch, me.yaw, 0); }
  if (game.shake > 0) { game.shake -= dt; const s = game.shake * .06; camera.position.x += (Math.random() - .5) * s; camera.position.y += (Math.random() - .5) * s; camera.rotation.z = (Math.random() - .5) * s * .5; }
  if (eat) updateEat(now);

  // 손전등 / 캠코더
  const camOn = me.cam && me.batt > 0 && (me.alive || me.escaped);
  if (camOn) me.batt = Math.max(0, me.batt - dt / 60);
  const md0 = Math.hypot(mon.x - me.x, mon.z - me.z), monNear = me.alive && mon.s && mon.s !== 'sleep' && md0 < 14 ? 1 - md0 / 14 : 0;
  flash.intensity = eat ? 12 * (Math.random() < .08 ? .2 : 1) : (me.alive && me.flash && !me.hidden && !me.escaped) ? 34 * (Math.random() < .004 + monNear * monNear * .35 ? .12 + Math.random() * .3 : 1) : 0;
  nvLight.intensity = camOn ? 3 : (!me.alive && !eat ? 1.2 : 0);
  hemi.intensity = camOn ? 1.6 : !me.alive && !eat ? .8 : FLOOR.dark ? .28 : .45;
  $('cam').classList.toggle('on', camOn);
  renderer.domElement.style.filter = camOn ? 'grayscale(1) sepia(1) hue-rotate(55deg) saturate(2.2) brightness(1.25) contrast(1.15)' : (!me.alive && me.deadView ? 'grayscale(.7) contrast(1.1)' : '');
  if (camOn) { $('camBatt').textContent = `▮▮▮▮`.slice(0, Math.ceil(me.batt * 4)).padEnd(4, '▯') + ` ${Math.round(me.batt * 100)}%`; $('camStamp').textContent = `LOOP ${game.loop} · ${fmt(clock)}`; }

  // 형광등: 가까운 조명에 포인트 라이트 배정
  lightT -= dt;
  const fire = game.st.fire;
  for (const f of world.fixtures) {
    if (f.dead) continue;
    f.ph += dt;
    let lvl = 1;
    if (f.broken) lvl = (Math.sin(f.ph * 23) > .6 || Math.random() < .06) ? .05 : 1;
    if (fire) lvl *= .45 + Math.sin(f.ph * 2.2) * .25;
    if (game.st.blackout) lvl = Math.random() < .01 ? .3 : 0;
    if (game.st.rage) lvl *= .5 + Math.sin(f.ph * 6) * .3;
    if (f.outUntil > now) lvl = Math.random() < .02 ? .4 : 0;
    if (monNear && Math.hypot(f.x - mon.x, f.z - mon.z) < 8 && Math.random() < .3) lvl *= .08;
    f.lvl = lvl; f.mesh.material.emissiveIntensity = lvl * 1.2; f.mesh.material.emissive.set(fire ? 0xff2a10 : 0xe8f4ff);
  }
  if (lightT <= 0) {
    lightT = .3;
    const sorted = world.fixtures.filter(f => !f.dead).sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z));
    world.lightPool.forEach((l, i) => { l.userData.f = sorted[i]; if (sorted[i]) l.position.set(sorted[i].x, WALL_H - .35, sorted[i].z); });
  }
  for (const l of world.lightPool) { const f = l.userData.f; l.intensity = f ? f.lvl * (fire ? 7 : 6) : 0; l.color.set(fire || game.st.rage ? 0xff3a1a : 0xdfeaff); }
  for (const k of world.keys) if (!k.used) { const sp = k.g.userData.spin; sp.rotation.y += dt * 1.8; sp.position.y = .6 + Math.sin(now / 450 + k.i) * .06; }
  for (const f of world.fuses) if (f.g.visible) { f.g.rotation.y += dt * 1.5; f.g.position.y = .55 + Math.sin(now / 400 + f.i) * .06; }
  if (fire && !game.st.sprinkled) { world.fireLight.intensity = 26 + Math.random() * 14; for (const f of world.fires) if (f.ft) f.ft.userData.draw(now / 1000); }
  const fireD = world.fireAt ? Math.hypot(me.x - world.fireAt[0], me.z - world.fireAt[1]) : 99; S.setLevel('fire', fire && !game.st.sprinkled ? Math.max(0, .35 - fireD / 40) : 0);

  // 괴물
  const seeMon = (me.alive || me.escaped) && mon.s !== undefined;
  const k = Math.min(1, dt * 12);
  const prevX = mon.x, prevZ = mon.z;
  mon.x += (mon.tx - mon.x) * k; mon.z += (mon.tz - mon.z) * k;
  let dr = mon.try - mon.ry; while (dr > Math.PI) dr -= 2 * Math.PI; while (dr < -Math.PI) dr += 2 * Math.PI; mon.ry += dr * k;
  monMesh.position.set(mon.x, 0, mon.z); monMesh.rotation.y = mon.ry; monMesh.visible = seeMon;
  const mSpeed = Math.hypot(mon.x - prevX, mon.z - prevZ) / dt;
  animateWalk(monMesh, mon.mv ? mSpeed : 0, dt, true);
  if (mon.s === 'sleep') { monMesh.userData.neck.rotation.x = .3; }
  if (now < (mon.eatUntil ?? 0)) { const et = 3.8 - (mon.eatUntil - now) / 1000; eatPose(monMesh, et, ease(et / .5), Math.max(0, Math.sin(et * 7)) ** 3); if (me.alive && frame % 25 === 0 && md0 < 18) S.bite(Math.max(.15, 1 - md0 / 18), mon.x, mon.z); }
  const md = Math.hypot(mon.x - me.x, mon.z - me.z);
  if (me.alive && mon.mv) { mon.stepD += mSpeed * dt; if (mon.stepD > 1.25) { mon.stepD = 0; S.monsterStep(mon.x, mon.z, mon.s === 'chase' ? 1.4 : 1); } }
  if (me.alive && mon.s !== 'sleep' && md < 15) { mon.hb -= dt; if (mon.hb <= 0) { const v = 1 - md / 15; S.heartbeat(.4 + v); mon.hb = 1.1 - v * .7; } }
  if (me.alive && mon.s && mon.s !== 'sleep' && md < 6) { mon.br = (mon.br ?? 0) - dt; if (mon.br <= 0) { S.breath(mon.x, mon.z); mon.br = 2.4; } }
  if (frame % 6 === 0) S.setLevel('tension', me.alive && mon.s && mon.s !== 'sleep' ? Math.max(0, (18 - md) / 18) ** 1.5 * .4 + (mon.s === 'chase' ? .08 : 0) : 0);
  if (me.alive && !me.escaped && !me.reading && clock > 12) { scare.t -= dt; if (scare.t <= 0) { scare.t = 24 + Math.random() * 22 - Math.min(10, game.loop * 2); runScare(); } }
  if (shadowFig.visible) { shadowFig.position.x += shadowV[0] * dt; shadowFig.position.z += shadowV[1] * dt; animateWalk(shadowFig, 7, dt); if (now > shadowT) shadowFig.visible = false; }
  if (me.turning) {
    const tr = me.turning;
    if (!me.alive || me.hidden || Math.hypot(me.x - tr.x, me.z - tr.z) > .6) cancelValve('밸브에서 손을 뗐다 — 처음부터 다시');
    else {
      const k2 = (now - tr.t0) / (FLOOR.valveHold * 1000), v = world.valves[tr.i];
      $('actBox').classList.remove('hidden'); $('actBar').style.width = Math.min(100, k2 * 100) + '%'; $('actT').textContent = TX.turning ?? '밸브 잠그는 중… 움직이지 마라';
      if (v) v.g.userData.wheel.rotation.z += dt * 2.5;
      if (k2 >= 1) { send({ t: 'valve', i: tr.i, done: 1 }); me.turning = null; $('actBox').classList.add('hidden'); }
    }
  }
  for (const st of world.steam) if (st.sp.visible) { st.ph += dt; st.sp.position.set(st.bx + Math.sin(st.ph * .7) * .3, .6 + (st.ph * .45) % 2.2, st.bz + Math.cos(st.ph * .5) * .3); st.sp.material.opacity = .3 + .15 * Math.sin(st.ph * 1.3); }
  if (world.steam[0]?.sp.visible && me.alive && world.exit && Math.hypot(world.exit.base[0] - me.x, world.exit.base[1] - me.z) < 12) { game.hissT = (game.hissT ?? 0) - dt; if (game.hissT <= 0) { S.steamHiss(world.exit.base[0], world.exit.base[1], 3); game.hissT = 3; } }
  updateFlying(now, dt);
  $('hurt').style.opacity = String(Math.max(now < hurtT ? .8 : 0, me.alive && me.hp === 1 ? .3 + Math.sin(now / 300) * .1 : 0, me.alive && mon.s !== 'sleep' && md < 7 ? Math.min(.7, (7 - md) / 9) : 0));

  // 복제체
  let staticLvl = 0;
  if (mimMesh && game.mim) {
    mimState.x += (game.mim.x - mimState.x) * k; mimState.z += (game.mim.z - mimState.z) * k;
    mimMesh.position.set(mimState.x, 0, mimState.z); mimMesh.rotation.y = game.mim.ry; mimMesh.visible = me.alive;
    animateWalk(mimMesh, game.mim.mv ? (game.mim.mode === 'hunt' ? 4 : 2.6) : 0, dt);
    const noisy = camOn; for (const [o, mat] of mimMesh.userData.realMats) o.material = noisy ? noiseMat : mat;
    if (noisy && frame % 3 === 0) noiseTex.userData.draw();
    const d = Math.hypot(mimState.x - me.x, mimState.z - me.z);
    if (game.mim.pid === me.id && me.alive && d < 16) staticLvl = .26 * (1 - d / 16) + .04;
    if (game.mim.mode === 'hunt' && me.alive && d < 10) staticLvl = Math.max(staticLvl, .18);
  }
  $('static').style.opacity = staticLvl; S.setLevel('static', staticLvl * .25);
  if (staticLvl > 0 && frame % 2 === 0) noiseCanvas(stat, 160, 90);

  // 다른 플레이어
  const tagList = [];
  for (const [id, a] of avatars) {
    const p = a.t; if (!p) continue;
    const px = a.x, pz = a.z;
    a.x += (p.x - a.x) * k; a.z += (p.z - a.z) * k; let d = p.ry - a.ry; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; a.ry += d * k;
    const sp = Math.hypot(a.x - px, a.z - pz) / dt;
    const visible = p.al ? (!p.hd && !p.es) : (!me.alive);
    a.g.visible = visible; a.g.position.set(a.x, 0, a.z); a.g.rotation.y = a.ry;
    a.g.userData.crouch += ((p.cr ? 1 : 0) - a.g.userData.crouch) * k; a.g.userData.flashOn = !!p.fl;
    animateWalk(a.g, sp, dt);
    a.sl.intensity = visible && p.al && p.fl ? 18 : 0;
    if (a.dead !== !p.al) { a.dead = !p.al; a.g.traverse(o => { if (o.isMesh && o.material) { o.material.transparent = a.dead; o.material.opacity = a.dead ? .3 : 1; o.material.needsUpdate = true; } }); }
    if (visible && p.al && !p.cr) { a.stepD += sp * dt; if (a.stepD > 1.8) { a.stepD = 0; S.otherStep(a.x, a.z, sp > 4 ? 1.6 : 1); } }
    const dd = Math.hypot(a.x - me.x, a.z - me.z);
    if (visible && dd < 26 && (lineOfSight(me.x, me.z, a.x, a.z, game.st) || !me.alive)) tagList.push({ x: a.x, y: 2.05 - a.g.userData.crouch * .45, z: a.z, html: `<span style="color:${colorOf(id)}">● ${nameOf(id)}</span>${p.al ? '' : ' <span class="dim">(잔류자)</span>'}` });
    else if (!me.alive && p.hd) { const l = spotAt(p.hd[0], p.hd[1]); if (l) tagList.push({ x: l.wx, y: 2.4, z: l.wz, html: `<span style="color:${colorOf(id)}">● ${nameOf(id)} (숨음)</span>` }); }
  }
  if (mimMesh && game.mim && mimMesh.visible) {
    const dd = Math.hypot(mimState.x - me.x, mimState.z - me.z);
    if (dd < 26 && lineOfSight(me.x, me.z, mimState.x, mimState.z, game.st)) tagList.push({ x: mimState.x, y: 2.05, z: mimState.z, html: `<span style="color:${game.mim.color}">● ${esc(game.mim.name)}</span>`, cls: camOn ? 'glitch' : '' });
  }
  // 잔상
  for (const gh of game.ghosts) {
    const p = trackAt(gh.pts, t);
    gh.mesh.visible = !!p && !p[4];
    if (!p) continue;
    const ox = gh.mesh.position.x, oz = gh.mesh.position.z;
    gh.mesh.position.set(p[0], 0, p[1]); gh.mesh.rotation.y = p[2]; gh.mesh.userData.crouch = p[3];
    animateWalk(gh.mesh, Math.hypot(p[0] - ox, p[1] - oz) / dt, dt);
    if (gh.mesh.visible && Math.hypot(p[0] - me.x, p[1] - me.z) < 12) tagList.push({ x: p[0], y: 2.0, z: p[1], html: `잔상 · ${esc(gh.name)}`, cls: 'ghost' });
  }
  tags(tagList);

  // 오디오 리스너
  S.listener(camera.position.x, camera.position.y, camera.position.z, -Math.sin(me.yaw), -Math.cos(me.yaw));

  // 네트워크 전송
  sendT -= dt;
  if (sendT <= 0) { sendT = .05; const ry = Math.atan2(-Math.sin(me.yaw), -Math.cos(me.yaw)); send({ t: 'p', x: +me.x.toFixed(2), z: +me.z.toFixed(2), ry: +ry.toFixed(2), cr: me.crouch || keys.ControlLeft ? 1 : 0, fl: me.flash ? 1 : 0, n: me.alive ? me.noise : 0, cm: camOn ? 1 : 0 }); }

  // HUD
  const T = Object.fromEntries(Object.entries(net.T).map(([k2, v]) => [k2, v / net.K]));
  $('loopNo').textContent = `LOOP ${game.loop}`;
  $('clockT').textContent = fmt(clock); $('clockT').classList.toggle('warn', clock > 390);
  $('clockSub').textContent = `/ 07:00`;
  $('objT').textContent = objective(clock);
  $('stam').style.width = (me.stamina * 100) + '%'; $('stam').style.background = me.tired ? '#ff3b3b' : me.stamina < .35 ? '#ffb020' : '#3ee07a';
  { const hb = $('hideBox'); if (me.hidden && me.hideLim) { const left = Math.max(0, 1 - (performance.now() - me.hideStart) / me.hideLim); hb.classList.remove('hidden'); $('hideBar').style.width = left * 100 + '%'; $('hideBar').style.background = left < .3 ? '#ff3b3b' : '#7fc8ff'; $('hideN').textContent = Math.ceil(left * me.hideLim / 1000) + '초'; hb.classList.toggle('warn', left < .3); } else hb.classList.add('hidden'); }
  $('batt').style.width = (me.batt * 100) + '%';
  { const mx = me.maxHp ?? 3, hp = me.hp ?? mx; $('hp').innerHTML = '<b>♥</b>'.repeat(Math.max(0, hp)) + '<i>♥</i>'.repeat(Math.max(0, mx - hp)); }
  $('hp').classList.toggle('low', me.alive && me.hp === 1);
  $('floorNo').textContent = FLOOR.name;
  $('runTag').classList.toggle('hidden', !me.runMode || !me.alive);
  { const n = me.bottles ?? 0; $('btl').textContent = '●'.repeat(n) + '○'.repeat(Math.max(0, 2 - n)); }
  const inWin = clock >= T.syncOpen && clock <= T.syncClose && !game.synced;
  $('sync').classList.toggle('hidden', !inWin);
  if (inWin) { $('syncN').textContent = fmt(T.syncClose - clock); $('syncL').textContent = `A ${game.levers.A != null ? '●' : '○'} · B ${game.levers.B != null ? '●' : '○'}`; }
  const it = nearestInteract();
  $('prompt').innerHTML = !me.alive ? '' : it ? `<span class="key">E</span>${it.label}` : '';
  $('cross').style.display = me.hidden ? 'none' : '';
  if (frame % 10 === 0) {
    $('teamRows').innerHTML = [...game.players.values()].map(p => {
      const s = p.es ? '탈출' : !p.al ? '잔류자' : p.hd ? '숨음' : p.hp < (me.maxHp ?? 3) ? `부상 ${p.hp}♥` : '생존';
      return `<div class="row ${p.al || p.es ? '' : 'dead'}"><span style="color:${colorOf(p.id)}">● ${nameOf(p.id)}${p.id === me.id ? ' (나)' : ''}</span><span class="s">${s}</span></div>`;
    }).join('');
  }
  if (now > toastT) $('toast').style.opacity = 0;
  if (now > subT) $('sub').style.opacity = 0;
  if (frame % 2 === 0) noiseCanvas(grain, 320, 180);
  if ($('reset').classList.contains('on')) noiseCanvas(resetC, 160, 90);
  if (!$('map').classList.contains('hidden')) drawMap();
  for (const { g, d } of world.sensors.values()) {
    const b = d.on ? Math.floor(now / 160) % 2 : (now % 2000) < 120;
    g.userData.led.material.color.set(d.on ? (b ? 0xff2020 : 0x300000) : (b ? 0x30ff60 : 0x082010));
    g.userData.glow.intensity = d.on && b ? 1.5 : 0;
  }

  draw();
}
requestAnimationFrame(loop);

function showWon(m) {
  game.phase = 'won';
  if (document.pointerLockElement) document.exitPointerLock();
  const names = m.escaped.map(nameOf).join(', ');
  $('wonT').innerHTML = `<div class="ending">${ENDING.map((l, i) => `<p style="animation-delay:${i * 1.6}s">${esc(l)}</p>`).join('')}</div><div class="dim" style="margin-top:18px">끝까지 나간 사람: ${names}</div>`;
  $('chapter').classList.remove('on');
  $('won').classList.remove('hidden');
}

// 테스트 훅
window.__g = { eatFreeze: v => { if (eat) eat.freeze = v; }, interact, placeSensor, toggleRun, throwBottle, scareNow: k => runScare(k), shadowFig, shadowHold: ms => { shadowT = performance.now() + ms; shadowV = [0, 0]; }, drawMap, MOBILE, jump, me, game, send, keys, camera, mon, world, toast, onMsg, get locked() { return locked; } };

if (MOBILE) import('./touch.js');
