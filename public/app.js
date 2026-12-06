'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rid = () => Math.random().toString(36).slice(2, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const ICON = {
  phone: '<svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg>',
  desktop: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/></svg>',
};
const LABEL = { waiting: 'في انتظار القبول', offered: 'يريد إرسال هذا الملف', sending: 'جارٍ الإرسال',
  receiving: 'جارٍ الاستلام', done: 'تم', rejected: 'تم الرفض', failed: 'فشل النقل' };
const ACTIVE = ['waiting', 'offered', 'sending', 'receiving'];

const device = /Android|iPhone|iPad|Mobi/i.test(navigator.userAgent) ? 'phone' : 'desktop';
const room = ((new URLSearchParams(location.search).get('room') || '').match(/^\d{4}$/) || [''])[0];
const ANI = ['نمر', 'صقر', 'فهد', 'غزال', 'نسر', 'أسد', 'ذئب', 'جمل'];
const ADJ = ['سريع', 'هادئ', 'شجاع', 'ذكي', 'خفيف', 'لامع', 'قوي', 'ماهر'];
const pick = a => a[Math.floor(Math.random() * a.length)];
let myName = (store.get('qareeb-name') || '').trim();

let ws, myId = '';
const peers = new Map();   // id -> {id, name, device}
const conns = new Map();   // id -> {pc, dc, ready, resolve, queue}
const items = [];          // سجل النقل والرسائل (الأحدث أولًا)
const out = new Map();     // id العرض -> {file, t, peerId}
const incoming = new Map();// peerId:id -> t
const current = new Map(); // peerId -> t الجاري استلامه
const chain = new Map();   // peerId -> Promise لتسلسل الإرسال

