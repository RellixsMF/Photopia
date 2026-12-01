'use strict';

const { Telegraf } = require('telegraf');
const config = require('./config');
const db = require('./database/db');
const { log, logErr, errCode } = require('./utils/helpers');
const adminHandler = require('./handlers/adminHandler');
const userHandler = require('./handlers/userHandler');
require('dns').setDefaultResultOrder('ipv4first');

if (!config.BOT_TOKEN) {
  console.error('❌ BOT_TOKEN topilmadi. .env faylini tekshiring.');
  process.exit(1);
}

const bot = new Telegraf(config.BOT_TOKEN, { handlerTimeout: 120000 });

// Hech qanday xatolik botni to'xtatmasligi kerak
process.on('unhandledRejection', (e) => logErr('unhandledRejection', e));
process.on('uncaughtException', (e) => logErr('uncaughtException', e));

bot.catch((err, ctx) => logErr(`update ${ctx && ctx.updateType}`, err));

const bannedNotified = new Map();

// 1) Foydalanuvchi blokladi / blokdan chiqardi
bot.on('my_chat_member', async (ctx, next) => {
  try {
    const upd = ctx.myChatMember;
    if (upd && upd.chat.type === 'private') {
      const status = upd.new_chat_member.status;
      if (status === 'kicked' || status === 'left') db.markBlocked(upd.chat.id, true);
      else if (status === 'member') db.markBlocked(upd.chat.id, false);
    }
  } catch (e) {
    logErr('my_chat_member', e);
  }
  return next();
});

// 2) Global qo'riqchi: faqat shaxsiy chat, ro'yxatga olish, ban tekshiruvi
bot.use(async (ctx, next) => {
  try {
    if (!ctx.from || ctx.from.is_bot) return undefined;
    if (ctx.chat && ctx.chat.type !== 'private') return undefined;
    if (ctx.updateType === 'my_chat_member') return undefined;

    const user = db.touchUser(ctx.from);
    if (user.banned && ctx.from.id !== config.ADMIN_ID) {
      if (ctx.callbackQuery) {
        await ctx.answerCbQuery('🚫 Siz botdan foydalanishdan cheklangansiz.', { show_alert: true }).catch(() => {});
      } else {
        const last = bannedNotified.get(ctx.from.id) || 0;
        if (Date.now() - last > 60000) {
          bannedNotified.set(ctx.from.id, Date.now());
          await ctx
            .reply('🚫 Kechirasiz, siz botdan foydalanishdan cheklangansiz.\nSavollar bo‘lsa, administrator bilan bog‘laning.')
            .catch(() => {});
        }
      }
      return undefined;
    }
  } catch (e) {
    logErr('guard', e);
    return undefined;
  }
  return next();
});

// 3) Handlerlar: admin birinchi (wizard xabarlarini ushlaydi), user oxirgi
adminHandler.register(bot);
userHandler.register(bot);

async function start() {
  await db.init();

  let me;
  try {
    me = await bot.telegram.getMe();
  } catch (e) {
    logErr('getMe — BOT_TOKEN noto‘g‘ri yoki internet yo‘q', e);
    process.exit(1);
  }

  try {
    await bot.telegram.setMyCommands([
      { command: 'start', description: '🏠 Bosh menyu' },
      { command: 'menu', description: '📋 Menyu' },
    ]);
    await bot.telegram.setMyCommands(
      [
        { command: 'start', description: '🏠 Bosh menyu' },
        { command: 'menu', description: '📋 Menyu' },
        { command: 'admin', description: '👑 Admin panel' },
      ],
      { scope: { type: 'chat', chat_id: config.ADMIN_ID } }
    );
  } catch (e) {
    logErr('setMyCommands', e);
  }

  log(`🤖 @${me.username} ishga tushmoqda... (admin: ${config.ADMIN_ID})`);
  bot
    .launch({ dropPendingUpdates: true })
    .catch((e) => {
      logErr(`launch (${errCode(e)})`, e);
      db.flushAll();
      process.exit(1);
    });
  log('✅ Bot ishlayapti');
}

function shutdown(signal) {
  log(`${signal} — to‘xtatilmoqda...`);
  try {
    bot.stop(signal);
  } catch (_) {
    /* bot ishlamayotgan bo'lishi mumkin */
  }
  const force = setTimeout(() => process.exit(0), 5000);
  db.close().finally(() => {
    clearTimeout(force);
    process.exit(0);
  });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));


const http = require('http');
http.createServer((req, res) => {
  res.writeHead(200);
  res.end('Bot ishlayapti');
}).listen(process.env.PORT || 3000);


start();
