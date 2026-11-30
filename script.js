const cv = document.getElementById('c'), ctx = cv.getContext('2d');
const statusEl = document.getElementById('status');
const W = 864, H = 324;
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
function arc(cx, cy, r, a0, a1, color, w, cap = 'round') {
  ctx.beginPath(); ctx.arc(cx, cy, r, rad(a0), rad(a1));
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = cap; ctx.stroke();
}
function line(p, q, color, w) {
  ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.stroke();
}
function text(s, x, y, size, color, bold = true, align = 'center') {
  ctx.font = `${bold ? 'bold ' : ''}${size}px -apple-system, "Noto Sans KR", "Malgun Gothic", sans-serif`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(s, x, y);
}
function rrect(x, y, w, h, r, stroke, fill, lw = 2) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function dot(x, y, r, color) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); }

/* ---------- 기어/RPM (GPS는 RPM을 주지 않아서 속도로 추정) ---------- */
const GEARS = [0, 12, 28, 46, 66, 88, 110, 132];
function gearRpm(v) {
  let g = 1;
  GEARS.forEach((lo, i) => { if (v >= lo) g = i + 1; });
  const lo = GEARS[g - 1], hi = g < 8 ? GEARS[g] : 170;
  const rpm = v > 1 ? 1300 + 2600 * ((v - lo) / (hi - lo)) : 800;
  return [g, rpm];
}

let blind = false;   // 사각지대 경고 (데모에서만)
const GS = 125, GE = 415;   // 링 각도 (아래가 열린 링)

function ring(cx, cy, R, frac, color, dotFrac) {
  arc(cx, cy, R, GS, GE, '#33363d', 9, 'round');
  if (frac > 0) arc(cx, cy, R, GS, GS + (GE - GS) * Math.min(frac, 1), color, 9, 'round');
  if (dotFrac != null) { const [x, y] = pt(cx, cy, GS + (GE - GS) * dotFrac, R); dot(x, y, 4, WHITE); }
}
function smallArc(cx, cy, r, frac, color) {
  arc(cx, cy, r, 62, 118, '#2c3036', 4, 'round');
  if (frac > 0) arc(cx, cy, r, 62, 62 + 56 * Math.min(frac, 1), color, 4, 'round');
}

