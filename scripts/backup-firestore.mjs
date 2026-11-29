import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is required in CI secrets');
const serviceAccount = JSON.parse(raw);
const app = getApps().length ? getApps()[0] : initializeApp({ credential: cert(serviceAccount), projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id });
const db = getFirestore(app);
const out = path.resolve('firestore-backup');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const collections = ['laws', 'law_articles', 'contracts', 'posts', 'admin_users', 'knowledge_base', 'advisor_settings', 'audit_log', 'site_analytics', 'uploaded_files'];
const manifest = { generated_at: new Date().toISOString(), collections: [] };
for (const name of collections) {
  const snap = await db.collection(name).get();
  const file = path.join(out, `${name}.jsonl`);
  const rows = snap.docs.map(doc => JSON.stringify({ id: doc.id, data: doc.data() })).join('\n');
  fs.writeFileSync(file, rows + (rows ? '\n' : ''), 'utf8');
  manifest.collections.push({ name, documents: snap.size, file: path.basename(file) });
}
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const files = fs.readdirSync(out).filter(f => f.endsWith('.jsonl') || f === 'manifest.json');
fs.writeFileSync(path.join(out, 'SHA256SUMS'), files.map(f => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(out, f))).digest('hex')}  ${f}`).join('\n') + '\n');
console.log(JSON.stringify(manifest, null, 2));
