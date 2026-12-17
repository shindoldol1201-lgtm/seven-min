// 백야병원 — 서버와 클라이언트가 같이 쓰는 맵/규칙 데이터 (3층 → 2층 → 지하 1층 → 1층)
// 한 칸 = CELL(m). (x, y) 격자 좌표 → 월드 좌표 (x*CELL + CELL/2, z = y*CELL + CELL/2)

export const CELL = 2.5;
export const W = 40, H = 23;
export const WALL_H = 3;
export const BASE_LOOP = 420;

// 공통 격자 도구
function grid() {
  const g = Array.from({ length: H }, () => Array(W).fill('#'));
  const fill = (x0, y0, x1, y1, c = '.') => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = c; };
  const set = (x, y, c) => { g[y][x] = c; };
  const many = (list, c) => { for (const [x, y] of list) set(x, y, c); };
  return { g, fill, set, many, done: () => g.map(r => r.join('')) };
}

// ---------------- 3층 병동 ----------------
// 행: 1-4 북쪽 병실 / 6-7 북측 복도 / 9-13 가운데 방 / 15-16 남측 복도 / 18-21 남쪽 병실
function floor3() {
  const { fill, set, many, done } = grid();
  const cols = [[1, 6], [8, 14], [16, 22], [24, 30], [32, 38]];
  for (const [a, b] of cols) { fill(a, 1, b, 4); fill(a, 18, b, 21); }
  fill(1, 6, 38, 7); fill(1, 15, 38, 16);
  for (const [a, b] of [[1, 4], [6, 12], [14, 23], [25, 30], [32, 38]]) fill(a, 9, b, 13);
  // 복도 ↔ 병실 문
  for (const x of [3, 11, 19, 27, 35]) { set(x, 5, '.'); set(x, 17, '.'); }
  // 가운데 방은 북·남 양쪽 문 (돌아서 도망칠 수 있는 고리)
  for (const x of [2, 10, 17, 18, 27, 36]) { set(x, 8, '.'); set(x, 14, '.'); }
  // 이웃 병실끼리 연결문 (병실 → 병실 → 복도 고리)
  for (const x of [7, 15, 23, 31]) { set(x, 3, '.'); set(x, 19, '.'); }
  fill(22, 6, 23, 7, 'C');   // 붕괴 구간(북)
  fill(22, 15, 23, 16, 'F'); // 화재 구간(남)
  set(36, 1, 'A'); set(10, 21, 'B'); set(39, 11, 'E');
  many([[2, 10], [3, 10], [2, 12], [3, 12]], 'S');
  set(28, 20, 'M');
  many([[1, 1], [14, 1], [16, 4], [30, 1], [6, 9], [12, 13], [25, 9], [30, 13],
    [1, 21], [22, 18], [24, 21], [38, 21], [32, 9], [14, 9], [23, 13], [38, 4]], 'L');
  many([[4, 1], [5, 4], [9, 1], [12, 4], [18, 1], [20, 1], [26, 1], [28, 4], [33, 4],
    [4, 18], [6, 21], [13, 18], [17, 21], [21, 21], [26, 18], [34, 18], [36, 21],
    [8, 10], [8, 12], [28, 10], [28, 12], [17, 11], [18, 11], [19, 11], [20, 11]], 'b');
  many([[19, 10], [5, 2], [13, 20]], 'N');
  return done();
}

