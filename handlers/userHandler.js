'use strict';

const config = require('../config');
const db = require('../database/db');
const img = require('../services/imageService');
const cleaner = require('../utils/chatCleaner');
const { esc, btn, urlBtn, errCode, logErr, fmtDate } = require('../utils/helpers');

const active = new Set(); // hozir rasm chizilayotgan foydalanuvchilar (anti-spam)
const pending = new Map(); // obuna kutilayotgan foydalanuvchining prompti

const chatOf = (ctx) => (ctx.chat && ctx.chat.id) || ctx.from.id;
const isAdminId = (id) => id === config.ADMIN_ID;
const detach = (promise, where) => promise.catch((e) => logErr(where, e));

/** Callback so'roviga bir marta javob beradi (yuklanish belgisini o'chiradi). */
async function ack(ctx, text, alert = false) {
  if (!ctx.callbackQuery || ctx.state._acked) return;
  ctx.state._acked = true;
  try {
    await ctx.answerCbQuery(text, { show_alert: alert });
  } catch (_) {
    /* eski so'rov — e'tibor bermaymiz */
  }
}

/** Callback bo'lsa — xabarni tahrirlaydi, bo'lmasa — yangi menyu yuboradi. */
const show = (ctx, text, rows) =>
  ctx.callbackQuery ? cleaner.navigate(ctx, text, rows) : cleaner.sendMenu(ctx, text, rows);

// ---------------------------------------------------------------- UI matnlari

function mainText(u) {
  const style = img.getStyle(u.style);
  const model = img.getModel(u.model);
  return (
    `🎨 <b>AI Rasm Generator</b>\n\n` +
    `Salom, <b>${esc(u.name)}</b>! 👋\n` +
    `Menga xohlagan rasmingiz tavsifini yozing (o‘zbek, rus yoki ingliz tilida) — men uni rasmga aylantiraman ✨\n\n` +
    `🎭 Uslub: <b>${esc(style.label)}</b>\n` +
    `📐 O‘lcham: <b>${esc(u.ratio)}</b>\n` +
    `🤖 Model: <b>${esc(model.label)}</b>`
  );
}

function mainRows(u) {
  const rows = [
    [btn('🎨 Rasm yaratish', 'menu:gen')],
    [btn('🎭 Uslublar', 'menu:styles'), btn('📐 O‘lchamlar', 'menu:ratios')],
    [btn('🤖 Model tanlash', 'menu:models')],
    [btn(`✨ Promptni kuchaytirish: ${u.enhance ? '✅ ON' : '❌ OFF'}`, 'toggle:enhance')],
    [btn('🎲 Tasodifiy g‘oya', 'act:random'), btn('👤 Mening profilim', 'menu:profile')],
  ];
  if (u.lastPrompt) rows.splice(1, 0, [btn('🔄 Oxirgi promptni qayta chizish', 'act:regen')]);
  return rows;
}

const backRow = () => [btn('⬅️ Orqaga', 'menu:main')];

function pairs(buttons) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return rows;
}

function profileText(u) {
  const settings = db.getSettings();
  const limit = Number(settings.dailyLimit) || 0;
  const used = db.dailyUsed(u);
  return (
    `👤 <b>Mening profilim</b>\n\n` +
    `🆔 ID: <code>${u.id}</code>\n` +
    `📛 Ism: <b>${esc(u.name)}</b>\n` +
    `📅 Qo‘shilgan: <b>${esc(fmtDate(u.joinedAt))}</b>\n\n` +
    `🖼 Yaratilgan rasmlar: <b>${u.generations}</b>\n` +
    `📊 Bugun: <b>${used}${limit > 0 && !isAdminId(u.id) ? ` / ${limit}` : ' / ∞'}</b>\n\n` +
    `🎭 Uslub: <b>${esc(img.getStyle(u.style).label)}</b>\n` +
    `📐 O‘lcham: <b>${esc(u.ratio)}</b>\n` +
    `🤖 Model: <b>${esc(img.getModel(u.model).label)}</b>\n` +
    `✨ Prompt kuchaytirgich: <b>${u.enhance ? 'ON ✅' : 'OFF ❌'}</b>`
  );
}

async function showMain(ctx) {
  const u = db.getUser(ctx.from.id) || db.touchUser(ctx.from);
  return show(ctx, mainText(u), mainRows(u));
}

