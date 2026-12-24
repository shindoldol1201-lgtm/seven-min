// 〈7분〉 멀티플레이 프로토타입 서버 — 정적 파일 + WebSocket, 20Hz 서버 틱
// 실행: npm start            (루프 7분)
//       LOOP=120 npm start   (루프 2분, 이벤트 시각도 비례 축소 — 테스트용)
//       DEV=1 npm start      (클라이언트 디버그 키 허용: ] 키로 30초 건너뛰기)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { spawn } from 'node:child_process';
import { W, H, CELL, BASE_LOOP, FLOORS, setFloor, tile, cellOf, center, find, solid, burning, slide, lineOfSight, isHideSpot, COLORS } from './shared/map.js';
import * as MAPMOD from './shared/map.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 3000;
const LOOP = +process.env.LOOP || BASE_LOOP;
const DEV = !!process.env.DEV;
const K = LOOP / BASE_LOOP;
let T = {};
const TICK = 1 / 20;
const HIDE_MAX = +process.env.HIDE_MAX || 15;   // 사물함에 연속으로 숨을 수 있는 시간(초)
const HIDE_CD = 6;
const SENSOR_MAX = 2;      // 한 사람이 루프마다 설치할 수 있는 동작 감지기 수
const BOTTLE_MAX = 2;      // 한 사람이 루프마다 던질 수 있는 유리병 수
const BOTTLE_RANGE = 13;
const SENSOR_R = 7;        // 감지 반경(m)
let nextSensor = 1;                              // 나온 뒤 다시 숨을 수 있을 때까지(초)

// ---------------- 정적 파일 ----------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg' };
const ROUTES = [
  ['/shared/', path.join(ROOT, 'shared')],
  ['/lib/', path.join(ROOT, 'node_modules/three/build')],
  ['/jsm/', path.join(ROOT, 'node_modules/three/examples/jsm')],
  ['/fonts/', path.join(ROOT, 'node_modules/galmuri/dist')],
  ['/', path.join(ROOT, 'public')],
];
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  for (const [prefix, dir] of ROUTES) {
    if (!url.startsWith(prefix)) continue;
    const file = path.normalize(path.join(dir, url.slice(prefix.length)));
    if (!file.startsWith(dir)) break;
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  res.writeHead(404); res.end('not found');
});

// ---------------- 상태 ----------------
const players = new Map(); // id → player
let nextId = 1;
const learn = { heat: new Float32Array(W * H), lockerUse: new Map(), tracks: [] }; // tracks[loop] = { pid: {name,color,pts} }
const G = {
  phase: 'lobby', loop: 1, t: 0, st: {}, levers: {}, synced: false, fired: new Set(),
  hands: [], resetAt: 0, curTracks: {}, curHeat: new Float32Array(W * H), curLockers: new Map(), recT: 0, msg: null,
};
let mon, mim;

let KIT_SPOTS = [], SPAWNS, MSPAWN, LEVERS, PANEL, FUSES, VALVES, ROOM_SPOTS, FL;
// 층 불러오기: 맵, 이벤트 시각, 주요 위치
function loadFloor(i) {
  setFloor(i); FL = MAPMOD.FLOOR; G.floor = MAPMOD.FLOOR_I;
  T = Object.fromEntries(Object.entries(FL.events).map(([k, v]) => [k, v * K]));
  SPAWNS = find('S').map(([x, y]) => [center(x), center(y)]);
  MSPAWN = find('M')[0];
  LEVERS = { A: find('A')[0], B: find('B')[0] };
  PANEL = find('V')[0]; FUSES = find('K'); VALVES = find('Q');
  const walk = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!solid(x, y, {}) && !'CFE'.includes(tile(x, y))) walk.push([x, y]);
  ROOM_SPOTS = walk.filter(([x, y]) => (x + y * 3) % 7 === 0);
  // 구급상자 자리: 벽에 붙은 바닥칸, 시작 지점·특수 칸에서 떨어진 곳
  const wallish = (x, y) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => tile(x + dx, y + dy) === '#');
  KIT_SPOTS = walk.filter(([x, y]) => tile(x, y) === '.' && wallish(x, y) && SPAWNS.every(([sx, sz]) => Math.hypot(center(x) - sx, center(y) - sz) > 6 * CELL));
  learn.heat.fill(0); learn.lockerUse.clear(); learn.tracks = [];
  G.keptFuses = [];   // 제어반에 이미 끼운 퓨즈는 루프가 바뀌어도 남는다
  G.keptValves = [];  // 잠근 밸브도 남는다
  G.keptKeys = 0;     // 주운 열쇠 조각도 남는다
}
// 탈출구가 열리는 시각: 루프가 끝나기 전에는 반드시 열리게
const openAt = wait => Math.max(G.t + 5, Math.min(G.t + wait, LOOP - 12));
const START_FLOOR = +process.env.FLOOR || 0;
const MAX_HP = 3;
const KITS = 3;      // 루프마다 맵에 놓이는 구급상자 수 (생명 1칸 회복)
// 층마다 늘어나는 할 일: 출구를 열려면 맵에 흩어진 '비상구 열쇠 조각'을 모아야 한다 (모은 조각은 루프가 바뀌어도 남는다)
const KEYS_NEED = [0, 1, 1, 2, 2, 3, 3, 4, 4, 5];
// 인원수별 난이도 (루프 시작 때 접속 인원으로 정한다)
//  spd: 추격 속도 가산(m/s) · see/hear: 시야·청각 거리 배율 · hunt: 냄새 사냥 간격 배율 · keys: 열쇠 조각 가감 · kits: 구급상자 수
const DIFF = n => n <= 1 ? { n, spd: -0.35, see: 0.85, hear: 0.85, hunt: 1.3, keys: -1, kits: 4, mim: 0, label: '혼자 — 괴물이 조금 느리고 둔하다' }
  : n === 2 ? { n, spd: 0, see: 1, hear: 1, hunt: 1, keys: 0, kits: 3, mim: 0, label: '2명 — 기본 난이도' }
  : n === 3 ? { n, spd: 0.15, see: 1.08, hear: 1.1, hunt: 0.9, keys: 1, kits: 3, mim: 0, label: '3명 — 괴물이 더 빠르고 예민하다 · 열쇠 조각 +1' }
  : { n, spd: 0.3, see: 1.15, hear: 1.2, hunt: 0.8, keys: n >= 5 ? 2 : 1, kits: 3, mim: 1, label: `${n}명 — 괴물이 훨씬 빠르고 예민하다 · 열쇠 조각 +${n >= 5 ? 2 : 1} · 복제체가 한 루프 일찍` };
