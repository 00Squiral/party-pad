const socket = io({ transports: ['websocket', 'polling'] });
const $ = id => document.getElementById(id);
let games = [], me = null, joined = null, current = null, lowest = 0;
const active = new Map(); // action -> controls holding it

$('room').value = new URLSearchParams(location.search).get('room') || '';
const gamesReady = fetch('/games.json').then(r => r.json()).then(l => games = l);

function set(action, on, source) {
  let held = active.get(action);
  if (on) {
    if (!held) { active.set(action, held = new Set()); socket.emit('input', { action, state: true }); navigator.vibrate?.(12); }
    held.add(source);
  } else if (held) {
    held.delete(source);
    if (!held.size) { active.delete(action); socket.emit('input', { action, state: false }); }
  }
}
function releaseAll() {
  for (const action of active.keys()) socket.emit('input', { action, state: false });
  active.clear();
}

function join() {
  socket.emit('player:join', joined, async res => {
    $('error').textContent = res.error || '';
    if (res.error) return show(false);
    me = res.id;
    showParty(res.party);
    $('play').dataset.p = me;
    await gamesReady;
    show(true);
    render(res.game);
  });
}
function show(playing) { $('join').hidden = playing; $('play').hidden = !playing; }

$('go').onclick = () => {
  joined = { code: $('room').value.trim(), name: $('name').value.trim() };
  document.documentElement.requestFullscreen?.().catch(() => {});
  join();
};
socket.on('connect', () => joined && join());
socket.on('disconnect', () => { active.clear(); $('status').textContent = 'Reconnecting'; });
socket.on('closed', () => { joined = null; active.clear(); show(false); $('error').textContent = 'The host left. Enter the new code.'; });
socket.on('players', list => { lowest = Math.min(...list.map(p => p.id)); if (me) menu(); });
socket.on('game', render);
socket.on('queue', position => {
  $('queue').hidden = !position;
  $('queue').textContent = position ? `In the queue (#${position}). You join the next round.` : '';
});
socket.on('result', r => {
  const box = $('result');
  box.hidden = !r;
  if (!r) return;
  box.className = r.won ? 'won' : 'lost';
  box.innerHTML = r.won ? 'YOU WIN!<small>Jump to play again</small>' : 'YOU LOSE<small>Jump to play again</small>';
  navigator.vibrate?.(r.won ? [80, 60, 80, 60, 200] : 500);
});

function menu() {
  $('track').hidden = me !== lowest;
  $('status').textContent = `You are P${me}` + (current ? `, playing ${current.title}` : '');
  $('menu').replaceChildren(...(me === lowest ? games.map(g => {
    const b = document.createElement('button');
    b.textContent = g.title;
    b.onclick = () => socket.emit('select', g.id);
    return b;
  }) : []));
}

const key = (a, label, extra = '', style = '') => `<button class="k ${extra}" data-a="${a}" style="${style}">${label}</button>`;
const fire = `<div class="col">${key('a', 'A', 'round')}${key('b', 'B', 'round')}</div>`;
const layouts = {
  tag: `<div id="stick"><div id="nub"></div></div>${key('up', 'JUMP', 'round jump')}`,
  test: `<div id="stick"><div id="nub"></div></div><div class="cross">${key('up', '▲', '', 'grid-area:1/2')}${key('left', '◀', '', 'grid-area:2/1')}${key('right', '▶', '', 'grid-area:2/3')}${key('down', '▼', '', 'grid-area:3/2')}</div><div class="row">${key('a', 'A', 'round')}${key('b', 'B', 'round')}</div>`,
  joystick: `<div id="stick"><div id="nub"></div></div>${fire}`,
  dpad: `<div class="cross">${key('up', '▲', '', 'grid-area:1/2')}${key('left', '◀', '', 'grid-area:2/1')}${key('right', '▶', '', 'grid-area:2/3')}${key('down', '▼', '', 'grid-area:3/2')}</div>${fire}`,
  racing: `<div class="row">${key('left', '◀')}${key('right', '▶')}</div><div class="col">${key('a', 'Fire', 'round')}${key('up', 'Gas', 'round')}${key('down', 'Brake')}</div>`
};

