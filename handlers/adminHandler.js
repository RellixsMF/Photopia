'use strict';

const fs = require('fs');
const config = require('../config');
const db = require('../database/db');
const img = require('../services/imageService');
const cleaner = require('../utils/chatCleaner');
const h = require('../utils/helpers');

const { esc, btn, errCode, errDesc, retryAfter, logErr, sleep } = h;

const states = new Map(); // adminId -> { mode, ... }
const bc = { running: false, cancel: false };

const isAdmin = (ctx) => !!ctx.from && ctx.from.id === config.ADMIN_ID;
const chatOf = (ctx) => (ctx.chat && ctx.chat.id) || ctx.from.id;

async function ack(ctx, text, alert = false) {
  if (!ctx.callbackQuery || ctx.state._acked) return;
  ctx.state._acked = true;
  try {
    await ctx.answerCbQuery(text, { show_alert: alert });
  } catch (_) {
    /* eski so'rov */
  }
}

/** Tugma bosilsa — joyida tahrirlaydi, xabar yozilsa — yangi menyu yuboradi (eskisini o'chiradi). */
function show(ctx, view, note) {
  const text = note ? `${note}\n\n${view.text}` : view.text;
  return ctx.callbackQuery ? cleaner.navigate(ctx, text, view.rows) : cleaner.sendMenu(ctx, text, view.rows);
}

// ---------------------------------------------------------------- Ko'rinishlar

function dashboardView() {
  return {
    text: '👑 <b>Admin panel</b>\n\nBot boshqaruviga xush kelibsiz. Kerakli bo‘limni tanlang 👇',
    rows: [
      [btn('📊 Statistika', 'adm:stats'), btn('🏆 Top foydalanuvchilar', 'adm:top')],
      [btn('📢 Broadcast / Reklama', 'adm:bc')],
      [btn('🚫 Ban', 'adm:ban'), btn('✅ Unban', 'adm:unban')],
      [btn('🔍 Foydalanuvchini qidirish', 'adm:find')],
      [btn('⚙️ Bot sozlamalari', 'adm:set'), btn('💾 Bazani yuklab olish', 'adm:backup')],
      [btn('❌ Yopish', 'adm:close')],
    ],
  };
}

function statsView() {
  const s = db.getStats();
  const mem = process.memoryUsage();
  return {
    text:
      `📊 <b>Statistika</b>\n\n` +
      `👥 Jami foydalanuvchilar: <b>${s.total}</b>\n` +
      `🟢 Bugun faol: <b>${s.activeToday}</b>\n` +
      `🚫 Ban qilinganlar: <b>${s.banned}</b>\n` +
      `📵 Botni bloklaganlar: <b>${s.blocked}</b>\n\n` +
      `🖼 Jami rasmlar: <b>${s.images}</b>\n` +
      `📅 Bugungi rasmlar: <b>${s.imagesToday}</b>\n\n` +
      `⏱ Ish vaqti: <b>${esc(h.fmtUptime(process.uptime()))}</b>\n` +
      `💾 RAM: <b>${h.mb(mem.rss)}</b> (heap: ${h.mb(mem.heapUsed)})`,
    rows: [[btn('🔄 Yangilash', 'adm:stats')], [btn('⬅️ Orqaga', 'adm:home')]],
  };
}

function topView() {
  const list = db.topUsers(15);
  const body = list.length
    ? list
        .map(
          (u, i) =>
            `<b>${i + 1}.</b> ${esc(u.name)} ${u.username ? `(@${esc(u.username)})` : ''}\n` +
            `     🆔 <code>${u.id}</code> — 🖼 <b>${u.generations}</b> ta`
        )
        .join('\n')
    : 'Hozircha hech kim rasm yaratmagan.';
  return {
    text: `🏆 <b>Eng faol foydalanuvchilar</b>\n\n${body}`,
    rows: [[btn('🔄 Yangilash', 'adm:top')], [btn('⬅️ Orqaga', 'adm:home')]],
  };
}