/* ---------- الاتصال بخادم الإشارة ---------- */
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws?name=${encodeURIComponent(myName)}&device=${device}${room ? '&room=' + room : ''}`);
  ws.onopen = () => setStatus(true);
  ws.onmessage = e => handle(JSON.parse(e.data));
  ws.onclose = () => { setStatus(false); [...peers.keys()].forEach(dropConn); peers.clear(); renderPeers(); setTimeout(connect, 2000); };
}
function handle(m) {
  if (m.type === 'init') { myId = m.id; peers.clear(); m.peers.forEach(p => peers.set(p.id, p)); renderPeers(); }
  else if (m.type === 'peer-joined') { peers.set(m.peer.id, m.peer); renderPeers(); }
  else if (m.type === 'peer-left') { peers.delete(m.id); dropConn(m.id); renderPeers(); }
  else if (m.type === 'signal') onSignal(m.from, m.data);
}
const sig = (to, data) => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'signal', to, data }));

/* ---------- WebRTC ---------- */
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
function makePC(id) {
  const c = { pc: new RTCPeerConnection(ICE), dc: null, ready: null, resolve: null, queue: [] };
  conns.set(id, c);
  c.pc.onicecandidate = e => e.candidate && sig(id, { ice: e.candidate });
  c.pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(c.pc.connectionState)) dropConn(id); };
  c.pc.ondatachannel = e => setupDC(id, e.channel);
  return c;
}
function setupDC(id, dc) {
  const c = conns.get(id); if (!c) return;
  dc.binaryType = 'arraybuffer';
  c.dc = dc;
  dc.onopen = () => c.resolve && c.resolve(dc);
  dc.onclose = () => dropConn(id);
  dc.onmessage = e => onData(id, e.data);
}
function dropConn(id) {
  const c = conns.get(id);
  if (c) { conns.delete(id); try { c.pc.close(); } catch {} }
  items.forEach(t => { if (t.peerId === id && ACTIVE.includes(t.state)) t.state = 'failed'; });
  renderT();
}
function getChannel(id) {
  const c0 = conns.get(id);
  if (c0 && c0.dc && c0.dc.readyState === 'open') return Promise.resolve(c0.dc);
  if (c0 && c0.ready) return c0.ready;
  const c = makePC(id);
  c.ready = new Promise(async (res, rej) => {
    c.resolve = res;
    setTimeout(() => rej(new Error('timeout')), 15000);
    setupDC(id, c.pc.createDataChannel('d'));
    await c.pc.setLocalDescription(await c.pc.createOffer());
    sig(id, { sdp: c.pc.localDescription });
  });
  c.ready.catch(() => dropConn(id));
  return c.ready;
}
async function flush(c) { while (c.queue.length) await c.pc.addIceCandidate(c.queue.shift()).catch(() => {}); }
async function onSignal(from, d) {
  let c = conns.get(from);
  if (d.sdp && d.sdp.type === 'offer') {
    if (c && c.ready && !(c.dc && c.dc.readyState === 'open') && myId < from) return; // تعارض: صاحب المعرّف الأصغر يفوز
    if (c) dropConn(from);
    c = makePC(from);
    await c.pc.setRemoteDescription(d.sdp);
    await c.pc.setLocalDescription(await c.pc.createAnswer());
    sig(from, { sdp: c.pc.localDescription });
    flush(c);
  } else if (d.sdp && c) {
    await c.pc.setRemoteDescription(d.sdp); flush(c);
  } else if (d.ice && c) {
    c.pc.remoteDescription ? c.pc.addIceCandidate(d.ice).catch(() => {}) : c.queue.push(d.ice);
  }
}

/* ---------- نقل الملفات والنصوص ---------- */
const jsend = (dc, o) => dc.send(JSON.stringify(o));
const peerName = id => (peers.get(id) || {}).name || 'جهاز';

async function sendFiles(id, files) {
  for (const file of files) {
    const t = { k: rid(), kind: 'file', dir: 'out', peerId: id, peer: peerName(id), id: rid(), name: file.name, size: file.size, done: 0, state: 'waiting' };
    items.unshift(t); renderT();
    try {
      const dc = await getChannel(id);
      out.set(t.id, { file, t, peerId: id });
      jsend(dc, { t: 'offer', id: t.id, name: file.name, size: file.size, mime: file.type });
    } catch { t.state = 'failed'; renderT(); }
  }
}
async function stream(o) {
  const { file, t } = o, c = conns.get(o.peerId);
  if (!c || !c.dc || c.dc.readyState !== 'open') { t.state = 'failed'; return renderT(); }
  const dc = c.dc; let off = 0;
  try {
    t.state = 'sending'; renderT();
    jsend(dc, { t: 'start', id: t.id });
    while (off < file.size) {
      while (dc.bufferedAmount > 1 << 20) { if (dc.readyState !== 'open') throw 0; await sleep(15); }
      const buf = await file.slice(off, off + 16384).arrayBuffer();
      dc.send(buf); off += buf.byteLength; t.done = off; renderT();
    }
    jsend(dc, { t: 'end', id: t.id });
    t.state = 'done';
  } catch { t.state = 'failed'; }
  renderT();
}
async function sendText(id, text) {
  try {
    const dc = await getChannel(id);
    jsend(dc, { t: 'text', text });
    items.unshift({ k: rid(), kind: 'text', dir: 'out', peerId: id, peer: peerName(id), text, state: 'done' });
  } catch { items.unshift({ k: rid(), kind: 'text', dir: 'out', peerId: id, peer: peerName(id), text, state: 'failed' }); }
  renderT();
}
function onData(from, data) {
  if (typeof data !== 'string') {
    const t = current.get(from);
    if (t) { t.chunks.push(data); t.done += data.byteLength; renderT(); }
    return;
  }
  const m = JSON.parse(data);
  if (m.t === 'text') { items.unshift({ k: rid(), kind: 'text', dir: 'in', peerId: from, peer: peerName(from), text: m.text, state: 'done' }); renderT(); }
  else if (m.t === 'offer') {
    const t = { k: rid(), kind: 'file', dir: 'in', peerId: from, peer: peerName(from), id: m.id, name: String(m.name), size: +m.size || 0, mime: m.mime || '', done: 0, chunks: [], state: 'offered' };
    incoming.set(from + ':' + m.id, t); items.unshift(t); renderT();
  }
  else if (m.t === 'accept') { const o = out.get(m.id); if (o) chain.set(from, (chain.get(from) || Promise.resolve()).then(() => stream(o))); }
  else if (m.t === 'reject') { const o = out.get(m.id); if (o) { o.t.state = 'rejected'; renderT(); } }
  else if (m.t === 'start') { current.set(from, incoming.get(from + ':' + m.id)); }
  else if (m.t === 'end') {
    const t = incoming.get(from + ':' + m.id);
    if (t) { t.url = URL.createObjectURL(new Blob(t.chunks, { type: t.mime })); t.chunks = []; t.state = 'done'; current.delete(from); renderT(); }
  }
}

/* ---------- الواجهة ---------- */
function setStatus(on) {
  const s = $('#status'); s.classList.toggle('on', on);
  s.setAttribute('aria-label', on ? 'متصل' : 'غير متصل');
}
function renderPeers() {
  const box = $('#peers'); box.innerHTML = '';
  [...peers.values()].forEach((p, i) => {
    const a = (i * 137.5 + 20) * Math.PI / 180, r = i % 2 ? 24 : 36;
    const b = document.createElement('button');
    b.className = 'peer'; b.dataset.id = p.id;
    b.style.left = (50 + r * Math.cos(a)) + '%'; b.style.top = (50 + r * Math.sin(a)) + '%';
    b.innerHTML = `<span class="orb">${ICON[p.device] || ICON.desktop}</span><span class="pname">${esc(p.name)}</span>`;
    box.appendChild(b);
  });
  $('#hint').textContent = peers.size ? 'اضغط على جهاز لإرسال ملف أو نص، أو اسحب الملفات فوقه.'
    : room ? `شارك الكود ${room} مع الجهاز الآخر ليدخل نفس الغرفة.`
    : 'افتح هذه الصفحة على جهاز آخر داخل نفس الشبكة، أو ادخل غرفة خاصة.';
}
let queued = false;
function renderT() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; paint(); }); }
function paint() {
  $('#transfers').innerHTML = items.map(t => {
    const who = (t.dir === 'in' ? 'من ' : 'إلى ') + esc(t.peer);
    if (t.kind === 'text') return `<article class="row" data-k="${t.k}"><div class="top"><span class="sub">نص ${who}</span>${t.state === 'failed' ? '<span class="state">فشل الإرسال</span>' : ''}</div>
      <div class="text">${esc(t.text)}</div><div class="acts"><button class="btn small" data-a="copy">نسخ</button></div></article>`;
    const pct = t.size ? Math.min(100, t.done / t.size * 100) : 0;
    const acts = t.state === 'offered' ? '<button class="btn small pop" data-a="accept">قبول</button><button class="btn small" data-a="reject">رفض</button>'
      : t.url ? `<a class="btn small main" href="${t.url}" download="${esc(t.name)}">حفظ الملف</a>` : '';
    return `<article class="row ${t.state}" data-k="${t.k}"><div class="top"><span class="name">${esc(t.name)}</span><span class="state">${LABEL[t.state]}</span></div>
      <span class="sub">${fmt(t.size)} ${who}</span>
      ${t.state === 'sending' || t.state === 'receiving' ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
      ${acts ? `<div class="acts">${acts}</div>` : ''}</article>`;
  }).join('');
}
$('#transfers').addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const t = items.find(x => x.k === b.closest('[data-k]').dataset.k); if (!t) return;
  if (b.dataset.a === 'copy') { navigator.clipboard ? navigator.clipboard.writeText(t.text).catch(() => prompt('انسخ النص', t.text)) : prompt('انسخ النص', t.text); return; }
  const c = conns.get(t.peerId);
  if (!c || !c.dc || c.dc.readyState !== 'open') { t.state = 'failed'; return renderT(); }
  if (b.dataset.a === 'accept') { t.state = 'receiving'; jsend(c.dc, { t: 'accept', id: t.id }); }
  else { t.state = 'rejected'; jsend(c.dc, { t: 'reject', id: t.id }); }
  renderT();
});

// نافذة الإرسال
let target = null;
const sheet = $('#sheet');
$('#peers').addEventListener('click', e => {
  const p = e.target.closest('.peer'); if (!p) return;
  target = p.dataset.id; $('#sheetTitle').textContent = 'إرسال إلى ' + peerName(target);
  $('#textBox').value = ''; sheet.hidden = false;
});
$('#pickFiles').onclick = () => $('#file').click();
$('#file').onchange = e => { if (e.target.files.length) sendFiles(target, [...e.target.files]); e.target.value = ''; sheet.hidden = true; };
$('#sendText').onclick = () => { const v = $('#textBox').value.trim(); if (v) { sendText(target, v); sheet.hidden = true; } };
// السحب والإفلات فوق الجهاز
const radar = $('#radar');
radar.addEventListener('dragover', e => { e.preventDefault(); document.querySelectorAll('.peer').forEach(p => p.classList.toggle('drop', p === e.target.closest('.peer'))); });
radar.addEventListener('dragleave', () => document.querySelectorAll('.peer.drop').forEach(p => p.classList.remove('drop')));
radar.addEventListener('drop', e => {
  e.preventDefault(); document.querySelectorAll('.peer.drop').forEach(p => p.classList.remove('drop'));
  const p = e.target.closest('.peer'); if (p && e.dataTransfer.files.length) sendFiles(p.dataset.id, [...e.dataTransfer.files]);
});

// الغرفة الخاصة
const roomSheet = $('#roomSheet');
$('#roomBtn').textContent = room ? 'غرفة ' + room : 'غرفة خاصة';
$('#roomBtn').onclick = () => {
  $('#roomInfo').textContent = room ? `أنت في الغرفة ${room}. من يدخل نفس الكود يظهر لك.` : 'الغرفة الخاصة تجمع الأجهزة بكود، حتى لو كانت على شبكات مختلفة.';
  $('#leaveRoom').hidden = !room; roomSheet.hidden = false;
};
const goRoom = c => { location.href = location.pathname + '?room=' + c; };
$('#newRoom').onclick = () => goRoom(String(Math.floor(1000 + Math.random() * 9000)));
$('#joinRoom').onclick = () => { const v = $('#roomCode').value.trim(); if (/^\d{4}$/.test(v)) goRoom(v); else $('#roomCode').focus(); };
$('#leaveRoom').onclick = () => { location.href = location.pathname; };
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => { sheet.hidden = true; roomSheet.hidden = true; });
[sheet, roomSheet].forEach(s => s.addEventListener('click', e => { if (e.target === s) s.hidden = true; }));

// تغيير الاسم: يرجّعك لصفحة التسجيل
$('#me').innerHTML = ICON[device];
$('#me').onclick = () => { location.href = 'index.html?change=1' + (room ? '&room=' + room : ''); };
function start() { $('#myname').textContent = myName; connect(); }

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
renderPeers();
if (myName) start();