const D = () => G.diff ?? DIFF(2);
const keysNeed = () => { const b = KEYS_NEED[G.floor] ?? 5; return b ? Math.max(0, b + D().keys) : 0; };
loadFloor(START_FLOOR);

const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };

function send(p, m) { if (p.ws.readyState === 1) p.ws.send(JSON.stringify(m)); }
function broadcast(m) { const s = JSON.stringify(m); for (const p of players.values()) if (p.ws.readyState === 1) p.ws.send(s); }
const inside = p => p.alive && !p.escaped;

// ---------------- 길찾기 ----------------
function walkable(x, y) { return !solid(x, y, G.st) && !burning(x, y, G.st) && tile(x, y) !== 'E'; }
function bfs(sx, sy, tx, ty) {
  if (sx === tx && sy === ty) return [[tx, ty]];
  const prev = new Int32Array(W * H).fill(-1), q = [sy * W + sx]; prev[q[0]] = q[0];
  while (q.length) {
    const c = q.shift(), x = c % W, y = (c / W) | 0;
    if (x === tx && y === ty) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, n = ny * W + nx;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || prev[n] !== -1 || !walkable(nx, ny)) continue;
      prev[n] = c; q.push(n);
    }
  }
  const end = ty * W + tx; if (prev[end] === -1) return null;
  const out = []; for (let c = end; c !== sy * W + sx; c = prev[c]) out.push([c % W, (c / W) | 0]);
  return out.reverse();
}
// 막힌 칸이면 가장 가까운 걸을 수 있는 칸
function nearestWalkable(x, y) {
  if (walkable(x, y)) return [x, y];
  for (let r = 1; r < 4; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (walkable(x + dx, y + dy)) return [x + dx, y + dy];
  return [x, y];
}

// ---------------- 괴물 ----------------
function newMonster() {
  return { x: center(MSPAWN[0]), z: center(MSPAWN[1]), ry: Math.PI, state: 'sleep', goal: null, path: null, repath: 0,
    moving: false, wait: 0, target: null, lastKnown: null, searchT: 0, ambushUntil: 0, checkLocker: null, roar: 0 };
}
const monSpeed = s => (1 + (s === 'patrol' || s === 'search' ? 0.025 * G.floor : 0) + (s === 'chase' ? 0 : D().spd * 0.1)) * (({ patrol: 2.2, investigate: FL.blind ? 3.9 : 3.4, search: 2.7, hunt: 2.4, lure: 3.6, chase: Math.min(5.7, 4.6 + 0.1 * (G.loop - 1) + 0.08 * G.floor + D().spd + (G.st.rage ? 0.3 : 0)), locker: 3.4 })[s] ?? 0) * (FL.statue ? 1.45 : 1);

function setGoal(m, x, y) {
  const [gx, gy] = nearestWalkable(x, y);
  if (!m.goal || m.goal[0] !== gx || m.goal[1] !== gy) { m.goal = [gx, gy]; m.path = null; }
}

function choosePatrol(m) {
  // 루프 3+: 사물함 검사 / 매복
  if (G.loop >= 3) {
    const lockers = [...learn.lockerUse.keys()];
    if (lockers.length && Math.random() < 0.4) {
      const [lx, ly] = pick(lockers).split(',').map(Number);
      m.checkLocker = [lx, ly];
      const adj = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [lx + dx, ly + dy]).find(([x, y]) => walkable(x, y));
      if (adj) { setGoal(m, adj[0], adj[1]); m.state = 'locker'; return; }
    }
    const prev = learn.tracks[G.loop - 1];
    if (prev && Math.random() < 0.5) {
      const cnt = new Map();
      for (const tr of Object.values(prev)) for (const [t, x, z] of tr.pts) if (t > G.t + 8 * K && t < G.t + 28 * K) {
        const k = cellOf(x) + ',' + cellOf(z); cnt.set(k, (cnt.get(k) ?? 0) + 1);
      }
      if (cnt.size) {
        const best = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
        setGoal(m, best[0], best[1]); m.state = 'ambush'; m.ambushUntil = G.t + 30 * K; return;
      }
    }
  }
  // 루프 2+: 지난 루프들에서 사람들이 오래 머문 곳으로
  if (G.loop >= 2 && Math.random() < 0.7) {
    let sum = 0; for (const v of learn.heat) sum += v;
    if (sum > 0) {
      let r = Math.random() * sum;
      for (let i = 0; i < learn.heat.length; i++) { r -= learn.heat[i]; if (r <= 0) { setGoal(m, i % W, (i / W) | 0); m.state = 'patrol'; return; } }
    }
  }
  const [x, y] = pick(ROOM_SPOTS); setGoal(m, x, y); m.state = 'patrol';
}

function moveAlong(m, speed, dt, direct) {
  m.moving = false;
  if (speed <= 0) return true;
  let tx, tz;
  if (direct) { tx = direct.x; tz = direct.z; }
  else {
    if (!m.goal) return true;
    m.repath -= dt;
    if (!m.path || m.repath <= 0) { m.path = bfs(cellOf(m.x), cellOf(m.z), m.goal[0], m.goal[1]); m.repath = 0.5; }
    if (!m.path) { m.goal = null; return true; }
    while (m.path.length && Math.hypot(center(m.path[0][0]) - m.x, center(m.path[0][1]) - m.z) < 0.25) m.path.shift();
    if (!m.path.length) return true;
    // 다음 칸 너머까지 보이면 지름길
    let i = Math.min(2, m.path.length - 1);
    while (i > 0 && !lineOfSight(m.x, m.z, center(m.path[i][0]), center(m.path[i][1]), G.st)) i--;
    tx = center(m.path[i][0]); tz = center(m.path[i][1]);
  }
  const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz);
  if (d < 0.05) return true;
  const step = Math.min(d, speed * dt);
  const [nx, nz] = slide(m.x, m.z, dx / d * step, dz / d * step, 0.3, G.st);
  m.moving = Math.hypot(nx - m.x, nz - m.z) > 0.001;
  m.x = nx; m.z = nz;
  const want = Math.atan2(dx, dz); let dr = want - m.ry; while (dr > Math.PI) dr -= 2 * Math.PI; while (dr < -Math.PI) dr += 2 * Math.PI;
  m.ry += dr * Math.min(1, dt * 8);
  return false;
}

