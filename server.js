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
  res.send(page(`<title>Party Pad</title><style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:16px;background:#1d1640;color:#fff;font:20px system-ui;text-align:center}a{padding:24px 32px;border:3px solid #fff;border-radius:16px;color:#fff;text-decoration:none}a.on{background:#ffd23f;color:#1d1640;border-color:#ffd23f}</style>
<h1>Party Pad</h1><a id="h" href="/host.html">Host display (PC/TV)</a><a id="c" href="/controller.html">Join as controller (phone)</a>
<script>document.getElementById(matchMedia('(pointer:coarse)').matches?'c':'h').className='on'</script>`));
});

// Runs INSIDE the game frame: turns messages from the host page into key events.
app.get('/bridge.user.js', (req, res) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  res.type('js').send(`// ==UserScript==
// @name         Party Pad bridge
// @version      1.0
// @match        *://*/*
// @grant        none
// ==/UserScript==
(function () {
  if (window.top === window) return;
  var codes = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Space: 32, Enter: 13, ShiftLeft: 16, ShiftRight: 16 };
  addEventListener('message', function (e) {
    var d = e.data;
    if (e.origin !== ${JSON.stringify(origin)} || !d || d.type !== 'partypad') return;
    var c = d.code, letter = /^(Key|Digit)/.test(c);
    var key = c.indexOf('Key') === 0 ? c[3].toLowerCase() : c.indexOf('Digit') === 0 ? c[5] : c === 'Space' ? ' ' : c.replace(/(Left|Right)$/, c.indexOf('Shift') === 0 ? '' : '$1');
    var num = letter ? c.charCodeAt(c.length - 1) : codes[c];
    var ev = new KeyboardEvent(d.down ? 'keydown' : 'keyup', { key: key, code: c, bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'keyCode', { get: function () { return num; } });
    Object.defineProperty(ev, 'which', { get: function () { return num; } });
    (document.querySelector('canvas') || document.body).dispatchEvent(ev);
  });
})();`);
});

// Built-in Tag game, so you can test the whole chain right after deploying.
app.get('/demo', (req, res) => res.send(page(`<style>body{margin:0;background:#111a2e}canvas{width:100vw;height:100vh;object-fit:contain}</style><canvas width="800" height="500"></canvas>
<script src="/bridge.user.js"></script><script>
const g=document.querySelector('canvas').getContext('2d'),down=new Set();let it=0,safe=0;
addEventListener('keydown',e=>down.add(e.code));addEventListener('keyup',e=>down.delete(e.code));
fetch('/games.json').then(r=>r.json()).then(list=>{
const ps=list[0].keys.map((k,i)=>({k,x:100+i*180,y:250,c:['#ff5d5d','#3fd0ff','#ffd23f','#7ee081'][i],on:false}));
(function loop(t){g.clearRect(0,0,800,500);
ps.forEach((p,i)=>{const k=p.k;if(Object.values(k).some(c=>down.has(c)))p.on=true;if(!p.on)return;
p.x=Math.max(0,Math.min(760,p.x+(down.has(k.right)-down.has(k.left))*4));p.y=Math.max(0,Math.min(460,p.y+(down.has(k.down)-down.has(k.up))*4));
const q=ps[it];if(i!==it&&q.on&&t>safe&&Math.abs(p.x-q.x)<40&&Math.abs(p.y-q.y)<40){it=i;safe=t+1000}
g.fillStyle=p.c;g.fillRect(p.x,p.y,40,40);g.fillStyle='#fff';g.font='18px system-ui';g.fillText('P'+(i+1)+(i===it?' is it':''),p.x,p.y-6)});
if(!ps[it].on){const n=ps.findIndex(p=>p.on);if(n>=0)it=n}
requestAnimationFrame(loop)})(0)});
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

  socket.on('host:game', gameId => {
    const room = rooms.get(socket.data.code);
    if (!room || !socket.data.host) return;
    room.game = gameId;
    socket.to(socket.data.code).emit('game', gameId);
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
