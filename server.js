const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, { transports: ['websocket', 'polling'] });
const rooms = new Map(); // code -> { host, game, players: Map }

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
app.get('/demo', (req, res) => res.send(page(`<style>body{margin:0;padding:24px;background:#000;color:#fff;font:18px system-ui;text-align:center}
#keys,#log{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin:16px 0}
span{background:#2c2c2e;border-radius:12px;padding:10px 16px;min-width:64px}#keys span.on{background:#0a84ff}#log span{font-size:14px;opacity:.8}</style>
<h2>Key test</h2><p>Press any button on a phone. A key lights up while it is held.</p><div id="keys"></div><h3>Latest keystrokes</h3><div id="log"></div>
<script src="/bridge.user.js"></script><script>
const chips={},$=id=>document.getElementById(id);
function chip(text,box){const s=document.createElement('span');s.textContent=text;$(box).append(s);return s}
function log(text){const s=chip(text,'log');$('log').prepend(s);while($('log').children.length>12)$('log').lastChild.remove()}
fetch('/games.json').then(r=>r.json()).then(list=>list.find(g=>g.id==='demo').keys.forEach((set,i)=>Object.values(set).forEach(code=>{chips[code]=chip('P'+(i+1)+' '+code.replace('Key',''),'keys')})));
addEventListener('keydown',e=>{chips[e.code]?.classList.add('on');log(e.code+' down')});
addEventListener('keyup',e=>{chips[e.code]?.classList.remove('on');log(e.code+' up')});
addEventListener('click',e=>log('click '+Math.round(e.clientX)+', '+Math.round(e.clientY)));
</script>`)));

app.use(express.static('public'));

const roster = room => [...room.players.values()];

io.on('connection', socket => {
  socket.on('host:create', reply => {
    if (typeof reply !== 'function' || socket.data.code) return;
    let code;
    do code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random() * 32 | 0]).join('');
    while (rooms.has(code));
    rooms.set(code, { host: socket.id, game: null, players: new Map() });
    socket.data = { code, host: true };
    socket.join(code);
    reply(code);
  });

  socket.on('player:join', (msg, reply) => {
    if (typeof reply !== 'function' || socket.data.code) return;
    const code = String(msg?.code || '').toUpperCase();
    const room = rooms.get(code);
    if (!room) return reply({ error: 'No room with that code. Check the TV.' });
    const taken = roster(room).map(p => p.id);
    const id = [1, 2, 3, 4].find(n => !taken.includes(n));
    if (!id) return reply({ error: 'This room is full (4 players).' });
    room.players.set(socket.id, { id, name: String(msg.name || '').slice(0, 14) || 'Player ' + id });
    socket.data = { code };
    socket.join(code);
    reply({ id, game: room.game });
    io.to(code).emit('players', roster(room));
  });

  socket.on('input', msg => {
    const room = rooms.get(socket.data.code);
    const p = room?.players.get(socket.id);
    if (p) io.to(room.host).emit('input', { playerId: p.id, action: String(msg?.action), state: !!msg?.state });
  });

  socket.on('select', gameId => {
    const room = rooms.get(socket.data.code);
    const p = room?.players.get(socket.id);
    const first = room && Math.min(...roster(room).map(x => x.id));
    if (p && p.id === first) io.to(room.host).emit('select', String(gameId));
  });

  socket.on('mouse', m => {
    const room = rooms.get(socket.data.code);
    const p = room?.players.get(socket.id);
    if (p && p.id === Math.min(...roster(room).map(x => x.id)))
      io.to(room.host).emit('mouse', { dx: Number(m?.dx) || 0, dy: Number(m?.dy) || 0, click: !!m?.click });
  });

  socket.on('host:game', gameId => {
    const room = rooms.get(socket.data.code);
    if (!room || !socket.data.host) return;
    room.game = gameId;
    socket.to(socket.data.code).emit('game', gameId);
  });

  socket.on('result', results => {
    const room = rooms.get(socket.data.code);
    if (!room || !socket.data.host) return;
    for (const [sid, p] of room.players) {
      const r = Array.isArray(results) && results.find(x => x?.id === p.id);
      io.to(sid).emit('result', r ? { won: !!r.won } : null);
    }
  });

  socket.on('disconnect', () => {
    const { code, host } = socket.data;
    const room = rooms.get(code);
    if (!room) return;
    if (host) {
      rooms.delete(code);
      socket.to(code).emit('closed');
    } else {
      room.players.delete(socket.id);
      io.to(code).emit('players', roster(room));
    }
  });
});

server.listen(PORT, () => console.log('Listening on ' + PORT));