function perceive(m) {
  let seen = null, sd = 1e9, heard = null, hd = 1e9;
  for (const p of players.values()) {
    if (!inside(p)) continue;
    const d = dist(m, p);
    if (p.hidden) continue;
    const range = D().see * (FL.blind ? 2.2 : (p.flash ? 20 : 12)) * (p.crouch ? 0.65 : 1) * (FL.dark && !p.flash ? 0.8 : 1) * (FL.fog ? 0.6 : 1);
    const ang = angDiff(Math.atan2(p.x - m.x, p.z - m.z), m.ry);
    // 쫓는 중에도 등 뒤까지 보이진 않는다 (시야 약 200도)
    if (d < range && (ang < 1.1 || d < 3 || (m.state === 'chase' && ang < 1.75)) && lineOfSight(m.x, m.z, p.x, p.z, G.st)) { if (d < sd) { sd = d; seen = p; } }
    const nr = [0, 8, 18][p.noise ?? 0] * (FL.blind ? 1.7 : 1) * D().hear;
    if (d < nr && d < hd) { hd = d; heard = { x: p.x, z: p.z }; }
  }
  return { seen, heard };
}

// 괴물에게 잡힘: 첫 번째는 부상(밀려나고 괴물이 잠깐 멈춤), 두 번째는 사망
function hurtPlayer(p, by, from) {
  if (!p.alive || G.t < (p.invuln ?? 0)) return false;
  p.hp = (p.hp ?? MAX_HP) - 1;
  if (p.hp <= 0) {
    // 괴물에게 죽으면 '먹는 연출' 정보를 사망 메시지에 같이 실어 보낸다 (따로 보내면 늦게 도착할 수 있다)
    const eat = by === 'mimic' ? null : (from.ry = Math.atan2(p.x - from.x, p.z - from.z), { mx: from.x, mz: from.z, ry: from.ry });
    if (eat) from.wait = Math.max(from.wait ?? 0, 4);
    killPlayer(p, by, eat); return true;
  }
  p.invuln = G.t + 2.5;
  const dx = p.x - from.x, dz = p.z - from.z, d = Math.hypot(dx, dz) || 1;
  const [nx, nz] = slide(p.x, p.z, dx / d * 1.6, dz / d * 1.6, 0.32, G.st);
  p.x = nx; p.z = nz;
  send(p, { t: 'hurt', hp: p.hp, by, x: nx, z: nz });
  broadcast({ t: 'hurtFx', id: p.id, x: nx, z: nz });
  return true;
}
function killPlayer(p, by, eat = null) {
  if (!p.alive) return;
  p.alive = false; p.hidden = null; p.deathT = G.t;
  broadcast({ t: 'kill', id: p.id, by, x: p.x, z: p.z, ...(eat ? { eat } : {}) });
}

