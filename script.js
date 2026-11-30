const cv = document.getElementById('c'), ctx = cv.getContext('2d');
const statusEl = document.getElementById('status');
const W = 800, H = 400;
const ICE = '#78c8ff', RED = '#eb3c37', GREEN = '#3cdc6e', WHITE = '#ebeef5', DIM = '#5f687a';
const START = 135, END = 405;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const scale = Math.min(innerWidth / W, (innerHeight - 90) / H);
  cv.style.width = W * scale + 'px';
  cv.style.height = H * scale + 'px';
  cv.width = W * scale * dpr;
  cv.height = H * scale * dpr;
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
}
addEventListener('resize', resize);
resize();

/* ---------- 상태 ---------- */
let mode = 'idle';        // idle | gps | demo
let targetSpeed = 0;      // km/h (GPS 또는 데모)
let speed = 0;            // 화면에 표시되는 부드러운 속도
let tripKm = 0, maxSpeed = 0;
let hda = false;
let laneOffset = 0;
let watchId = null, lastPos = null, wakeLock = null, lastFix = 0, gpsInfo = '';
let demoT = 0;

/* ---------- 그리기 도구 ---------- */
const rad = a => a * Math.PI / 180;
const pt = (cx, cy, a, r) => [cx + r * Math.cos(rad(a)), cy + r * Math.sin(rad(a))];
function arc(cx, cy, r, a0, a1, color, w) {
  ctx.beginPath(); ctx.arc(cx, cy, r, rad(a0), rad(a1));
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'butt'; ctx.stroke();
}
function line(p, q, color, w) {
  ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
}
function text(s, x, y, size, color, bold = true) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px -apple-system, "Noto Sans KR", "Malgun Gothic", sans-serif`;
  ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(s, x, y);
}
function rrect(x, y, w, h, r, stroke, fill, lw = 2) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

function gauge(cx, cy, R, val, vmax, step, div, unit, redfrom) {
  ctx.beginPath(); ctx.arc(cx, cy, R + 8, 0, Math.PI * 2);
  ctx.strokeStyle = '#1e2432'; ctx.lineWidth = 2; ctx.stroke();
  const aVal = START + (END - START) * Math.min(val, vmax) / vmax;
  arc(cx, cy, R - 9, START, END, '#1c2230', 6);
  arc(cx, cy, R - 9, START, aVal, ICE, 6);
  if (redfrom != null) {
    const aR = START + (END - START) * redfrom / vmax;
    arc(cx, cy, R - 9, aR, END, '#782323', 6);
    if (val > redfrom) arc(cx, cy, R - 9, aR, aVal, RED, 6);
  }
  let i = 0;
  for (let v = 0; v <= vmax; v += step, i++) {
    const a = START + (END - START) * v / vmax;
    const major = i % 2 === 0;
    const isRed = redfrom != null && v >= redfrom;
    const col = isRed ? RED : (major ? WHITE : DIM);
    line(pt(cx, cy, a, R - 18), pt(cx, cy, a, R - (major ? 34 : 27)), col, major ? 3 : 2);
    if (major) { const [tx, ty] = pt(cx, cy, a, R - 56); text(String(v / div), tx, ty, 15, isRed ? RED : WHITE); }
  }
  const tip = pt(cx, cy, aVal, R - 14), tail = pt(cx, cy, aVal + 180, 14);
  const l = pt(cx, cy, aVal + 90, 4), r = pt(cx, cy, aVal - 90, 4);
  ctx.beginPath(); ctx.moveTo(...tip); ctx.lineTo(...l); ctx.lineTo(...tail); ctx.lineTo(...r); ctx.closePath();
  ctx.fillStyle = (redfrom != null && val > redfrom) ? RED : '#ff783c'; ctx.fill();
  ctx.beginPath(); ctx.arc(cx, cy, 9, 0, Math.PI * 2);
  ctx.fillStyle = '#191e2a'; ctx.fill(); ctx.strokeStyle = WHITE; ctx.lineWidth = 2; ctx.stroke();
  text(unit, cx, cy + R * 0.45, 13, DIM);
}

/* ---------- 기어/RPM (GPS는 RPM을 주지 않아서 속도로 추정) ---------- */
const GEARS = [0, 12, 28, 46, 66, 88, 110, 132];
function gearRpm(v) {
  let g = 1;
  GEARS.forEach((lo, i) => { if (v >= lo) g = i + 1; });
  const lo = GEARS[g - 1], hi = g < 8 ? GEARS[g] : 170;
  const rpm = v > 1 ? 1300 + 2600 * ((v - lo) / (hi - lo)) : 800;
  return [g, rpm];
}

/* ---------- 계기판 그리기 ---------- */
function draw() {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#080a0e'; ctx.fillRect(0, 0, W, H);
  rrect(6, 6, W - 12, H - 12, 26, '#20263a', null);

  const [g, rpm] = gearRpm(speed);
  gauge(175, 205, 135, rpm, 8000, 500, 1000, 'x1000 rpm', 6500);
  gauge(625, 205, 135, speed, 240, 10, 1, 'km/h', null);

  const accent = hda ? GREEN : ICE;
  const chip = hda ? GREEN : '#464e60';
  rrect(335, 22, 130, 30, 15, chip, null);
  ctx.beginPath(); ctx.arc(356, 37, 8, 0, Math.PI * 2); ctx.strokeStyle = chip; ctx.lineWidth = 2; ctx.stroke();
  line([348, 37], [364, 37], chip, 2); line([356, 37], [356, 45], chip, 2);
  text(hda ? 'HDA ON' : 'HDA OFF', 412, 37, 14, chip);

  text(String(Math.round(speed)), 400, 100, 78, WHITE);
  text('km/h', 400, 148, 15, DIM);

  const gtxt = (mode === 'idle' || speed < 1) ? 'P' : 'D' + g;
  rrect(340, 168, 60, 32, 9, accent, null);
  text(gtxt, 370, 184, 20, accent);
  text(hda ? 'SMART' : 'COMFORT', 438, 184, 14, hda ? GREEN : DIM);

  // 미니 차선 화면
  const top = 222, bot = 330, vx = 400;
  const lc = hda ? GREEN : '#3c4456';
  line([vx - 52, bot], [vx - 52 * 0.16, top], lc, 3);
  line([vx + 52, bot], [vx + 52 * 0.16, top], lc, 3);
  for (let k = 0; k < 6; k++) {
    const p0 = (k + laneOffset) / 6, p1 = p0 + 0.07;
    if (p1 > 1) continue;
    const y0 = top + (bot - top) * Math.pow(p0, 1.6), y1 = top + (bot - top) * Math.pow(p1, 1.6);
    line([vx, y0], [vx, y1], hda ? '#8296aa' : '#5a6278', 1 + 3 * Math.pow(p0, 1.6));
  }
  if (hda) {
    rrect(392, 262, 16, 10, 3, null, '#464e60');
    ctx.fillStyle = RED; ctx.fillRect(394, 268, 3, 2); ctx.fillRect(403, 268, 3, 2);
    for (let i = 0; i < 3; i++) line([388, 278 + i * 5], [412, 278 + i * 5], GREEN, 2);
  }
  rrect(388, 316, 24, 16, 5, null, WHITE);

  // 하단 정보 (실제 주행 거리 / 최고 속도)
  text('TRIP ' + tripKm.toFixed(2) + ' km', 400, 350, 14, WHITE);
  text('MAX ' + Math.round(maxSpeed) + ' km/h', 400, 370, 12, DIM);

  // 연료/온도 (장식)
  text('E', 70, 355, 11, DIM); text('F', 130, 355, 11, DIM);
  rrect(80, 350, 40, 10, 3, null, '#1c2230'); rrect(80, 350, 32, 10, 3, null, ICE);
  text('C', 675, 355, 11, DIM); text('H', 735, 355, 11, DIM);
  rrect(685, 350, 40, 10, 3, null, '#1c2230'); rrect(685, 350, 23, 10, 3, null, '#5ac88c');

  // 모드 표시
  if (mode === 'gps') text('GPS', 770, 28, 11, GREEN);
  else if (mode === 'demo') text('DEMO', 765, 28, 11, '#e6b800');
}

/* ---------- 루프 ---------- */
let last = performance.now();
function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  if (mode === 'demo') {
    demoT += dt;
    const c = demoT % 24;
    let v;
    if (c < 8) v = 135 * (0.5 - 0.5 * Math.cos(Math.PI * c / 8));
    else if (c < 16) v = 135 + 4 * Math.sin((c - 8) * 1.5);
    else v = 135 * (1 - (0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, (c - 16) / 6))));
    targetSpeed = v;
    hda = c > 4 && c < 20;
    tripKm += v / 3600 * dt;
  }
  speed += (targetSpeed - speed) * Math.min(1, dt * 10);  // 바늘 반응 속도
  if (speed < 0.3 && targetSpeed === 0) speed = 0;
  if (speed > maxSpeed) maxSpeed = speed;
  laneOffset = (laneOffset + speed * dt * 0.012) % 1;
  draw();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/* ---------- GPS ---------- */
function haversine(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * toR, dLon = (b.longitude - a.longitude) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * toR) * Math.cos(b.latitude * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
async function lockScreen() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
}
function startGps() {
  if (!('geolocation' in navigator)) { statusEl.textContent = '이 기기/브라우저는 GPS를 지원하지 않아요.'; return; }
  stopAll();
  mode = 'gps'; hda = hda && false;
  statusEl.textContent = 'GPS 신호를 찾는 중... (실외에서 더 정확해요)';
  lockScreen();
  watchId = navigator.geolocation.watchPosition(pos => {
    const c = pos.coords, t = pos.timestamp;
    let v = null;
    if (c.speed != null && !isNaN(c.speed)) v = c.speed * 3.6;
    else if (lastPos) {
      const dt = (t - lastPos.t) / 1000;
      if (dt > 0.3) v = haversine(lastPos.c, c) / dt * 3.6;
    }
    if (lastPos) {
      const d = haversine(lastPos.c, c);
      if (v != null && v > 2 && d < 500) tripKm += d / 1000;
    }
    const now = performance.now();
    const gap = lastFix ? ((now - lastFix) / 1000).toFixed(1) : '-';
    lastFix = now;
    const src = (c.speed != null && !isNaN(c.speed)) ? '센서 속도' : '위치 계산';
    lastPos = { c: { latitude: c.latitude, longitude: c.longitude }, t };
    if (v != null) targetSpeed = v < 2 ? 0 : v;   // 2km/h 미만은 GPS 흔들림으로 보고 0 처리
    gpsInfo = 'GPS 작동 중 · ' + src + ' · 갱신 ' + gap + '초 · 정확도 ' + Math.round(c.accuracy) + 'm';
    statusEl.textContent = gpsInfo;
  }, err => {
    const msg = { 1: '위치 권한이 거부됐어요. 브라우저 설정에서 허용해 주세요.',
                  2: '위치를 가져올 수 없어요. 실외에서 다시 시도해 보세요.',
                  3: '위치 응답이 늦어요. 잠시 후 다시 시도해 주세요.' }[err.code] || 'GPS 오류가 났어요.';
    statusEl.textContent = msg; mode = 'idle'; targetSpeed = 0;
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  setBtns();
}
function stopAll() {
  if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
  lastPos = null; lastFix = 0; targetSpeed = 0; mode = 'idle';
}
function startDemo() { stopAll(); mode = 'demo'; demoT = 0; statusEl.textContent = '데모 모드 (실제 속도가 아니에요)'; setBtns(); }

/* ---------- 버튼 ---------- */
const bGps = document.getElementById('bGps'), bDemo = document.getElementById('bDemo'),
      bHda = document.getElementById('bHda'), bFull = document.getElementById('bFull');
function setBtns() {
  bGps.classList.toggle('on', mode === 'gps'); bGps.textContent = mode === 'gps' ? 'GPS 끄기' : 'GPS 시작';
  bDemo.classList.toggle('on', mode === 'demo'); bDemo.textContent = mode === 'demo' ? '데모 끄기' : '데모';
  bHda.classList.toggle('on', hda);
}
bGps.onclick = () => { if (mode === 'gps') { stopAll(); statusEl.textContent = 'GPS를 껐어요.'; setBtns(); } else startGps(); };
bDemo.onclick = () => { if (mode === 'demo') { stopAll(); statusEl.textContent = ''; setBtns(); } else startDemo(); };
bHda.onclick = () => { if (mode !== 'demo') { hda = !hda; } setBtns(); };
bFull.onclick = () => { const e = document.documentElement; (document.fullscreenElement ? document.exitFullscreen() : (e.requestFullscreen && e.requestFullscreen())); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && mode === 'gps') lockScreen(); });
setInterval(() => { if (mode === 'demo') setBtns(); }, 500);
setBtns();

// GPS 신호가 3초 넘게 안 오면 알려주기
setInterval(() => {
  if (mode === 'gps' && lastFix && performance.now() - lastFix > 3000) {
    statusEl.textContent = '⚠ GPS 신호가 늦어요 (' + Math.round((performance.now() - lastFix) / 1000) + '초째 업데이트 없음). 실외·하늘이 트인 곳에서 써 보세요.';
  }
}, 1000);
