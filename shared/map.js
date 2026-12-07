// 백야병원 3층 — 서버와 클라이언트가 같이 쓰는 맵/규칙 데이터
// 한 칸 = CELL(m). (x, y) 격자 좌표 → 월드 좌표 (x*CELL + CELL/2, z = y*CELL + CELL/2)

export const CELL = 2;
export const W = 40, H = 21;
export const WALL_H = 3;

// 기본 7분(420초) 기준 이벤트 시각. 서버는 LOOP 길이에 맞춰 비례 축소한다.
export const BASE_LOOP = 420;
export const EVENTS = {
  monsterWake: 40,   // 00:40 괴물 기상
  elevator: 90,      // 01:30 엘리베이터 추락 (소리/흔들림)
  broadcast: 120,    // 02:00 구내방송 — 화재 예고
  fire: 187,         // 03:07 화재
  collapse: 190,     // 03:10 북측 복도 붕괴
  sprinkler: 270,    // 04:30 스프링클러 — 남측 복도 불이 꺼진다
  syncOpen: 180,     // 03:00 동시 작동 창 시작
  syncClose: 210,    // 03:30 창 끝 (30초)
  exitOpen: 240,     // 04:00 비상구 개방 (레버 성공 시)
};

function build() {
  const g = Array.from({ length: H }, () => Array(W).fill('#'));
  const fill = (x0, y0, x1, y1, c = '.') => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = c; };
  const set = (x, y, c) => { g[y][x] = c; };
  const roomsNS = [[1, 6], [8, 14], [16, 22], [24, 30], [32, 38]];
  for (const [a, b] of roomsNS) { fill(a, 1, b, 3); fill(a, 17, b, 19); }
  fill(1, 5, 38, 6);    // 북측 복도
  fill(1, 14, 38, 15);  // 남측 복도
  for (const [a, b] of [[1, 4], [6, 12], [14, 23], [25, 30], [32, 38]]) fill(a, 8, b, 12);
  for (const x of [3, 11, 19, 27, 35]) { set(x, 4, '.'); set(x, 16, '.'); }
  for (const x of [2, 10, 17, 18, 27, 36]) { set(x, 7, '.'); set(x, 13, '.'); }
  // 붕괴 구간(북), 화재 구간(남)
  fill(22, 5, 23, 6, 'C');
  fill(22, 14, 23, 15, 'F');
  // 레버, 출구, 스폰, 괴물
  set(36, 1, 'A');   // 북동 발전실
  set(10, 19, 'B');  // 남서 배전실
  set(39, 10, 'E');  // 동측 비상구
  for (const [x, y] of [[2, 9], [3, 9], [2, 11], [3, 11]]) set(x, y, 'S');
  set(28, 18, 'M');
  // 사물함 (숨는 곳)
  for (const [x, y] of [[1, 1], [14, 1], [16, 3], [30, 1], [6, 8], [12, 12], [25, 8], [30, 12],
    [1, 19], [22, 17], [24, 19], [38, 19], [32, 8], [14, 8], [23, 12], [38, 3]]) set(x, y, 'L');
  // 침대·간호사실 책상 (막힌 소품)
  for (const [x, y] of [[4, 1], [5, 3], [9, 1], [12, 3], [18, 1], [20, 1], [26, 1], [28, 3], [33, 3],
    [4, 17], [6, 19], [13, 17], [17, 19], [21, 19], [26, 17], [34, 17], [36, 19],
    [8, 9], [8, 11], [28, 9], [28, 11], [17, 10], [18, 10], [19, 10], [20, 10]]) set(x, y, 'b');
  return g.map(r => r.join(''));
}

export const MAP = build();

export const ROOMS = [
  // 도면에 표시할 이름 (격자 사각형)
  { n: '병실 301', r: [1, 1, 6, 3] }, { n: '병실 302', r: [8, 1, 14, 3] }, { n: '처치실', r: [16, 1, 22, 3] },
  { n: '병실 303', r: [24, 1, 30, 3] }, { n: '발전실', r: [32, 1, 38, 3] },
  { n: '계단실', r: [1, 8, 4, 12] }, { n: '병실 305', r: [6, 8, 12, 12] }, { n: '간호사실', r: [14, 8, 23, 12] },
  { n: '병실 306', r: [25, 8, 30, 12] }, { n: '비상계단 홀', r: [32, 8, 38, 12] },
  { n: '병실 307', r: [1, 17, 6, 19] }, { n: '배전실', r: [8, 17, 14, 19] }, { n: '린넨실', r: [16, 17, 22, 19] },
  { n: '영안 대기실', r: [24, 17, 30, 19] }, { n: '병실 310', r: [32, 17, 38, 19] },
];

export const tile = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? '#' : MAP[y][x];
export const cellOf = v => Math.floor(v / CELL);
export const center = c => c * CELL + CELL / 2;
export const find = ch => { const o = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (MAP[y][x] === ch) o.push([x, y]); return o; };

// 동적 상태: { collapsed, exitOpen, fire }
export function solid(x, y, st) {
  const t = tile(x, y);
  if (t === '#' || t === 'L' || t === 'b' || t === 'A' || t === 'B') return true;
  if (t === 'C') return !!st?.collapsed;
  if (t === 'E') return !st?.exitOpen;
  return false;
}
export const blocksSight = (x, y, st) => tile(x, y) !== 'b' && solid(x, y, st);
export const burning = (x, y, st) => tile(x, y) === 'F' && !!st?.fire && !st?.sprinkled;

// 반지름 r 원이 벽과 겹치는지 (월드 좌표)
export function collides(px, pz, r, st) {
  const x0 = cellOf(px - r), x1 = cellOf(px + r), y0 = cellOf(pz - r), y1 = cellOf(pz + r);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!solid(x, y, st)) continue;
    const cx = Math.max(x * CELL, Math.min(px, (x + 1) * CELL)), cz = Math.max(y * CELL, Math.min(pz, (y + 1) * CELL));
    if ((px - cx) ** 2 + (pz - cz) ** 2 < r * r) return true;
  }
  return false;
}
// 축별로 미끄러지는 이동
export function slide(px, pz, dx, dz, r, st) {
  let nx = px + dx, nz = pz;
  if (collides(nx, nz, r, st)) nx = px;
  nz = pz + dz;
  if (collides(nx, nz, r, st)) nz = pz;
  return [nx, nz];
}

export function lineOfSight(ax, az, bx, bz, st) {
  const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 0.25);
  for (let i = 1; i < n; i++) {
    const t = i / n, x = cellOf(ax + (bx - ax) * t), y = cellOf(az + (bz - az) * t);
    if (blocksSight(x, y, st)) return false;
  }
  return true;
}

export function fmt(sec) {
  sec = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

export const COLORS = ['#56ccf2', '#f2c94c', '#6fcf97', '#eb5757', '#bb86fc', '#f2994a'];