function updateMonster(dt) {
  const m = mon;
  if (G.t < T.monsterWake) { m.state = 'sleep'; m.moving = false; return; }
  if (m.state === 'sleep') { m.state = 'wake'; m.wait = 1.6; broadcast({ t: 'event', e: 'wake' }); }
  if (m.wait > 0) { m.wait -= dt; m.moving = false; return; }
  // 인형 층: 누군가 정면으로 보고 있으면 얼어붙는다
  if (FL.statue) {
    m.frozen = [...players.values()].some(p => inside(p) && !p.hidden && dist(m, p) < (p.flash ? 22 : 9) &&
      angDiff(Math.atan2(m.x - p.x, m.z - p.z), p.ry ?? 0) < 0.6 && lineOfSight(p.x, p.z, m.x, m.z, G.st));
    // 한 사람이 계속 쳐다보며 묶어 두는 걸 막는다: 3.5초 넘게 굳어 있으면 시선을 뿌리치고 3초간 돌진한다
    if (G.t < (m.breakUntil ?? 0)) m.frozen = false;
    else if (m.frozen) {
      m.stareT = (m.stareT ?? 0) + dt / K;
      if (m.stareT > 3.5) {
        m.frozen = false; m.stareT = 0; m.breakUntil = G.t + 3 * K;
        const tgt = [...players.values()].filter(p => inside(p) && !p.hidden).sort((a, b) => dist(m, a) - dist(m, b))[0];
        if (tgt) { m.state = 'chase'; m.target = tgt.id; m.lastKnown = { x: tgt.x, z: tgt.z }; m.lastSeenT = G.t; }
        broadcast({ t: 'event', e: 'statueBreak' });
      }
    } else m.stareT = Math.max(0, (m.stareT ?? 0) - dt / K * .5);
    if (m.frozen) { m.moving = false; return; }
  }

  // 유리병: 쫓던 중이라도 깨지는 소리 쪽으로 홱 돌아간다 (바로 앞에 있는 사람만 예외)
  if (G.lure) {
    const near = [...players.values()].find(p => inside(p) && !p.hidden && dist(m, p) < 2.6);
    if (!near) { if (m.state === 'chase') broadcast({ t: 'event', e: 'lured' }); m.state = 'lure'; m.target = null; m.lureUntil = G.t + 7; m.lureAt = G.t; m.wait = Math.max(m.wait ?? 0, .5); setGoal(m, cellOf(G.lure.x), cellOf(G.lure.z)); }
    G.lure = null;
  }
  let { seen, heard } = perceive(m);
  if (m.state === 'lure') {
    if (seen && (G.t - m.lureAt < 2.5 || dist(m, seen) > 1.6)) seen = null;     // 병 쪽에 정신이 팔려 있다 (처음 2.5초는 아무도 안 본다)
    heard = null;
    if (G.t > m.lureUntil) { m.state = 'search'; m.searchT = 4; }
  }
  if (seen) {
    if (m.state !== 'chase' || m.target !== seen.id) broadcast({ t: 'chase', id: seen.id });
    m.state = 'chase'; m.target = seen.id; m.lastKnown = { x: seen.x, z: seen.z }; m.searchT = 0; m.lastSeenT = G.t;
  } else if (G.noiseEvent) { m.state = 'investigate'; setGoal(m, cellOf(G.noiseEvent.x), cellOf(G.noiseEvent.z)); }
  else if (heard && m.state !== 'chase' && m.state !== 'locker') { m.state = 'investigate'; setGoal(m, cellOf(heard.x), cellOf(heard.z)); }
  // 사냥: 가끔 누군가의 냄새를 맡고 그 근처로 곧장 온다
  else if (!FL.blind && !FL.statue && (m.state === 'patrol' || m.state === 'idle' || m.state === 'ambush') && G.t >= G.huntAt) {
    G.huntAt = G.t + rnd(75, 110) * Math.max(.7, 1 - .035 * G.floor) * D().hunt * K;   // 위층일수록 자주
    // 웅크리고 있거나 숨은 사람 냄새는 못 맡는다. 대충 근처(±4칸)까지만 온다.
    const prey = [...players.values()].filter(q => inside(q) && !q.hidden && !q.crouch);
    if (prey.length) {
      const q = pick(prey); m.state = 'hunt'; m.searchT = 0;
      setGoal(m, cellOf(q.x) + Math.round(rnd(-4, 4)), cellOf(q.z) + Math.round(rnd(-4, 4)));
      send(q, { t: 'event', e: 'hunt' });
    }
  }
  G.noiseEvent = null;

  switch (m.state) {
    case 'wake': case 'idle': choosePatrol(m); break;
    case 'chase': {
      const p = players.get(m.target);
      // 숨는 걸 봤다면 그 사물함으로
      if (p && p.hidden && p.seenHiding) { m.state = 'locker'; m.checkLocker = p.hidden; const [lx, ly] = p.hidden; const adj = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [lx + dx, ly + dy]).find(([x, y]) => walkable(x, y)) ?? [lx, ly + 1]; setGoal(m, adj[0], adj[1]); break; }
      // 시야에서 막 사라진 직후 0.6초만 따라 꺾는다 (모퉁이를 돌면 놓친다)
      if (!seen && p && inside(p) && !p.hidden && G.t - (m.lastSeenT ?? -9) < 0.6) m.lastKnown = { x: p.x, z: p.z };
      const tgt = seen && seen.id === m.target ? seen : m.lastKnown;
      const direct = seen ? { x: seen.x, z: seen.z } : null;
      if (!direct) setGoal(m, cellOf(tgt.x), cellOf(tgt.z));
      const arrived = moveAlong(m, monSpeed('chase'), dt, direct);
      if (!seen && arrived) { m.state = 'search'; m.searchT = 6; setGoal(m, cellOf(m.x) + Math.round(rnd(-3, 3)), cellOf(m.z) + Math.round(rnd(-3, 3))); }
      break;
    }
    case 'search': {
      m.searchT -= dt;
      if (moveAlong(m, monSpeed('search'), dt)) setGoal(m, cellOf(m.x) + Math.round(rnd(-3, 3)), cellOf(m.z) + Math.round(rnd(-3, 3)));
      if (m.searchT <= 0) choosePatrol(m);
      break;
    }
    case 'investigate': if (moveAlong(m, monSpeed('investigate'), dt)) { m.state = 'search'; m.searchT = 5; } break;
    case 'hunt': if (moveAlong(m, monSpeed('hunt'), dt)) { m.state = 'search'; m.searchT = 5; } break;
    case 'lure': if (moveAlong(m, monSpeed('lure'), dt)) { m.wait = 2.5; m.state = 'search'; m.searchT = 4; } break;
    case 'patrol': if (moveAlong(m, monSpeed('patrol'), dt)) { m.wait = rnd(0.5, 2); m.state = 'idle'; } break;
    case 'locker': {
      if (moveAlong(m, monSpeed('locker'), dt)) {
        // 사물함 열기
        const k = m.checkLocker.join(',');
        const victim = [...players.values()].find(p => p.hidden && p.hidden.join(',') === k && p.alive);
        broadcast({ t: 'locker', x: m.checkLocker[0], y: m.checkLocker[1], hit: !!victim });
        if (victim) {
          const [hx, hy] = victim.hidden; unhide(victim);
          hurtPlayer(victim, tile(hx, hy) === 'b' ? 'bed' : 'locker', m); m.wait = victim.alive ? 3 : 4;
        }
        else m.wait = 1.2;
        m.state = 'idle'; m.checkLocker = null;
      }
      break;
    }
    case 'ambush': {
      const arrived = moveAlong(m, monSpeed('patrol') * 1.3, dt);
      if (arrived) m.moving = false;
      if (G.t > m.ambushUntil) m.state = 'idle';
      break;
    }
  }
  // 접촉 = 사망
  for (const p of players.values()) {
    if (!inside(p) || p.hidden) continue;
    if (dist(m, p) < 1.05 && G.t >= (p.invuln ?? 0)) {
      hurtPlayer(p, 'monster', m);
      m.wait = p.alive ? 1.5 : 4; m.state = p.alive ? 'search' : 'idle'; m.searchT = 4; m.target = null;
      if (p.alive) broadcast({ t: 'event', e: 'roar' });
    }
  }
}

// ---------------- 복제체 (루프 4+) ----------------
function trackPos(pts, t) {
  if (!pts.length) return null;
  if (t <= pts[0][0]) return pts[0];
  for (let i = 1; i < pts.length; i++) if (pts[i][0] >= t) {
    const a = pts[i - 1], b = pts[i], f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
    return [t, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, b[3]];
  }
  return pts[pts.length - 1];
}
function spawnMimic() {
  const src = learn.tracks[G.loop - 2];
  if (!src) return null;
  const cands = Object.entries(src).filter(([pid, tr]) => players.has(+pid) && tr.pts.length > 10);
  if (!cands.length) return null;
  const [pid, tr] = pick(cands); const p = players.get(+pid);
  return { pid: +pid, name: p.name, color: p.color, pts: tr.pts, x: tr.pts[0][1], z: tr.pts[0][2], ry: 0, mode: 'walk', huntT: 0, gone: false, moving: false };
}
function updateMimic(dt) {
  const m = mim; if (!m || m.gone) return;
  if (m.mode === 'walk') {
    const p = trackPos(m.pts, G.t); if (!p) return;
    m.moving = Math.hypot(p[1] - m.x, p[2] - m.z) > 0.01; if (m.moving) m.ry = Math.atan2(p[1] - m.x, p[2] - m.z);
    if (!walkable(cellOf(p[1]), cellOf(p[2]))) { m.moving = false; } else { m.x = p[1]; m.z = p[2]; }
    for (const q of players.values()) if (inside(q) && !q.hidden && dist(m, q) < 2.6 && lineOfSight(m.x, m.z, q.x, q.z, G.st)) { m.mode = 'hunt'; m.huntT = 7; broadcast({ t: 'event', e: 'mimic' }); break; }
  } else {
    m.huntT -= dt;
    let best = null, bd = 1e9; for (const q of players.values()) if (inside(q) && !q.hidden) { const d = dist(m, q); if (d < bd) { bd = d; best = q; } }
    if (best) {
      const dx = best.x - m.x, dz = best.z - m.z, d = Math.hypot(dx, dz);
      [m.x, m.z] = slide(m.x, m.z, dx / d * 4.1 * dt, dz / d * 4.1 * dt, 0.3, G.st); m.ry = Math.atan2(dx, dz); m.moving = true;
      if (d < 1.0) { hurtPlayer(best, 'mimic', m); m.gone = true; }
    }
    if (m.huntT <= 0) m.gone = true;
  }
}

