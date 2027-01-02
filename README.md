# كافيه 7070

واجهة عربية لكافيه 7070 في ورشفانة: دخول، لوحة تحكم، كاشير، منتجات، مبيعات ومرتجعات، مشتريات، تقارير، مصروفات، وإعدادات تعمل دون اتصال وعلى الجوال.

## التشغيل

```bash
npm install
npm run dev
```

الدخول الافتراضي: `admin` / `123456`. التبويبات تُفلتر حسب صلاحيات المستخدم. نطاقات التقارير (`اليوم` / `7 أيام` / `هذا الشهر`) تُحسب بتوقيت `Africa/Tripoli` (EET) وليس بتقطيع تاريخ UTC. البيانات تُحفظ محلياً أولاً ثم تُرسل فوراً عبر `cafe_create_sale({ p_payload })` و`cafe_create_return` و`cafe_create_purchase` و`cafe_upsert_product` و`cafe_delete_product` و`cafe_upsert_expense` و`cafe_delete_expense` و`cafe_save_settings` و`cafe_upsert_user`، مع تسجيل العمليات في `cafe_record_sync_op`. كل عملية تحمل `idempotency_key` و`device_id`. عند الاتصال تُنتظر نتيجة RPC؛ إذا عاد `error` تبقى العملية في الطابور وتظهر الرسالة. عند انقطاع الشبكة تبقى العملية في طابور `outbox` (localStorage + IndexedDB) وتُرسل تلقائياً عند `online` أو `visibilitychange` أو التركيز أو كل 5 ثوانٍ، ولا تُحذف إلا بعد تأكيد Supabase أو `deduped: true`. عند الدخول وعودة التبويب تُحمَّل جداول `cafe_*` ثم تُدمج مع عناصر الطابور المعلّقة. إذا بقيت الشبكات فارغة، امنح `anon` صلاحية `SELECT` على الجداول المعنية.

المرتجع يستدعي `cafe_create_return({ p_payload })` وينقل الفاتورة من قائمة المبيعات إلى المرتجعات. الكاشير يطبع الإيصال بعد البيع على الطابعة النشطة إذا فُعّل خيار «طباعة الإيصال بعد كل بيع».

### الطابعات

تُدار من الإعدادات ← الطابعات والربط، وتُحفظ في `cafe_settings.hardware_settings.printers` مع `active_printer_id`.

- `browser_iframe` تطبع من المتصفح مباشرة. يظهر مربع الطباعة إلا في Chrome بوضع `--kiosk-printing`.
- `usb` و`bluetooth` و`network` و`bridge_silent` تمر عبر وكيل طباعة محلي على جهاز الكاشير. الوكيل ليس جزءاً من هذا المشروع.
- الوكيل يوفّر `GET /health` و`POST /print` مع CORS. المهمة JSON فيها `type` (`escpos` أو `label`) و`raw_base64` و`text` و`copies` و`paper_width` و`open_drawer` و`printer`، ومعها `printer_host` و`printer_port` لطابعات الشبكة. الوكيل هو من يكرر المهمة حسب `copies`.
- إذا لم يكن الوكيل يعمل، تفتح الطباعة اليدوية من المتصفح. الطباعة التلقائية بعد البيع تعرض تنبيهاً فقط.

```bash
npx tsc --noEmit
npm run build
npm test
```

## المتغيرات

انظر `.env.example`. لا تضع مفاتيح `service_role` في أي متغير `NEXT_PUBLIC_*`.
