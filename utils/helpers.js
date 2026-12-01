'use strict';

const config = require('../config');

const esc = (s) =>
  String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const btn = (text, data) => ({ text, callback_data: data });
const urlBtn = (text, url) => ({ text, url });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errCode = (e) =>
  Number(e && e.response && e.response.error_code) || (e && typeof e.code === 'number' ? e.code : 0);

const errDesc = (e) =>
  (e && e.response && e.response.description) ||
  (e && e.description) ||
  (e && e.message) ||
  String(e);

const retryAfter = (e) =>
  Number(e && e.response && e.response.parameters && e.response.parameters.retry_after) || 0;

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const log = (...a) => console.log(`[${stamp()}]`, ...a);
const logErr = (where, e) => console.error(`[${stamp()}] ❌ ${where}:`, errDesc(e));

const offsetMs = () => config.TZ_OFFSET_HOURS * 3600000;

function localDate(ts = Date.now()) {
  return new Date(ts + offsetMs()).toISOString().slice(0, 10);
}

function fmtDate(iso) {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  return new Date(t + offsetMs()).toISOString().replace('T', ' ').slice(0, 16);
}

function progressBar(done, total, len = 12) {
  const ratio = total > 0 ? Math.min(1, done / total) : 1;
  const filled = Math.round(ratio * len);
  return `${'█'.repeat(filled)}${'░'.repeat(len - filled)} ${Math.round(ratio * 100)}%`;
}

function fmtUptime(sec) {
  sec = Math.floor(sec);
  const d = Math.floor(sec / 86400);
  const hh = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const parts = [];
  if (d) parts.push(`${d} kun`);
  if (hh) parts.push(`${hh} soat`);
  if (m) parts.push(`${m} daqiqa`);
  parts.push(`${s} soniya`);
  return parts.join(' ');
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

module.exports = {
  esc,
  btn,
  urlBtn,
  sleep,
  errCode,
  errDesc,
  retryAfter,
  log,
  logErr,
  localDate,
  fmtDate,
  progressBar,
  fmtUptime,
  mb,
};