async function notice(ctx, text) {
  return show(ctx, text, [[btn('🏠 Bosh menyu', 'menu:main')]]);
}

// ---------------------------------------------------------------- Majburiy obuna

async function isSubscribed(telegram, userId) {
  const ch = db.getSettings().channel;
  if (!ch) return true;
  try {
    const m = await telegram.getChatMember(ch.id, userId);
    return ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member === true);
  } catch (e) {
    // Bot kanalda admin bo'lmasa — foydalanuvchilarni qulflab qo'ymaymiz
    logErr('isSubscribed', e);
    return true;
  }
}

async function showSubscribe(ctx, ch) {
  const rows = [];
  if (ch.link) rows.push([urlBtn('📢 Kanalga o‘tish', ch.link)]);
  rows.push([btn('✅ Tekshirish', 'check_sub')]);
  return show(
    ctx,
    `📢 <b>Majburiy obuna</b>\n\nBotdan foydalanish uchun avval <b>${esc(ch.title || ch.id)}</b> kanaliga obuna bo‘ling, so‘ng «✅ Tekshirish» tugmasini bosing.`,
    rows
  );
}

// ---------------------------------------------------------------- Rasm yaratish

async function generate(ctx, rawPrompt) {
  const tg = ctx.telegram;
  const chatId = chatOf(ctx);
  const uid = ctx.from.id;
  const admin = isAdminId(uid);
  const fromCb = !!ctx.callbackQuery;

  // Anti-spam: bir vaqtda faqat bitta rasm
  if (active.has(uid)) {
    if (fromCb) await ack(ctx, '⏳ Avvalgi rasm hali chizilmoqda, kuting…');
    else await cleaner.tempMessage(tg, chatId, '⏳ Avvalgi rasm hali chizilmoqda, iltimos kuting…');
    return;
  }
  active.add(uid);

  let statusId = null;
  let actionTimer = null;
  try {
    await ack(ctx);
    const settings = db.getSettings();
    const user = db.getUser(uid) || db.touchUser(ctx.from);

    if (settings.maintenance && !admin) {
      await notice(ctx, '🛠 <b>Texnik ishlar</b>\n\nBot hozir yangilanmoqda. Tez orada qaytamiz, sabr qiling! 🙏');
      return;
    }

    if (!admin && settings.channel && !(await isSubscribed(tg, uid))) {
      pending.set(uid, rawPrompt);
      await showSubscribe(ctx, settings.channel);
      return;
    }

    const limit = Number(settings.dailyLimit) || 0;
    if (!admin && limit > 0 && db.dailyUsed(user) >= limit) {
      await notice(ctx, `📛 <b>Kunlik limit tugadi</b>\n\nBugun <b>${limit}</b> ta rasm yaratdingiz. Ertaga yana urinib ko‘ring! 🌙`);
      return;
    }

    const prompt = String(rawPrompt).trim().slice(0, config.MAX_PROMPT_LENGTH);
    db.update(uid, { lastPrompt: prompt });

    if (fromCb) await cleaner.dismiss(ctx);
    await cleaner.clearMenu(tg, chatId);

    const status = await tg.sendMessage(chatId, '🎨 Chizilmoqda, kuting...');
    statusId = status.message_id;
    tg.sendChatAction(chatId, 'upload_photo').catch(() => {});
    actionTimer = setInterval(() => tg.sendChatAction(chatId, 'upload_photo').catch(() => {}), 4500);

    let finalPrompt = prompt;
    if (user.enhance) {
      tg.editMessageText(chatId, statusId, undefined, '✨ Prompt yaxshilanmoqda...').catch(() => {});
      finalPrompt = await img.enhancePrompt(prompt);
      tg.editMessageText(chatId, statusId, undefined, '🎨 Chizilmoqda, kuting...').catch(() => {});
    }

    const fullPrompt = img.buildPrompt(finalPrompt, user.style);
    const { buffer, model } = await img.generateImage({ prompt: fullPrompt, model: user.model, ratio: user.ratio });

    const usedAfter = db.dailyUsed(user) + 1;
    const limitLine = !admin && limit > 0 ? `\n📊 Bugun: ${usedAfter}/${limit}` : '';
    const caption =
      `🖼 <b>${esc(prompt.slice(0, 180))}</b>\n\n` +
      `🎭 ${esc(img.getStyle(user.style).label)} · 📐 ${esc(user.ratio)} · 🤖 ${esc(model)}${limitLine}`;
    const markup = {
      inline_keyboard: [
        [btn('🔄 Qayta chizish', 'act:regen')],
        [btn('🎭 Uslubni o‘zgartirish', 'menu:styles'), btn('🏠 Bosh menyu', 'menu:main')],
      ],
    };

    await cleaner.stripLastResult(tg, chatId);
    let sent;
    try {
      sent = await tg.sendPhoto(chatId, { source: buffer }, { caption, parse_mode: 'HTML', reply_markup: markup });
    } catch (e) {
      if (errCode(e) === 403) throw e;
      logErr('sendPhoto (hujjat sifatida yuboriladi)', e);
      sent = await tg.sendDocument(chatId, { source: buffer, filename: 'rasm.jpg' }, { caption, parse_mode: 'HTML', reply_markup: markup });
    }
    cleaner.setLastResult(chatId, sent.message_id);
    db.recordGeneration(uid, prompt);
  } catch (e) {
    logErr(`generate (user ${uid})`, e);
    if (errCode(e) === 403) {
      db.markBlocked(uid, true);
      return;
    }
    await cleaner.sendMenu(
      ctx,
      '😔 <b>Rasm yaratib bo‘lmadi</b>\n\nServer band yoki vaqtinchalik xatolik yuz berdi. Birozdan so‘ng qayta urinib ko‘ring.',
      [[btn('🔄 Qayta urinish', 'act:regen')], [btn('🏠 Bosh menyu', 'menu:main')]]
    );
  } finally {
    if (actionTimer) clearInterval(actionTimer);
    if (statusId) await cleaner.safeDelete(tg, chatId, statusId);
    active.delete(uid);
  }
}