function userView(u) {
  const status = u.banned ? '🚫 Ban qilingan' : '✅ Faol';
  return {
    text:
      `👤 <b>Foydalanuvchi</b>\n\n` +
      `🆔 ID: <code>${u.id}</code>\n` +
      `📛 Ism: <b>${esc(u.name)}</b>\n` +
      `🔗 Username: ${u.username ? `@${esc(u.username)}` : '—'}\n` +
      `📅 Qo‘shilgan: <b>${esc(h.fmtDate(u.joinedAt))}</b>\n` +
      `🕒 Oxirgi faollik: <b>${esc(h.fmtDate(u.lastActive))}</b>\n\n` +
      `🖼 Rasmlar: <b>${u.generations}</b> (bugun: ${db.dailyUsed(u)})\n` +
      `🎭 ${esc(img.getStyle(u.style).label)} · 📐 ${esc(u.ratio)} · 🤖 ${esc(u.model)}\n\n` +
      `🚦 Holat: <b>${status}</b>\n` +
      `📵 Botni bloklagan: <b>${u.blocked ? 'ha' : 'yo‘q'}</b>`,
    rows: [
      [u.banned ? btn('✅ Unban', `adm:uunban:${u.id}`) : btn('🚫 Ban', `adm:uban:${u.id}`)],
      [btn('✉️ Xabar yuborish', `adm:umsg:${u.id}`)],
      [btn('⬅️ Admin panel', 'adm:home')],
    ],
  };
}

function settingsView() {
  const s = db.getSettings();
  const limit = Number(s.dailyLimit) || 0;
  const rows = [
    [btn(`🛠 Texnik ishlar: ${s.maintenance ? '✅ ON' : '❌ OFF'}`, 'adm:smaint')],
    [btn(`📅 Kunlik limit: ${limit > 0 ? limit : '∞'}`, 'adm:slimit')],
    [btn(`📢 Majburiy obuna: ${s.channel ? esc(s.channel.title || s.channel.id) : 'yo‘q'}`, 'adm:schan')],
  ];
  if (s.channel) rows.push([btn('🗑 Kanalni olib tashlash', 'adm:schandel')]);
  rows.push([btn('⬅️ Orqaga', 'adm:home')]);
  return {
    text:
      `⚙️ <b>Bot sozlamalari</b>\n\n` +
      `🛠 Texnik ishlar rejimi: <b>${s.maintenance ? 'YOQILGAN' : 'o‘chiq'}</b>\n` +
      `📅 Kunlik limit: <b>${limit > 0 ? `${limit} ta` : 'cheksiz'}</b>\n` +
      `📢 Majburiy kanal: <b>${s.channel ? esc(s.channel.title || s.channel.id) : 'yo‘q'}</b>`,
    rows,
  };
}

const promptView = (text, extraRows = []) => ({
  text,
  rows: [...extraRows, [btn('❌ Bekor qilish', 'adm:cancel')]],
});

const bcConfirmView = (count) => ({
  text: `📢 <b>Broadcast</b>\n\nYuqoridagi xabar <b>${count}</b> ta foydalanuvchiga yuboriladi.\nTasdiqlaysizmi?`,
  rows: [
    [btn('✅ Yuborish', 'adm:bcsend')],
    [btn('➕ Tugma qo‘shish', 'adm:bcbtn'), btn('❌ Bekor qilish', 'adm:cancel')],
  ],
});

// ---------------------------------------------------------------- Yordamchilar

function dropState(adminId) {
  const st = states.get(adminId);
  states.delete(adminId);
  return st;
}

async function cleanupPreview(ctx, st) {
  if (st && st.previewId) await cleaner.safeDelete(ctx.telegram, chatOf(ctx), st.previewId);
}

function urlMarkup(markup) {
  if (!markup || !Array.isArray(markup.inline_keyboard)) return null;
  const rows = markup.inline_keyboard
    .map((r) => r.filter((b) => b.url).map((b) => ({ text: b.text, url: b.url })))
    .filter((r) => r.length);
  return rows.length ? { inline_keyboard: rows } : null;
}

function parseButtons(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const i = line.lastIndexOf('|');
    if (i < 1) continue;
    const label = line.slice(0, i).trim();
    const url = line.slice(i + 1).trim();
    if (label && /^(https?:\/\/|tg:\/\/)\S+$/i.test(url)) rows.push([{ text: label.slice(0, 60), url }]);
  }
  return rows.length ? { inline_keyboard: rows } : null;
}

