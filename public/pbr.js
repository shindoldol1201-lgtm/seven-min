// 절차적 PBR 텍스처: 색(map) + 요철(bumpMap) + 거칠기(roughnessMap)를 같은 무늬에서 함께 만든다.
import * as THREE from '/lib/three.module.js';
import { PIXEL } from './style.js';

// ---- 값 노이즈 / fBm (반복되는 타일용, period 로 감싼다) ----
function hash(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function vnoise(x, y, p, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (a, b) => hash(((a % p) + p) % p, ((b % p) + p) % p, s);
  return (w(xi, yi) * (1 - u) + w(xi + 1, yi) * u) * (1 - v) + (w(xi, yi + 1) * (1 - u) + w(xi + 1, yi + 1) * u) * v;
}
export function fbm(x, y, oct = 5, p = 8, s = 1) { let a = 0, amp = .5, f = 1; for (let i = 0; i < oct; i++) { a += amp * vnoise(x * f, y * f, p * f, s + i * 17); amp *= .5; f *= 2; } return a; }

// 픽셀 단위로 세 장을 동시에 채운다. fn(u, v) → [r, g, b, height(0-1), rough(0-1)]
function bake(size, fn, rep = [1, 1], o = {}) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const cc = mk(), hc = mk(), rc = mk();
  const cd = cc.getContext('2d').createImageData(size, size), hd = hc.getContext('2d').createImageData(size, size), rd = rc.getContext('2d').createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, g, b, h, ro] = fn(x / size, y / size, x, y), i = (y * size + x) * 4;
    cd.data[i] = r; cd.data[i + 1] = g; cd.data[i + 2] = b; cd.data[i + 3] = 255;
    hd.data[i] = hd.data[i + 1] = hd.data[i + 2] = Math.max(0, Math.min(255, h * 255)); hd.data[i + 3] = 255;
    rd.data[i] = rd.data[i + 1] = rd.data[i + 2] = Math.max(0, Math.min(255, ro * 255)); rd.data[i + 3] = 255;
  }
  cc.getContext('2d').putImageData(cd, 0, 0); hc.getContext('2d').putImageData(hd, 0, 0); rc.getContext('2d').putImageData(rd, 0, 0);
  if (o.post) o.post(cc.getContext('2d'), size);
  const tex = (c, srgb) => {
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = PIXEL ? 1 : 8;
    if (PIXEL) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestMipmapNearestFilter; }
    return t;
  };
  return { map: tex(cc, true), bumpMap: tex(hc), roughnessMap: tex(rc) };
}
const mix = (a, b, t) => a + (b - a) * t;
const sm = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

const cache = {};
const once = (k, f) => cache[k] ??= f();