/* ---------- 계기판 그리기 (실제 K8 화면 스타일) ---------- */
function draw() {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, W, H);
  const hx = W / 2;
  const [g, rpm] = gearRpm(speed);
  const cy = 150, R = 100;
  const lx = 165, rx = W - 165;

  // ----- 왼쪽: 속도 -----
  ring(lx, cy, R, speed / 200, ICE, hda ? 100 / 200 : null);
  text(String(Math.round(speed)), lx, cy - 6, 58, WHITE);
  text('km/h', lx, cy + 30, 14, '#cfd5e2', false);
  smallArc(lx, cy, R - 8, 0.8, '#e8ecf5');
  text('E', pt(lx, cy, 130, R - 28)[0], pt(lx, cy, 130, R - 28)[1], 12, '#cfd5e2', false);
  text('F', pt(lx, cy, 50, R - 28)[0], pt(lx, cy, 50, R - 28)[1], 12, '#cfd5e2', false);
  rrect(lx - 46, cy + 56, 9, 12, 2, null, GREEN);
  text('474km', lx + 6, cy + 62, 14, WHITE, true);

  // ----- 오른쪽: RPM -----
  const rcol = rpm > 6500 ? RED : '#ffb02e';
  ring(rx, cy, R, rpm / 8000, rcol, null);
  text((rpm / 1000).toFixed(1), rx, cy - 6, 58, WHITE);
  text('x1000 rpm', rx, cy + 30, 14, '#cfd5e2', false);
  smallArc(rx, cy, R - 8, 0.45, '#e8ecf5');
  text('C', pt(rx, cy, 130, R - 28)[0], pt(rx, cy, 130, R - 28)[1], 12, '#cfd5e2', false);
  text('H', pt(rx, cy, 50, R - 28)[0], pt(rx, cy, 50, R - 28)[1], 12, '#cfd5e2', false);
  // 온도계 아이콘
  line([rx, cy + 52], [rx, cy + 66], '#cfd5e2', 3); dot(rx, cy + 68, 4, '#cfd5e2');

  // ----- 가운데 위: 전조등 -----
  const hc = GREEN;
  ctx.beginPath(); ctx.arc(hx + 4, 32, 8, -Math.PI / 2, Math.PI / 2);
  ctx.strokeStyle = hc; ctx.lineWidth = 2; ctx.stroke();
  line([hx - 4, 27], [hx - 16, 25], hc, 2); line([hx - 4, 32], [hx - 16, 32], hc, 2); line([hx - 4, 37], [hx - 16, 39], hc, 2);

  // 제한속도 표지
  dot(hx - 120, 92, 15, '#f2f2f2');
  ctx.beginPath(); ctx.arc(hx - 120, 92, 14, 0, Math.PI * 2); ctx.strokeStyle = '#d42b2b'; ctx.lineWidth = 3; ctx.stroke();
  text('100', hx - 120, 92, 11, '#111');

  // HDA 줄
  const hc2 = hda ? GREEN : '#4a5060';
  text('HDA', hx - 70, 78, 9, hc2);
  rrect(hx - 92, 88, 24, 9, 3, null, hda ? '#7d8794' : '#3a3f4a');
  rrect(hx - 64, 88, 24, 9, 3, null, hda ? '#7d8794' : '#3a3f4a');
  text(hda ? '100' : '--', hx - 4, 92, 22, hda ? WHITE : '#4a5060');
  text('km/h', hx + 30, 96, 9, DIM, false);
  ctx.beginPath(); ctx.arc(hx + 60, 92, 6, 0, Math.PI * 2); ctx.strokeStyle = hc2; ctx.lineWidth = 2; ctx.stroke();
  line([hx + 78, 98], [hx + 82, 86], hc2, 2); line([hx + 94, 98], [hx + 90, 86], hc2, 2);

  // 내비게이션 바 (장식)
  rrect(hx - 96, 108, 192, 24, 6, null, '#2a2f36');
  ctx.beginPath(); ctx.moveTo(hx - 82, 113); ctx.lineTo(hx - 75, 121); ctx.lineTo(hx - 79, 121);
  ctx.lineTo(hx - 79, 127); ctx.lineTo(hx - 85, 127); ctx.lineTo(hx - 85, 121); ctx.lineTo(hx - 89, 121); ctx.closePath();
  ctx.fillStyle = ICE; ctx.fill();
  text('1.6km', hx - 66, 120, 13, WHITE, true, 'left');
  text('일산, 송추, 호원', hx - 20, 120, 12, '#cfd5e2', false, 'left');

  // 차선 화면
  const top = 165, bot = 262;
  const lc = hda ? GREEN : '#3c4452';
  line([hx - 42, bot], [hx - 8, top], lc, 3);
  line([hx + 42, bot], [hx + 8, top], lc, 3);
  if (hda) {
    rrect(hx - 9, 150, 18, 11, 3, '#8a929e', '#4b525d', 1.5);   // 앞차
  }
  // 내 차 (파란 차)
  rrect(hx - 20, 206, 40, 50, 11, null, '#4a9ae8');
  rrect(hx - 14, 214, 28, 15, 5, null, '#1c3a5e');
  rrect(hx - 12, 236, 24, 12, 4, null, '#3a86d4');
  rrect(hx - 18, 250, 7, 3, 1, null, '#ff4d4d'); rrect(hx + 11, 250, 7, 3, 1, null, '#ff4d4d');

  // 사각지대 경고 (왼쪽 거울 + 빨간 파동)
  rrect(hx - 130, 232, 56, 30, 12, null, '#4d525a');
  if (blind) {
    for (let i = 0; i < 3; i++) arc(hx - 52, 246, 10 + i * 8, 125, 235, '#e63b2e', 4, 'round');
  }

  // 하단 패널 (외기온 / 기어)
  rrect(hx - 118, 276, 236, 30, 8, null, '#20252c');
  text('4℃', hx - 84, 291, 13, WHITE);
  text((mode === 'idle' || speed < 1) ? 'P' : 'D', hx + 90, 291, 18, WHITE);

  // 우측 하단: 실제 주행 거리
  text(tripKm.toFixed(1) + 'km', W - 56, 300, 13, WHITE);

  if (mode === 'gps') text('GPS', W - 24, 16, 11, GREEN);
  else if (mode === 'demo') text('DEMO', W - 28, 16, 11, '#e6b800');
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
    blind = c > 10 && c < 13;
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
  blind = false;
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
