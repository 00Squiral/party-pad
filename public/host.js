const socket = io({ transports: ['websocket', 'polling'] });
const $ = id => document.getElementById(id);
let games = [], players = [], game = null, created = false;
const frames = new Map(); // player id (0 = shared) -> iframe
const held = new Map();   // "playerId:action" -> { frame, code }

socket.on('connect', () => {
  if (created) return location.reload(); // server restarted or link dropped: new room
  const joinCode = new URLSearchParams(location.search).get('party');
  const open_ = code => {
    created = true;
    history.replaceState(null, '', '/host.html?party=' + code);
    $('code').textContent = code;
    $('url').textContent = 'Join at ' + location.host;
    if (window.QRCode) new QRCode($('qr'), { text: `${location.origin}/?room=${code}`, width: 140, height: 140 });
    $('invite').value = `${location.origin}/?room=${code}`;
  };
  if (!joinCode) return socket.emit('host:create', open_);
  socket.emit('host:join', joinCode, res => {
    if (res.error) { alert(res.error); return location.replace('/host.html'); }
    $('pname').value = res.name; $('public').checked = res.public;
    open_(res.code);
  });
});

const saveParty = () => socket.emit('host:party', { name: $('pname').value, public: $('public').checked });
$('pname').onchange = $('public').onchange = saveParty;
socket.on('party', p => { $('pname').value = p.name; $('public').checked = p.public; });
$('copy').onclick = () => {
  $('invite').select();
  navigator.clipboard?.writeText($('invite').value).catch(() => {});
  document.execCommand('copy');
  $('copy').textContent = 'Copied';
};
const goTo = code => { if (code.trim()) location.href = '/host.html?party=' + encodeURIComponent(code.trim().toUpperCase()); };
$('joinparty').onclick = () => {
  $('finder').hidden = !$('finder').hidden;
  socket.emit('party:list', list => {
    const open = list.filter(p => !p.screen);
    $('parties').replaceChildren(...open.map(p => {
      const b = document.createElement('button');
      b.textContent = `${p.name} (${p.players}/4)`;
      b.onclick = () => goTo(p.code);
      return b;
    }));
    if (!open.length) $('parties').textContent = 'No public parties are waiting for a screen.';
  });
};
$('usecode').onclick = () => goTo($('partycode').value);

fetch('/games.json').then(r => r.json()).then(list => {
  games = list;
  for (const g of games) {
    const b = document.createElement('button');
    const img = new Image();
    img.src = g.iconUrl; img.alt = '';
    b.append(img, g.title);
    b.onclick = () => start(g.id);
    $('library').append(b);
  }
});

function send(frame, code, down) {
  frame.contentWindow?.postMessage({ type: 'partypad', kind: 'key', code, down }, '*');
}

let playing = null; // ids in the current match, or null between matches
function sendRoster() {
  // A disconnected phone (most often a refresh) never counts as active, even between
  // matches: it only rejoins once it actually reconnects.
  const active = players.filter(p => (!playing || playing.has(p.id)) && p.connected !== false);
  socket.emit('queue', players.filter(p => !active.includes(p)).map(p => p.id));
  frames.forEach(f => f.contentWindow?.postMessage({ type: 'partypad', kind: 'players', players: active }, location.origin));
}
addEventListener('message', e => {
  if (e.origin !== location.origin) return;
  if (e.data?.kind === 'ready') sendRoster();
  if (e.data?.kind === 'busy') {
    if (!e.data.busy) playing = null;
    else if (!playing) playing = new Set(players.map(p => p.id));
    sendRoster();
  }
  if (e.data?.kind === 'result') socket.emit('result', e.data.results);
});

function release(playerId) {
  for (const [k, h] of held) {
    if (playerId && !k.startsWith(playerId + ':')) continue;
    send(h.frame, h.code, false);
    held.delete(k);
  }
}