// ---------------- 2층 수술동 ----------------
// 바깥을 한 바퀴 도는 고리 복도 + 가운데 수술실 3개(앞뒤 문)
function floor2() {
  const { fill, set, many, done } = grid();
  for (const [a, b] of [[1, 7], [9, 15], [17, 23], [25, 31], [33, 38]]) fill(a, 1, b, 4);
  for (const [a, b] of [[1, 6], [8, 14], [16, 22], [24, 30], [32, 38]]) fill(a, 18, b, 21);
  fill(1, 6, 38, 7); fill(1, 15, 38, 16);
  fill(1, 8, 2, 14); fill(37, 8, 38, 14);          // 서·동 연결 복도 → 고리
  for (const [a, b] of [[4, 11], [13, 22], [24, 35]]) fill(a, 9, b, 13);
  for (const x of [4, 12, 20, 28, 35]) set(x, 5, '.');
  for (const x of [3, 11, 19, 27, 35]) set(x, 17, '.');
  for (const x of [7, 17, 18, 29]) { set(x, 8, '.'); set(x, 14, '.'); }
  for (const y of [10, 12]) { set(12, y, '.'); set(23, y, '.'); }  // 수술실끼리 연결
  set(0, 20, 'E');                // 서쪽 승강기 문
  set(4, 18, 'V');                // 승강기 제어반
  many([[34, 2], [35, 2], [34, 3], [35, 3]], 'S');   // 비상계단으로 내려온 자리
  set(17, 11, 'M');
  many([[33, 12], [11, 1], [36, 21]], 'K');           // 퓨즈 3개
  many([[1, 1], [15, 4], [17, 1], [31, 1], [4, 9], [22, 13], [24, 9], [35, 13], [1, 21], [14, 18], [16, 21], [30, 21], [32, 18], [38, 18]], 'L');
  many([[3, 1], [5, 1], [3, 4], [5, 4], [19, 11], [20, 11], [7, 11], [30, 11], [31, 11], [34, 20], [10, 21], [26, 18], [28, 21]], 'b');
  many([[18, 10], [27, 2], [37, 20]], 'N');
  return done();
}

// ---------------- 지하 1층 영안실·보일러실 ----------------
// 승강기가 1층을 지나쳐 지하로 떨어졌다. 증기 밸브 3개를 잠가야 계단실 문이 열린다.
function floorB1() {
  const { fill, set, many, done } = grid();
  for (const [a, b] of [[1, 9], [11, 17], [19, 26], [28, 38]]) fill(a, 1, b, 5);
  fill(1, 7, 38, 8); fill(1, 14, 38, 15);
  for (const [a, b] of [[1, 6], [8, 14], [16, 23], [25, 31], [33, 38]]) fill(a, 10, b, 12);
  for (const [a, b] of [[1, 5], [7, 20], [22, 28], [30, 38]]) fill(a, 17, b, 21);
  for (const x of [5, 14, 22, 33]) set(x, 6, '.');                      // 북쪽 방 ↔ 북측 통로
  for (const x of [3, 11, 19, 20, 28, 35]) { set(x, 9, '.'); set(x, 13, '.'); }  // 가운데 방은 앞뒤로 뚫림
  for (const x of [3, 10, 17, 25, 34]) set(x, 16, '.');                // 남쪽 방 ↔ 남측 통로
  for (const x of [10, 18, 27]) set(x, 3, '.');                         // 북쪽 방끼리
  for (const x of [6, 21]) set(x, 19, '.');                             // 승강기 홀 → 주차 통로 → 냉동 창고
  for (const x of [11, 15]) for (const y of [18, 20]) set(x, y, '#');   // 주차 통로 기둥
  set(39, 19, 'E');                                                     // 계단실 방화문 (동쪽)
  many([[37, 1], [23, 11], [25, 21]], 'Q');                             // 증기 밸브 3개
  many([[2, 18], [3, 18], [2, 19], [3, 19]], 'S');                      // 떨어진 승강기
  set(13, 3, 'M');
  many([[1, 1], [2, 1], [3, 1], [4, 1], [6, 5], [8, 5], [19, 5], [26, 1], [1, 12], [14, 10], [16, 12], [31, 10], [7, 21], [20, 17], [22, 17], [38, 21], [30, 21]], 'L');
  many([[3, 3], [6, 3], [12, 1], [16, 1], [12, 5], [16, 5], [21, 2], [24, 4], [5, 11], [9, 11], [27, 11], [8, 17], [18, 21], [32, 18], [36, 18]], 'b');
  many([[7, 2], [30, 3], [26, 19]], 'N');
  return done();
}