// ---------------------------------------------------------------- Ro'yxatdan o'tkazish

function register(bot) {
  const safe = (fn) => async (ctx, next) => {
    try {
      await fn(ctx, next);
    } catch (e) {
      logErr(`handler (${ctx.updateType})`, e);
      await ack(ctx);
    }
  };

  // /start, /menu, /help
  bot.command(['start', 'menu', 'help'], safe(async (ctx) => {
    await cleaner.safeDelete(ctx.telegram, chatOf(ctx), ctx.message.message_id);
    db.touchUser(ctx.from);
    await showMain(ctx);
  }));

  bot.action('menu:main', safe(async (ctx) => {
    await ack(ctx);
    await showMain(ctx);
  }));

  bot.action('menu:gen', safe(async (ctx) => {
    await ack(ctx);
    await show(
      ctx,
      '✍️ <b>Rasm tavsifini yuboring</b>\n\nNimani chizishimni xohlaysiz? Oddiy matn yozing, masalan:\n<i>«Tog‘lar ustida uchayotgan oltin ajdaho»</i>\n\nO‘zbek, rus yoki ingliz tilida yozishingiz mumkin 🌍',
      [[btn('🏠 Bosh menyu', 'menu:main')]]
    );
  }));

  // Uslublar
  bot.action('menu:styles', safe(async (ctx) => {
    await ack(ctx);
    const u = db.getUser(ctx.from.id) || db.touchUser(ctx.from);
    const buttons = img.STYLES.map((s) => btn(`${u.style === s.id ? '✅ ' : ''}${s.label}`, `style:set:${s.id}`));
    await show(ctx, '🎭 <b>Uslubni tanlang</b>\n\nTanlangan uslub har bir promptingizga avtomatik qo‘shiladi.', [...pairs(buttons), backRow()]);
  }));

  bot.action(/^style:set:(\w+)$/, safe(async (ctx) => {
    const style = img.STYLES.find((s) => s.id === ctx.match[1]);
    if (!style) return ack(ctx);
    db.update(ctx.from.id, { style: style.id });
    await ack(ctx, `✅ Uslub: ${style.label}`);
    await showMain(ctx);
  }));

  // O'lchamlar
  bot.action('menu:ratios', safe(async (ctx) => {
    await ack(ctx);
    const u = db.getUser(ctx.from.id) || db.touchUser(ctx.from);
    const buttons = Object.keys(img.RATIOS).map((r) => {
      const { width, height } = img.RATIOS[r];
      return btn(`${u.ratio === r ? '✅ ' : ''}${r} (${width}×${height})`, `ratio:set:${r}`);
    });
    await show(ctx, '📐 <b>Rasm o‘lchamini tanlang</b>', [...pairs(buttons), backRow()]);
  }));

  bot.action(/^ratio:set:(\d+:\d+)$/, safe(async (ctx) => {
    const ratio = ctx.match[1];
    if (!img.RATIOS[ratio]) return ack(ctx);
    db.update(ctx.from.id, { ratio });
    await ack(ctx, `✅ O‘lcham: ${ratio}`);
    await showMain(ctx);
  }));

  // Modellar
  bot.action('menu:models', safe(async (ctx) => {
    await ack(ctx);
    const u = db.getUser(ctx.from.id) || db.touchUser(ctx.from);
    const buttons = img.MODELS.map((m) => btn(`${u.model === m.id ? '✅ ' : ''}${m.label}`, `model:set:${m.id}`));
    await show(ctx, '🤖 <b>AI modelni tanlang</b>\n\n⚡ Flux — universal\n📷 Realism — foto uslub\n🌸 Anime — anime\n🧊 3D — 3D render\n🚀 Turbo — juda tez', [...pairs(buttons), backRow()]);
  }));

  bot.action(/^model:set:([\w-]+)$/, safe(async (ctx) => {
    const model = img.MODELS.find((m) => m.id === ctx.match[1]);
    if (!model) return ack(ctx);
    db.update(ctx.from.id, { model: model.id });
    await ack(ctx, `✅ Model: ${model.label}`);
    await showMain(ctx);
  }));

  // Prompt kuchaytirgich
  bot.action('toggle:enhance', safe(async (ctx) => {
    const u = db.getUser(ctx.from.id) || db.touchUser(ctx.from);
    const next = !u.enhance;
    db.update(u.id, { enhance: next });
    await ack(ctx, next ? '✨ Prompt kuchaytirgich yoqildi' : '✨ Prompt kuchaytirgich o‘chirildi');
    await showMain(ctx);
  }));

  // Profil
  bot.action('menu:profile', safe(async (ctx) => {
    await ack(ctx);
    const u = db.getUser(ctx.from.id) || db.touchUser(ctx.from);
    await show(ctx, profileText(u), [[btn('🏠 Bosh menyu', 'menu:main')]]);
  }));

  // Tasodifiy g'oya
  bot.action('act:random', safe(async (ctx) => {
    detach(generate(ctx, img.randomPrompt()), 'random');
  }));

  // Qayta chizish
  bot.action('act:regen', safe(async (ctx) => {
    const u = db.getUser(ctx.from.id) || db.touchUser(ctx.from);
    if (!u.lastPrompt) {
      await ack(ctx, 'Avval biror prompt yuboring ✍️', true);
      return;
    }
    detach(generate(ctx, u.lastPrompt), 'regen');
  }));

  // Obunani tekshirish
  bot.action('check_sub', safe(async (ctx) => {
    const uid = ctx.from.id;
    if (!(await isSubscribed(ctx.telegram, uid))) {
      await ack(ctx, '❌ Siz hali kanalga obuna bo‘lmagansiz', true);
      return;
    }
    const prompt = pending.get(uid);
    pending.delete(uid);
    if (prompt) {
      detach(generate(ctx, prompt), 'pending');
      return;
    }
    await ack(ctx, '✅ Rahmat!');
    await showMain(ctx);
  }));

  // Eski / noma'lum tugmalar
  bot.on('callback_query', safe(async (ctx) => {
    await ack(ctx);
    await showMain(ctx);
  }));

  // Oddiy matn = prompt
  bot.on('text', safe(async (ctx) => {
    const text = (ctx.message.text || '').trim();
    if (text.startsWith('/')) {
      await cleaner.safeDelete(ctx.telegram, chatOf(ctx), ctx.message.message_id);
      await showMain(ctx);
      return;
    }
    if (text.length < 3) {
      await cleaner.tempMessage(ctx.telegram, chatOf(ctx), '✍️ Iltimos, rasm tavsifini batafsilroq yozing.');
      return;
    }
    detach(generate(ctx, text), 'text-prompt');
  }));

  // Boshqa turdagi xabarlar (rasm, stiker, ovoz...)
  bot.on('message', safe(async (ctx) => {
    await cleaner.tempMessage(ctx.telegram, chatOf(ctx), '✍️ Iltimos, rasm tavsifini <b>matn</b> ko‘rinishida yuboring.');
  }));
}

module.exports = { register };
