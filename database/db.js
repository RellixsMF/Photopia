'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');
const { localDate, log, logErr, sleep } = require('../utils/helpers');

/**
 * Atomik JSON saqlagich:
 *  - xotirada ishlaydi (tez), o'zgarishlar 800 ms ichida diskka yoziladi (debounce)
 *  - yozish: tmp fayl -> eski faylni .bak ga nusxalash -> rename (yarim yozilgan fayl bo'lmaydi)
 *  - asosiy fayl buzilgan bo'lsa, .bak dan tiklanadi
 */
class JsonStore {
  constructor(file, defaults) {
    this.file = file;
    this.defaults = defaults;
    this.data = null;
    this.timer = null;
    this.onTouch = null; // MongoDB sinxronlash uchun ilgak
    this._load();
  }

  _load() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    for (const f of [this.file, `${this.file}.bak`]) {
      try {
        if (!fs.existsSync(f)) continue;
        const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.data = parsed;
          if (f !== this.file) log(`⚠️ ${path.basename(this.file)} zaxira nusxadan tiklandi`);
          return;
        }
      } catch (e) {
        logErr(`${path.basename(f)} o'qilmadi`, e);
      }
    }
    this.data = JSON.parse(JSON.stringify(this.defaults));
    this.flush();
  }

  touch() {
    if (this.onTouch) {
      try {
        this.onTouch();
      } catch (_) {
        /* ilgak xatosi asosiy ishga xalaqit bermasin */
      }
    }
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, 800);
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    try {
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      if (fs.existsSync(this.file)) {
        try {
          fs.copyFileSync(this.file, `${this.file}.bak`);
        } catch (_) {
          /* zaxira nusxa muhim emas */
        }
      }
      fs.renameSync(tmp, this.file);
    } catch (e) {
      logErr(`${path.basename(this.file)} saqlanmadi`, e);
    }
  }
}

const DEFAULT_SETTINGS = { maintenance: false, dailyLimit: 0, channel: null };

const usersStore = new JsonStore(config.USERS_FILE, { users: {} });
const settingsStore = new JsonStore(config.SETTINGS_FILE, DEFAULT_SETTINGS);

if (!usersStore.data.users || typeof usersStore.data.users !== 'object') usersStore.data.users = {};
settingsStore.data = Object.assign({}, DEFAULT_SETTINGS, settingsStore.data);

const U = () => usersStore.data.users;

// ---------- Foydalanuvchilar ----------

function fullName(from) {
  return (
    [from.first_name, from.last_name].filter(Boolean).join(' ').trim() ||
    from.username ||
    'Foydalanuvchi'
  );
}

function touchUser(from) {
  const id = String(from.id);
  const nowIso = new Date().toISOString();
  let u = U()[id];
  if (!u) {
    u = {
      id: from.id,
      username: '',
      name: '',
      joinedAt: nowIso,
      lastActive: nowIso,
      lastActiveDay: localDate(),
      generations: 0,
      style: 'none',
      ratio: '1:1',
      model: 'flux',
      enhance: true,
      banned: false,
      blocked: false,
      lastPrompt: '',
      dayDate: localDate(),
      dayCount: 0,
      history: [],
    };
    U()[id] = u;
  }
  u.username = from.username || '';
  u.name = fullName(from);
  u.lastActive = nowIso;
  u.lastActiveDay = localDate();
  u.blocked = false;
  usersStore.touch();
  return u;
}

const getUser = (id) => U()[String(id)] || null;

function update(id, patch) {
  const u = getUser(id);
  if (!u) return null;
  Object.assign(u, patch);
  usersStore.touch();
  return u;
}

function dailyUsed(u) {
  return u && u.dayDate === localDate() ? u.dayCount || 0 : 0;
}

function recordGeneration(id, prompt) {
  const u = getUser(id);
  if (!u) return;
  const today = localDate();
  if (u.dayDate !== today) {
    u.dayDate = today;
    u.dayCount = 0;
  }
  u.dayCount += 1;
  u.generations += 1;
  u.history = (u.history || []).concat({ prompt: String(prompt).slice(0, 200), at: new Date().toISOString() }).slice(-20);
  usersStore.touch();
}

