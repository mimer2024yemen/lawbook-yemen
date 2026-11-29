const fs = require('node:fs');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');

(async () => {
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-lawbook',
    firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') },
  });
  const profiles = {
    viewerUid: { username: 'viewer', role: 'viewer', active: true },
    reviewerUid: { username: 'reviewer', role: 'reviewer', active: true },
    editorUid: { username: 'editor', role: 'editor', active: true },
    adminUid: { username: 'admin', role: 'admin', active: true },
  };
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection('laws').doc('law-1').set({ title: 'قانون اختبار', section: 'civil' });
    await Promise.all(Object.entries(profiles).map(([uid, profile]) => db.collection('admin_users').doc(uid).set(profile)));
  });

  const guest = testEnv.unauthenticatedContext().firestore();
  const viewer = testEnv.authenticatedContext('viewerUid').firestore();
  const reviewer = testEnv.authenticatedContext('reviewerUid').firestore();
  const editor = testEnv.authenticatedContext('editorUid').firestore();
  const admin = testEnv.authenticatedContext('adminUid').firestore();

  // Public legal reading remains available.
  await assertSucceeds(guest.collection('laws').doc('law-1').get());
  // No anonymous or viewer writes to public legal content.
  await assertFails(guest.collection('laws').doc('law-1').set({ title: 'tampered' }));
  await assertFails(viewer.collection('laws').doc('law-1').set({ title: 'tampered' }));
  await assertFails(viewer.collection('law_articles').doc('a1').set({ law_slug: 'law-1', article_text: 'x' }));
  // Viewer cannot access or modify management collections or grant admin.
  await assertFails(viewer.collection('knowledge_base').doc('k1').get());
  await assertFails(viewer.collection('advisor_settings').doc('main').get());
  await assertFails(viewer.collection('audit_log').doc('a1').get());
  await assertFails(viewer.collection('admin_users').doc('viewerUid').update({ role: 'admin' }));
  await assertFails(viewer.collection('admin_users').doc('newUid').set({ role: 'admin', active: true }));
  // Reviewer/editor can manage scoped content, but cannot change users/settings.
  await assertSucceeds(reviewer.collection('knowledge_base').doc('k1').set({ status: 'pending', query: 'q' }));
  await assertSucceeds(editor.collection('law_articles').doc('a1').set({ law_slug: 'law-1', article_text: 'نص' }));
  await assertFails(editor.collection('admin_users').doc('viewerUid').update({ role: 'admin' }));
  await assertFails(editor.collection('advisor_settings').doc('main').set({ key: 'main', value: {} }));
  // Only admin can manage users/settings.
  await assertSucceeds(admin.collection('admin_users').doc('newUid').set({ role: 'viewer', active: true }));
  await assertSucceeds(admin.collection('advisor_settings').doc('main').set({ key: 'main', value: {} }));
  // Analytics: valid allowlisted event succeeds; extra/invalid fields fail.
  const validEvent = { type: 'search', data: { query: 'نفقة', results: 3 }, page: '/advisor.html', user_agent: 'test', screen: '1080x1920', device: 'mobile', created_at: new Date().toISOString() };
  await assertSucceeds(guest.collection('site_analytics').doc('ok').set(validEvent));
  await assertFails(guest.collection('site_analytics').doc('extra').set({ ...validEvent, secret: 'forbidden' }));
  await assertFails(guest.collection('site_analytics').doc('bad-type').set({ ...validEvent, type: 'admin_grant' }));
  await assertFails(guest.collection('site_analytics').doc('bad-device').set({ ...validEvent, device: 'server' }));
  await assertFails(guest.collection('site_analytics').doc('bad-data').set({ ...validEvent, data: { arbitrary: 'forbidden' } }));
  await assertFails(guest.collection('site_analytics').doc('read').get());
  await assertSucceeds(admin.collection('site_analytics').doc('ok').get());

  console.log('FIRESTORE_RULES_TEST=PASS');
  await testEnv.cleanup();
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
