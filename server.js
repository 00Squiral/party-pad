const express = require('express');
const http = require('http');
const { randomUUID } = require('crypto');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, { transports: ['websocket', 'polling'], pingInterval: 25000, pingTimeout: 60000 });
const rooms = new Map(); // code -> { host, name, public, game, players: Map<token, player> }

const page = body => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${body}`;

app.get('/', (req, res) => {
  if (req.query.room) return res.redirect('/controller.html?room=' + encodeURIComponent(req.query.room));
  res.send(page(`<title>Party Pad</title>
<link rel="stylesheet" href="/style.css">
<style>main{min-height:100vh;max-width:380px;margin:auto;padding:24px;display:grid;align-content:center;gap:18px;text-align:center}</style>
<main><h1>Party Pad</h1><p>One big screen. Up to four phones.</p><a class="btn" id="h" href="/host.html">Host on this screen</a><a class="btn" id="c" href="/controller.html">Join with this phone</a></main>
<script>document.getElementById(matchMedia('(pointer:coarse)').matches?'c':'h').classList.add('primary')</script>`));
});

// Runs INSIDE the game (and its nested frames): turns host messages into keys and clicks.
app.get('/bridge.user.js', (req, res) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  res.type('js').send(`// ==UserScript==
// @name         Party Pad bridge
// @version      3.0
// @match        *://*/*
// @grant        none
// ==/UserScript==
(function () {
  if (window.__partypad) return;
  window.__partypad = true;
  var HOST = ${JSON.stringify(origin)}, dot;
  var codes = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Space: 32, Enter: 13, ShiftRight: 16 };
  function trusted(e) {
    if (e.source === window || (e.source !== window.parent && e.source !== window.opener)) return false;
    var above = location.ancestorOrigins; // only frames that sit under your own site
    if (above && Array.prototype.indexOf.call(above, HOST) >= 0) return true;
    return e.origin === HOST || /^https:[/][/]([^/]+[.])?(poki[.]com|poki-gdn[.]com|play-games[.]com)$/.test(e.origin);
  }
  function fire(el, Type, name, opts) { el.dispatchEvent(new Type(name, opts)); }
  addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'partypad' || !trusted(e)) return;
    if (d.kind === 'key') {
      var c = d.code;
      var key = /^Key/.test(c) ? c[3].toLowerCase() : c === 'Space' ? ' ' : c.indexOf('Shift') === 0 ? 'Shift' : c;
      var num = /^Key/.test(c) ? c.charCodeAt(3) : codes[c];
      var ev = new KeyboardEvent(d.down ? 'keydown' : 'keyup', { key: key, code: c, bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'keyCode', { get: function () { return num; } });
      Object.defineProperty(ev, 'which', { get: function () { return num; } });
      (document.querySelector('canvas') || document.body).dispatchEvent(ev);
      Array.prototype.forEach.call(document.querySelectorAll('iframe'), function (f) { f.contentWindow.postMessage(d, '*'); });
      return;
    }
    if (d.kind !== 'mouse') return;
    var x = d.x * innerWidth, y = d.y * innerHeight;
    if (window.opener && window.top === window) {
      if (!dot) {
        dot = document.body.appendChild(document.createElement('div'));
        dot.style.cssText = 'position:fixed;width:16px;height:16px;margin:-8px;border-radius:50%;background:#ffd23f;border:2px solid #000;z-index:2147483647;pointer-events:none';
      }
      dot.style.left = x + 'px'; dot.style.top = y + 'px';
    }
    if (!d.click) return;
    var el = document.elementFromPoint(x, y);
    if (!el) return;
    if (el.tagName === 'IFRAME') {
      var r = el.getBoundingClientRect();
      el.contentWindow.postMessage({ type: 'partypad', kind: 'mouse', click: true, x: (x - r.left) / r.width, y: (y - r.top) / r.height }, '*');
      return;
    }
    var o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse' };
    fire(el, PointerEvent, 'pointerdown', o); fire(el, MouseEvent, 'mousedown', o);
    setTimeout(function () { fire(el, PointerEvent, 'pointerup', o); fire(el, MouseEvent, 'mouseup', o); fire(el, MouseEvent, 'click', o); }, 60);
  });
})();`);
});

// Key test: shows every key and trackpad click that reaches the game frame.
app.get('/demo', (req, res) => res.send(page(`<style>body{margin:0;padding:24px;background:radial-gradient(circle at top,#1c2541,#0b0f1c);min-height:100vh;color:#fff;font:600 18px system-ui;text-align:center}
#pads{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px;max-width:1200px;margin:24px auto}
.card{background:#ffffff12;border:1px solid #ffffff30;border-top:5px solid var(--c);border-radius:24px;padding:18px}
.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;align-items:center}
.grid span{aspect-ratio:1;display:grid;place-items:center;border-radius:50%;background:#ffffff1c;font-size:18px}
.grid span.on{background:var(--c);transform:scale(1.18);box-shadow:0 0 24px var(--c)}
[data-a=up]{grid-area:1/2}[data-a=left]{grid-area:2/1}[data-a=right]{grid-area:2/3}[data-a=down]{grid-area:3/2}[data-a=a]{grid-area:2/5}[data-a=b]{grid-area:3/4}</style>
<h1>Controller test</h1><p>Press any button on a phone and watch it light up.</p><div id="pads"></div>
<script src="/bridge.user.js"></script><script>
const chips={},icon={up:'\u25b2',down:'\u25bc',left:'\u25c0',right:'\u25b6',a:'A',b:'B'},colors=['#e63946','#3a86ff','#ffbe0b','#38b000'];
fetch('/games.json').then(r=>r.json()).then(list=>list.find(g=>g.id==='demo').keys.forEach((set,i)=>{
const card=document.createElement('div');card.className='card';card.style.setProperty('--c',colors[i]);card.innerHTML='<h2>Player '+(i+1)+'</h2><div class="grid"></div>';
for(const [a,code] of Object.entries(set)){const s=document.createElement('span');s.dataset.a=a;s.textContent=icon[a];card.lastChild.append(s);chips[code]=s}
document.getElementById('pads').append(card)}));
addEventListener('keydown',e=>chips[e.code]?.classList.add('on'));
addEventListener('keyup',e=>chips[e.code]?.classList.remove('on'));
</script>`)));

app.use(express.static('public'));

// A player entry is keyed by a token the player's phone keeps in localStorage, not by
// socket id, so the same slot can be found again after a refresh drops the socket.
const roster = room => [...room.players.values()].map(p => ({ id: p.id, name: p.name, connected: p.connected !== false }));
const playerBySocket = (room, id) => room && [...room.players.values()].find(p => p.socketId === id);

const newCode = () => {
  let code;
  do code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random() * 32 | 0]).join('');
  while (rooms.has(code));
  return code;
};
const clean = (value, max = 24) => String(value || '').trim().slice(0, max);
const sameName = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const online = room => roster(room).filter(p => p.connected);
const info = (code, room) => ({ code, name: room.name, public: room.public, screen: !!room.host, players: room.players.size });

// A room with nobody in it (no screen, no player - not even a disconnected one still
// inside its grace period) is abandoned and gets cleaned up after a couple of minutes.
const ABANDON_MS = 120000;
const sweepRoom = code => {
  const r = rooms.get(code);
  if (r && !r.host && !r.players.size) rooms.delete(code);
};

io.on('connection', socket => {
  // Give up this phone's seat for good. An empty party with no TV is removed at once.
  const leave = () => {
    const { code, token } = socket.data, room = rooms.get(code);
    if (!token) return;
    const p = room?.players.get(token);
    socket.leave(code);
    socket.data = {};
    if (!p) return;
    clearTimeout(p.dropTimer);
    room.players.delete(token);
    io.to(code).emit('players', roster(room));
    sweepRoom(code);
  };
  socket.on('player:leave', reply => { leave(); if (typeof reply === 'function') reply(); });
  socket.on('party:create', (msg, reply) => {
    if (typeof reply !== 'function') return;
    if (rooms.size >= 500) return reply({ error: 'Server is busy. Try again later.' });
    const name = clean(msg?.name);
    // Only names visible in the public party list need to stay unique - a private
    // party's name is never shown next to anyone else's.
    if (name && [...rooms.values()].some(r => r.public && sameName(r.name, name)))
      return reply({ error: 'That party name is already taken. Try another.' });
    const code = newCode();
    rooms.set(code, { host: null, name: name || 'Party ' + code, public: !!msg?.public, game: null, players: new Map() });
    setTimeout(() => sweepRoom(code), ABANDON_MS).unref?.();
    reply({ code });
  });
  socket.on('party:list', reply => {
    if (typeof reply === 'function') reply([...rooms].filter(([, r]) => r.public && (r.host || online(r).length)).slice(0, 30).map(([c, r]) => info(c, r)));
  });
  // A TV joins an existing party as its screen.
  socket.on('host:join', (value, reply) => {
    const code = clean(value?.code ?? value).toUpperCase(), room = rooms.get(code);
    if (typeof reply !== 'function') return;
    if (socket.data.code) return reply({ error: 'This screen is already in a party.' });
    if (!room) return reply({ error: 'No party with that code.', gone: true });
    // The same TV coming back after a dropped connection takes its place again.
    if (room.host && (!value?.key || value.key !== room.key)) return reply({ error: 'That party already has a screen.' });
    room.key = clean(value?.key, 64);
    room.host = socket.id;
    socket.data = { code, host: true };
    socket.join(code);
    reply(info(code, room));
    socket.emit('players', roster(room));
    io.to(code).emit('party', info(code, room));
  });
  socket.on('host:party', msg => {
    const room = rooms.get(socket.data.code);
    if (!room || !socket.data.host) return;
    const name = clean(msg?.name);
    const taken = name && [...rooms].some(([c, r]) => c !== socket.data.code && r.public && sameName(r.name, name));
    if (!taken) room.name = name || 'Party ' + socket.data.code;
    room.public = !!msg?.public;
    io.to(socket.data.code).emit('party', info(socket.data.code, room));
  });

  socket.on('host:create', (msg, reply) => {
    if (typeof msg === 'function') reply = msg;
    if (typeof reply !== 'function' || socket.data.code) return;
    const code = newCode();
    rooms.set(code, { host: socket.id, key: clean(msg?.key, 64), name: 'Party ' + code, public: false, game: null, players: new Map() });
    socket.data = { code, host: true };
    socket.join(code);
    reply(code);
  });

  socket.on('player:join', (msg, reply) => {
    if (typeof reply !== 'function') return;
    if (socket.data.host) return reply({ error: 'This screen is hosting.' });
    leave(); // switching parties
    const code = String(msg?.code || '').toUpperCase();
    const room = rooms.get(code);
    if (!room) return reply({ error: 'No party with that code.' });
    const token = typeof msg?.token === 'string' ? msg.token.slice(0, 64) : '';
    const name = clean(msg?.name, 14);

    // A phone carrying a token from its last visit here (typically after a refresh)
    // gets its old seat back instead of taking a new one.
    const again = token && room.players.get(token);
    if (again) {
      clearTimeout(again.dropTimer);
      if (again.socketId && again.socketId !== socket.id) io.to(again.socketId).emit('closed', 'You opened this party in another tab.');
      again.connected = true;
      again.socketId = socket.id;
      if (name) again.name = name;
      socket.data = { code, token };
      socket.join(code);
      reply({ id: again.id, token, game: room.game, party: info(code, room) });
      io.to(code).emit('players', roster(room));
      return;
    }

    // Seats of phones that dropped are handed on if the name or the room is needed.
    for (const [t, p] of room.players) if (!p.socketId && (sameName(p.name, name) || room.players.size >= 4)) { clearTimeout(p.dropTimer); room.players.delete(t); }
    if (name && roster(room).some(p => sameName(p.name, name)))
      return reply({ error: 'That nickname is taken in this party.' });

    const taken = roster(room).map(p => p.id);
    const id = [1, 2, 3, 4].find(n => !taken.includes(n));
    if (!id) return reply({ error: 'This room is full (4 players).' });
    const newToken = randomUUID();
    room.players.set(newToken, { id, name: name || 'Player ' + id, socketId: socket.id, connected: true });
    socket.data = { code, token: newToken };
    socket.join(code);
    reply({ id, token: newToken, game: room.game, party: info(code, room) });
    io.to(code).emit('players', roster(room));
  });

  socket.on('input', msg => {
    const room = rooms.get(socket.data.code);
    const p = playerBySocket(room, socket.id);
    if (p && ['up', 'down', 'left', 'right', 'a', 'b'].includes(msg?.action)) io.to(room.host).emit('input', { playerId: p.id, action: String(msg?.action), state: !!msg?.state });
  });

  socket.on('select', gameId => {
    const room = rooms.get(socket.data.code);
    const p = playerBySocket(room, socket.id);
    const first = room && Math.min(...online(room).map(x => x.id));
    if (p && p.id === first) io.to(room.host).emit('select', String(gameId));
  });

  socket.on('mouse', m => {
    const room = rooms.get(socket.data.code);
    const p = playerBySocket(room, socket.id);
    if (p && p.id === Math.min(...online(room).map(x => x.id)))
      io.to(room.host).emit('mouse', { dx: Number(m?.dx) || 0, dy: Number(m?.dy) || 0, click: !!m?.click });
  });

  socket.on('host:game', gameId => {
    const room = rooms.get(socket.data.code);
    if (!room || !socket.data.host) return;
    room.game = gameId;
    socket.to(socket.data.code).emit('game', gameId);
  });

  socket.on('queue', ids => {
    const room = rooms.get(socket.data.code);
    if (!room || !socket.data.host || !Array.isArray(ids)) return;
    for (const p of room.players.values()) if (p.socketId) io.to(p.socketId).emit('queue', ids.indexOf(p.id) + 1);
  });

  socket.on('result', results => {
    const room = rooms.get(socket.data.code);
    if (!room || !socket.data.host) return;
    for (const p of room.players.values()) {
      if (!p.socketId) continue;
      const r = Array.isArray(results) && results.find(x => x?.id === p.id);
      io.to(p.socketId).emit('result', r ? { won: !!r.won } : null);
    }
  });

  socket.on('disconnect', () => {
    const { code, host, token } = socket.data;
    const room = rooms.get(code);
    if (!room) return;
    if (host) {
      if (room.host !== socket.id) return; // a newer connection already took over
      // The party outlives its screen: phones stay in it and wait for a new one,
      // whether this party was phone-made or created on the TV itself. Only if no
      // screen ever comes back, and nobody is left, does the party get cleaned up.
      room.host = null;
      room.game = null;
      socket.to(code).emit('game', null);
      socket.to(code).emit('result', null);
      socket.to(code).emit('party', info(code, room));
      setTimeout(() => sweepRoom(code), ABANDON_MS).unref?.();
      return;
    }
    const p = token && room.players.get(token);
    if (!p || p.socketId !== socket.id) return;
    // Looks the same whether it's a refresh or a real disconnect: keep the seat, show
    // them as disconnected, and only give it up if they never come back.
    p.connected = false;
    p.socketId = null;
    io.to(code).emit('players', roster(room));
    clearTimeout(p.dropTimer);
    p.dropTimer = setTimeout(() => {
      const r = rooms.get(code);
      const cur = r?.players.get(token);
      if (cur && !cur.connected) {
        r.players.delete(token);
        io.to(code).emit('players', roster(r));
      }
      sweepRoom(code);
    }, ABANDON_MS);
    p.dropTimer.unref?.();
  });
});

server.listen(PORT, () => console.log('Listening on ' + PORT));
