'use strict';

const { logErr, errDesc } = require('./helpers');

/**
 * Chat tozaligi:
 *  - har bir chatda faqat BITTA "menyu" xabari bo'ladi (menus)
 *  - eng oxirgi natija rasmida tugmalar qoladi, eskilaridan tugmalar olib tashlanadi (results)
 */
const menus = new Map(); // chatId -> messageId
const results = new Map(); // chatId -> messageId

const BASE = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
const chatOf = (ctx) => (ctx.chat && ctx.chat.id) || ctx.from.id;
const isNotModified = (e) => /message is not modified/i.test(errDesc(e));

async function safeDelete(telegram, chatId, messageId) {
  if (!chatId || !messageId) return false;
  try {
    await telegram.deleteMessage(chatId, messageId);
    return true;
  } catch (_) {
    return false;
  }
}

async function stripKeyboard(telegram, chatId, messageId) {
  if (!chatId || !messageId) return;
  try {
    await telegram.editMessageReplyMarkup(chatId, messageId, undefined, { inline_keyboard: [] });
  } catch (_) {
    /* xabar o'chirilgan yoki allaqachon tugmasiz */
  }
}

async function clearMenu(telegram, chatId) {
  const id = menus.get(chatId);
  if (id) {
    menus.delete(chatId);
    await safeDelete(telegram, chatId, id);
  }
}

/** Yangi menyu xabarini yuboradi, eskisini o'chiradi. */
async function sendMenu(ctx, text, rows, extra = {}) {
  const chatId = chatOf(ctx);
  await clearMenu(ctx.telegram, chatId);
  try {
    const m = await ctx.telegram.sendMessage(chatId, text, {
      ...BASE,
      ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
      ...extra,
    });
    menus.set(chatId, m.message_id);
    return m;
  } catch (e) {
    logErr('sendMenu', e);
    return null;
  }
}

/**
 * Tugma bosilganda: bosilgan xabarni tahrirlaydi (edit). Agar xabar rasm bo'lsa —
 * rasmni saqlab, tugmalarini olib tashlaydi va yangi menyu yuboradi.
 */
async function navigate(ctx, text, rows) {
  const msg = ctx.callbackQuery && ctx.callbackQuery.message;
  if (!msg) return sendMenu(ctx, text, rows);
  const chatId = msg.chat ? msg.chat.id : chatOf(ctx);

  if (typeof msg.text === 'string') {
    try {
      await ctx.telegram.editMessageText(chatId, msg.message_id, undefined, text, {
        ...BASE,
        reply_markup: { inline_keyboard: rows },
      });
    } catch (e) {
      if (!isNotModified(e)) {
        await safeDelete(ctx.telegram, chatId, msg.message_id);
        return sendMenu(ctx, text, rows);
      }
    }
    const old = menus.get(chatId);
    if (old && old !== msg.message_id) await safeDelete(ctx.telegram, chatId, old);
    menus.set(chatId, msg.message_id);
    return msg;
  }

  await stripKeyboard(ctx.telegram, chatId, msg.message_id);
  return sendMenu(ctx, text, rows);
}

/** Tugma bosilgan xabarni "yopadi": matn bo'lsa o'chiradi, rasm bo'lsa tugmalarini oladi. */
async function dismiss(ctx) {
  const msg = ctx.callbackQuery && ctx.callbackQuery.message;
  if (!msg) return;
  const chatId = msg.chat ? msg.chat.id : chatOf(ctx);
  if (typeof msg.text === 'string') {
    if (menus.get(chatId) === msg.message_id) menus.delete(chatId);
    await safeDelete(ctx.telegram, chatId, msg.message_id);
  } else {
    await stripKeyboard(ctx.telegram, chatId, msg.message_id);
  }
}

/** Qisqa muddatli xabar — vaqt o'tgach o'zi o'chadi. */
async function tempMessage(telegram, chatId, text, ms = 4000) {
  try {
    const m = await telegram.sendMessage(chatId, text, BASE);
    const t = setTimeout(() => safeDelete(telegram, chatId, m.message_id), ms);
    if (t.unref) t.unref();
    return m;
  } catch (e) {
    logErr('tempMessage', e);
    return null;
  }
}

function setLastResult(chatId, messageId) {
  results.set(chatId, messageId);
}

async function stripLastResult(telegram, chatId) {
  const id = results.get(chatId);
  if (id) {
    results.delete(chatId);
    await stripKeyboard(telegram, chatId, id);
  }
}

module.exports = {
  safeDelete,
  stripKeyboard,
  clearMenu,
  sendMenu,
  navigate,
  dismiss,
  tempMessage,
  setLastResult,
  stripLastResult,
};
