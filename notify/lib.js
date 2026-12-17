// منطق مشترك: اختيار الأجهزة وإرسال الإشعارات (يستعمله send.js على جهازك و worker.js على GitHub)
const has = (g, x) => (g || '').split(' ').includes(x);
function matchFor(t) {
  if (t === 's') return g => (g || '').split(' ').some(x => x.startsWith('f:'));
  if (t === 't') return g => has(g, 't');
  if (t === 'a') return g => has(g, 'a');
  if (t && t.startsWith('c:')) { const c = t.slice(2).toUpperCase(); return g => has(g, 'f:' + c); }
  return () => true;
}
async function sendTo(db, fm, rows, title, body, tag) {
  let sent = 0, bad = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500);
    const res = await fm.sendEachForMulticast({
      tokens: part.map(x => x.id),
      data: tag ? { title, body, url: '/', tag } : { title, body, url: '/' },
      webpush: { headers: { Urgency: 'high', TTL: '86400' } }
    });
    sent += res.successCount;
    const del = [];
    res.responses.forEach((r, k) => {
      if (!r.success) {
        bad++;
        const c = r.error && r.error.code;
        if (c === 'messaging/registration-token-not-registered' || c === 'messaging/invalid-registration-token') del.push(part[k].id);
      }
    });
    await Promise.all(del.map(id => db.collection('fcm').doc(id).delete()));
  }
  return { sent, bad };
}
async function targets(db, t) {
  const snap = await db.collection('fcm').get(), m = matchFor(t);
  return snap.docs.map(d => ({ id: d.id, g: d.data().g || 'x' })).filter(x => m(x.g));
}
module.exports = { matchFor, sendTo, targets };
