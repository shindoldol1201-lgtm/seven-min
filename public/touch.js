// 모바일 터치 조작: 왼쪽 = 이동 조이스틱, 오른쪽 = 드래그로 시점, 버튼
const g = window.__g;
const { me, keys } = g;
me.stick = { x: 0, y: 0 };

const root = document.createElement('div');
root.id = 'touch';
root.innerHTML = `
  <div id="tLook"></div>
  <div id="tMove"><div id="tBase"><div id="tKnob"></div></div></div>
  <div id="tBtns">
    <button data-b="cam" class="sm">캠코더</button>
    <button data-b="map" class="sm">도면</button>
    <button data-b="sensor" class="sm">감지기</button>
    <button data-b="flash" class="sm">손전등</button>
    <button data-b="crouch" class="sm">웅크리기</button>
    <button data-b="sprint">달리기</button>
    <button data-b="use" class="big">E</button>
  </div>
  <div id="tFly"><button data-b="up">▲</button><button data-b="down">▼</button></div>`;
document.body.appendChild(root);
const $ = id => document.getElementById(id);

// 이동 조이스틱 (왼쪽 절반 어디든 누른 곳이 중심)
let moveId = null, ox = 0, oy = 0;
const R = 55;
const base = $('tBase'), knob = $('tKnob');
$('tMove').addEventListener('touchstart', e => {
  e.preventDefault();
  const t = e.changedTouches[0]; if (moveId !== null) return;
  moveId = t.identifier; ox = t.clientX; oy = t.clientY;
  base.style.left = ox + 'px'; base.style.top = oy + 'px'; base.classList.add('on');
}, { passive: false });
function moveTouch(e) {
  for (const t of e.changedTouches) if (t.identifier === moveId) {
    let dx = t.clientX - ox, dy = t.clientY - oy; const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const m = Math.min(1, d / R), dead = m < .15 ? 0 : (m - .15) / .85;
    me.stick.x = d ? dx / Math.min(d, R) * dead : 0; me.stick.y = d ? -dy / Math.min(d, R) * dead : 0;
    // 끝까지 밀면 자동으로 달리기
    keys.AutoRun = d >= R * .98;
  }
}
function endMove(e) {
  for (const t of e.changedTouches) if (t.identifier === moveId) {
    moveId = null; me.stick.x = me.stick.y = 0; keys.AutoRun = false;
    knob.style.transform = ''; base.classList.remove('on');
  }
}
$('tMove').addEventListener('touchmove', e => { e.preventDefault(); moveTouch(e); }, { passive: false });
$('tMove').addEventListener('touchend', endMove); $('tMove').addEventListener('touchcancel', endMove);

// 시점 (오른쪽 드래그)
let lookId = null, lx = 0, ly = 0;
const SENS = 0.0055;
$('tLook').addEventListener('touchstart', e => {
  e.preventDefault(); const t = e.changedTouches[0]; if (lookId !== null) return;
  lookId = t.identifier; lx = t.clientX; ly = t.clientY;
}, { passive: false });
$('tLook').addEventListener('touchmove', e => {
  e.preventDefault();
  for (const t of e.changedTouches) if (t.identifier === lookId) {
    me.yaw -= (t.clientX - lx) * SENS; me.pitch = Math.max(-1.45, Math.min(1.45, me.pitch - (t.clientY - ly) * SENS));
    lx = t.clientX; ly = t.clientY;
  }
}, { passive: false });
const endLook = e => { for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null; };
$('tLook').addEventListener('touchend', endLook); $('tLook').addEventListener('touchcancel', endLook);

// 버튼
const map = document.getElementById('map');
root.querySelectorAll('button').forEach(b => {
  const k = b.dataset.b;
  const down = e => {
    e.preventDefault(); e.stopPropagation(); b.classList.add('on');
    if (navigator.vibrate) navigator.vibrate(8);
    switch (k) {
      case 'sprint': keys.Sprint = true; break;
      case 'up': keys.Space = true; break;
      case 'down': keys.ControlLeft = true; break;
      case 'use': g.interact(); break;
      case 'sensor': g.placeSensor(); break;
      case 'flash': if (me.alive) me.flash = !me.flash; break;
      case 'crouch': me.crouch = !me.crouch; break;
      case 'cam': me.cam = !me.cam; break;
      case 'map': map.classList.toggle('hidden'); if (!map.classList.contains('hidden')) g.drawMap(); break;
    }
  };
  const up = e => {
    e.preventDefault(); b.classList.remove('on');
    if (k === 'sprint') keys.Sprint = false; if (k === 'up') keys.Space = false; if (k === 'down') keys.ControlLeft = false;
  };
  b.addEventListener('touchstart', down, { passive: false });
  b.addEventListener('touchend', up); b.addEventListener('touchcancel', up);
});
map.addEventListener('touchstart', e => { e.preventDefault(); map.classList.add('hidden'); }, { passive: false });

// 상태 반영 (토글 버튼 표시, 게임 중일 때만 보이기)
const btn = k => root.querySelector(`[data-b="${k}"]`);
function sync() {
  requestAnimationFrame(sync);
  const run = g.game.phase === 'run';
  root.style.display = run ? '' : 'none';
  btn('flash').classList.toggle('act', me.flash);
  btn('crouch').classList.toggle('act', me.crouch);
  btn('cam').classList.toggle('act', me.cam);
  const ghost = !me.alive || me.escaped;
  $('tFly').style.display = run && ghost ? '' : 'none';
  btn('use').textContent = ghost ? '손자국' : 'E';
  btn('sprint').style.display = me.hidden || ghost ? 'none' : '';
  for (const k of ['cam', 'crouch', 'flash', 'sensor']) btn(k).style.display = ghost ? 'none' : '';
  if (keys.AutoRun && !keys.Sprint) keys.Sprint = 'auto';
  if (!keys.AutoRun && keys.Sprint === 'auto') keys.Sprint = false;
}
sync();

// 가로 화면 안내
const rot = document.createElement('div'); rot.id = 'rotate'; rot.innerHTML = '<div>📱↻</div>폰을 가로로 돌려 주세요';
document.body.appendChild(rot);
// 화면 꺼짐 방지
let wake = null;
async function keepAwake() { try { wake = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('touchend', () => { if (!wake && g.game.phase === 'run') keepAwake(); }, { once: false, passive: true });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake = null; });
