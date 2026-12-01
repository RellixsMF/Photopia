'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

const DATA_DIR = path.join(__dirname, 'data');

module.exports = {
  // Kredensiallar: faqat .env yoki hosting o'zgaruvchilaridan o'qiladi
  BOT_TOKEN: process.env.BOT_TOKEN || '',
  POLLINATIONS_API_KEY: process.env.POLLINATIONS_API_KEY || '',
  ADMIN_ID: num(process.env.ADMIN_ID, 6953156991),

  // Pollinations endpointlari
  POLLINATIONS_IMAGE_URL: process.env.POLLINATIONS_IMAGE_URL || 'https://gen.pollinations.ai/image',
  POLLINATIONS_TEXT_URL: process.env.POLLINATIONS_TEXT_URL || 'https://gen.pollinations.ai/text',

  // Ma'lumotlar bazasi (MongoDB Atlas ixtiyoriy; bo'sh bo'lsa JSON fayllar ishlatiladi)
  MONGODB_URI: process.env.MONGODB_URI || '',
  MONGODB_DB: process.env.MONGODB_DB || 'aibot',
  DATA_DIR,
  USERS_FILE: path.join(DATA_DIR, 'users.json'),
  SETTINGS_FILE: path.join(DATA_DIR, 'settings.json'),

  // Toshkent vaqti (UTC+5) — "bugun" hisobi uchun
  TZ_OFFSET_HOURS: num(process.env.TZ_OFFSET_HOURS, 5),

  // Limitlar
  MAX_CONCURRENT_GENERATIONS: num(process.env.MAX_CONCURRENT_GENERATIONS, 6),
  MAX_PROMPT_LENGTH: 600,
  IMAGE_TIMEOUT_MS: 120000,
  TEXT_TIMEOUT_MS: 25000,

  // Broadcast: Telegram ~30 xabar/soniya
  BROADCAST_BATCH: 25,
};