async function resolveChannel(ctx, input) {
  const raw = input.trim().replace(/^https?:\/\/t\.me\//i, '');
  const id = /^-?\d+$/.test(raw) ? Number(raw) : raw.startsWith('@') ? raw : `@${raw}`;
  const chat = await ctx.telegram.getChat(id);
  let warn = '';
  try {
    const me = await ctx.telegram.getMe();
    const m = await ctx.telegram.getChatMember(chat.id, me.id);
    if (!['administrator', 'creator'].includes(m.status)) warn = '⚠️ Bot kanalda admin emas — obunani tekshira olmaydi!';
  } catch (_) {
    warn = '⚠️ Bot kanalda admin emas — obunani tekshira olmaydi!';
  }
  const link = chat.username ? `https://t.me/${chat.username}` : chat.invite_link || null;
  return { channel: { id: chat.id, title: chat.title || chat.username || String(chat.id), link }, warn };
}

// ---------------------------------------------------------------- Broadcast

async function sendOne(telegram, id, srcChat, srcMsg, markup) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await telegram.copyMessage(id, srcChat, srcMsg, markup ? { reply_markup: markup } : {});
      return 'ok';
    } catch (e) {
      const code = errCode(e);
      const desc = errDesc(e);
      if (code === 429) {
        await sleep((retryAfter(e) || 2) * 1000 + 500);
        continue;
      }
      if (code === 403 || (code === 400 && /chat not found|deactivated|PEER_ID_INVALID/i.test(desc))) {
        db.markBlocked(id, true);
        return 'blocked';
      }
      logErr(`broadcast -> ${id}`, e);
      return 'fail';
    }
  }
  return 'fail';
}

async function runBroadcast(ctx, st, controlId) {
  const tg = ctx.telegram;
  const chatId = chatOf(ctx);
  const srcChat = chatId;
  const ids = db.broadcastIds().filter((id) => id !== config.ADMIN_ID);
  const total = ids.length;
  const stats = { ok: 0, blocked: 0, fail: 0 };
  const stopRows = [[btn('⛔ To‘xtatish', 'adm:bcstop')]];
  bc.running = true;
  bc.cancel = false;

  const progress = async (final) => {
    const done = stats.ok + stats.blocked + stats.fail;
    const text = final
      ? `${bc.cancel ? '⛔ <b>Broadcast to‘xtatildi</b>' : '✅ <b>Broadcast yakunlandi</b>'}\n\n` +
        `📨 Yuborildi: <b>${stats.ok}</b>\n🚫 Botni bloklagan: <b>${stats.blocked}</b>\n⚠️ Xatolik: <b>${stats.fail}</b>\n👥 Jami: <b>${total}</b>`
      : `📢 <b>Yuborilmoqda: ${done}/${total}...</b>\n\n<code>${h.progressBar(done, total)}</code>\n\n✅ ${stats.ok} · 🚫 ${stats.blocked} · ⚠️ ${stats.fail}`;
    try {
      await tg.editMessageText(chatId, controlId, undefined, text, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: final ? [[btn('⬅️ Admin panel', 'adm:home')]] : stopRows },
      });
    } catch (e) {
      if (!/not modified/i.test(errDesc(e)) && final) {
        await cleaner.sendMenu(ctx, text, [[btn('⬅️ Admin panel', 'adm:home')]]);
      }
    }
  };

  try {
    let lastEdit = 0;
    for (let i = 0; i < ids.length; i += config.BROADCAST_BATCH) {
      if (bc.cancel) break;
      const started = Date.now();
      const slice = ids.slice(i, i + config.BROADCAST_BATCH);
      const res = await Promise.all(slice.map((id) => sendOne(tg, id, srcChat, st.previewId, st.markup)));
      for (const r of res) stats[r] += 1;
      if (Date.now() - lastEdit > 1500) {
        lastEdit = Date.now();
        await progress(false);
      }
      const spent = Date.now() - started;
      if (spent < 1100) await sleep(1100 - spent);
    }
  } catch (e) {
    logErr('runBroadcast', e);
  } finally {
    await progress(true);
    await cleanupPreview(ctx, st);
    states.delete(config.ADMIN_ID);
    bc.running = false;
    bc.cancel = false;
  }
}

// ---------------------------------------------------------------- Admin matn/xabar kutish (wizard)

