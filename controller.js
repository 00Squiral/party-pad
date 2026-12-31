const socket = io({ transports: ['websocket', 'polling'] });
const $ = id => document.getElementById(id);
let games = [], me = null, joined = null, current = null, lowest = 0;
const active = new Set();

$('room').value = new URLSearchParams(location.search).get('room') || '';
const gamesReady = fetch('/games.json').then(r => r.json()).then(l => games = l);

function set(action, state) {
  if (active.has(action) === state) return;
  state ? active.add(action) : active.delete(action);
  socket.emit('input', { action, state });
}
const releaseAll = () => [...active].forEach(a => set(a, false));

function join() {
  socket.emit('player:join', joined, async res => {
    $('error').textContent = res.error || '';
    if (res.error) return show(false);
    me = res.id;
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

function menu() {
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
  joystick: `<div id="stick"><div id="nub"></div></div>${fire}`,
  dpad: `<div class="cross">${key('up', '▲', '', 'grid-area:1/2')}${key('left', '◀', '', 'grid-area:2/1')}${key('right', '▶', '', 'grid-area:2/3')}${key('down', '▼', '', 'grid-area:3/2')}</div>${fire}`,
  racing: `<div class="row">${key('left', '◀')}${key('right', '▶')}</div><div class="col">${key('a', 'Fire', 'round')}${key('up', 'Gas', 'round')}${key('down', 'Brake')}</div>`
};

function render(id) {
  releaseAll();
  current = games.find(g => g.id === id) || null;
  $('pad').innerHTML = current ? layouts[current.controllerLayout] || layouts.dpad : 'Waiting for a game';
  menu();

  for (const b of $('pad').querySelectorAll('[data-a]')) {
    const press = on => e => { e.preventDefault(); b.classList.toggle('on', on); set(b.dataset.a, on); };
    b.onpointerdown = e => { b.setPointerCapture(e.pointerId); press(true)(e); };
    b.onpointerup = b.onpointercancel = b.onlostpointercapture = press(false);
  }

  const stick = $('stick');
  if (!stick) return;
  let finger = null;
  const move = (x, y) => {
    const d = Math.hypot(x, y), s = d > 60 ? 60 / d : 1;
    $('nub').style.transform = `translate(${x * s}px, ${y * s}px)`;
    set('left', x < -22); set('right', x > 22); set('up', y < -22); set('down', y > 22);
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