// ---------------- 루프 ----------------
function spawnPlayers() {
  let i = 0;
  for (const p of players.values()) {
    const [x, z] = SPAWNS[i++ % SPAWNS.length];
    Object.assign(p, { x, z, ry: Math.PI / 2, alive: true, escaped: false, hidden: null, seenHiding: false, burn: 0, noise: 0, hands: 0, sensors: 0, bottles: 0, hp: MAX_HP, invuln: 0, valveI: null });
  }
}
function startLoop(fresh) {
  if (fresh) { G.loop = 1; loadFloor(START_FLOOR); }
  G.t = 0; G.st = {}; G.levers = {}; G.synced = false; G.fired = new Set(); G.hands = []; G.resetAt = 0;
  G.sensors = []; G.curTracks = {}; G.curHeat.fill(0); G.curLockers = new Map(); G.recT = 0; G.noiseEvent = null; G.lure = null;
  G.phase = 'run';
  G.diff = DIFF(Math.max(1, players.size));
  G.huntAt = T.monsterWake + 30 * D().hunt * K;
  if (FL.kind === 'valves') G.st.valves = VALVES.map((_, i) => G.keptValves.includes(i) ? 1 : 0);
  { // 구급상자: 서로 8칸 이상 떨어진 3곳
    const kits = [], pool = [...KIT_SPOTS].sort(() => Math.random() - .5);
    for (const c of pool) { if (kits.length >= D().kits) break; if (kits.every(k => Math.hypot(k[0] - c[0], k[1] - c[1]) >= 8)) kits.push(c); }
    G.st.kits = kits.map(([x, y]) => [x, y, 0]);
    // 열쇠 조각: 아직 못 주운 만큼, 구급상자·서로와 떨어진 곳에
    const left = Math.max(0, keysNeed() - G.keptKeys), keys = [];
    for (const c of pool) { if (keys.length >= left) break; if ([...kits, ...keys].every(k => Math.hypot(k[0] - c[0], k[1] - c[1]) >= 6)) keys.push(c); }
    G.st.keys = keys.map(([x, y]) => [x, y, 0]); G.st.keyNeed = keysNeed(); G.st.keyGot = G.keptKeys;
  }
  if (FL.kind === 'fuses') { const kept = G.keptFuses ?? []; G.st.fuses = FUSES.map((_, i) => kept.includes(i) ? -1 : 0); G.st.fuseIn = kept.length; }
  mon = newMonster(); mim = null;
  spawnPlayers();
  const ghosts = learn.tracks[G.loop - 1] ?? null;
  broadcast({ t: 'loop', floor: G.floor, loop: G.loop, len: LOOP, T, diff: { n: D().n, label: D().label }, ghosts, spawns: Object.fromEntries([...players.values()].map(p => [p.id, [p.x, p.z, p.ry]])) });
}
function endLoop() {
  learn.tracks[G.loop] = G.curTracks;
  for (let i = 0; i < learn.heat.length; i++) learn.heat[i] = learn.heat[i] * 0.6 + G.curHeat[i];
  for (const [k, v] of G.curLockers) learn.lockerUse.set(k, (learn.lockerUse.get(k) ?? 0) + v);
  G.loop++;
  startLoop(false);
}

function fireEvent(name) {
  if (G.fired.has(name)) return; G.fired.add(name);
  switch (name) {
    case 'fire': G.st.fire = true; break;
    case 'collapse':
      G.st.collapsed = true;
      for (const p of players.values()) if (inside(p) && tile(cellOf(p.x), cellOf(p.z)) === 'C') killPlayer(p, 'collapse');
      break;
    case 'sprinkler': G.st.sprinkled = true; break;
    case 'exitOpen':
      if (FL.kind !== 'levers') return;
      if (G.synced) G.st.exitOpen = true;
      broadcast({ t: 'event', e: G.synced ? 'exitOpen' : 'exitFail' });
      return;
    case 'blackout': G.st.blackout = true; break;
    case 'blackoutEnd': G.st.blackout = false; break;
    default:
      if (name.startsWith('blackoutEnd')) { G.st.blackout = false; broadcast({ t: 'event', e: 'blackoutEnd' }); return; }
      if (name.startsWith('blackout')) { G.st.blackout = true; broadcast({ t: 'event', e: 'blackout' }); return; }
  }
  broadcast({ t: 'event', e: name });
}

function pullLever(p, which) {
  const [lx, ly] = LEVERS[which] ?? [];
  if (lx == null || !inside(p) || Math.hypot(center(lx) - p.x, center(ly) - p.z) > CELL + 0.9) return;
  if (FL.kind === 'shutter') {
    if (G.st.exitAt) return;
    G.st.exitAt = openAt(FL.shutterWait); G.st.rage = true; G.levers.A = G.t;
    G.noiseEvent = { x: center(lx), z: center(ly) };
    mon.state = 'investigate'; setGoal(mon, lx, ly + 1); mon.wait = 0;
    broadcast({ t: 'lever', which, ok: true, by: p.id, shutter: true }); broadcast({ t: 'event', e: 'shutter' });
    return;
  }
  if (G.levers[which] != null) return;
  const inWindow = G.t >= T.syncOpen && G.t <= T.syncClose;
  G.noiseEvent = { x: center(lx), z: center(ly) };
  if (!inWindow) { broadcast({ t: 'lever', which, ok: false, by: p.id, early: G.t < T.syncOpen }); return; }
  G.levers[which] = G.t;
  const need = [...players.values()].filter(q => q.alive).length >= 2 ? ['A', 'B'] : [which];
  if (need.every(k => G.levers[k] != null)) G.synced = true;
  broadcast({ t: 'lever', which, ok: true, by: p.id, synced: G.synced });
}

