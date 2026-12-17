import fs from 'node:fs';

const EDITORIAL_MARKERS = [
  'إضافة تحريرية',
  'محركات البحث',
  'تقدم هذه الصفحة',
  'تظهر أهمية',
  'من أبرز العبارات المرتبطة',
  'ينبغي قراءة مواد القانون',
  'النص المنشور لأغراض المعرفة',
  'اقرأ وحمّل',
  'يمكن البحث داخل مواد القانون',
  'حفظ الصفحة بصيغة PDF',
  'حفظ القانون PDF',
  'حفظ الشرح PDF',
  'الكتاب المرفوع',
  'سيظهر إشعار جاري تجهيز الملف',
  'روابط قانونية مرتبطة',
  'شرح قانوني مستقل قبل النموذج',
  'أعده وراجعه: المحامي',
  'اكتب القيمة المطلوبة ثم احفظها داخل'
];

const CONTRACT_BODY_START = /^(?:بسم الله|الحمد لله|إنه في يوم|لدى\s+نيابة|الموضوع\s*[:/]|أقر(?:ر)?\s+(?:أنا|بأن)|أنا الموقع|نحن الموقع|بموجب|اتفق الطرفان)/;

function cleanString(value, key = '') {
  if (typeof value !== 'string') return value;
  let text = value;
  if (key === 'title' && text.startsWith('تحميل ') && text.endsWith(' PDF')) {
    text = text.slice(7, -4).trim();
  }
  if (key === 'description') {
    text = text.replace(/^اقرأ وحمّل\s+/, '').replace(/ PDF/g, '');
  }
  if (key === 'text') {
    text = text.split('روابط قانونية مرتبطة', 1)[0].trim();
    text = text.replace(/\s*سيظهر إشعار جاري تجهيز الملف قبل[^.!؟]*[.!؟]?/g, '');
    text = text.replace(/\s*كما يمكن حفظه بصيغة PDF\s*[.!؟]?/g, '');
  }
  return text;
}

export function isEditorialBlock(value) {
  return typeof value === 'string' && EDITORIAL_MARKERS.some(marker => value.includes(marker));
}

export function sanitizeContract(contract) {
  // العقود محررات أصلية؛ لا نحذف أو نقص أي كتلة أو عبارة منها.
  return contract;
}

export function sanitizeValue(value, key = '') {
  if (key === 'contracts' && value && typeof value === 'object') {
    if (Array.isArray(value)) return value.map(item => sanitizeContract(item));
    return Object.fromEntries(Object.entries(value).map(([id, item]) => [id, sanitizeContract(item)]));
  }
  if (Array.isArray(value)) {
    return value
      .filter(item => !(key === 'content' && isEditorialBlock(item)))
      .map(item => sanitizeValue(item, key));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [childKey, sanitizeValue(childValue, childKey)]));
  }
  return cleanString(value, key);
}

export function sanitizeDatabase(database) {
  return sanitizeValue(database);
}

if (process.argv[1] && process.argv[1].endsWith('content-sanitizer.mjs')) {
  const file = process.argv[2] || 'database.json';
  const source = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify(sanitizeDatabase(source), null, 2) + '\n');
  console.log(`Sanitized ${file}`);
}
