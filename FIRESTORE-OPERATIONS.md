# تشغيل Firestore والنسخ الاحتياطي بعد الترحيل

## اختبار القواعد محليًا

الاختبار الموجود في `tests/firestore.rules.test.cjs` يستخدم Firebase Emulator ويختبر الزائر و`viewer` و`reviewer` و`editor` و`admin`. يتحقق من القراءة العامة للقوانين، منع تعديلها من المستخدم العادي، منع التصعيد إلى `admin`، وصلاحيات كل دور، والتحقق من أحداث `site_analytics`.

قبل ربط Firebase الحقيقي، شغّل:

```bash
npx firebase-tools emulators:exec --only firestore --project demo-lawbook "node tests/firestore.rules.test.cjs"
```

النجاح المتوقع هو `FIRESTORE_RULES_TEST=PASS`.

تم تشغيل الاختبار فعليًا في بيئة Firebase Emulator بتاريخ 2026-11-29، وكانت النتيجة `FIRESTORE_RULES_TEST=PASS`. شمل الاختبار الزائر و`viewer` و`reviewer` و`editor` و`admin`، وتحقق من رفض تعديل القوانين، ومنع منح الذات دور `admin`، ومنع الوصول إلى المجموعات الإدارية، وقبول حدث إحصائي صالح ورفض الحقول الزائدة والأنواع غير المسموحة.

## تخزين الملفات والمرفقات على Spark

لا يمكن اعتماد Firebase Cloud Storage كحل Spark؛ وثائق Firebase الحالية تنص على أن Cloud Storage for Firebase يتطلب خطة Blaze، وأن طلبات Spark قد تفشل بـ402 أو403. لذلك لا يتم تفعيل Storage في هذا المشروع ما دام الشرط هو عدم إضافة بطاقة أو تفعيل Billing.

الحل المجاني الآمن في المرحلة الحالية هو فصل الملف الثنائي عن سجل المعرفة: يحتفظ Firestore ببيانات الملف والاسم والحجم والنوع وحالة التحليل والنص المستخرج، بينما يبقى الملف الأصلي لدى المدير محليًا أو في مستودع خاص يملكه المستخدم. لا ينبغي وضع ملفات المستخدمين في مستودع GitHub العام أو داخل Firestore كـbase64. إذا أصبحت المرفقات الثنائية مطلبًا عامًا، فذلك يحتاج خدمة تخزين خارجية بمراجعة مستقلة أو قبول Blaze؛ لا نعدّ ذلك منجزًا ضمن Spark.

## النسخ الاحتياطي بعد ترحيل Firestore

النسخ الاحتياطي المُدار عبر Firestore Export/Import غير متاح على Spark؛ Firebase يشترط Billing وBlaze ويستخدم Cloud Storage. لذلك توجد ثلاثة مستويات مجانية بديلة:

1. قبل كل دفعة استيراد، تُحفظ ملفات JSON المحلية وملفات `firebase-export` ومقارنة الأعداد في GitHub Actions Artifact.
2. بعد إنشاء المشروع، ينشئ المستخدم Service Account مخصصًا للنسخ فقط بصلاحية قراءة Firestore، ويحفظ JSON الخاص به في GitHub Actions Secret باسم `FIREBASE_SERVICE_ACCOUNT_JSON`. لا يوضع المفتاح في JavaScript أو Git.
3. يشغّل GitHub Actions سكربتًا يعتمد Firebase Admin SDK من داخل بيئة CI الموثوقة، يقرأ المجموعات على صفحات، يكتب JSONL مضغوطًا مع SHA-256 ويرفعه كـArtifact محدود مدة الاحتفاظ. هذا يستخدم عمليات قراءة Firestore فقط، ويجب تشغيله بتكرار يناسب حد Spark البالغ 50,000 قراءة يوميًا.

هذا البديل ليس Firestore managed export ولا يَعِد باستعادة ذرية كاملة؛ الاستعادة تكون عبر سكربت دفعات يتحقق من manifest والأعداد قبل الكتابة. يجب الاحتفاظ بنسخة محلية مستقلة أيضًا.