async function handleWizard(ctx, st) {
  const tg = ctx.telegram;
  const chatId = chatOf(ctx);
  const adminId = ctx.from.id;
  const msg = ctx.message;
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  const dropInput = () => cleaner.safeDelete(tg, chatId, msg.message_id);

  switch (st.mode) {
    case 'ban':
    case 'unban':
    case 'find': {
      await dropInput();
      if (!text) return cleaner.tempMessage(tg, chatId, '✍️ ID yoki @username yuboring.');
      const u = db.findUser(text);
      if (!u) return cleaner.tempMessage(tg, chatId, '❌ Foydalanuvchi topilmadi. Qayta urinib ko‘ring yoki bekor qiling.');
      states.delete(adminId);
      let note = '';
      if (st.mode === 'ban') {
        if (u.id === config.ADMIN_ID) note = '⛔ Adminni ban qilib bo‘lmaydi.';
        else {
          db.setBan(u.id, true);
          note = '🚫 Foydalanuvchi ban qilindi.';
        }
      } else if (st.mode === 'unban') {
        db.setBan(u.id, false);
        note = '✅ Foydalanuvchi blokdan chiqarildi.';
        tg.sendMessage(u.id, '✅ Cheklov olib tashlandi. Botdan yana foydalanishingiz mumkin — /start').catch(() => {});
      }
      return show(ctx, userView(u), note);
    }

    case 'limit': {
      await dropInput();
      const n = Number(text);
      if (!/^\d+$/.test(text) || n > 100000) return cleaner.tempMessage(tg, chatId, '❌ 0 dan 100000 gacha butun son yuboring.');
      states.delete(adminId);
      db.setSetting('dailyLimit', n);
      return show(ctx, settingsView(), n > 0 ? `✅ Kunlik limit: ${n} ta` : '✅ Limit olib tashlandi (cheksiz)');
    }

    case 'chan': {
      await dropInput();
      if (!text) return cleaner.tempMessage(tg, chatId, '✍️ Kanal @username yoki ID sini yuboring.');
      try {
        const { channel, warn } = await resolveChannel(ctx, text);
        states.delete(adminId);
        db.setSetting('channel', channel);
        return show(ctx, settingsView(), `✅ Majburiy obuna kanali o‘rnatildi.${warn ? `\n${warn}` : ''}`);
      } catch (e) {
        logErr('resolveChannel', e);
        return cleaner.tempMessage(tg, chatId, '❌ Kanal topilmadi. Bot kanalga qo‘shilgan (admin) ekanini tekshiring.', 6000);
      }
    }

    case 'dm': {
      let note;
      try {
        await tg.copyMessage(st.target, chatId, msg.message_id);
        note = '✅ Xabar yuborildi.';
      } catch (e) {
        if (errCode(e) === 403) db.markBlocked(st.target, true);
        note = '❌ Xabar yuborilmadi (foydalanuvchi botni bloklagan bo‘lishi mumkin).';
      }
      await dropInput();
      states.delete(adminId);
      const u = db.getUser(st.target);
      return u ? show(ctx, userView(u), note) : show(ctx, dashboardView(), note);
    }

    case 'bc':
    case 'bcready': {
      try {
        const markup = urlMarkup(msg.reply_markup);
        const preview = await tg.copyMessage(chatId, chatId, msg.message_id, markup ? { reply_markup: markup } : {});
        await dropInput();
        if (st.previewId) await cleaner.safeDelete(tg, chatId, st.previewId);
        const next = { mode: 'bcready', previewId: preview.message_id, markup };
        states.set(adminId, next);
        return show(ctx, bcConfirmView(db.broadcastIds().filter((id) => id !== config.ADMIN_ID).length));
      } catch (e) {
        logErr('broadcast preview', e);
        return cleaner.tempMessage(tg, chatId, '❌ Bu turdagi xabarni yuborib bo‘lmaydi. Matn, rasm, video yoki forward qiling.', 6000);
      }
    }

    case 'bcbtn': {
      await dropInput();
      const markup = text ? parseButtons(text) : null;
      if (!markup) return cleaner.tempMessage(tg, chatId, '❌ Format: <code>Matn | https://link</code> (har bir tugma yangi qatorda).', 7000);
      try {
        await tg.editMessageReplyMarkup(chatId, st.previewId, undefined, markup);
      } catch (e) {
        logErr('bcbtn', e);
        return cleaner.tempMessage(tg, chatId, '❌ Tugmalarni qo‘shib bo‘lmadi.');
      }
      st.markup = markup;
      st.mode = 'bcready';
      return show(ctx, bcConfirmView(db.broadcastIds().filter((id) => id !== config.ADMIN_ID).length), '✅ Tugmalar qo‘shildi.');
    }

    default:
      states.delete(adminId);
      return null;
  }
}

// ---------------------------------------------------------------- Ro'yxatdan o'tkazish

