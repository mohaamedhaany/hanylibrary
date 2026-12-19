# hanylibrary — أرشيفي

أرشيف شخصي لمحمد هاني: كتب قرأها، كتاباته، واقتباسات من كلامه.

**الموقع:** https://mohaamedhaany.github.io/hanylibrary/

## الأقسام

1. **كتب** — الكتب اللي قرأها، كل واحد معروض كقطعة في متحف: الغلاف، سطر عن ليه الكتاب هنا، اقتباس منه، تاجات، وحالة القراءة. صفحة كل كتاب فيها العرض + قارئ كامل يفتح الـPDF في المتصفح.
2. **رواياتي** — كتاباته هو، معروضة كإصدارات: غلاف + وصف + قراءة.
3. **اقتباسات** — اقتباسات من كلامه، كروت كبيرة في شبكة.
4. **مكتبتي** — رف خاص بيّه: يرفع فيه أي PDF من جهازه، بيتخزن في المتصفح (IndexedDB) ومحدش تاني بيشوفه.

## إزاي تضيف كتاب للمعرض العام

1. حط الملف في `books/<id>/book.pdf` والغلاف في `books/<id>/cover.jpg`.
2. ضيف عنصر في `books.json`:

```json
{
  "id": "the-time-machine",
  "title": "The Time Machine",
  "author": "H. G. Wells",
  "year": 1895,
  "note": "سطر واحد بالعامية: ليه الكتاب ده هنا.",
  "quote": "اقتباس من الكتاب (اختياري).",
  "tags": ["خيال علمي", "إنجليزي"],
  "status": "read",          // read | reading | wishlist
  "pages": 110,
  "file": "books/the-time-machine/book.pdf",
  "cover": "books/the-time-machine/cover.jpg",
  "source": "Project Gutenberg #35",
  "license": "Public domain"
}
```

الحقلان `note` و `quote` هما قلب العرض: `note` بيظهر بارز في لوحة القطعة وفي صفحتها. لو `note` فاضي، اللوحة بتظهر بالعنوان والمؤلف والسنة والرقم من غير سطر تعليق ومن غير فراغ — لحد ما يتكتب السطر الحقيقي.

## إزاي تضيف رواية

1. `writings/<id>/cover.jpg` و `writings/<id>/book.pdf`.
2. عنصر في `writings.json`:

```json
{
  "id": "my-novel",
  "title": "اسم الرواية",
  "kind": "رواية",
  "year": 2027,
  "description": "وصف قصير.",
  "tags": ["..."],
  "pages": 120,
  "cover": "writings/my-novel/cover.jpg",
  "file": "writings/my-novel/book.pdf"
}
```

## إزاي تضيف اقتباس

عنصر في `quotes.json`: `{ "id": "...", "text": "...", "note": "سياق قصير", "year": 2026 }`.

## التشغيل محلياً

الموقع ملفات ثابتة، ولازم يفتح من سيرفر (مش `file://`) عشان الـmodules و PDF.js:

```bash
python3 -m http.server 8000
# افتح http://localhost:8000
```

## تفاصيل تقنية

- **PDF.js 4.10.38** مستضاف محلياً في `vendor/` (مع `cmaps/` و `standard_fonts/`) — مفيش اعتماد على CDN.
- **الرف الخاص:** IndexedDB (`book-archive`)، مع تصدير/استيراد المكتبة كلها في ملف JSON واحد.
- **القراءة:** عرض الصفحة أو ملء العرض، تكبير، أوضاع نهاري/سيبيا/ليلي، تنقل بالكيبورد (← التالي، → السابق، Home/End، +/-، F، Esc) وسحب بالإصبع على الموبايل، وحفظ آخر صفحة تلقائي.
- **النشر:** GitHub Pages من فرع `main`، و `.nojekyll` موجود.

## الترخيص

الكتب المعروضة في قسم «كتب» ملك عام (Public Domain): نسخ Project Gutenberg وStandard Ebooks. الكود والتصميم والنصوص بتاعة صاحب الموقع.
