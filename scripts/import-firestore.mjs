import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { sanitizeDatabase } from './content-sanitizer.mjs';

const root = process.cwd();
const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!keyPath) throw new Error('GOOGLE_APPLICATION_CREDENTIALS is required');
const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
const app = getApps().length ? getApps()[0] : initializeApp({ credential: cert(serviceAccount), projectId: serviceAccount.project_id });
const db = getFirestore(app);
const source = sanitizeDatabase(JSON.parse(fs.readFileSync(path.join(root, 'database.json'), 'utf8')));
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'catalog.json'), 'utf8'));
const BATCH_SIZE = 400;
const counts = { laws: 0, law_articles: 0, contracts: 0, posts: 0, sections: 0, categories: 0, settings: 0 };
const hashes = {};

function sha(value) { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16); }
function slug(value, fallback) { return String(value || fallback).trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 120) || fallback; }
function tokens(value) {
  return [...new Set(String(value || '').toLowerCase().replace(/[\u064B-\u065F\u0670]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').split(/\s+/).filter(x => x.length >= 2).slice(0, 80))];
}
function sourceData(obj, extra = {}) { return { ...obj, ...extra }; }
async function commitRows(rows) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const row of rows.slice(i, i + BATCH_SIZE)) batch.set(db.collection(row.collection).doc(row.id), row.data, { merge: false });
    await batch.commit();
  }
}
function rowsForLaws() {
  const rows = [];
  for (const section of Object.keys(source.laws || {})) {
    for (const law of source.laws[section] || []) {
      const lawSlug = slug(law.slug || law.title, `law-${rows.length + 1}`);
      rows.push({ collection: 'laws', id: lawSlug, data: sourceData(law, { slug: lawSlug, section: law.section || section, source_system: 'database.json' }) });
      counts.laws++;
      for (const article of law.articles || []) {
        const number = String(article.number ?? article.article_number ?? '');
        const text = article.text ?? article.article_text ?? '';
        const id = `${lawSlug}__${slug(number, 'unnumbered')}__${sha(article)}`;
        rows.push({ collection: 'law_articles', id, data: sourceData(article, { law_slug: lawSlug, article_number: number, article_text: text, search_tokens: tokens(`${law.title} ${text}`), source_system: 'database.json' }) });
        counts.law_articles++;
      }
    }
  }
  return rows;
}
function rowsForSimple(collection, values, countKey) {
  return (values || []).map((item, i) => { const id = slug(item.slug || item.title, `${collection}-${i + 1}`); counts[countKey]++; return { collection, id, data: sourceData(item, { slug: id, search_tokens: tokens(`${item.title || ''} ${item.description || ''} ${item.content_preview || ''}`), source_system: 'database.json' }) }; });
}
function rowsForMetadata() {
  const rows = [];
  for (const [id, label] of Object.entries(catalog.section_labels || {})) {
    counts.categories++;
    rows.push({ collection: 'categories', id: `law-section__${id}`, data: { id: `law-section__${id}`, label, type: 'law-section', section: id, source_system: 'catalog.json' } });
  }
  for (const [id, label] of Object.entries(catalog.section_labels || {})) { counts.sections++; rows.push({ collection: 'sections', id, data: { id, label, source_system: 'catalog.json' } }); }
  const categories = [...new Set((source.contracts || []).map(x => x.category).filter(Boolean))];
  for (const category of categories) { counts.categories++; const id = slug(category, `category-${counts.categories}`); rows.push({ collection: 'categories', id, data: { id, label: category, type: 'contracts', source_system: 'database.json' } }); }
  const settings = {
    advisor_settings: { id: 'main', data: { advisorName: 'المستشار اليمني القانوني', advisorPersonality: 'مستشار قانوني يمني خبير', responseStyle: 'detailed', legalConservatism: 'high', detailLevel: 'high', priorityLaws: ['القانون المدني اليمني', 'قانون الأحوال الشخصية', 'قانون العقوبات', 'قانون العمل'], trustedSources: ['yemen-nic.info', 'moj.gov.ye'], showConfidence: true, showSources: true, source_system: 'migration-default' } },
    site_settings: { id: 'main', data: { siteName: 'المستشار اليمني القانوني', sections: catalog.section_labels || {}, counts: { laws: counts.laws, articles: counts.law_articles, contracts: counts.contracts, posts: counts.posts }, source_system: 'migration-default' } },
    migration_meta: { id: 'latest', data: { generated_at: new Date().toISOString(), source_files: ['database.json', 'catalog.json', 'data/*.json'], counts, policy: 'idempotent stable IDs; no automatic legal deduplication' } }
  };
  for (const [collection, row] of Object.entries(settings)) { counts.settings++; rows.push({ collection, ...row }); }
  return rows;
}
const rows = [...rowsForLaws(), ...rowsForSimple('contracts', source.contracts, 'contracts'), ...rowsForSimple('posts', source.posts, 'posts')];
rows.push(...rowsForMetadata());
await commitRows(rows);
for (const collection of [...new Set(rows.map(r => r.collection))]) hashes[collection] = sha(rows.filter(r => r.collection === collection).map(r => ({ id: r.id, data: r.data })));
const report = { project: serviceAccount.project_id, completed_at: new Date().toISOString(), counts, documents_written: rows.length, collection_hashes: hashes, source: 'database.json plus catalog metadata', idempotent: true };
fs.writeFileSync(path.join(root, 'firebase-import-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