function register(bot) {
  bot.command('admin', async (ctx) => {
    try {
      await cleaner.safeDelete(ctx.telegram, chatOf(ctx), ctx.message.message_id);
      if (!isAdmin(ctx)) {
        await cleaner.tempMessage(ctx.telegram, chatOf(ctx), '⛔ Sizda ruxsat yo‘q');
        return;
      }
      const st = dropState(ctx.from.id);
      await cleanupPreview(ctx, st);
      await show(ctx, dashboardView());
    } catch (e) {
      logErr('/admin', e);
    }
  });

  bot.action(/^adm:(.+)$/, async (ctx) => {
    try {
      if (!isAdmin(ctx)) {
        await ack(ctx, '⛔ Sizda ruxsat yo‘q', true);
        return;
      }
      const adminId = ctx.from.id;
      const [cmd, arg] = ctx.match[1].split(':');
      const target = arg ? Number(arg) : null;

      switch (cmd) {
        case 'home':
        case 'cancel': {
          await ack(ctx);
          const st = dropState(adminId);
          await cleanupPreview(ctx, st);
          return void (await show(ctx, dashboardView()));
        }
        case 'close': {
          await ack(ctx);
          const st = dropState(adminId);
          await cleanupPreview(ctx, st);
          return void (await cleaner.dismiss(ctx));
        }
        case 'stats':
          await ack(ctx);
          return void (await show(ctx, statsView()));
        case 'top':
          await ack(ctx);
          return void (await show(ctx, topView()));

        // --- Ban / Unban / Qidirish
        case 'ban':
          await ack(ctx);
          states.set(adminId, { mode: 'ban' });
          return void (await show(ctx, promptView('🚫 <b>Ban</b>\n\nBan qilinadigan foydalanuvchining <b>ID</b> raqamini yoki <b>@username</b> ini yuboring.')));
        case 'unban':
          await ack(ctx);
          states.set(adminId, { mode: 'unban' });
          return void (await show(ctx, promptView('✅ <b>Unban</b>\n\nBlokdan chiqariladigan foydalanuvchining <b>ID</b> raqamini yoki <b>@username</b> ini yuboring.')));
        case 'find':
          await ack(ctx);
          states.set(adminId, { mode: 'find' });
          return void (await show(ctx, promptView('🔍 <b>Qidirish</b>\n\nFoydalanuvchi <b>ID</b> raqami yoki <b>@username</b> ini yuboring.')));
        case 'user': {
          await ack(ctx);
          const u = db.getUser(target);
          return void (await show(ctx, u ? userView(u) : dashboardView(), u ? '' : '❌ Topilmadi'));
        }
        case 'uban':
        case 'uunban': {
          const u = db.getUser(target);
          if (!u) return void (await ack(ctx, 'Topilmadi', true));
          if (cmd === 'uban' && u.id === config.ADMIN_ID) return void (await ack(ctx, '⛔ Adminni ban qilib bo‘lmaydi', true));
          db.setBan(u.id, cmd === 'uban');
          if (cmd === 'uunban') ctx.telegram.sendMessage(u.id, '✅ Cheklov olib tashlandi. Botdan yana foydalanishingiz mumkin — /start').catch(() => {});
          await ack(ctx, cmd === 'uban' ? '🚫 Ban qilindi' : '✅ Unban qilindi');
          return void (await show(ctx, userView(u)));
        }
        case 'umsg': {
          const u = db.getUser(target);
          if (!u) return void (await ack(ctx, 'Topilmadi', true));
          await ack(ctx);
          states.set(adminId, { mode: 'dm', target: u.id });
          return void (await show(ctx, promptView(`✉️ <b>Xabar yuborish</b>\n\n<b>${esc(u.name)}</b> (<code>${u.id}</code>) ga yuboriladigan xabarni yuboring (matn, rasm, video...).`)));
        }

        // --- Broadcast
        case 'bc': {
          if (bc.running) return void (await ack(ctx, '⏳ Broadcast hozir davom etmoqda', true));
          await ack(ctx);
          const old = dropState(adminId);
          await cleanupPreview(ctx, old);
          states.set(adminId, { mode: 'bc' });
          return void (await show(ctx, promptView('📢 <b>Broadcast</b>\n\nBarcha foydalanuvchilarga yuboriladigan xabarni yuboring:\n• matn\n• rasm (izoh bilan)\n• video\n• forward qilingan post (URL tugmalari bilan)\n\nKeyin ko‘rib chiqib, tasdiqlaysiz.')));
        }
        case 'bcbtn': {
          const st = states.get(adminId);
          if (!st || !st.previewId) return void (await ack(ctx, 'Avval xabar yuboring', true));
          await ack(ctx);
          st.mode = 'bcbtn';
          return void (await show(ctx, {
            text: '➕ <b>Tugma qo‘shish</b>\n\nHar bir tugmani yangi qatorda shu formatda yuboring:\n<code>Matn | https://link.uz</code>',
            rows: [[btn('⬅️ Orqaga', 'adm:bcback')], [btn('❌ Bekor qilish', 'adm:cancel')]],
          }));
        }
        case 'bcback': {
          const st = states.get(adminId);
          if (!st || !st.previewId) return void (await ack(ctx, 'Avval xabar yuboring', true));
          await ack(ctx);
          st.mode = 'bcready';
          return void (await show(ctx, bcConfirmView(db.broadcastIds().filter((id) => id !== config.ADMIN_ID).length)));
        }
        case 'bcsend': {
          const st = states.get(adminId);
          if (!st || st.mode !== 'bcready' || !st.previewId) return void (await ack(ctx, 'Avval xabar yuboring', true));
          if (bc.running) return void (await ack(ctx, '⏳ Broadcast allaqachon davom etmoqda', true));
          await ack(ctx, '🚀 Yuborish boshlandi');
          bc.running = true;
          const controlId = ctx.callbackQuery.message.message_id;
          await cleaner.navigate(ctx, '📢 <b>Yuborilmoqda: 0...</b>', [[btn('⛔ To‘xtatish', 'adm:bcstop')]]);
          runBroadcast(ctx, st, controlId).catch((e) => logErr('runBroadcast', e));
          return undefined;
        }
        case 'bcstop':
          bc.cancel = true;
          return void (await ack(ctx, '⛔ To‘xtatilmoqda...'));

        // --- Sozlamalar
        case 'set':
          await ack(ctx);
          return void (await show(ctx, settingsView()));
        case 'smaint': {
          const s = db.getSettings();
          db.setSetting('maintenance', !s.maintenance);
          await ack(ctx, !s.maintenance ? '🛠 Texnik ishlar YOQILDI' : '✅ Texnik ishlar o‘chirildi');
          return void (await show(ctx, settingsView()));
        }
        case 'slimit':
          await ack(ctx);
          states.set(adminId, { mode: 'limit' });
          return void (await show(ctx, promptView('📅 <b>Kunlik limit</b>\n\nHar bir foydalanuvchi kuniga nechta rasm yaratishi mumkin? Son yuboring.\n<code>0</code> — cheksiz.')));
        case 'schan':
          await ack(ctx);
          states.set(adminId, { mode: 'chan' });
          return void (await show(ctx, promptView('📢 <b>Majburiy obuna</b>\n\nKanal <b>@username</b> yoki ID sini yuboring.\n⚠️ Bot shu kanalda <b>admin</b> bo‘lishi shart.')));
        case 'schandel':
          db.setSetting('channel', null);
          await ack(ctx, '🗑 Kanal olib tashlandi');
          return void (await show(ctx, settingsView()));

        // --- Zaxira
        case 'backup': {
          await ack(ctx, '💾 Yuborilmoqda...');
          db.flushAll();
          await ctx.telegram.sendDocument(
            chatOf(ctx),
            { source: fs.createReadStream(config.USERS_FILE), filename: `users-backup-${h.localDate()}.json` },
            { caption: `💾 <b>users.json</b> zaxira nusxasi\n🕒 ${esc(h.fmtDate(new Date().toISOString()))}`, parse_mode: 'HTML' }
          );
          return undefined;
        }

        default:
          await ack(ctx);
          return void (await show(ctx, dashboardView()));
      }
    } catch (e) {
      logErr(`admin action ${ctx.callbackQuery && ctx.callbackQuery.data}`, e);
      await ack(ctx, '⚠️ Xatolik yuz berdi', true);
    }
  });

  // Admin yozgan xabarlar (wizard javoblari)
  bot.on('message', async (ctx, next) => {
    if (!isAdmin(ctx)) return next();
    const st = states.get(ctx.from.id);
    if (!st) return next();
    if (typeof ctx.message.text === 'string' && ctx.message.text.startsWith('/')) {
      states.delete(ctx.from.id);
      await cleanupPreview(ctx, st);
      return next();
    }
    try {
      await handleWizard(ctx, st);
    } catch (e) {
      logErr('admin wizard', e);
    }
    return undefined;
  });
}

module.exports = { register };
