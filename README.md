# كافيه 7070

واجهة عربية لكافيه 7070 في ورشفانة: دخول، لوحة تحكم، كاشير، منتجات، مبيعات ومرتجعات، مشتريات، تقارير، مصروفات، وإعدادات تعمل دون اتصال وعلى الجوال.

## التشغيل

```bash
npm install
npm run dev
```

الدخول الافتراضي: `admin` / `123456`. التبويبات تُفلتر حسب صلاحيات المستخدم. نطاقات التقارير (`اليوم` / `7 أيام` / `هذا الشهر`) تُحسب بتوقيت `Africa/Tripoli` (EET) وليس بتقطيع تاريخ UTC. البيانات تُحفظ محلياً أولاً ثم تُرسل فوراً عبر `cafe_create_sale({ p_payload })` و`cafe_create_return` و`cafe_create_purchase` و`cafe_upsert_product` و`cafe_delete_product` و`cafe_upsert_expense` و`cafe_delete_expense` و`cafe_save_settings` و`cafe_upsert_user`، مع تسجيل العمليات في `cafe_record_sync_op`. عند انقطاع الشبكة تبقى العملية في طابور `outbox` (localStorage + IndexedDB) وتعاد تلقائياً عند `online` أو التركيز أو كل 5 ثوانٍ ما دام الطابور غير فارغ، ولا تُحذف إلا بعد تأكيد Supabase أو `deduped: true`. إذا بقيت الشبكات فارغة، امنح `anon` صلاحية `SELECT` على الجداول المعنية.

الكاشير يطبع الإيصال صامتاً بعد البيع دون نافذة معاينة: وضع `silent_print` يرسل ESC/POS إلى وكيل محلي (`http://127.0.0.1:9100/print` افتراضياً)، ووضع `iframe` يستخدم إطاراً مخفياً. إن تعذّر الاتصال بالوكيل تظهر ملاحظة «تعذر الاتصال بالطابعة المحلية» دون إيقاف البيع.

```bash
npx tsc --noEmit
npm run build
npm test
```

## المتغيرات

انظر `.env.example`. لا تضع مفاتيح `service_role` في أي متغير `NEXT_PUBLIC_*`.
