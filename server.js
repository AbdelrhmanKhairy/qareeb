// خادم الإشارة (signaling): يعرّف الأجهزة على بعضها ويمرّر رسائل WebRTC فقط.
// الملفات نفسها لا تمر من هنا أبدًا، بل تنتقل مباشرة بين الأجهزة.
const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const rooms = new Map(); // مفتاح الغرفة -> Map(id -> client)
const rid = () => Math.random().toString(36).slice(2, 10);
const send = (c, m) => c.ws.readyState === 1 && c.ws.send(JSON.stringify(m));
const pub = c => ({ id: c.id, name: c.name, device: c.device });

// غرفة بكود من 4 أرقام، أو غرفة تلقائية حسب عنوان الـ IP (نفس الشبكة).
// عناوين الشبكة المحلية كلها تُعامل كغرفة واحدة، عشان التجربة على اللاب والموبايل.
function roomKey(req, code) {
  if (/^\d{4}$/.test(code || '')) return 'code:' + code;
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
    .split(',')[0].trim().replace(/^::ffff:/, '');
  const local = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fe80|f[cd])/i.test(ip);
  return local ? 'ip:lan' : 'ip:' + ip;
}

wss.on('connection', (ws, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const c = {
    ws, id: rid(),
    name: (q.get('name') || 'جهاز').slice(0, 30),
    device: q.get('device') === 'phone' ? 'phone' : 'desktop',
  };
  c.room = roomKey(req, q.get('room'));
  const room = rooms.get(c.room) || new Map();
  rooms.set(c.room, room);

  send(c, { type: 'init', id: c.id, peers: [...room.values()].map(pub) });
  room.forEach(p => send(p, { type: 'peer-joined', peer: pub(c) }));
  room.set(c.id, c);

  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'signal') {
      const p = room.get(m.to);
      if (p) send(p, { type: 'signal', from: c.id, data: m.data });
    }
  });
  ws.on('close', () => {
    room.delete(c.id);
    room.forEach(p => send(p, { type: 'peer-left', id: c.id }));
    if (!room.size) rooms.delete(c.room);
  });
});

// فحص دوري لإزالة الاتصالات الميتة
setInterval(() => wss.clients.forEach(ws => {
  if (!ws.isAlive) return ws.terminate();
  ws.isAlive = false;
  ws.ping();
}), 30000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log('قريب يعمل على http://localhost:' + PORT));