function setBan(id, flag) {
  return update(id, { banned: !!flag });
}

function markBlocked(id, flag) {
  return update(id, { blocked: !!flag });
}

function findUser(query) {
  let q = String(query || '').trim();
  if (!q) return null;
  q = q.replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
  if (/^\d{3,}$/.test(q)) return getUser(q);
  const lower = q.toLowerCase();
  return Object.values(U()).find((u) => u.username && u.username.toLowerCase() === lower) || null;
}

function topUsers(n = 15) {
  return Object.values(U())
    .filter((u) => u.generations > 0)
    .sort((a, b) => b.generations - a.generations)
    .slice(0, n);
}

function getStats() {
  const today = localDate();
  const users = Object.values(U());
  let activeToday = 0;
  let banned = 0;
  let blocked = 0;
  let images = 0;
  let imagesToday = 0;
  for (const u of users) {
    if (u.lastActiveDay === today) activeToday += 1;
    if (u.banned) banned += 1;
    if (u.blocked) blocked += 1;
    images += u.generations || 0;
    imagesToday += u.dayDate === today ? u.dayCount || 0 : 0;
  }
  return { total: users.length, activeToday, banned, blocked, images, imagesToday };
}

function broadcastIds() {
  return Object.values(U())
    .filter((u) => !u.banned && !u.blocked)
    .map((u) => Number(u.id));
}

// ---------- Sozlamalar ----------

const getSettings = () => settingsStore.data;

function setSetting(key, value) {
  settingsStore.data[key] = value;
  settingsStore.touch();
}


// ---------- MongoDB Atlas (ixtiyoriy, doimiy saqlash) ----------
//  - MONGODB_URI berilsa: foydalanuvchilar va sozlamalar Atlas'da ham saqlanadi
//  - Bot xotira + JSON bilan oldingidek ishlaydi, o'zgarishlar Atlas'ga fonda yoziladi
//  - Atlas ulanmasa: bot JSON rejimida ishlashda davom etadi (hech narsa buzilmaydi)

const mongo = {
  client: null,
  users: null,
  settings: null,
  ready: false,
  syncing: false,
  closing: false,
  again: false,
  timer: null,
  retryTimer: null,
  savedUsers: new Map(),
  savedSettings: '',
};

function scheduleMongoSync(delay = 2000) {
  if (!mongo.ready || mongo.timer) return;
  mongo.timer = setTimeout(() => {
    mongo.timer = null;
    syncMongo().catch((e) => logErr('MongoDB sinxronlash', e));
  }, delay);
}

async function syncMongo() {
  if (!mongo.ready) return;
  if (mongo.syncing) {
    mongo.again = true;
    return;
  }
  mongo.syncing = true;
  try {
    const ops = [];
    const pendingSaved = new Map();
    for (const [id, u] of Object.entries(U())) {
      const json = JSON.stringify(u);
      if (mongo.savedUsers.get(id) !== json) {
        ops.push({ replaceOne: { filter: { _id: id }, replacement: JSON.parse(json), upsert: true } });
        pendingSaved.set(id, json);
      }
    }
    for (let i = 0; i < ops.length; i += 500) {
      await mongo.users.bulkWrite(ops.slice(i, i + 500), { ordered: false });
    }
    for (const [id, json] of pendingSaved) mongo.savedUsers.set(id, json);

    const sJson = JSON.stringify(settingsStore.data);
    if (sJson !== mongo.savedSettings) {
      await mongo.settings.replaceOne({ _id: 'main' }, JSON.parse(sJson), { upsert: true });
      mongo.savedSettings = sJson;
    }
  } catch (e) {
    logErr('MongoDB ga yozilmadi (15 soniyadan keyin qayta uriniladi)', e);
    if (!mongo.closing && !mongo.retryTimer) {
      mongo.retryTimer = setTimeout(() => {
        mongo.retryTimer = null;
        syncMongo().catch((err) => logErr('MongoDB qayta urinish', err));
      }, 15000);
    }
  } finally {
    mongo.syncing = false;
    if (mongo.again && !mongo.closing) {
      mongo.again = false;
      scheduleMongoSync(500);
    }
  }
}

