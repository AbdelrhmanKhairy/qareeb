'use strict';
const $ = s => document.querySelector(s);
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const p = new URLSearchParams(location.search);
const room = (p.get('room') || '').match(/^\d{4}$/) ? p.get('room') : '';
const next = 'app.html' + (room ? '?room=' + room : '');
const saved = (store.get('qareeb-name') || '').trim();

// مسجّل قبل كده؟ ادخل الصفحة التانية على طول (إلا لو جاي لتغيير الاسم)
if (saved && !p.has('change')) location.replace(next);

const ANI = ['نمر', 'صقر', 'فهد', 'غزال', 'نسر', 'أسد', 'ذئب', 'جمل'];
const ADJ = ['سريع', 'هادئ', 'شجاع', 'ذكي', 'خفيف', 'لامع', 'قوي', 'ماهر'];
const pick = a => a[Math.floor(Math.random() * a.length)];
const nameIn = $('#nameIn');
nameIn.value = saved;
nameIn.placeholder = 'مثال: ' + pick(ANI) + ' ' + pick(ADJ);
if (saved) { $('#loginCancel').hidden = false; $('#loginCancel').href = next; }
nameIn.focus();

$('#loginForm').addEventListener('submit', e => {
  e.preventDefault();
  const n = nameIn.value.trim().slice(0, 30);
  if (!n) { $('#loginErr').hidden = false; nameIn.focus(); return; }
  store.set('qareeb-name', n);
  location.href = next;   // الصفحة التانية
});
