#!/usr/bin/env node
/**
 * Build reviewable Firestore JSONL batches from local JSON.
 * This script never connects to Firebase and never deletes or deduplicates data.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.cwd();
const out = path.join(root, 'firebase-export');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

function read(file) { return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')); }
function stable(value) { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16); }
function slug(value, fallback) { return String(value || fallback).trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 120) || fallback; }
function writeCollection(name, rows) {
  const file = path.join(out, `${name}.jsonl`);
  fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : ''), 'utf8');
  return { collection: name, documents: rows.length, file };
}

const db = read('database.json');
const catalog = read('catalog.json');
const laws = [];
const articles = [];
const contracts = [];
const posts = [];
const seenLawIds = new Set();
const seenArticleIds = new Set();

for (const section of Object.keys(db.laws || {})) {
  for (const law of db.laws[section] || []) {
    const lawSlug = slug(law.slug || law.title, `law-${laws.length + 1}`);
    const lawDoc = { ...law, slug: lawSlug, section: law.section || section };
    laws.push({ id: lawSlug, data: lawDoc, source: 'database.json' });
    seenLawIds.add(lawSlug);
    for (const article of law.articles || []) {
      const number = String(article.number ?? article.article_number ?? '');
      const id = `${lawSlug}__${slug(number, 'unnumbered')}__${stable(article)}`;
      articles.push({ id, data: { ...article, law_slug: lawSlug, article_number: number, article_text: article.text ?? article.article_text ?? '' }, source: 'database.json' });
      seenArticleIds.add(id);
    }
  }
}
for (const item of db.contracts || []) contracts.push({ id: slug(item.slug || item.title, `contract-${contracts.length + 1}`), data: { ...item }, source: 'database.json' });
for (const item of db.posts || []) posts.push({ id: slug(item.slug || item.title, `post-${posts.length + 1}`), data: { ...item }, source: 'database.json' });

// catalog.json is a compact derived index. Compare it, but do not import it a second time.
// database.json remains the canonical full record source so 72 contracts and 22 posts are
// not accidentally doubled. Differences are preserved in a reconciliation report below.
function byKey(rows) { return Object.fromEntries((rows || []).map(x => [x.slug || x.title, x])); }
function flattenLaws(source) { return Object.values(source || {}).flat(); }
const catalogLaws = byKey(flattenLaws(catalog.laws));
const dbLaws = byKey(flattenLaws(db.laws));
const reconciliation = { source: 'catalog.json', canonical: 'database.json', differences: {} };
for (const kind of ['laws', 'contracts', 'posts']) {
  const left = kind === 'laws' ? dbLaws : byKey(db[kind]);
  const right = kind === 'laws' ? catalogLaws : byKey(catalog[kind]);
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])];
  const missingInCatalog = keys.filter(k => left[k] && !right[k]);
  const missingInDatabase = keys.filter(k => right[k] && !left[k]);
  const changed = keys.filter(k => left[k] && right[k] && JSON.stringify(left[k]) !== JSON.stringify(right[k]));
  reconciliation.differences[kind] = { canonical_count: Object.keys(left).length, catalog_count: Object.keys(right).length, missing_in_catalog: missingInCatalog, missing_in_database: missingInDatabase, changed_keys: changed };
}

const results = [
  writeCollection('laws', laws),
  writeCollection('law_articles', articles),
  writeCollection('contracts', contracts),
  writeCollection('posts', posts),
  writeCollection('metadata', [{ id: 'migration', data: { generated_at: new Date().toISOString(), source_files: ['database.json', 'catalog.json', 'data/*.json'], canonical_source: 'database.json', duplicate_policy: 'preserve_and_reconcile', counts: { laws: laws.length, articles: articles.length, contracts: contracts.length, posts: posts.length } } }])
];
fs.writeFileSync(path.join(out, 'reconciliation.json'), JSON.stringify(reconciliation, null, 2) + '\n');
const manifest = { generated_at: new Date().toISOString(), policy: 'database.json is canonical; catalog.json is compared, not duplicated; no legal text is deleted or merged', collections: results.map(x => ({ collection: x.collection, documents: x.documents, file: path.basename(x.file) })), reconciliation: 'reconciliation.json' };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