const sensorList = () => (G.sensors ?? []).map(({ id, x, z, by, on }) => ({ id, x, z, by, on }));
function updateSensors() {
  let changed = null;
  const awake = G.t >= T.monsterWake;
  for (const s of G.sensors ?? []) {
    const on = awake && Math.hypot(mon.x - s.x, mon.z - s.z) < SENSOR_R;
    if (on !== s.on) { s.on = on; if (on) changed = s.id; else changed ??= 0; }
  }
  if (changed !== null) broadcast({ t: 'sensors', list: sensorList(), trip: changed || null });
}
function unhide(p, forced = false) {
  if (!p.hidden) return;
  const [lx, ly] = p.hidden; p.hidden = null; p.seenHiding = false; p.hideCD = G.t + HIDE_CD;
  const out = [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([dx, dy]) => [lx + dx, ly + dy]).find(([x, y]) => !solid(x, y, G.st)) ?? [lx, ly + 1];
  p.x = center(out[0]); p.z = center(out[1]); p.ry = Math.atan2(p.x - center(lx), p.z - center(ly));
  send(p, { t: 'tp', x: p.x, z: p.z, ry: p.ry }); broadcast({ t: 'unhid', id: p.id, forced });
  if (forced) { send(p, { t: 'toast', msg: '숨이 막혀서 사물함 문을 박차고 나왔다!' }); p.noise = 2; }
}
function tick() {
  if (G.phase !== 'run') return;
  if (G.paused) { snapshot(); return; }
  G.t += TICK;
  for (const [name, at] of Object.entries(T)) if (G.t >= at && !['monsterWake', 'syncOpen', 'syncClose'].includes(name)) fireEvent(name);
  if (G.st.exitAt && !G.st.exitOpen && G.t >= G.st.exitAt) { G.st.exitOpen = true; broadcast({ t: 'event', e: 'exitOpen' }); }
  // 동시 작동 창이 닫혔는데 실패 → 레버 원위치
  if (G.t > T.syncClose && !G.synced && Object.keys(G.levers).length && !G.fired.has('syncFail')) { G.fired.add('syncFail'); G.levers = {}; broadcast({ t: 'event', e: 'syncFail' }); }

  updateSensors();
  for (const p of players.values()) {
    if (!inside(p)) continue;
    if (p.hidden && G.t - p.hideT >= HIDE_MAX) unhide(p, true);
    // 화재
    if (burning(cellOf(p.x), cellOf(p.z), G.st)) { p.burn += TICK; if (p.burn > 0.7) killPlayer(p, 'fire'); } else p.burn = Math.max(0, p.burn - TICK);
    // 탈출
    if (G.st.exitOpen && tile(cellOf(p.x), cellOf(p.z)) === 'E') {
      if ((G.st.keyGot ?? 0) < (G.st.keyNeed ?? 0)) { if (G.t > (p.lockMsg ?? 0)) { p.lockMsg = G.t + 4 * K; send(p, { t: 'toast', msg: `출구가 잠겨 있다 — 비상구 열쇠 조각 ${G.st.keyGot}/${G.st.keyNeed}` }); } }
      else { p.escaped = true; p.hidden = null; broadcast({ t: 'escaped', id: p.id }); }
    }
    // 학습 데이터
    if (p.alive) G.curHeat[cellOf(p.z) * W + cellOf(p.x)] += TICK;
  }
  G.recT -= TICK;
  if (G.recT <= 0) {
    G.recT = 0.2;
    for (const p of players.values()) if (inside(p)) {
      const tr = G.curTracks[p.id] ??= { name: p.name, color: p.color, pts: [] };
      tr.pts.push([+G.t.toFixed(2), +p.x.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(2), p.crouch ? 1 : 0, p.hidden ? 1 : 0]);
    }
  }
  if (G.loop >= Math.max(1, (FL.mimicLoop ?? 4) - D().mim) && !mim && G.t >= T.monsterWake + 5 * K) mim = spawnMimic() ?? { gone: true };
  updateMonster(TICK);
  updateMimic(TICK);

  // 종료 판정
  const all = [...players.values()];
  if (all.length && !all.some(inside)) {
    if (all.some(p => p.escaped)) {
      const escaped = all.filter(p => p.escaped).map(p => p.id);
      if (G.floor < FLOORS.length - 1) { nextFloor(escaped); return; }
      G.phase = 'won'; broadcast({ t: 'won', loop: G.loop, time: G.t, escaped, floor: G.floor }); return;
    }
    if (!G.resetAt) G.resetAt = G.t + 4.2 * K;   // 먹히는 연출(3.3초)이 끝까지 보이게 (G.t 는 K배 빠르게 흐른다)
  }
  if (G.t >= LOOP || (G.resetAt && G.t >= G.resetAt)) { endLoop(); return; }

  snapshot();
}

// 다음 층으로: 3초 동안 이동 연출 후 새 층에서 LOOP 1
function nextFloor(escaped) {
  G.phase = 'travel';
  broadcast({ t: 'chapterEnd', floor: G.floor, escaped, msg: FL.exitTo });
  setTimeout(() => { loadFloor(G.floor + 1); G.loop = 1; startLoop(false); }, 4500);
}
function snapshot() {
  broadcast({
    t: 's', time: +G.t.toFixed(2), loop: G.loop, st: G.st, levers: G.levers, synced: G.synced,
    players: [...players.values()].map(p => ({ id: p.id, hp: p.hp ?? MAX_HP, x: +p.x.toFixed(2), z: +p.z.toFixed(2), ry: +p.ry.toFixed(2), cr: p.crouch ? 1 : 0, fl: p.flash ? 1 : 0, al: p.alive ? 1 : 0, es: p.escaped ? 1 : 0, hd: p.hidden, cm: p.cam ? 1 : 0 })),
    mon: { x: +mon.x.toFixed(2), z: +mon.z.toFixed(2), ry: +mon.ry.toFixed(2), s: mon.state, mv: mon.moving ? 1 : 0, sp: +monSpeed(mon.state).toFixed(1), fz: mon.frozen ? 1 : 0 },
    mim: mim && !mim.gone ? { x: +mim.x.toFixed(2), z: +mim.z.toFixed(2), ry: +mim.ry.toFixed(2), pid: mim.pid, name: mim.name, color: mim.color, mode: mim.mode, mv: mim.moving ? 1 : 0 } : null,
  });
}

function lobbyState() {
  broadcast({ t: 'lobby', phase: G.phase, loop: G.loop, len: LOOP, players: [...players.values()].map(p => ({ id: p.id, name: p.name, color: p.color })) });
}