async function connectMongo(uri) {
  let MongoClient;
  try {
    ({ MongoClient } = require('mongodb'));
  } catch (_) {
    log('⚠️ "mongodb" paketi o‘rnatilmagan (npm install mongodb). JSON rejimida ishlayman.');
    return false;
  }
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000 });
    try {
      await client.connect();
      const database = client.db(config.MONGODB_DB);
      mongo.client = client;
      mongo.users = database.collection('users');
      mongo.settings = database.collection('settings');
      return true;
    } catch (e) {
      logErr(`MongoDB ulanmadi (${attempt}/3)`, e);
      try {
        await client.close();
      } catch (_) {
        /* ignore */
      }
      if (attempt < 3) await sleep(3000);
    }
  }
  return false;
}

async function init() {
  const uri = String(config.MONGODB_URI || '').trim();
  if (!uri) {
    log('💾 Baza: JSON fayllar (MONGODB_URI berilmagan)');
    return false;
  }
  if (!(await connectMongo(uri))) {
    log('⚠️ MongoDB ulanmadi — vaqtincha JSON rejimida ishlayman. Foydalanuvchilar Atlas’ga yozilmaydi!');
    return false;
  }
  try {
    const docs = await mongo.users.find({}).toArray();
    const local = U();
    const localOnly = [];
    const merged = {};
    for (const d of docs) {
      const { _id, ...u } = d;
      merged[String(_id)] = u;
    }
    for (const [id, u] of Object.entries(local)) {
      if (!merged[id]) {
        merged[id] = u;
        localOnly.push(id);
      }
    }
    usersStore.data.users = merged;
    for (const [id, u] of Object.entries(merged)) {
      if (!localOnly.includes(id)) mongo.savedUsers.set(id, JSON.stringify(u));
    }

    const sDoc = await mongo.settings.findOne({ _id: 'main' });
    if (sDoc) {
      const { _id, ...rest } = sDoc;
      settingsStore.data = Object.assign({}, DEFAULT_SETTINGS, rest);
      mongo.savedSettings = JSON.stringify(settingsStore.data);
    }

    mongo.ready = true;
    usersStore.onTouch = () => scheduleMongoSync();
    settingsStore.onTouch = () => scheduleMongoSync();
    usersStore.flush();
    settingsStore.flush();
    await syncMongo(); // faqat lokalda bor foydalanuvchilarni (eski users.json) Atlas'ga ko'chiradi
    log(`💾 Baza: MongoDB Atlas ulandi (${Object.keys(U()).length} ta foydalanuvchi, ko'chirildi: ${localOnly.length})`);
    return true;
  } catch (e) {
    logErr('MongoDB dan o‘qib bo‘lmadi — JSON rejimida davom etaman', e);
    mongo.ready = false;
    return false;
  }
}

async function close() {
  mongo.closing = true;
  try {
    usersStore.flush();
    settingsStore.flush();
    if (mongo.timer) {
      clearTimeout(mongo.timer);
      mongo.timer = null;
    }
    if (mongo.retryTimer) {
      clearTimeout(mongo.retryTimer);
      mongo.retryTimer = null;
    }
    if (mongo.ready) {
      for (let i = 0; i < 3 && mongo.syncing; i += 1) await sleep(300);
      mongo.syncing = false;
      await syncMongo();
    }
    if (mongo.client) await mongo.client.close();
  } catch (e) {
    logErr('db.close', e);
  }
}

function flushAll() {
  usersStore.flush();
  settingsStore.flush();
}

module.exports = {
  init,
  close,
  touchUser,
  getUser,
  update,
  dailyUsed,
  recordGeneration,
  setBan,
  markBlocked,
  findUser,
  topUsers,
  getStats,
  broadcastIds,
  getSettings,
  setSetting,
  flushAll,
};
