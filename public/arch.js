// 건축 디테일: 걸레받이, 복도 손잡이, 문틀/상인방, 천장 배관, 형광등 갓, 실명판.
import * as THREE from '/lib/three.module.js';
import { RoundedBoxGeometry } from '/jsm/geometries/RoundedBoxGeometry.js';
import { W, H, CELL, WALL_H, ROOMS, FLOOR, tile, center } from '/shared/map.js';
import { Mat, prop } from './chars.js';
import { PBR } from './pbr.js';

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const open = (x, y) => x >= 0 && y >= 0 && x < W && y < H && tile(x, y) !== '#';

// ---------------- 벽: 튀어나온 모서리를 둥글게 ----------------
export const CORNER_R = .2;
const isWall = (x, y) => tile(x, y) === '#';
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
// 이 벽 칸의 세로 모서리 중 둥글게 깎을 것 (양옆과 대각선이 모두 트인 볼록 모서리)
export function roundedCorners(x, y) {
  let m = 0;
  CORNERS.forEach(([sx, sz], i) => { if (!isWall(x + sx, y) && !isWall(x, y + sz) && !isWall(x + sx, y + sz)) m |= 1 << i; });
  return m;
}
// 벽 블록 한 칸: 트인 면만, 둥근 모서리는 부드러운 법선. UV 는 상자와 같은 비율 (세로 0..1).
const blockCache = new Map();
function wallBlock(cm, sm) {
  const key = cm + ':' + sm; if (blockCache.has(key)) return blockCache.get(key);
  const h = CELL / 2, r = CORNER_R, pos = [], nor = [], uv = [], idx = [];
  const NRM = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // 면 i: 모서리 i → i+1
  const strip = (pts) => {   // pts: [x, z, nx, nz, u]
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1], base = pos.length / 3;
      for (const p of [a, b]) for (const y of [0, WALL_H]) { pos.push(p[0], y, p[1]); nor.push(p[2], 0, p[3]); uv.push(p[4], y / WALL_H); }
      // a0 a1 b0 b1
      const dx = b[0] - a[0], dz = b[1] - a[1], out = (-dz) * (a[2] + b[2]) + dx * (a[3] + b[3]);
      if (out > 0) idx.push(base, base + 2, base + 3, base, base + 3, base + 1); else idx.push(base, base + 3, base + 2, base, base + 1, base + 3);
    }
  };
  for (let i = 0; i < 4; i++) {
    if (!(sm & (1 << i))) continue;
    const c0 = CORNERS[i], c1 = CORNERS[(i + 1) % 4], [nx, nz] = NRM[i];
    const r0 = cm & (1 << i) ? r : 0, r1 = cm & (1 << ((i + 1) % 4)) ? r : 0;
    const ax = c0[0] * h, az = c0[1] * h, bx = c1[0] * h, bz = c1[1] * h, L = CELL;
    const dx = (bx - ax) / L, dz = (bz - az) / L;
    strip([[ax + dx * r0, az + dz * r0, nx, nz, r0 / CELL], [bx - dx * r1, bz - dz * r1, nx, nz, 1 - r1 / CELL]]);
    // 끝 모서리가 둥글면 다음 면까지 호
    if (r1) {
      const [mx, mz] = NRM[(i + 1) % 4], cx = c1[0] * (h - r), cz = c1[1] * (h - r);
      const a0 = Math.atan2(nz, nx); let a1 = Math.atan2(mz, mx); let d = a1 - a0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      const pts = []; const N = 7;
      for (let k = 0; k <= N; k++) { const t = a0 + d * k / N, ex = Math.cos(t), ez = Math.sin(t); pts.push([cx + ex * r, cz + ez * r, ex, ez, 1 - r / CELL + (k / N) * r * 1.57 / CELL]); }
      strip(pts);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeBoundingSphere(); blockCache.set(key, g); return g;
}
// 벽 전체: 모양이 같은 칸끼리 인스턴스로
export function buildWalls(cells, mat) {
  const group = new THREE.Group(), byKey = new Map();
  for (const [x, y] of cells) {
    let sm = 0; [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(([dx, dy], i) => { if (!isWall(x + dx, y + dy)) sm |= 1 << i; });
    if (!sm) continue;
    const cm = roundedCorners(x, y), k = cm + ':' + sm;
    if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push([x, y]);
  }
  const m4 = new THREE.Matrix4();
  for (const [k, list] of byKey) {
    const [cm, sm] = k.split(':').map(Number), im = new THREE.InstancedMesh(wallBlock(cm, sm), mat, list.length);
    list.forEach(([x, y], i) => im.setMatrixAt(i, m4.makeTranslation(center(x), 0, center(y))));
    im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); group.add(im);
  }
  return group;
}

function instanced(geo, mat, list, shadow = false) {
  const m = new THREE.InstancedMesh(geo, mat, list.length), o = new THREE.Object3D();
  list.forEach(([x, y, z, ry = 0, sx = 1, sy = 1, sz = 1], i) => { o.position.set(x, y, z); o.rotation.set(0, ry, 0); o.scale.set(sx, sy, sz); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
  m.castShadow = shadow; m.receiveShadow = true; return m;
}

export function buildArch(scene, signTex) {
  const CORR = FLOOR.corr.flatMap(([a, b]) => [a, b]);
  const DOOR_ROWS = FLOOR.doorRows ?? FLOOR.corr.flatMap(([a, b]) => [a - 1, b + 1]);
  const skirt = [], rails = [], brackets = [], lintels = [], skirtArc = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (tile(x, y) !== '#') continue;
    for (const [dx, dy] of DIRS) {
      if (!open(x + dx, y + dy)) continue;
      let fx = center(x) + dx * CELL / 2, fz = center(y) + dy * CELL / 2; const ry = dx ? Math.PI / 2 : 0;
      // 이 면 양 끝 모서리가 둥글면 그만큼 짧게
      const cm = roundedCorners(x, y), ends = CORNERS.map(([sx, sz], i) => ({ sx, sz, on: !!(cm & (1 << i)) })).filter(c => dx ? c.sx === dx : c.sz === dy);
      let len = CELL; for (const c of ends) if (c.on) { len -= CORNER_R; if (dx) fz -= c.sz * CORNER_R / 2; else fx -= c.sx * CORNER_R / 2; }
      const sc = len / CELL;
      skirt.push([fx + dx * .015, .07, fz + dy * .015, ry, sc]);
      if (dy && CORR.includes(y + dy)) {             // 복도 쪽 벽: 손잡이 레일
        rails.push([fx, .92, fz + dy * .07, ry, sc]);
        brackets.push([fx - .6, .92, fz + dy * .04, ry], [fx + .6, .92, fz + dy * .04, ry]);
      }
    }
  }
  // 문 위 상인방 (가로 줄 단위로 이어진 개구부)
  for (const y of DOOR_ROWS) for (let x = 0; x < W; x++) {
    if (!open(x, y) || open(x - 1, y)) continue;
    let e = x; while (open(e + 1, y)) e++;
    const w = (e - x + 1) * CELL, cx = x * CELL + w / 2;
    lintels.push([cx, 2.4 + (WALL_H - 2.4) / 2, center(y), 0, w, 1, 1]);
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (tile(x, y) === '#') {
    const cm = roundedCorners(x, y);
    CORNERS.forEach(([sx, sz], i) => { if (cm & (1 << i)) skirtArc.push([center(x) + sx * (CELL / 2 - CORNER_R), .07, center(y) + sz * (CELL / 2 - CORNER_R), [0, Math.PI / 2, Math.PI, Math.PI * 1.5][[[1, 1], [1, -1], [-1, -1], [-1, 1]].findIndex(([a, b]) => a === sx && b === sz)]]); });
  }
  const trim = Mat({ color: 0x2c332e, r: .45, env: .25 });
  scene.add(instanced(new RoundedBoxGeometry(CELL, .14, .03, 2, .01), trim, skirt));
  if (skirtArc.length) scene.add(instanced(new THREE.CylinderGeometry(CORNER_R + .03, CORNER_R + .03, .14, 10, 1, true, 0, Math.PI / 2), trim, skirtArc));
  const steel = Mat({ color: 0xb8bcbc, m: .85, r: .28, env: .6 });
  const rg = new THREE.CylinderGeometry(.025, .025, CELL, 14); rg.rotateZ(Math.PI / 2);
  scene.add(instanced(rg, steel, rails, true));
  const bg = new THREE.CylinderGeometry(.012, .012, .07, 8); bg.rotateX(Math.PI / 2);
  scene.add(instanced(bg, steel, brackets));
  // 상인방: 벽 재질 그대로, 위쪽을 막아 문처럼 보이게
  const wallTex = PBR.wall();
  const lint = Mat({ tex: wallTex, r: .8, bump: 1.2 });
  scene.add(instanced(new THREE.BoxGeometry(1, WALL_H - 2.4, CELL * .98), lint, lintels.map(l => [l[0], l[1], l[2], 0, l[4], 1, 1]), true));
  // 문틀 (상인방 아래 테두리)
  const casing = Mat({ color: 0x3a4038, r: .5, env: .2 });
  const ct = lintels.map(l => [l[0], 2.4 - .04, l[2], 0, l[4] + .1, 1, 1]);
  scene.add(instanced(new RoundedBoxGeometry(1, .08, CELL + .06, 2, .015), casing, ct));
  const cp = [];
  for (const l of lintels) for (const s of [-1, 1]) cp.push([l[0] + s * (l[4] / 2 - .04), 1.2, l[2], 0]);
  scene.add(instanced(new RoundedBoxGeometry(.08, 2.4, CELL + .06, 2, .015), casing, cp));

  // 천장 배관: 복도 따라 두 줄 + 클램프
  const pipeM = Mat({ tex: PBR.metal([110, 108, 100]), m: .6, r: .45, env: .3, bump: .6 });
  const clamps = [];
  for (const [ra] of FLOOR.corr) {
    const z = ra * CELL + .35;
    for (const [r, dz, y] of [[.07, 0, WALL_H - .18], [.045, .22, WALL_H - .14]]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r, (W - 2) * CELL, 20, 1), pipeM); p.rotation.z = Math.PI / 2; p.position.set(W * CELL / 2, y, z + dz); p.castShadow = true; scene.add(p);
    }
    for (let x = 2; x < W - 1; x += 2) clamps.push([x * CELL, WALL_H - .18, z]);
  }
  const cg = new THREE.TorusGeometry(.078, .012, 8, 20); cg.rotateY(Math.PI / 2);
  if (clamps.length) scene.add(instanced(cg, steel, clamps));
  // 실명판
  for (const r of ROOMS) {
    for (const [row, side] of [[r.r[1] - 1, -1], [r.r[3] + 1, 1]]) {
      if (!CORR.includes(row + side)) continue;
      let dx = -1; for (let x = r.r[0]; x <= r.r[2]; x++) if (open(x, row)) { dx = x; break; }
      if (dx < 0) continue;
      const z = side < 0 ? row * CELL - .02 : (row + 1) * CELL + .02;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(.9, .24), new THREE.MeshStandardMaterial({ map: signTex(r.n), roughness: .5, envMapIntensity: .2 }));
      const off = open(dx + 1, row) ? -1.6 : 1.6;
      m.position.set(center(dx) + off, 1.75, z); if (side < 0) m.rotation.y = Math.PI; scene.add(m);
      break;
    }
  }
}

// 형광등: 금속 갓 + 확산판(발광은 기존 mesh가 담당)
const fixMats = {};
export function fixtureHousing(scene, x, z) {
  const g = new THREE.Group();
  fixMats.housing ??= Mat({ color: 0xc8c8c0, m: .5, r: .4, env: .3 }); fixMats.lip ??= Mat({ color: 0x9a9a94, m: .6, r: .35 });
  const p = prop('fixture', n => fixMats[n]);
  if (p) { g.add(p); g.position.set(x, WALL_H - .05, z); scene.add(g); return g; }
  const h = new THREE.Mesh(new RoundedBoxGeometry(1.4, .09, .34, 2, .02), Mat({ color: 0xc8c8c0, m: .5, r: .4, env: .3 })); h.position.y = .03; g.add(h);
  for (const s of [-1, 1]) { const lip = new THREE.Mesh(new THREE.BoxGeometry(1.36, .04, .02), Mat({ color: 0x9a9a94, m: .6, r: .35 })); lip.position.set(0, -.03, s * .16); g.add(lip); }
  g.position.set(x, WALL_H - .05, z); scene.add(g);
  return g;
}