// ---------------- 1층 로비 ----------------
// 기둥이 늘어선 넓은 로비 (기둥을 돌며 따돌리기)
function floor1() {
  const { fill, set, many, done } = grid();
  for (const [a, b] of [[1, 6], [8, 15], [17, 24], [26, 32], [34, 38]]) fill(a, 1, b, 4);
  for (const [a, b] of [[1, 10], [12, 19], [21, 28], [30, 38]]) fill(a, 18, b, 21);
  fill(1, 6, 38, 16);                                // 로비
  for (const x of [7, 15, 23, 31]) for (const y of [8, 13]) fill(x, y, x + 1, y + 1, '#');  // 기둥
  for (const x of [3, 11, 20, 29, 36]) set(x, 5, '.');
  for (const x of [5, 15, 24, 34]) set(x, 17, '.');
  for (const x of [17, 18, 19, 20, 21, 22]) set(x, 11, 'b');   // 안내 데스크
  set(24, 22, 'E');                // 정문 (남쪽)
  set(29, 1, 'A');                 // 경비실 셔터 스위치
  many([[2, 2], [3, 2], [2, 3], [3, 3]], 'S');       // 승강기에서 내린 자리
  set(5, 19, 'M');
  many([[1, 1], [8, 1], [15, 4], [24, 1], [32, 4], [38, 1], [1, 21], [10, 18], [12, 21], [28, 18], [38, 21], [1, 6], [38, 16]], 'L');
  many([[3, 19], [7, 19], [3, 21], [7, 21], [9, 21], [10, 3], [13, 3], [35, 3], [14, 19], [17, 20], [33, 20], [36, 20]], 'b');
  many([[27, 3], [11, 2], [20, 19]], 'N');
  return done();
}

// ---------------- 층 정의 ----------------
const NOTES = {
  0: [
    { t: '간호 일지 — 12월 23일', b: '7호실 환자가 또 시계를 본다. 밤마다 정확히 같은 시각에 깨어나서 "일곱 번째"라고 중얼거린다.\n원장님은 신경 쓰지 말라고 했다. 하지만 그 환자는 수술동에서 돌아온 뒤로 그림자가 이상하다.' },
    { t: '벽에 긁힌 낙서', b: '나가면 안 돼\n밖은 아직 그날이야\n03:07\n03:07\n03:07' },
    { t: '시설과 메모', b: '발전기 A(북동)와 배전반 B(남서)는 반드시 동시에 올릴 것.\n한쪽만 올리면 차단기가 튄다.\n비상구 잠금은 전원이 돌아오고 1분 뒤에 풀린다.' },
  ],
  1: [
    { t: '수술 기록 — 환자 7호', b: '수면 유도 실험 7회차.\n각성 후 시간 감각 상실. 7분 주기로 같은 행동을 반복함.\n주변 사람의 걸음걸이를 흉내 내기 시작함. 관찰 계속.' },
    { t: '의국 게시판', b: '[원장 지시]\n화재 당일 기록은 전부 폐기할 것.\n3층에 남은 인원은 "없음"으로 처리한다.' },
    { t: '당직 의사의 일기', b: '퓨즈를 뽑아 숨긴 건 나다.\n그것이 승강기를 타고 아래로 내려가면 안 되니까.\n하지만 3층에 아직 사람이 있다. 누군가 이걸 읽는다면, 퓨즈 세 개를 찾아 제어반에 끼워라.' },
  ],
  b1: [
    { t: '영안실 인수인계', b: '1999.12.24 03:40 — 3층에서 6구 인수.\n이름표는 붙어 있었는데, 아침에 보니 서랍이 7개 차 있었다.\n일곱 번째 서랍에는 이름표가 없다. 열지 말 것.' },
    { t: '보일러 기사 메모', b: '화재 이후 보일러 압력이 안 떨어진다.\n증기 밸브 셋(보일러실, 기계실, 냉동 창고)을 다 잠가야 계단실 방화문 잠금이 풀린다.\n밸브는 천천히 돌려야 한다. 그리고 소리가 엄청 난다.' },
    { t: '찢어진 수술 동의서', b: '환자 7호 — 보호자 없음.\n"7분만 지나면 다시 처음부터예요. 선생님도 그렇죠?"\n(아래쪽은 그을려서 읽을 수 없다)' },
  ],
  2: [
    { t: '경비 일지', b: '03:07 화재 신고 접수.\n03:09 정문 셔터 내림 — 원장 지시.\n위에 사람이 있다고 했다. 여섯 명. 셔터를 올리라는 무전이 계속 왔다.\n나는 올리지 않았다.' },
    { t: '원무과 서류', b: '3층 입원 환자 명단 — 6명.\n퇴원: 0명.\n사망: 6명. (사유: 화재)\n\n…명단의 이름들이 낯익다.' },
    { t: '접수대 위의 쪽지', b: '셔터 스위치는 경비실에 있어요.\n올리면 시끄러워요. 그게 들을 거예요.\n셔터가 다 올라갈 때까지 버티세요.' },
  ],
};

