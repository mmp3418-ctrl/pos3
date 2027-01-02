# كافيه 7070

واجهة عربية فارغة لنقطة بداية نظام الكافيه في ورشفانة.

## التشغيل

```bash
npm install
npm run dev
```

الدخول الافتراضي: `admin` / `123456`. يعمل دون اتصال عبر `localStorage`، ويستدعي `cafe_verify_login` و`cafe_update_password` عند توفر Supabase.

```bash
npx tsc --noEmit
npm run build
npm test
```

## المتغيرات

انظر `.env.example`. لا تضع مفاتيح `service_role` في أي متغير `NEXT_PUBLIC_*`.
