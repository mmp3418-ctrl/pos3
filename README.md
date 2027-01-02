# كافيه 7070

واجهة عربية لكافيه 7070 في ورشفانة: دخول، لوحة تحكم، كاشير، منتجات، مبيعات ومرتجعات، مشتريات، تقارير، مصروفات، وإعدادات تعمل دون اتصال.

## التشغيل

```bash
npm install
npm run dev
```

الدخول الافتراضي: `admin` / `123456`. التبويبات تُفلتر حسب صلاحيات المستخدم. البيانات تُحفظ محلياً أولاً ثم تُرسل فوراً عبر `cafe_create_sale` و`cafe_create_return` و`cafe_create_purchase` و`cafe_upsert_product` و`cafe_delete_product` و`cafe_upsert_expense` و`cafe_delete_expense` و`cafe_save_settings` و`cafe_upsert_user`، مع تسجيل العمليات في `cafe_record_sync_op`. عند انقطاع الشبكة تبقى العملية في طابور `outbox` وتعاد تلقائياً. إذا بقيت الشبكات فارغة، امنح `anon` صلاحية `SELECT` على الجداول المعنية.

```bash
npx tsc --noEmit
npm run build
npm test
```

## المتغيرات

انظر `.env.example`. لا تضع مفاتيح `service_role` في أي متغير `NEXT_PUBLIC_*`.
