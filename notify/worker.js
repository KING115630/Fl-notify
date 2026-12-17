// يعمل على GitHub Actions كل 5 دقائق: يقرأ طلبات الإشعار من الموقع (nreq) ويرسلها.
const admin = require('firebase-admin');
const { sendTo, targets } = require('./lib');
const processChat = require('./chat');

let sa = null;
try { sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || 'null'); } catch (e) {}
if (!sa) { console.log('Secret FIREBASE_SERVICE_ACCOUNT is missing or not valid JSON.'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore(), fm = admin.messaging();

async function processRequests() {
  const snap = await db.collection('nreq').where('st', '==', 0).get();
  const docs = snap.docs.sort((a, b) => (a.data().ts || 0) - (b.data().ts || 0));
  console.log('pending:', docs.length);
  for (const d of docs) {
    const q = await db.runTransaction(async tx => {
      const s = await tx.get(d.ref);
      if (!s.exists || s.data().st !== 0) return null;
      tx.update(d.ref, { st: 1, at: Date.now() });
      return s.data();
    });
    if (!q) continue;
    try {
      if (Date.now() - (q.ts || 0) > 24 * 3600e3) { await d.ref.update({ st: 4 }); continue; }
      const title = String(q.t || '').slice(0, 60) || 'ثانوية قادة المستقبل', body = String(q.b || '').slice(0, 300);
      if (!body) { await d.ref.update({ st: 3, err: 'empty' }); continue; }
      const rows = await targets(db, String(q.g || 'all'));
      const r = rows.length ? await sendTo(db, fm, rows, title, body) : { sent: 0, bad: 0 };
      await d.ref.update({ st: 2, n: r.sent, bad: r.bad, at: Date.now() });
      console.log('sent', d.id, r);
    } catch (e) {
      console.log('error', d.id, e.message);
      await d.ref.update({ st: 3, err: String(e.message).slice(0, 100) });
    }
  }
  // تنظيف الطلبات الأقدم من 7 أيام
  const old = await db.collection('nreq').where('ts', '<', Date.now() - 7 * 24 * 3600e3).get();
  await Promise.all(old.docs.map(x => x.ref.delete()));
}

(async () => {
  try { await processRequests(); } catch (e) { console.log('requests error:', e.message); }
  try { await processChat(db, fm); } catch (e) { console.log('chat error:', e.message); }
  process.exit(0);
})().catch(e => { console.log('fatal:', e.message); process.exit(1); });
