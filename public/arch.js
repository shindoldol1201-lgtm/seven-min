// 건축 디테일: 걸레받이, 복도 손잡이, 문틀/상인방, 천장 배관, 형광등 갓, 실명판.
import * as THREE from '/lib/three.module.js';
import { RoundedBoxGeometry } from '/jsm/geometries/RoundedBoxGeometry.js';
import { W, H, CELL, WALL_H, ROOMS, tile, center } from '/shared/map.js';
import { Mat } from './chars.js';
import { PBR } from './pbr.js';

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const open = (x, y) => x >= 0 && y >= 0 && x < W && y < H && tile(x, y) !== '#';
const DOOR_ROWS = [4, 7, 13, 16];
const CORR = [5, 6, 14, 15];

function instanced(geo, mat, list, shadow = false) {
  const m = new THREE.InstancedMesh(geo, mat, list.length), o = new THREE.Object3D();
  list.forEach(([x, y, z, ry = 0, sx = 1, sy = 1, sz = 1], i) => { o.position.set(x, y, z); o.rotation.set(0, ry, 0); o.scale.set(sx, sy, sz); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
  m.castShadow = shadow; m.receiveShadow = true; return m;
}

export function buildArch(scene, signTex) {
  const skirt = [], rails = [], brackets = [], lintels = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (tile(x, y) !== '#') continue;
    for (const [dx, dy] of DIRS) {
      if (!open(x + dx, y + dy)) continue;
      const fx = center(x) + dx * CELL / 2, fz = center(y) + dy * CELL / 2, ry = dx ? Math.PI / 2 : 0;
      skirt.push([fx + dx * .015, .07, fz + dy * .015, ry]);
      if (dy && CORR.includes(y + dy)) {             // 복도 쪽 벽: 손잡이 레일
        rails.push([fx, .92, fz + dy * .07, ry]);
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
  const trim = Mat({ color: 0x2c332e, r: .45, env: .25 });
  scene.add(instanced(new RoundedBoxGeometry(CELL, .14, .03, 2, .01), trim, skirt));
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
  for (const z of [5 * CELL + .35, 15 * CELL + CELL * 1 - .35]) for (const [r, dz, y] of [[.07, 0, WALL_H - .18], [.045, .22, WALL_H - .14]]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r, (W - 2) * CELL, 20, 1), pipeM); p.rotation.z = Math.PI / 2; p.position.set(W * CELL / 2, y, z + dz); p.castShadow = true; scene.add(p);
  }
  const clamps = [];
  for (let x = 2; x < W - 1; x += 2) for (const z of [5 * CELL + .35, 15 * CELL + CELL - .35]) clamps.push([x * CELL, WALL_H - .18, z]);
  const cg = new THREE.TorusGeometry(.078, .012, 8, 20); cg.rotateY(Math.PI / 2);
  scene.add(instanced(cg, steel, clamps));
  // 실명판
  for (const r of ROOMS) {
    const top = r.r[1] < 5, bot = r.r[1] > 13; if (!top && !bot) continue;
    const row = top ? 4 : 16; let dx = -1;
    for (let x = r.r[0]; x <= r.r[2]; x++) if (open(x, row)) { dx = x; break; }
    if (dx < 0) continue;
    const z = top ? 5 * CELL + .02 : 16 * CELL - .02;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(.9, .24), new THREE.MeshStandardMaterial({ map: signTex(r.n), roughness: .5, envMapIntensity: .2 }));
    m.position.set(center(dx) + 1.55, 1.75, z); if (!top) { m.rotation.y = Math.PI; m.position.x = center(dx) - 1.55; } scene.add(m);
  }
}

// 형광등: 금속 갓 + 확산판(발광은 기존 mesh가 담당)
export function fixtureHousing(scene, x, z) {
  const g = new THREE.Group();
  const h = new THREE.Mesh(new RoundedBoxGeometry(1.4, .09, .34, 2, .02), Mat({ color: 0xc8c8c0, m: .5, r: .4, env: .3 })); h.position.y = .03; g.add(h);
  for (const s of [-1, 1]) { const lip = new THREE.Mesh(new THREE.BoxGeometry(1.36, .04, .02), Mat({ color: 0x9a9a94, m: .6, r: .35 })); lip.position.set(0, -.03, s * .16); g.add(lip); }
  g.position.set(x, WALL_H - .05, z); scene.add(g);
  return g;
}
