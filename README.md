# 🎨 AI Rasm Generator — Telegram bot

Telegraf + Pollinations.ai asosidagi Telegram bot. Foydalanuvchilar o‘zbek, rus yoki ingliz tilida tavsif yozadi — bot rasm yaratadi.

## Ishga tushirish

```bash
npm install
npm start
```

Node.js 18+ kerak. `.env` fayli tayyor (kalitlar `.env.example` dagi bilan bir xil):

```
BOT_TOKEN=...
POLLINATIONS_API_KEY=...
ADMIN_ID=6953156991
```

> ⚠️ `.env` ni hech kimga bermang va ochiq repozitoriyga yuklamang.

## Imkoniyatlar

**Foydalanuvchi:** rasm yaratish, 8 ta uslub, 4 ta o‘lcham, 5 ta model, Magic Prompt (tarjima + kuchaytirish), tasodifiy g‘oya, profil, qayta chizish, anti-spam (bir vaqtda 1 ta rasm).

**Admin (`/admin`):** statistika, top foydalanuvchilar, broadcast (progress bilan), ban/unban, foydalanuvchi qidirish va xabar yuborish, texnik ishlar rejimi, kunlik limit, majburiy obuna, `users.json` zaxirasi.

## Tuzilma

```
index.js                  — kirish nuqtasi, global qo‘riqchi, xatolarni ushlash
config.js                 — sozlamalar
database/db.js            — atomik JSON baza (users.json, settings.json + .bak)
handlers/userHandler.js   — foydalanuvchi menyulari va rasm yaratish
handlers/adminHandler.js  — admin panel
services/imageService.js  — Pollinations API, uslublar, prompt enhancer
utils/chatCleaner.js      — chatni toza saqlash (eski menyularni o‘chirish)
utils/helpers.js          — umumiy yordamchilar
data/                     — avtomatik yaratiladi (baza fayllari)
```

## Eslatmalar

- Majburiy obuna ishlashi uchun bot kanalda **admin** bo‘lishi kerak.
- Ma’lumotlar `data/` papkasida saqlanadi; uni o‘chirmang va serverda doimiy saqlang.
- Doimiy ishlatish uchun: `npm i -g pm2 && pm2 start index.js --name ai-image-bot`.

## 💾 MongoDB Atlas (doimiy baza, ixtiyoriy)

Hosting o'chib yoqilsa ham foydalanuvchilar yo'qolmasligi uchun bazani bepul MongoDB Atlas (M0) ga ulang:

1. `.env` yoki hosting o'zgaruvchilariga qo'shing:
   `MONGODB_URI=mongodb+srv://USER:PAROL@klaster.xxxxx.mongodb.net/aibot?retryWrites=true&w=majority`
2. `npm install` (mongodb paketi o'rnatiladi) va `npm start`.
3. Konsolda `💾 Baza: MongoDB Atlas ulandi` yozuvi chiqishi kerak.

- Atlas'da `aibot` bazasi, `users` va `settings` kolleksiyalari o'zi yaratiladi.
- Eski `data/users.json` dagi foydalanuvchilar birinchi ishga tushganda Atlas'ga ko'chiriladi.
- `MONGODB_URI` bo'lmasa yoki Atlas ulanmasa, bot avvalgidek JSON fayllar bilan ishlaydi.
- JSON zaxira (`data/`) har doim yozib boriladi, admin paneldagi 💾 tugmasi shundan foydalanadi.