// ---------------- 접속 ----------------
const wss = new WebSocketServer({ server });
wss.on('connection', ws => {
  const p = { id: nextId++, ws, name: '?', color: COLORS[0], x: SPAWNS[0][0], z: SPAWNS[0][1], ry: 0, alive: false, escaped: false, hidden: null, joined: false };
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'join' && !p.joined) {
      p.joined = true;
      p.name = String(m.name ?? '').trim().slice(0, 12) || `환자${p.id}`;
      const used = new Set([...players.values()].map(q => q.color));
      p.color = COLORS.find(c => !used.has(c)) ?? COLORS[p.id % COLORS.length];
      players.set(p.id, p);
      send(p, { t: 'welcome', id: p.id, color: p.color, maxHp: MAX_HP, dev: DEV, len: LOOP, T, lan: lanIPs().map(ip => `${ip}:${PORT}`), online: onlineURL });
      if (G.phase === 'run') {
        const [x, z] = SPAWNS[p.id % SPAWNS.length]; Object.assign(p, { x, z, ry: Math.PI / 2, alive: true, escaped: false, hidden: null, burn: 0, hands: 0, sensors: 0, bottles: 0, hp: MAX_HP, invuln: 0, valveI: null });
        send(p, { t: 'loop', floor: G.floor, loop: G.loop, len: LOOP, T, ghosts: learn.tracks[G.loop - 1] ?? null, spawns: { [p.id]: [x, z, p.ry] }, late: true });
        for (const h of G.hands) send(p, { t: 'hand', ...h });
        send(p, { t: 'sensors', list: sensorList() });
      }
      lobbyState();
      return;
    }
    if (!p.joined) return;
    switch (m.t) {
      case 'start': if (G.phase === 'lobby' || G.phase === 'won') startLoop(true); lobbyState(); break;
      case 'p':
        if (p.hidden && p.alive) break;
        if ([m.x, m.z, m.ry].every(Number.isFinite)) { p.x = m.x; p.z = m.z; p.ry = m.ry; }
        p.crouch = !!m.cr; p.flash = !!m.fl; p.noise = Math.max(0, Math.min(2, m.n | 0)); p.cam = !!m.cm;
        break;
      case 'hide': {
        if (!inside(p) || p.hidden) break;
        const [lx, ly] = [m.x | 0, m.y | 0];
        const spot = tile(lx, ly);
        if (!isHideSpot(spot) || Math.hypot(center(lx) - p.x, center(ly) - p.z) > CELL + 0.9) break;
        if (spot === 'b' && !p.crouch) { send(p, { t: 'toast', msg: '웅크려야(C) 침대 밑으로 들어갈 수 있다.' }); break; }
        if ([...players.values()].some(q => q.hidden && q.hidden[0] === lx && q.hidden[1] === ly)) { send(p, { t: 'toast', msg: '이미 누가 들어가 있다.' }); break; }
        if (G.t < (p.hideCD ?? -1)) { send(p, { t: 'toast', msg: `아직 숨이 차다. ${Math.ceil(p.hideCD - G.t)}초 뒤에 다시 숨을 수 있다.` }); break; }
        p.hidden = [lx, ly]; p.hideT = G.t;
        // 괴물이 보고 있었다면 들킨다
        p.seenHiding = G.t >= T.monsterWake && dist(mon, p) < 8 && lineOfSight(mon.x, mon.z, p.x, p.z, G.st) && (mon.state === 'chase' || angDiff(Math.atan2(p.x - mon.x, p.z - mon.z), mon.ry) < 1.1);
        const k = lx + ',' + ly; G.curLockers.set(k, (G.curLockers.get(k) ?? 0) + 1);
        broadcast({ t: 'hid', id: p.id, x: lx, y: ly, lim: HIDE_MAX, bed: spot === 'b' });
        break;
      }
      case 'unhide': unhide(p); break;
      case 'lever': if (m.which === 'A' || m.which === 'B') pullLever(p, m.which); break;
      case 'key': {      // 비상구 열쇠 조각 줍기
        if (!inside(p) || p.hidden) break;
        const k = G.st.keys?.[m.i | 0]; if (!k || k[2]) break;
        if (Math.hypot(center(k[0]) - p.x, center(k[1]) - p.z) > CELL) break;
        k[2] = p.id; G.keptKeys++; G.st.keyGot = G.keptKeys;
        broadcast({ t: 'key', i: m.i | 0, by: p.id, got: G.st.keyGot, need: G.st.keyNeed });
        break;
      }
      case 'heal': {     // 구급상자: 생명 1칸 회복 (한 번 쓰면 이번 루프엔 끝)
        if (!inside(p) || p.hidden) break;
        const k = G.st.kits?.[m.i | 0]; if (!k || k[2]) break;
        if (Math.hypot(center(k[0]) - p.x, center(k[1]) - p.z) > CELL) break;
        if ((p.hp ?? MAX_HP) >= MAX_HP) { send(p, { t: 'toast', msg: '다친 데가 없다. 아껴 두자.' }); break; }
        k[2] = p.id; p.hp = (p.hp ?? MAX_HP) + 1;
        broadcast({ t: 'heal', i: m.i | 0, by: p.id, hp: p.hp, max: MAX_HP });
        break;
      }
      case 'pick': {     // 퓨즈 줍기
        if (!inside(p) || FL.kind !== 'fuses') break;
        const i = m.i | 0, f = FUSES[i]; if (!f || G.st.fuses[i]) break;
        if (Math.hypot(center(f[0]) - p.x, center(f[1]) - p.z) > CELL) break;
        G.st.fuses[i] = p.id; broadcast({ t: 'fuse', i, by: p.id, got: G.st.fuses.filter(Boolean).length - G.st.fuseIn, total: FUSES.length });
        break;
      }
      case 'panel': {    // 퓨즈 끼우기
        if (!inside(p) || FL.kind !== 'fuses' || !PANEL || G.st.exitAt) break;
        if (Math.hypot(center(PANEL[0]) - p.x, center(PANEL[1]) - p.z) > CELL + 0.9) break;
        const have = G.st.fuses.filter(Boolean).length;
        if (have <= G.st.fuseIn && have < FUSES.length) { send(p, { t: 'toast', msg: `퓨즈가 없다. (${G.st.fuseIn}/${FUSES.length})` }); break; }
        G.st.fuseIn = have; G.keptFuses = G.st.fuses.map((v, i) => v ? i : -1).filter(i => i >= 0); G.noiseEvent = { x: center(PANEL[0]), z: center(PANEL[1]) };
        if (have >= FUSES.length) { G.st.exitAt = openAt(FL.elevWait); broadcast({ t: 'event', e: 'elevCall' }); }
        broadcast({ t: 'panel', by: p.id, n: have, total: FUSES.length });
        break;
      }
      case 'valve': {    // 증기 밸브: start → (valveHold초 동안 제자리) → done
        if (!inside(p) || p.hidden || FL.kind !== 'valves' || G.st.exitAt) break;
        const i = m.i | 0, v = VALVES[i]; if (!v || G.st.valves[i]) break;
        if (Math.hypot(center(v[0]) - p.x, center(v[1]) - p.z) > CELL + 0.9) break;
        if (m.start) { p.valveI = i; p.valveT = G.t; G.noiseEvent = { x: center(v[0]), z: center(v[1]) }; broadcast({ t: 'valveTurn', i, by: p.id }); break; }
        if (m.cancel) { p.valveI = null; break; }
        if (p.valveI !== i || G.t - p.valveT < FL.valveHold - 0.4) break;
        p.valveI = null; G.st.valves[i] = 1; G.keptValves = G.st.valves.map((x, j) => x ? j : -1).filter(j => j >= 0);
        G.noiseEvent = { x: center(v[0]), z: center(v[1]) };
        const n = G.keptValves.length;
        broadcast({ t: 'valve', i, by: p.id, n, total: VALVES.length });
        if (n >= VALVES.length) { G.st.exitAt = openAt(FL.valveWait); broadcast({ t: 'event', e: 'steamOff' }); }
        break;
      }
      case 'throw': {    // 유리병: 떨어진 곳에서 큰 소리 → 괴물이 확인하러 간다
        if (!inside(p) || p.hidden || G.phase !== 'run') break;
        if (![m.x, m.z].every(Number.isFinite)) break;
        if ((p.bottles ?? 0) >= BOTTLE_MAX) { send(p, { t: 'toast', msg: '던질 병이 없다.' }); break; }
        if (Math.hypot(m.x - p.x, m.z - p.z) > BOTTLE_RANGE || solid(cellOf(m.x), cellOf(m.z), G.st)) break;
        p.bottles = (p.bottles ?? 0) + 1;
        G.lure = { x: m.x, z: m.z };
        broadcast({ t: 'bottle', by: p.id, fx: p.x, fz: p.z, x: m.x, z: m.z, left: BOTTLE_MAX - p.bottles });
        break;
      }
      case 'sensor': {
        if (!inside(p) || p.hidden) break;
        if ((p.sensors ?? 0) >= SENSOR_MAX) { send(p, { t: 'toast', msg: `감지기는 루프마다 ${SENSOR_MAX}개까지만 설치할 수 있다.` }); break; }
        if (G.sensors.some(s => Math.hypot(s.x - p.x, s.z - p.z) < 3)) { send(p, { t: 'toast', msg: '바로 옆에 이미 감지기가 있다.' }); break; }
        p.sensors = (p.sensors ?? 0) + 1;
        G.sensors.push({ id: nextSensor++, x: +p.x.toFixed(2), z: +p.z.toFixed(2), by: p.id, on: false });
        broadcast({ t: 'sensors', list: sensorList(), placed: p.id, left: SENSOR_MAX - p.sensors });
        break;
      }
      case 'hand':
        if (p.alive || p.hands >= 8 || G.phase !== 'run') break;
        if (![m.x, m.y, m.z, m.nx, m.nz].every(Number.isFinite)) break;
        p.hands++; { const h = { x: m.x, y: m.y, z: m.z, nx: m.nx, nz: m.nz, by: p.id }; G.hands.push(h); broadcast({ t: 'hand', ...h }); }
        break;
      case 'dev':
        if (!DEV || G.phase !== 'run') break;
        if (m.skip) G.t = Math.min(LOOP - 0.5, G.t + m.skip);
        if (m.loop) endLoop();
        if (m.floor != null) { loadFloor(+m.floor); G.loop = 1; startLoop(false); }
        if (m.win) { for (const q of players.values()) if (inside(q)) { q.escaped = true; } }
        if (m.pause !== undefined) G.paused = !!m.pause;
        if (Array.isArray(m.mon)) { mon.x = +m.mon[0]; mon.z = +m.mon[1]; mon.ry = +m.mon[2]; mon.state = 'idle'; mon.wait = +(m.mon[3] ?? 0); }
        break;
    }
  });
  ws.on('close', () => { players.delete(p.id); if (!players.size) G.phase = 'lobby'; lobbyState(); });
});

