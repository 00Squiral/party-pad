const socket = io({ transports: ['websocket', 'polling'] });
const $ = id => document.getElementById(id);
let games = [], players = [], game = null, created = false;
const frames = new Map(); // player id (0 = shared) -> iframe
const held = new Map();   // "playerId:action" -> { frame, code }

socket.on('connect', () => {
  if (created) return location.reload(); // server restarted or link dropped: new room
  socket.emit('host:create', code => {
    created = true;
    $('code').textContent = code;
    $('url').textContent = 'Join at ' + location.host;
    if (window.QRCode) new QRCode($('qr'), { text: `${location.origin}/?room=${code}`, width: 140, height: 140 });
  });
});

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
  frame.contentWindow?.postMessage({ type: 'partypad', code, down }, '*');
}

function release(playerId) {
  for (const [k, h] of held) {
    if (playerId && !k.startsWith(playerId + ':')) continue;
    send(h.frame, h.code, false);
    held.delete(k);
  }
}

function start(id) {
  release();
  game = games.find(g => g.id === id) || null;
  frames.clear();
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
  for (const p of players) if (!list.some(x => x.id === p.id)) release(p.id);
  players = list.sort((a, b) => a.id - b.id);
  $('players').replaceChildren(...(players.length ? players.map(p => {
    const s = document.createElement('span');
    s.textContent = `P${p.id} ${p.name}`;
    return s;
  }) : ['Waiting for players']));
  sync();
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