export const FLOORS = [
  {
    name: '3층 병동', kind: 'levers', rows: floor3(),
    rooms: [
      { n: '병실 301', r: [1, 1, 6, 4] }, { n: '병실 302', r: [8, 1, 14, 4] }, { n: '처치실', r: [16, 1, 22, 4] },
      { n: '병실 303', r: [24, 1, 30, 4] }, { n: '발전실', r: [32, 1, 38, 4] },
      { n: '계단실', r: [1, 9, 4, 13] }, { n: '병실 305', r: [6, 9, 12, 13] }, { n: '간호사실', r: [14, 9, 23, 13] },
      { n: '병실 306', r: [25, 9, 30, 13] }, { n: '비상계단 홀', r: [32, 9, 38, 13] },
      { n: '병실 307', r: [1, 18, 6, 21] }, { n: '배전실', r: [8, 18, 14, 21] }, { n: '린넨실', r: [16, 18, 22, 21] },
      { n: '영안 대기실', r: [24, 18, 30, 21] }, { n: '병실 310', r: [32, 18, 38, 21] },
    ],
    corr: [[6, 7, '북측 복도'], [15, 16, '남측 복도']], elev: [13, 5],
    events: { monsterWake: 40, elevator: 90, broadcast: 120, syncOpen: 180, fire: 187, collapse: 190, syncClose: 210, exitOpen: 240, sprinkler: 270 },
    intro: ['1장 — 3층 병동', '1999년 12월 24일, 백야병원. 새벽 3시가 되기 직전.\n계단실에서 눈을 떴다. 손전등은 켜져 있다.'],
    exitTo: '비상계단으로 내려간다…',
    leverLabel: { A: 'A · 발전실', B: 'B · 배전실' },
    exitSign: '비상구 EXIT', exitMap: '▶ EXIT', exitToast: ['비상구 개방', '동쪽 끝, 녹색 불빛'],
    broadcastText: '[구내방송] …코드 레드, 코드 레드… 3층 남측 복도… 직원은 즉시… 치이익—',
    notes: NOTES[0],
  },
  {
    name: '2층 수술동', kind: 'fuses', rows: floor2(),
    rooms: [
      { n: '회복실', r: [1, 1, 7, 4] }, { n: '소독실', r: [9, 1, 15, 4] }, { n: '중앙공급실', r: [17, 1, 23, 4] },
      { n: '의국', r: [25, 1, 31, 4] }, { n: '비상계단', r: [33, 1, 38, 4] },
      { n: '수술실 1', r: [4, 9, 11, 13] }, { n: '수술실 2', r: [13, 9, 22, 13] }, { n: '수술실 3', r: [24, 9, 35, 13] },
      { n: '승강기 홀', r: [1, 18, 6, 21] }, { n: '기계실', r: [8, 18, 14, 21] }, { n: '수술 대기실', r: [16, 18, 22, 21] },
      { n: '기록실', r: [24, 18, 30, 21] }, { n: '당직실', r: [32, 18, 38, 21] },
    ],
    corr: [[6, 7, '북측 복도'], [15, 16, '남측 복도']],
    events: { monsterWake: 20, broadcast: 60, blackout: 150, blackoutEnd: 175 },
    elevWait: 45,
    intro: ['2장 — 2층 수술동', '비상계단은 2층에서 무너져 끊겨 있었다.\n아래로 내려갈 길은 승강기뿐이다. 그런데 제어반에 퓨즈가 없다.'],
    exitTo: '승강기 문이 닫혔다. 1층 버튼을 눌렀는데… 멈추지 않는다.',
    exitSign: '승강기 ▼', exitMap: '◀ 승강기', exitToast: ['승강기 도착', '서쪽 승강기 홀 — 문이 열렸다'], doorColor: 0x8a8f92,
    broadcastText: '[구내방송] …2층 수술동… 7호 환자 격리 실패… 모든 직원은 승강기를 이용하지 말 것… 치익—',
    notes: NOTES[1],
  },
  {
    name: '지하 1층 영안실', kind: 'valves', rows: floorB1(), dark: true,
    rooms: [
      { n: '영안실', r: [1, 1, 9, 5] }, { n: '해부실', r: [11, 1, 17, 5] }, { n: '세탁실', r: [19, 1, 26, 5] }, { n: '보일러실', r: [28, 1, 38, 5] },
      { n: '창고', r: [1, 10, 6, 12] }, { n: '폐기물실', r: [8, 10, 14, 12] }, { n: '기계실', r: [16, 10, 23, 12] }, { n: '전기실', r: [25, 10, 31, 12] }, { n: '배관실', r: [33, 10, 38, 12] },
      { n: '승강기 홀', r: [1, 17, 5, 21] }, { n: '주차 통로', r: [7, 17, 20, 21] }, { n: '냉동 창고', r: [22, 17, 28, 21] }, { n: '계단실', r: [30, 17, 38, 21] },
    ],
    corr: [[7, 8, '북측 통로'], [14, 15, '남측 통로']], doorRows: [6, 9, 13, 16],
    events: { monsterWake: 15, broadcast: 40, blackout: 110, blackoutEnd: 130, quake: 200 },
    valveWait: 30, valveHold: 3,
    intro: ['3장 — 지하 1층 영안실', '승강기는 1층을 지나쳐 지하로 떨어졌다.\n증기가 계단실을 막고 있다. 여기는 형광등도 거의 다 죽었다.'],
    exitTo: '방화문이 열렸다. 계단을 올라간다…',
    exitSign: '계단 ▲ 1층', exitMap: '▶ 계단', exitToast: ['방화문이 열렸다', '동쪽 계단실 — 1층으로 올라가라'], doorColor: 0x6a3a2a,
    broadcastText: '[구내방송] …지하… 영안실… 서랍 7번은… 열지… 치이이익—',
    notes: NOTES.b1,
  },
  {
    name: '1층 로비', kind: 'shutter', rows: floor1(),
    rooms: [
      { n: '승강기 홀', r: [1, 1, 6, 4] }, { n: '원무과', r: [8, 1, 15, 4] }, { n: '약국', r: [17, 1, 24, 4] },
      { n: '경비실', r: [26, 1, 32, 4] }, { n: '화장실', r: [34, 1, 38, 4] },
      { n: '로비', r: [1, 6, 38, 16] },
      { n: '응급실', r: [1, 18, 10, 21] }, { n: '매점', r: [12, 18, 19, 21] }, { n: '정문 현관', r: [21, 18, 28, 21] }, { n: '수납', r: [30, 18, 38, 21] },
    ],
    corr: [], doorRows: [5, 17],
    events: { monsterWake: 12, broadcast: 30 },
    shutterWait: 40,
    intro: ['4장 — 1층 로비', '계단을 올라오자 로비다. 너무 조용하다.\n정문에는 셔터가 내려져 있다.'],
    leverLabel: { A: '정문 셔터 스위치' },
    exitSign: '정문 EXIT', exitMap: '▼ 정문', exitToast: ['정문이 열렸다', '남쪽 현관으로 나가라'], outsideColor: 0xfff4e0, lobbyLabel: true,
    broadcastText: '[구내방송] …정문 셔터는… 원장 지시로… 열지 마십시오… 열지… 마…',
    notes: NOTES[2],
  },
];