function lanIPs() { return Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address); }
setInterval(tick, TICK * 1000);
// 연결 유지: 끊긴 연결 정리 + 호스팅 업체의 유휴 연결 차단 방지
setInterval(() => { for (const ws of wss.clients) { if (ws.alive === false) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 25000);
wss.on('connection', ws => { ws.alive = true; ws.on('pong', () => { ws.alive = true; }); });
server.listen(PORT, '0.0.0.0', () => {
  const ips = lanIPs();
  console.log(`\n  〈7분〉 백야병원 서버 — 루프 ${LOOP}초${DEV ? ' · DEV' : ''}`);
  console.log(`  이 컴퓨터:   http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  같은 와이파이: http://${ip}:${PORT}`);
  console.log('');
  if (process.env.ONLINE) startTunnel().catch(e => console.log(`\n  [온라인 링크 실패] ${e.message}\n  같은 와이파이 주소로는 계속 접속할 수 있다.\n`));
});

// ---------------- 인터넷 링크 (Cloudflare 무료 터널) ----------------
let onlineURL = null;
async function startTunnel() {
  const win = process.platform === 'win32';
  const local = path.join(ROOT, win ? 'cloudflared.exe' : 'cloudflared');
  let bin = fs.existsSync(local) ? local : null;
  if (!bin) {
    const asset = win ? 'cloudflared-windows-amd64.exe' : process.platform === 'linux' ? 'cloudflared-linux-amd64' : null;
    if (!asset) throw new Error('이 운영체제는 자동 설치를 지원하지 않는다. cloudflared를 직접 설치해라.');
    console.log('  온라인 링크용 프로그램(cloudflared)을 처음 한 번 내려받는 중... (약 50MB)');
    const res = await fetch(`https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`);
    if (!res.ok) throw new Error(`다운로드 실패 (${res.status})`);
    fs.writeFileSync(local + '.part', Buffer.from(await res.arrayBuffer()));
    fs.renameSync(local + '.part', local);
    if (!win) fs.chmodSync(local, 0o755);
    bin = local;
  }
  console.log('  온라인 링크를 만드는 중...');
  const cf = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const onData = d => {
    const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !onlineURL) {
      onlineURL = m[0];
      const line = '='.repeat(62);
      console.log(`\n  ${line}\n   친구에게 보낼 링크 (어디서든 접속 가능)\n\n   ${onlineURL}\n\n   * 링크가 열리기까지 10~30초 걸릴 수 있다.\n   * 서버를 끄면 링크도 사라지고, 다음엔 새 링크가 생긴다.\n  ${line}\n`);
    }
  };
  cf.stdout.on('data', onData); cf.stderr.on('data', onData);
  cf.on('exit', code => { if (!onlineURL) console.log(`\n  [온라인 링크 실패] cloudflared 종료 (코드 ${code}). 같은 와이파이 주소는 계속 쓸 수 있다.\n`); onlineURL = null; });
  const stop = () => { try { cf.kill(); } catch {} process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('exit', () => { try { cf.kill(); } catch {} });
}
