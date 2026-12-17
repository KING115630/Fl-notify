// إشعارات رسائل القروبات والرسائل الخاصة: يجمّع الرسائل الجديدة بإشعار واحد لكل قروب/محادثة (بدون محتوى الرسالة).
const { sendTo } = require('./lib');
const WINDOW = 15 * 60e3;      // نافذة إعادة الفحص (تعويض اختلاف ساعات الأجهزة)
const STALE = 3 * 3600e3;      // لا نرسل إشعاراً عن رسالة أقدم من 3 ساعات
const has = (g, x) => (g || '').split(' ').includes(x);
const isStudentTok = t => (t.g || '').split(' ').some(x => x.startsWith('f:'));

module.exports = async function processChat(db, fm) {
  const stRef = db.collection('nfstate').doc('cur');
  const st = await stRef.get(), now = Date.now();
  if (!st.exists) { await stRef.set({ ts: now, ids: [] }); console.log('chat: initialized'); return; }
  const cur = st.data().ts || now, done = new Set(st.data().ids || []);

  let snap;
  try {
    snap = await db.collectionGroup('m').where('ts', '>', cur - WINDOW).orderBy('ts').limit(400).select('f', 'n', 'ts').get();
  } catch (e) { console.log('chat: query failed (index may still be building):', String(e.message).slice(0, 160)); return; }
  if (snap.empty) { console.log('chat: no messages'); return; }

  const newTs = Math.max(cur, ...snap.docs.map(d => d.get('ts') || 0));
  const fresh = snap.docs.filter(d => !done.has(d.ref.path) && (d.get('ts') || 0) > now - STALE);
  const groups = {}, privs = {};
  for (const d of fresh) {
    const p = d.ref.path.split('/'), x = d.data();
    if (p[0] === 'gmsg' && p.length === 4) {
      const g = groups[p[1]] || (groups[p[1]] = { n: 0, senders: new Map() });
      g.n++; g.senders.set(x.n || '', (g.senders.get(x.n || '') || 0) + 1);
    } else if (p[0] === 'pm' && p[2] === 'th' && p.length === 6) {
      const k = p[1] + '/' + p[3], v = privs[k] || (privs[k] = { sn: p[1], tn: p[3], s: 0, t: 0 });
      if (x.f === 's') v.s++; else v.t++;
    }
  }
  console.log('chat: new', fresh.length, 'groups', Object.keys(groups).length, 'private', Object.keys(privs).length);

  if (fresh.length) {
    const tokens = (await db.collection('fcm').get()).docs.map(d => ({ id: d.id, ...d.data() }));
    const cnt = n => n === 1 ? 'رسالة جديدة' : n + ' رسائل جديدة';
    for (const [gid, g] of Object.entries(groups)) {
      try {
        const gd = (await db.collection('gg').doc(gid).get()).data() || {};
        let rows;
        if (gid.startsWith('ALL~')) rows = tokens.filter(t => has(t.g, 't') || isStudentTok(t));
        else {
          const members = new Set((await db.collection('gm').doc(gid).collection('u').listDocuments()).map(r => r.id));
          (gd.k || []).forEach(n => members.delete(n));
          rows = tokens.filter(t => (t.n && members.has(t.n)) || (gd.o && t.tn && t.tn === gd.o));
        }
        // كل مستلم يُحسب له عدد الرسائل من غيره فقط (لا نُشعر أحداً برسائله هو)
        const buckets = {};
        for (const t of rows) {
          const own = (t.n && g.senders.get(t.n)) || (t.tn && g.senders.get('أ. ' + t.tn)) || 0, k = g.n - own;
          if (k > 0) (buckets[k] || (buckets[k] = [])).push(t);
        }
        const title = gid.startsWith('ALL~') ? 'قروب المدرسة' : ((gd.sub || 'قروب') + (gd.c ? ' (' + gd.c + ')' : ''));
        for (const [k, rs] of Object.entries(buckets)) { const r = await sendTo(db, fm, rs, title, cnt(+k) + ' في القروب', 'g:' + gid); console.log('group', gid, k, r); }
      } catch (e) { console.log('group error', gid, String(e.message).slice(0, 120)); }
    }
    for (const v of Object.values(privs)) {
      try {
        if (v.t) { const rows = tokens.filter(t => t.n && t.n === v.sn); if (rows.length) await sendTo(db, fm, rows, 'رسالة خاصة', cnt(v.t) + ' من مدرسك', 'p:' + v.sn + '/' + v.tn); }
        if (v.s) { const rows = tokens.filter(t => t.tn && t.tn === v.tn); if (rows.length) await sendTo(db, fm, rows, 'رسالة خاصة', cnt(v.s) + ' من طالب', 'p:' + v.tn + '/' + v.sn); }
      } catch (e) { console.log('private error', String(e.message).slice(0, 120)); }
    }
  }
  await stRef.set({ ts: newTs, ids: snap.docs.map(d => d.ref.path).slice(-400) });
};