function start(id) {
  release();
  socket.emit('result', null);
  playing = null;
  socket.emit('queue', []);
  game = games.find(g => g.id === id) || null;
  frames.forEach(x => x.remove());
  frames.clear();
  $('pop').hidden = game?.screenMode !== 'single' || game.iframeUrl.startsWith('/');
  $('stage').replaceChildren();
  $('stage').hidden = $('back').hidden = !game;
  $('lobby').hidden = !!game;
  if (game) sync();
  socket.emit('host:game', game?.id || null);
}
$('back').onclick = () => start(null);

// Add or remove frames without reloading the ones already playing.
function sync() {
  if (!game) return;
  const ids = game.screenMode === 'split' ? players.map(p => p.id) : [0];
  for (const [id, f] of frames) if (!ids.includes(id)) { f.remove(); frames.delete(id); }
  for (const id of ids) {
    if (frames.has(id)) continue;
    const f = document.createElement('iframe');
    f.src = game.iframeUrl;
    f.allow = 'autoplay; fullscreen';
    f.style.order = id;
    frames.set(id, f);
    $('stage').append(f);
  }
  const n = frames.size;
  $('stage').style.gridTemplateColumns = `repeat(${n === 3 ? 3 : n > 1 ? 2 : 1}, 1fr)`;
}

socket.on('players', list => {
  for (const p of players) {
    const now = list.find(x => x.id === p.id);
    // Gone entirely, or just went from connected to disconnected: either way they drop
    // out of the current match right away.
    if (!now || (p.connected !== false && now.connected === false)) { release(p.id); playing?.delete(p.id); }
  }
  players = list.sort((a, b) => a.id - b.id);
  $('players').replaceChildren(...[1, 2, 3, 4].map(id => {
    const p = players.find(x => x.id === id);
    const seat = document.createElement('span');
    seat.dataset.p = id;
    seat.className = p ? 'in' + (p.connected === false ? ' off' : '') : '';
    seat.textContent = p ? `P${id} ${p.name}` + (p.connected === false ? ' \u00b7 disconnected' : '') : 'Open seat';
    return seat;
  }));
  sync();
  sendRoster();
});

socket.on('select', id => start(id));

socket.on('input', ({ playerId, action, state }) => {
  if (!game) return;
  const split = game.screenMode === 'split';
  const map = game.keys[split ? 0 : (playerId - 1) % game.keys.length];
  const frame = frames.get(split ? playerId : 0);
  const code = map[action];
  if (!frame || !code) return;
  const k = `${playerId}:${action}`;
  state ? held.set(k, { frame, code }) : held.delete(k);
  send(frame, code, state);
});

$('pop').onclick = () => {
  release();
  const w = window.open(game.iframeUrl, 'partypad-game', 'width=1280,height=800');
  if (!w) return;
  frames.get(0)?.remove();
  frames.set(0, { contentWindow: w, popup: true, remove: () => w.close() });
};

// Player 1's trackpad drives a cursor on this screen.
let cx = innerWidth / 2, cy = innerHeight / 2;
socket.on('mouse', ({ dx, dy, click }) => {
  cx = Math.max(0, Math.min(innerWidth - 1, cx + dx));
  cy = Math.max(0, Math.min(innerHeight - 1, cy + dy));
  Object.assign($('cursor').style, { left: cx + 'px', top: cy + 'px' });
  $('cursor').hidden = false;
  const msg = { type: 'partypad', kind: 'mouse', click };
  const pop = frames.get(0)?.popup && frames.get(0);
  const el = document.elementFromPoint(cx, cy);
  const button = el?.closest('button, a');
  if (button) { if (click) button.click(); }
  else if (pop) pop.contentWindow.postMessage({ ...msg, x: cx / innerWidth, y: cy / innerHeight }, '*');
  else if (click && el?.tagName === 'IFRAME') {
    const r = el.getBoundingClientRect();
    el.contentWindow.postMessage({ ...msg, x: (cx - r.left) / r.width, y: (cy - r.top) / r.height }, '*');
  }
});
