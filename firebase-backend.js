/*
 * Firebase backend adapter for the Lawbook project.
 * This file is loaded by the administration and advisor pages.
 * It preserves the public Backend API shape while Firebase is the active backend.
 * No Admin SDK, service-account key, or private credential belongs in this file.
 */
(function (global) {
  'use strict';

  var app = null;
  var auth = null;
  var db = null;
  var currentUser = null;
  var currentProfile = null;
  var initialized = false;
  var CONFIG = {
    COLLECTIONS: {
      users: 'admin_users', knowledge: 'knowledge_base', analytics: 'site_analytics',
      audit: 'audit_log', settings: 'advisor_settings', files: 'uploaded_files',
      laws: 'laws', articles: 'law_articles', contracts: 'contracts', posts: 'posts'
    }
  };

  function config() { return global.FIREBASE_CONFIG || null; }
  function isConfigured() {
    var c = config();
    return !!(c && c.apiKey && c.projectId && c.appId && c.projectId.indexOf('YOUR_') !== 0);
  }
  function timestamp() { return new Date().toISOString(); }
  function clean(obj) { return Object.assign({}, obj || {}); }
  function withId(snap) { return Object.assign({ id: snap.id }, snap.data() || {}); }
  function requireDb() { if (!db) throw new Error('Firebase is not initialized'); return db; }
  function isAdmin() { return !!(currentProfile && currentProfile.active !== false && currentProfile.role === 'admin'); }
  function canReview() { return !!(currentProfile && currentProfile.active !== false && ['admin','editor','reviewer'].indexOf(currentProfile.role) >= 0); }

  async function initialize() {
    if (initialized) return true;
    if (!isConfigured() || typeof global.firebase === 'undefined') return false;
    app = global.firebase.apps && global.firebase.apps.length ? global.firebase.app() : global.firebase.initializeApp(config());
    auth = global.firebase.auth();
    db = global.firebase.firestore();
    initialized = true;
    await getSession();
    return true;
  }

  async function getSession() {
    if (!auth) return null;
    var user = auth.currentUser;
    if (!user) { currentUser = null; currentProfile = null; return null; }
    currentUser = user;
    var snap = await requireDb().collection(CONFIG.COLLECTIONS.users).doc(user.uid).get();
    currentProfile = snap.exists ? withId(snap) : null;
    currentUser.profile = currentProfile || {};
    return { user: currentUser, uid: user.uid };
  }
  async function getUser() { return currentUser || (await getSession(), currentUser); }

  async function signIn(username, password) {
    if (!auth || !db) return { error: 'Firebase غير مهيأ' };
    var email = username.indexOf('@') >= 0 ? username : username + '@lawbook-ye.local';
    try {
      var result = await auth.signInWithEmailAndPassword(email, password);
      currentUser = result.user;
      var snap;
      try {
        snap = await db.collection(CONFIG.COLLECTIONS.users).doc(currentUser.uid).get();
      } catch (profileError) {
        await auth.signOut();
        currentUser = null; currentProfile = null;
        return { error: 'AUTHENTICATED_BUT_PROFILE_UNREADABLE', authSucceeded: true, cause: profileError };
      }
      currentProfile = snap.exists ? withId(snap) : null;
      if (!currentProfile || currentProfile.active === false) {
        await auth.signOut();
        return { error: 'الحساب غير مرتبط بملف إداري نشط' };
      }
      currentUser.profile = currentProfile;
      await logAudit('login', username, { role: currentProfile.role });
      return { user: currentUser, session: result, profile: currentProfile };
    } catch (e) { return { error: e.message || 'فشل تسجيل الدخول' }; }
  }
  async function signOut() { if (auth) await auth.signOut(); currentUser = null; currentProfile = null; }

  function buildQuery(collection, filters, options) {
    var q = requireDb().collection(collection);
    Object.keys(filters || {}).forEach(function (key) { q = q.where(key, '==', filters[key]); });
    if (options && options.order) q = q.orderBy(options.order.column, options.order.ascending === false ? 'desc' : 'asc');
    if (options && options.range) q = qoffset(q, options.range.from || 0, options.range.to || 0);
    if (options && options.limit) q = q.limit(options.limit);
    return q;
  }
  function qoffset(q, from, to) { return q.limit(Math.max(0, to - from + 1)); }
  async function dbSelect(table, filters, options) {
    var snap = await buildQuery(table, filters, options).get();
    return snap.docs.map(withId);
  }
  async function dbGet(table, filters) { var rows = await dbSelect(table, filters, { limit: 1 }); return rows[0] || null; }
  async function dbInsert(table, data) { var ref = await requireDb().collection(table).add(clean(data)); var snap = await ref.get(); return withId(snap); }
  async function dbUpdate(table, filters, updates) {
    var rows = await dbSelect(table, filters, { limit: 1 }); if (!rows.length) return null;
    await requireDb().collection(table).doc(rows[0].id).update(clean(updates));
    return Object.assign(rows[0], updates);
  }
  async function dbDelete(table, filters) {
    var rows = await dbSelect(table, filters, { limit: 500 });
    await Promise.all(rows.map(function (r) { return requireDb().collection(table).doc(r.id).delete(); }));
    return true;
  }
  async function dbCount(table, filters) { var snap = await buildQuery(table, filters, null).get(); return snap.size; }

  async function trackEvent(type, data) {
    if (!db) return;
    try { await dbInsert(CONFIG.COLLECTIONS.analytics, { type: type, data: data || {}, page: location.pathname, user_agent: navigator.userAgent, screen: screen.width + 'x' + screen.height, device: /Mobile|Android|iPhone/i.test(navigator.userAgent) ? 'mobile' : 'desktop', created_at: timestamp() }); } catch (e) {}
  }
  async function trackPageView() { return trackEvent('pageview', { referrer: document.referrer }); }
  async function trackSearch(q, results, intent) { return trackEvent('search', { query: String(q).slice(0, 200), results: results, intent: intent }); }
  async function trackAdvisorQuery(q, intent, confidence, hasResults) { return trackEvent('advisor_query', { query: String(q).slice(0, 200), intent: intent, confidence: confidence, hasResults: hasResults }); }
  async function trackNoResult(q) { return trackEvent('no_result', { query: String(q).slice(0, 200) }); }
  function sortObj(o) { return Object.keys(o).map(function (k) { return { label: k, count: o[k] }; }).sort(function (a, b) { return b.count - a.count; }); }
  function getDefaultDashboard() { return { totalEvents: 0, totalPageviews: 0, totalSearches: 0, totalQueries: 0, totalNoResults: 0, todayPageviews: 0, todaySearches: 0, todayQueries: 0, successRate: 100, noResultRate: 0, topSearches: [], topIntents: [], noResultQueries: [], dailyChart: [], userCount: 0, knowledgeCount: 0 }; }
  async function getDashboardData() {
    if (!db || !isAdmin()) return getDefaultDashboard();
    var events = await dbSelect(CONFIG.COLLECTIONS.analytics, null, { limit: 5000, order: { column: 'created_at', ascending: false } });
    var byType = {}, searches = {}, noResults = {}, intents = {};
    events.forEach(function (e) { byType[e.type] = (byType[e.type] || 0) + 1; var q = e.data && e.data.query; if (q && (e.type === 'search' || e.type === 'advisor_query')) searches[q.slice(0, 60)] = (searches[q.slice(0, 60)] || 0) + 1; if (q && e.type === 'no_result') noResults[q.slice(0, 60)] = (noResults[q.slice(0, 60)] || 0) + 1; if (e.data && e.data.intent) intents[e.data.intent] = (intents[e.data.intent] || 0) + 1; });
    var q = byType.advisor_query || 0, nr = byType.no_result || 0;
    return { totalEvents: events.length, totalPageviews: byType.pageview || 0, totalSearches: byType.search || 0, totalQueries: q, totalNoResults: nr, todayPageviews: 0, todaySearches: 0, todayQueries: 0, successRate: q ? Math.round((q - nr) / q * 100) : 100, noResultRate: q ? Math.round(nr / q * 100) : 0, topSearches: sortObj(searches).slice(0, 15), topIntents: sortObj(intents).slice(0, 10), noResultQueries: sortObj(noResults).slice(0, 15), dailyChart: [], userCount: await dbCount(CONFIG.COLLECTIONS.users), knowledgeCount: await dbCount(CONFIG.COLLECTIONS.knowledge) };
  }

  async function addKnowledge(data, submittedBy) { return dbInsert(CONFIG.COLLECTIONS.knowledge, { query: data.query || '', law_title: data.lawTitle || '', law_number: data.lawNumber || '', law_year: data.lawYear || '', article_number: data.articleNumber || '', article_text: data.articleText || '', section: data.section || '', source: data.source || '', workflow: 'draft', status: 'pending', confidence: data.confidence || 0, submitted_by: submittedBy || 'system', submitted_at: timestamp(), use_count: 0 }); }
  async function getKnowledge(status) { return dbSelect(CONFIG.COLLECTIONS.knowledge, status ? { status: status } : null, { limit: 500, order: { column: 'submitted_at', ascending: false } }); }
  async function updateKnowledgeWorkflow(id, stage, by) { var u = { workflow: stage, updated_at: timestamp() }; if (stage === 'review') { u.reviewed_by = by; u.reviewed_at = timestamp(); } if (stage === 'approved') { u.approved_by = by; u.approved_at = timestamp(); u.status = 'approved'; } if (stage === 'published') { u.published_at = timestamp(); u.status = 'published'; } if (stage === 'rejected') u.status = 'rejected'; return dbUpdate(CONFIG.COLLECTIONS.knowledge, { id: id }, u); }
  async function searchKnowledge() { return []; /* Firestore has no Arabic full-text search; local index remains primary. */ }
  async function logAudit(action, user, details) { if (db && currentProfile) return dbInsert(CONFIG.COLLECTIONS.audit, { action: action, user_name: user || 'system', details: details || {}, created_at: timestamp() }); }
  async function getAuditLog(limit) { return dbSelect(CONFIG.COLLECTIONS.audit, null, { limit: limit || 100, order: { column: 'created_at', ascending: false } }); }
  function defaults() { return { advisorName: 'المستشار اليمني القانوني', advisorPersonality: 'مستشار قانوني يمني خبير', responseStyle: 'detailed', legalConservatism: 'high', detailLevel: 'high', priorityLaws: ['القانون المدني اليمني', 'قانون الأحوال الشخصية', 'قانون العقوبات', 'قانون العمل'], trustedSources: ['yemen-nic.info', 'moj.gov.ye'], showConfidence: true, showSources: true }; }
  async function getSettings() { var x = await dbGet(CONFIG.COLLECTIONS.settings, { key: 'main' }); return x ? x.value : defaults(); }
  async function saveSettings(s) { if (!isAdmin()) throw new Error('Admin permission required'); var x = await dbGet(CONFIG.COLLECTIONS.settings, { key: 'main' }); if (x) await dbUpdate(CONFIG.COLLECTIONS.settings, { id: x.id }, { value: s, updated_at: timestamp() }); else await dbInsert(CONFIG.COLLECTIONS.settings, { key: 'main', value: s, created_at: timestamp(), updated_at: timestamp() }); await logAudit('save_settings', (currentUser || {}).email || 'system', {}); }
  async function getUsers() { return dbSelect(CONFIG.COLLECTIONS.users, null, { limit: 500, order: { column: 'created_at', ascending: false } }); }
  async function addUser(userData) {
    if (!isAdmin()) throw new Error('Admin permission required');
    if (!userData || !userData.username || !userData.password) throw new Error('Username and password are required');
    var email = userData.username.indexOf('@') >= 0 ? userData.username : userData.username + '@lawbook-ye.local';
    var secondary = global.firebase.initializeApp(config(), 'user-create-' + Date.now());
    try {
      var created = await secondary.auth().createUserWithEmailAndPassword(email, userData.password);
      var profile = { username: userData.username, name: userData.name || userData.username, role: userData.role || 'viewer', permissions: (userData.role === 'admin' ? ['read','write','delete','approve','settings','users','audit'] : ['read']), active: true, created_at: timestamp() };
      await requireDb().collection(CONFIG.COLLECTIONS.users).doc(created.user.uid).set(profile);
      await logAudit('add_user', (currentUser || {}).email || 'admin', { username: userData.username, role: profile.role });
      return Object.assign({ id: created.user.uid }, profile);
    } finally { await secondary.delete(); }
  }
  async function updateUser(id, updates) { if (!isAdmin()) throw new Error('Admin permission required'); updates.updated_at = timestamp(); return dbUpdate(CONFIG.COLLECTIONS.users, { id: id }, updates); }
  async function getImprovementSuggestions() { return []; }
  async function getLaws(section) { return dbSelect(CONFIG.COLLECTIONS.laws, section ? { section: section } : null, { limit: 500, order: { column: 'title', ascending: true } }); }
  async function getLawBySlug(slug) { return dbGet(CONFIG.COLLECTIONS.laws, { slug: slug }); }
  async function getLawArticles(slug, limit) { return dbSelect(CONFIG.COLLECTIONS.articles, { law_slug: slug }, { limit: limit || 500, order: { column: 'article_number', ascending: true } }); }
  async function searchArticles(query, limit) {
    var q = String(query || '').trim();
    if (!q) return [];
    var token = q.toLowerCase().replace(/[\u064B-\u065F\u0670]/g, '').split(/\s+/)[0];
    var snap = await requireDb().collection(CONFIG.COLLECTIONS.articles).where('search_tokens', 'array-contains', token).limit(limit || 50).get();
    return snap.docs.map(withId);
  }
  async function addLaw(data) { if (!isAdmin()) throw new Error('Admin permission required'); var id = data.slug || String(data.title || '').trim().replace(/\s+/g, '-'); await requireDb().collection(CONFIG.COLLECTIONS.laws).doc(id).set(Object.assign({}, data, { slug: id }), { merge: true }); return Object.assign({ id: id }, data, { slug: id }); }
  async function addArticle(data) { if (!canReview()) throw new Error('Review permission required'); return dbInsert(CONFIG.COLLECTIONS.articles, data); }
  async function deleteLaw(slug) { if (!isAdmin()) throw new Error('Admin permission required'); var a = await getLawArticles(slug, 500); await Promise.all(a.map(function (x) { return dbDelete(CONFIG.COLLECTIONS.articles, { id: x.id }); })); return dbDelete(CONFIG.COLLECTIONS.laws, { slug: slug }); }
  async function deleteArticle(id) { if (!isAdmin()) throw new Error('Admin permission required'); return dbDelete(CONFIG.COLLECTIONS.articles, { id: id }); }
  async function getContracts(category) { return dbSelect(CONFIG.COLLECTIONS.contracts, category ? { category: category } : null, { limit: 500, order: { column: 'title', ascending: true } }); }
  async function getPosts() { return dbSelect(CONFIG.COLLECTIONS.posts, null, { limit: 500, order: { column: 'title', ascending: true } }); }

  global.FirebaseBackend = { initialize: initialize, isConfigured: isConfigured, signIn: signIn, signOut: signOut, getSession: getSession, getUser: getUser, dbSelect: dbSelect, dbGet: dbGet, dbInsert: dbInsert, dbUpdate: dbUpdate, dbDelete: dbDelete, dbCount: dbCount, trackEvent: trackEvent, trackPageView: trackPageView, trackSearch: trackSearch, trackAdvisorQuery: trackAdvisorQuery, trackNoResult: trackNoResult, getDashboardData: getDashboardData, addKnowledge: addKnowledge, getKnowledge: getKnowledge, updateKnowledgeWorkflow: updateKnowledgeWorkflow, searchKnowledge: searchKnowledge, logAudit: logAudit, getAuditLog: getAuditLog, getSettings: getSettings, saveSettings: saveSettings, getUsers: getUsers, addUser: addUser, updateUser: updateUser, getImprovementSuggestions: getImprovementSuggestions, getLaws: getLaws, getLawBySlug: getLawBySlug, getLawArticles: getLawArticles, searchArticles: searchArticles, addLaw: addLaw, addArticle: addArticle, deleteLaw: deleteLaw, deleteArticle: deleteArticle, getContracts: getContracts, getPosts: getPosts, CONFIG: CONFIG };
  global.Backend = global.FirebaseBackend;
})(window);
