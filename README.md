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
- `os_agent` تطبع عبر تعريف الطابعة المثبت في ويندوز. الاسم في `detected_os_name`، ويُختار من قائمة `GET /printers` (مهلة 2.5 ثانية) أو يُكتب يدوياً. الاختيار من القائمة يُحفظ عبر `cafe_set_connected_printers`، والاسم اليدوي أو المكتشف تلقائياً عبر `cafe_register_detected_printer`. إذا لم يتأكد الحفظ يُستخدم `cafe_save_settings` و`outbox`.
- يبدأ فحص الطابعات عند فتح التطبيق دون تعطيله، ويتكرر عند العودة إلى النافذة أو عودة الاتصال. الفحص وحده لا يكتب في الخادم. لا يعمل تلقائياً على الهواتف.
- اختيار Xprinter 80 تلقائياً يتبع `hardware_settings.auto_detect_installed_printer`، ولا يستبدل اسماً محفوظاً ولا طابعة شبكة أو بلوتوث أو متصفح. يتجاهل موديلات Xprinter الأخرى مثل `XP-246B`.
- `usb` و`bluetooth` و`network` و`bridge_silent` تمر عبر وكيل طباعة محلي على جهاز الكاشير. الوكيل المرفق في `print-agent` ينفّذ مهام `os_agent` فقط، والأنواع الأخرى تحتاج وكيلاً آخر.
- الوكيل يوفّر `GET /health` و`POST /print` مع CORS. المهمة JSON فيها `type` (`escpos` أو `label`) و`raw_base64` و`text` و`copies` و`paper_width` و`open_drawer` و`printer`، ومعها `printer_host` و`printer_port` لطابعات الشبكة. الوكيل هو من يكرر المهمة حسب `copies`.
- مهمة `os_agent` مختلفة: `{ printerName, paperMm, autoCut, openDrawer, copies, receipt: { text, sale } }`. `GET /printers` يعيد مصفوفة `{ name, transport, port, isDefault, status }` مباشرة أو داخل `printers`. قيم `transport`: `usb` و`bluetooth` و`network` و`virtual` و`unknown`، وإذا غابت تُستنتج من المنفذ.
- إذا لم يكن الوكيل يعمل، تفتح الطباعة من المتصفح، ومنها الطباعة التلقائية بعد البيع. إذا استلم الوكيل المهمة ولم يرد، يظهر تنبيه بلا إعادة طباعة حتى لا يتكرر الإيصال.
- إذا رفض الوكيل المهمة يعيد `{ ok: false, error }`، ويظهر نص `error` للكاشير.
- عند نشر النظام على HTTPS قد يطلب Chrome إذن الوصول إلى الشبكة المحلية قبل الاتصال بالوكيل.

#### وكيل الطباعة

برنامج ويندوز صغير في `print-agent/PrintAgent.cs`. يُبنى على جهاز الكاشير بمترجم .NET Framework المرفق مع ويندوز، فلا يحتاج إلى تثبيت أدوات.

1. ثبّت تعريف الطابعة في ويندوز وجرّب «طباعة صفحة اختبار».
2. انسخ مجلد `print-agent` إلى جهاز الكاشير وشغّل `install.cmd`. يعمل الوكيل بعدها تلقائياً مع ويندوز، ويظهر رمز «70» بجانب الساعة.
3. افتح النظام. يسأل الوكيل مرة واحدة عن السماح لعنوان الموقع، فاختر «نعم» ثم حدّث قائمة الطابعات. عناوين `localhost` مسموحة بلا سؤال.

- يستمع على `127.0.0.1:9100` فقط. المواقع المسموحة محفوظة في `%LOCALAPPDATA%\Cafe7070PrintAgent\allowed-sites.txt`.
- الإيصال يُرسم صورة ثم يُرسل بأوامر ESC/POS مع القص وفتح الدرج. طابعات الملصقات والمكتب تطبع عبر تعريفها، بلا قص ولا درج.
- للإزالة شغّل `uninstall.cmd`.

```bash
npx tsc --noEmit
npm run build
npm test
```

## المتغيرات

انظر `.env.example`. لا تضع مفاتيح `service_role` في أي متغير `NEXT_PUBLIC_*`.