export const PBR = {
  // 벽: 위는 연녹색 페인트, 아래 판넬은 진한 녹색. 벗겨진 페인트, 얼룩, 흘러내린 자국.
  wall: () => once('wall', () => bake(512, (u, v, x, y) => {
    const n = fbm(u * 8, v * 8, 5, 8, 3), fine = fbm(u * 64, v * 64, 2, 64, 5);
    const peel = sm(.62, .66, fbm(u * 5 + 3, v * 5, 4, 5, 9));          // 벗겨진 곳
    const drip = Math.pow(fbm(u * 40, v * 2.2, 3, 40, 11), 3) * sm(.0, .7, v) * 1.6;
    const low = v > .64, band = Math.abs(v - .64) < .012;
    let c = low ? [52, 66, 55] : [100, 114, 98];
    if (band) c = [44, 52, 46];
    const dirt = .78 + n * .35 - drip * .35 - (low ? sm(.85, 1, v) * .25 : 0);
    if (peel) c = c.map((k, i) => mix(k, [150, 138, 118][i], peel * .85));
    const g = dirt + (fine - .5) * .08;
    return [c[0] * g, c[1] * g, c[2] * g * .97, .5 + (fine - .5) * .3 - peel * .25 + (band ? .15 : 0), low ? .55 + n * .2 : .72 + n * .15 - drip * .2];
  }, [1, 1])),
  // 리놀륨 바닥: 체크 타일, 줄눈, 얼룩, 물기(반들반들)
  floor: rep => bake(512, (u, v) => {
    const n = 4, tu = u * n, tv = v * n, fx = tu % 1, fy = tv % 1;
    const seam = Math.min(fx, 1 - fx, fy, 1 - fy) < .012;
    const chk = (Math.floor(tu) + Math.floor(tv)) % 2;
    const grime = fbm(u * 6, v * 6, 5, 6, 21), fine = fbm(u * 90, v * 90, 2, 90, 4);
    const wet = sm(.58, .7, fbm(u * 3 + 7, v * 3, 4, 3, 31));
    let c = chk ? [112, 108, 98] : [128, 124, 112];
    const g = (.72 + grime * .45) * (1 - wet * .25) + (fine - .5) * .06;
    if (seam) c = [60, 58, 52];
    return [c[0] * g, c[1] * g, c[2] * g, seam ? .1 : .55 + (fine - .5) * .15, seam ? .9 : mix(.55 + grime * .25, .12, wet)];
  }, rep),
  // 천장 텍스 타일: 구멍 뚫린 흡음 타일 + 금속 그리드 + 누수 얼룩
  ceil: rep => bake(256, (u, v, x, y) => {
    const fx = u, fy = v, edge = Math.min(fx, 1 - fx, fy, 1 - fy) < .02;
    const hole = hash(x >> 2, y >> 2, 7) > .86 && !edge;
    const stain = sm(.6, .75, fbm(u * 2, v * 2, 4, 2, 41));
    const n = fbm(u * 10, v * 10, 3, 10, 5);
    let c = edge ? [70, 70, 66] : [138, 136, 128];
    c = c.map((k, i) => mix(k, [120, 96, 60][i], stain * .6) * (.85 + n * .25));
    if (hole) c = c.map(k => k * .8);
    return [...c, edge ? .3 : hole ? .2 : .6, edge ? .35 : .9];
  }, rep),
  // 칠한 금속 (사물함): 긁힘, 녹
  metal: (base = [86, 100, 94]) => once('metal' + base, () => bake(256, (u, v) => {
    const n = fbm(u * 6, v * 6, 4, 6, 51), scratch = Math.pow(fbm(u * 2, v * 80, 3, 2, 53), 6) * 4;
    const rust = sm(.66, .78, fbm(u * 4, v * 4 + 2, 5, 4, 57)) * (.4 + v * .8);
    let c = base.map((k, i) => mix(k * (.85 + n * .3), [110, 62, 34][i], rust));
    c = c.map(k => k + scratch * 40);
    return [...c, .5 + scratch * .3 - rust * .3 + n * .1, mix(.42 + n * .2 - scratch * .2, .95, rust)];
  })),
  // 매트리스/시트 천
  cloth: (base = [200, 198, 188], seed = 1) => once('cloth' + base + seed, () => bake(256, (u, v, x, y) => {
    const weave = ((x + y) % 4 < 2 ? 1 : .94) * ((x - y + 256) % 4 < 2 ? 1 : .96);
    const n = fbm(u * 5, v * 5, 4, 5, 61 + seed), stain = sm(.68, .76, fbm(u * 3, v * 3, 4, 3, 67 + seed));
    const c = base.map((k, i) => mix(k * weave * (.86 + n * .2), [110, 70, 40][i], stain * .5));
    return [...c, .5 + (weave - .97) * 3, .92];
  })),
  // 피부 (사람): 미세한 모공
  skin: (base = [196, 154, 124]) => once('skin' + base, () => bake(256, (u, v) => {
    const n = fbm(u * 20, v * 20, 3, 20, 71), f = fbm(u * 80, v * 80, 2, 80, 73);
    return [...base.map(k => k * (.92 + n * .12)), .5 + (f - .5) * .3, .62 + n * .15];
  })),
  // 괴물 피부: 창백한 잿빛, 핏줄, 반점
  flesh: () => once('flesh', () => bake(512, (u, v) => {
    const n = fbm(u * 6, v * 6, 5, 6, 81), vein = Math.pow(1 - Math.abs(fbm(u * 10, v * 10, 4, 10, 83) * 2 - 1), 14);
    const spot = sm(.64, .72, fbm(u * 12, v * 12, 3, 12, 87));
    let c = [116, 114, 102].map((k, i) => k * (.75 + n * .35));
    c = c.map((k, i) => mix(k, [90, 60, 80][i], vein * .7));
    c = c.map((k, i) => mix(k, [96, 84, 70][i], spot * .6));
    return [...c, .5 + (n - .5) * .5 + vein * .2 - spot * .1, .48 + n * .2 - vein * .1];
  })),
  // 옷감 (재킷/바지): 색만 바꿔 쓴다
  fabric: (hex, seed = 0) => once('fab' + hex + seed, () => {
    const c0 = new THREE.Color(hex), base = [c0.r * 255, c0.g * 255, c0.b * 255];
    return bake(256, (u, v, x, y) => {
      const tw = ((x + (y >> 1)) % 6 < 3 ? 1 : .9), n = fbm(u * 8, v * 8, 4, 8, 91 + seed);
      return [...base.map(k => k * tw * (.8 + n * .35)), .5 + (tw - .95) * 2 + (n - .5) * .2, .85];
    });
  }),
  // 콘크리트 (잔해)
  concrete: () => once('concrete', () => bake(256, (u, v, x, y) => {
    const n = fbm(u * 6, v * 6, 5, 6, 111), pit = hash(x, y, 113) > .97;
    const c = [118, 112, 104].map(k => k * (.7 + n * .45) * (pit ? .6 : 1));
    return [...c, pit ? .2 : .4 + n * .4, .92];
  })),
  // 나무 (책상)
  wood: () => once('wood', () => bake(256, (u, v) => {
    const ring = Math.sin((v * 30 + fbm(u * 3, v * 3, 4, 3, 101) * 8) * Math.PI) * .5 + .5;
    const c = [96, 76, 56].map(k => k * (.82 + ring * .12));
    return [...c, .5 + ring * .2, .6 + ring * .15];
  })),
};
