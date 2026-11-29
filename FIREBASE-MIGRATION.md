# حالة تجهيز Firebase

## ما تم فعليًا

تم فحص تكامل Supabase في `backend.js` و`admin.html` و`advisor.html` و`migrate.html` وملفات المخطط. الوظائف المكتشفة تشمل تسجيل الدخول والجلسات، المستخدمين والأدوار، إدارة القوانين والمواد والعقود والمقالات، قاعدة المعرفة وسير اعتمادها، الإحصائيات، سجل العمليات، الإعدادات، والملفات.

تم إنشاء نسخة احتياطية قبل أي تجهيز للترحيل:

- الأرشيف: `/home/ubuntu/repo-audit/backups/lawbook-yemen-pre-firebase-20261129T143856Z.tar.gz`
- ملف SHA-256: `/home/ubuntu/repo-audit/backups/lawbook-yemen-pre-firebase-20261129T143856Z.tar.gz.sha256`
- SHA-256: `b3da86ec7d78f25a7a1c26eddb4077f473a7ab62c37507f832182897af926106`

أضيفت بنية Firebase موازية تشمل `firebase.json` و`firestore.rules` و`firestore.indexes.json` و`firebase-config.example.js` و`firebase-backend.js`. لم تُعدّل صفحات الموقع الحالية لتستخدم Firebase بعد، ولم يُحذف Supabase، ولذلك لا يوجد تعطيل للموقع الحالي.

أضيف أيضًا محول محلي في `scripts/export-local-to-firestore.mjs`. المحول لا يتصل بالشبكة ولا يحذف أو يدمج التكرارات. يخرج ملفات JSONL قابلة للمراجعة، ويحفظ الحقول الأصلية ويكتب معرفات مستقرة للمواد القانونية.

## تصميم الحماية

القوانين والمواد والعقود والمقالات قابلة للقراءة العامة فقط. الكتابة مقصورة على الحسابات الإدارية النشطة بحسب وثائق `admin_users`. المعرفة خاصة بالحسابات الإدارية، وسجل العمليات قراءة للمدير فقط، والتحليلات تسمح بإدخال الحدث دون قراءة عامة. كلمات المرور لا تُحفظ في Firestore؛ Firebase Authentication هو المسؤول عنها.

## قيود Spark المؤثرة

بحسب وثائق Firebase الرسمية، Spark يوفر Firestore بحدود يومية مجانية قدرها 50,000 قراءة و20,000 كتابة و20,000 حذف، مع 1 GiB تخزين و10 GiB نقل شهريًا. يوفر Firebase Hosting حتى 10 GB تخزين و10 GB نقل شهريًا على الخطة المجانية. المصادقة بالبريد متاحة ضمن حدودها المجانية.

لا يعتمد هذا المشروع على Firestore managed export/import للنسخ الاحتياطي؛ وثائق Firebase تشترط تفعيل الفوترة لهذه العملية. بدلًا من ذلك أُضيف workflow في `.github/workflows/backup-local-data.yml` يحفظ نسخة من البيانات المحلية ويولد SHA-256 كقطعة Artifact. لا يزال النسخ السحابي الكامل من Firestore بعد الترحيل بحاجة إلى قرار منفصل، ولا ينبغي ادعاء توفره على Spark دون Billing.

## ما يحتاج تدخل المستخدم

1. افتح [Firebase Console](https://console.firebase.google.com/) وأنشئ مشروعًا جديدًا على Spark، من دون تفعيل Billing.
2. فعّل Cloud Firestore واختر Standard Database ومنطقة ثابتة.
3. فعّل Authentication ثم مزود Email/Password.
4. أنشئ Web App داخل المشروع وانسخ إعداد العميل العام إلى ملف محلي باسم `firebase-config.js` اعتمادًا على `firebase-config.example.js`.
5. أنشئ أول حساب إداري من Authentication، ثم أنشئ وثيقة في `admin_users` باسم UID الحساب، واجعل `role: "admin"` و`active: true`.
6. أرسل `projectId` فقط أو أخبرني أن المشروع أُنشئ، ولا ترسل Service Account JSON أو أي مفتاح خاص في المحادثة.

التفاصيل الكاملة لإنشاء المدير الأول موجودة في `FIRST-ADMIN.md`. قواعد Firestore لا تسمح للمستخدم العادي بإنشاء أو تعديل وثائق الصلاحيات، ولذلك لا يوجد تسجيل ذاتي يمنح دور `admin`. كما أن دور `viewer` لا يقرأ مجموعات الإدارة ولا ينفذ عملياتها؛ والإدخال العام الوحيد المقصود هو تسجيل حدث إحصائي في `site_analytics` دون صلاحية القراءة أو التعديل أو الحذف.

بعد ذلك يمكن تشغيل المحول محليًا عبر:

```bash
node scripts/export-local-to-firestore.mjs
```

ثم تُراجع `firebase-export/manifest.json` والأعداد قبل أي كتابة إلى Firestore. لا يتم اعتماد النقل الكامل قبل مقارنة 272 قانونًا و12,868 مادة و72 عقدًا و22 مقالًا، مع فحص الحقول والتكرارات.

## المصادر الرسمية التي بُني عليها القرار

- [Firebase Pricing](https://firebase.google.com/pricing)
- [Firestore quotas](https://firebase.google.com/docs/firestore/quotas)
- [Firestore export and import](https://firebase.google.com/docs/firestore/manage-data/export-import)
- [Firebase Hosting usage and quotas](https://firebase.google.com/docs/hosting/usage-quotas-pricing)
- [Firebase Authentication limits](https://firebase.google.com/docs/auth/limits)