// ---------------- 현재 층 (바꿀 수 있는 live binding) ----------------
export let FLOOR_I = 0, FLOOR = FLOORS[0], MAP = FLOOR.rows, ROOMS = FLOOR.rooms, EVENTS = FLOOR.events;
export function setFloor(i) {
  FLOOR_I = Math.max(0, Math.min(FLOORS.length - 1, i | 0));
  FLOOR = FLOORS[FLOOR_I]; MAP = FLOOR.rows; ROOMS = FLOOR.rooms; EVENTS = FLOOR.events;
}

export const tile = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? '#' : MAP[y][x];
export const cellOf = v => Math.floor(v / CELL);
export const center = c => c * CELL + CELL / 2;
export const find = ch => { const o = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (MAP[y][x] === ch) o.push([x, y]); return o; };
// 숨을 수 있는 곳: 사물함(L), 침대·책상 밑(b)
export const isHideSpot = t => t === 'L' || t === 'b';

// 동적 상태: { collapsed, exitOpen, fire }
export function solid(x, y, st) {
  const t = tile(x, y);
  if (t === '#' || t === 'L' || t === 'b' || t === 'A' || t === 'B' || t === 'V' || t === 'Q') return true;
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

export const ENDING = [
  '셔터가 끝까지 올라갔다.',
  '밖은 눈이 내리고 있었다. 하늘이 하얗게 밝아 온다. 백야병원의 이름처럼.',
  '뒤를 돌아보자, 로비 시계가 03:07에서 멈춰 있었다.',
  '여섯 개의 이름. 원무과 서류의 명단. 우리는 그날 밤을 몇 번이나 걸었던 걸까.',
  '이번에는, 처음으로 아침이 왔다.',
];