function render(id) {
  releaseAll();
  current = games.find(g => g.id === id) || null;
  $('pad').innerHTML = current ? layouts[current.controllerLayout] || layouts.dpad : 'Waiting for a game';
  menu();
  const down = $('pad').querySelector('[data-a="down"]');
  if (down) down.disabled = !current.keys[0].down;

  for (const b of $('pad').querySelectorAll('[data-a]')) {
    const press = on => e => { e.preventDefault(); b.classList.toggle('on', on); set(b.dataset.a, on, b); };
    b.onpointerdown = e => { b.setPointerCapture(e.pointerId); press(true)(e); };
    b.onpointerup = b.onpointercancel = b.onlostpointercapture = press(false);
  }

  const stick = $('stick');
  if (!stick) return;
  let finger = null;
  const move = (x, y) => {
    if (current.controllerLayout === 'tag') y = 0;
    const d = Math.hypot(x, y), s = d > 60 ? 60 / d : 1;
    $('nub').style.transform = `translate(${x * s}px, ${y * s}px)`;
    set('left', x < -10, stick); set('right', x > 10, stick); set('up', y < -22, stick); set('down', y > 22, stick);
  };
  const track = e => {
    if (e.pointerId !== finger) return;
    const r = stick.getBoundingClientRect();
    move(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
  };
  stick.onpointerdown = e => { finger = e.pointerId; stick.setPointerCapture(finger); track(e); };
  stick.onpointermove = track;
  stick.onpointerup = stick.onpointercancel = e => { if (e.pointerId === finger) { finger = null; move(0, 0); } };
}

addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => document.hidden && releaseAll());
for (const t of ['contextmenu', 'gesturestart', 'dblclick']) addEventListener(t, e => e.preventDefault());

let finger = null, last, travelled, since;
const track = $('track');
track.onpointerdown = e => { finger = e.pointerId; track.setPointerCapture(finger); last = e; travelled = 0; since = Date.now(); };
track.onpointermove = e => {
  if (e.pointerId !== finger) return;
  const dx = e.clientX - last.clientX, dy = e.clientY - last.clientY;
  last = e;
  travelled += Math.abs(dx) + Math.abs(dy);
  socket.emit('mouse', { dx: dx * 3, dy: dy * 3 });
};
track.onpointerup = e => {
  if (e.pointerId !== finger) return;
  finger = null;
  if (travelled < 10 && Date.now() - since < 350) socket.emit('mouse', { click: true });
};
track.onpointercancel = () => { finger = null; };

// Button size, remembered on this phone
const size = $('size');
const resize = v => $('pad').style.setProperty('--s', v);
try { size.value = localStorage.getItem('padSize') || 1; } catch {}
resize(size.value);
size.oninput = () => { resize(size.value); try { localStorage.setItem('padSize', size.value); } catch {} };

// QR scanner: live camera on https, a photo of the code on plain http
let stream = null;
const video = document.querySelector('#scanner video');
const loadQR = () => window.jsQR ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
  s.onload = ok; s.onerror = () => { s.remove(); no(); };
  document.head.append(s);
});
function read(source, w, h) {
  const k = Math.min(1, 900 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = w * k; c.height = h * k;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(source, 0, 0, c.width, c.height);
  const hit = window.jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  if (!hit) return false;
  let room;
  try { room = new URL(hit.data).searchParams.get('room'); } catch {}
  if (!room) return false;
  $('room').value = room;
  stopScan();
  $('error').textContent = '';
  $('name').focus();
  return true;
}
function stopScan() {
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  $('scanner').hidden = true;
}
function tick() {
  if (!stream) return;
  if (video.videoWidth && read(video, video.videoWidth, video.videoHeight)) return;
  setTimeout(tick, 150);
}
const ready = loadQR().catch(() => {});
$('scan').onclick = async () => {
  $('error').textContent = '';
  if (!window.isSecureContext || !navigator.mediaDevices) return $('photo').click();
  try {
    await loadQR();
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    video.srcObject = stream; $('scanner').hidden = false;
    await video.play(); tick();
  } catch { stopScan(); $('photo').click(); }
};
$('stop').onclick = stopScan;
$('photo').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await loadQR();
    const img = await createImageBitmap(file);
    if (!read(img, img.width, img.height)) $('error').textContent = 'No code found. Try again, closer.';
  } catch { $('error').textContent = 'Could not scan. Type the code instead.'; }
};

// Parties: create, browse public ones, share the link
let party = null;
function showParty(p) {
  party = p;
  $('partybar').hidden = !p;
  if (p) $('partyinfo').textContent = `${p.name} \u00b7 ${p.code}` + (p.screen ? '' : ' \u00b7 waiting for a TV: on it, tap "Join a party with this screen"');
}
socket.on('party', p => { if (me) showParty(p); });
const nick = () => $('name').value.trim();
function enter(code) {
  $('room').value = code;
  joined = { code, name: nick() };
  join();
}
$('create').onclick = () => socket.emit('party:create', { name: $('pname').value, public: $('public').checked }, res => {
  if (res.error) $('error').textContent = res.error; else enter(res.code);
});
function list() {
  socket.emit('party:list', all => {
    $('parties').replaceChildren(...all.map(p => {
      const b = document.createElement('button');
      b.textContent = `Join ${p.name} (${p.players}/4)`;
      b.disabled = p.players >= 4;
      b.onclick = () => enter(p.code);
      return b;
    }));
    if (!all.length) $('parties').textContent = 'No public parties right now.';
  });
}
$('browse').onclick = list;
$('share').onclick = async () => {
  const url = `${location.origin}/?room=${party.code}`;
  if (navigator.share) return navigator.share({ title: party.name, url }).catch(() => {});
  try { await navigator.clipboard.writeText(url); $('share').textContent = 'Copied'; }
  catch { prompt('Copy this link', url); }
};
