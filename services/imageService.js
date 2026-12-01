'use strict';

const axios = require('axios');
const config = require('../config');
const { logErr, sleep } = require('../utils/helpers');

// ---------- Uslublar ----------
const STYLES = [
  { id: 'none', label: '🚫 Uslubsiz', suffix: '' },
  {
    id: 'realistic',
    label: '📷 Realistik / Foto',
    suffix: 'ultra realistic photograph, 8k uhd, DSLR, sharp focus, natural lighting, highly detailed, professional photography',
  },
  {
    id: 'anime',
    label: '🌸 Anime',
    suffix: 'anime style, vibrant colors, clean lineart, detailed illustration, studio quality, cel shading',
  },
  {
    id: 'cyberpunk',
    label: '🌃 Cyberpunk',
    suffix: 'cyberpunk style, neon lights, futuristic megacity, rain, volumetric fog, cinematic lighting, highly detailed',
  },
  {
    id: 'render3d',
    label: '🧊 3D Render',
    suffix: '3D render, octane render, unreal engine 5, ray tracing, soft studio lighting, ultra detailed, smooth materials',
  },
  {
    id: 'oil',
    label: '🖼 Moybo‘yoq rasm',
    suffix: 'oil painting, thick brush strokes, canvas texture, rich colors, classical fine art, masterpiece',
  },
  {
    id: 'logo',
    label: '🏷 Logo dizayn',
    suffix: 'minimalist logo design, vector, flat design, clean shapes, centered, white background, professional branding',
  },
  {
    id: 'darkfantasy',
    label: '🐉 Dark Fantasy',
    suffix: 'dark fantasy art, moody atmosphere, dramatic lighting, intricate details, epic, gothic, concept art',
  },
];

// ---------- O'lchamlar ----------
const RATIOS = {
  '1:1': { width: 1024, height: 1024 },
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
  '4:3': { width: 1024, height: 768 },
};

// ---------- Modellar ----------
const MODELS = [
  { id: 'flux', label: '⚡ Flux' },
  { id: 'flux-realism', label: '📷 Flux Realism' },
  { id: 'flux-anime', label: '🌸 Flux Anime' },
  { id: 'flux-3d', label: '🧊 Flux 3D' },
  { id: 'turbo', label: '🚀 Turbo' },
];

const RANDOM_PROMPTS = [
  'a majestic dragon sleeping on a mountain of gold coins, epic fantasy, cinematic lighting',
  'a lone astronaut watching two moons rise over a crystal desert, ultra detailed',
  'a futuristic Samarkand with floating turquoise domes at sunset, sci-fi concept art',
  'a cozy wooden cabin in a snowy forest with glowing windows, northern lights above',
  'a samurai cat in cherry blossom rain, dramatic lighting, detailed illustration',
  'an underwater city with glowing jellyfish lanterns, bioluminescent, fantasy',
  'a giant robot gardening in a field of sunflowers, golden hour, studio ghibli mood',
  'steampunk airship fleet crossing a stormy sky, volumetric clouds, epic scale',
  'a wise old wizard library inside a hollow giant tree, magical dust, warm light',
  'neon-lit rainy Tokyo street at night, reflections on wet asphalt, cyberpunk',
  'a phoenix rising from a volcano, fire and embers, hyper detailed, dramatic sky',
  'ancient Silk Road caravan crossing golden dunes at dawn, cinematic, oil painting',
  'a tiny astronaut fox exploring a giant mushroom forest, whimsical, vivid colors',
  'a glass chess set with galaxies inside each piece, macro photography',
  'a floating island with waterfalls and a lighthouse, fantasy landscape, 8k',
  'a retro-futuristic diner on Mars with a view of Earth, vibrant, detailed',
  'a knight in crystal armor facing a storm giant, dark fantasy, epic composition',
  'a peaceful koi pond under a full moon, traditional ink and watercolor',
];

const getStyle = (id) => STYLES.find((s) => s.id === id) || STYLES[0];
const getModel = (id) => MODELS.find((m) => m.id === id) || MODELS[0];
const randomPrompt = () => RANDOM_PROMPTS[Math.floor(Math.random() * RANDOM_PROMPTS.length)];

const authHeaders = () => ({ Authorization: `Bearer ${config.POLLINATIONS_API_KEY}` });

// ---------- Bir vaqtdagi so'rovlar chegarasi (semafor) ----------
let running = 0;
const waiters = [];

async function acquire() {
  if (running < config.MAX_CONCURRENT_GENERATIONS) {
    running += 1;
    return;
  }
  await new Promise((resolve) => waiters.push(resolve));
}

function release() {
  const next = waiters.shift();
  if (next) next();
  else running -= 1;
}

// ---------- Magic Prompt Enhancer ----------
const ENHANCER_SYSTEM =
  'You are an expert prompt engineer for AI image generators. The user idea may be in Uzbek, Russian or English. ' +
  'Translate it to English and rewrite it as ONE vivid, detailed image prompt (subject, setting, lighting, composition, mood), ' +
  'max 60 words. Output ONLY the final prompt text — no quotes, no explanations, no markdown.';

async function enhancePrompt(text) {
  try {
    const res = await axios.get(`${config.POLLINATIONS_TEXT_URL}/${encodeURIComponent(text)}`, {
      params: { model: 'openai', system: ENHANCER_SYSTEM, seed: Math.floor(Math.random() * 1e6) },
      headers: authHeaders(),
      timeout: config.TEXT_TIMEOUT_MS,
      responseType: 'text',
      transformResponse: (r) => r,
    });
    let out = typeof res.data === 'string' ? res.data.trim() : '';
    out = out.replace(/^["'`\s]+|["'`\s]+$/g, '').replace(/\s+/g, ' ').trim();
    if (out.length < 5 || out.length > 1200 || out.startsWith('{') || out.startsWith('<')) return text;
    return out.slice(0, 700);
  } catch (e) {
    logErr('enhancePrompt', e);
    return text;
  }
}

function buildPrompt(prompt, styleId) {
  const suffix = getStyle(styleId).suffix;
  const base = String(prompt).slice(0, Math.max(100, 900 - suffix.length));
  return suffix ? `${base}, ${suffix}` : base;
}

// ---------- Rasm yaratish ----------
async function generateImage({ prompt, model, ratio }) {
  const size = RATIOS[ratio] || RATIOS['1:1'];
  const order = model === 'flux' ? ['flux', 'flux', 'flux'] : [model, model, 'flux'];

  await acquire();
  try {
    let lastErr = null;
    for (let i = 0; i < order.length; i += 1) {
      const m = order[i];
      try {
        const res = await axios.get(`${config.POLLINATIONS_IMAGE_URL}/${encodeURIComponent(prompt)}`, {
          params: {
            model: m,
            width: size.width,
            height: size.height,
            seed: Math.floor(Math.random() * 1e9),
            nologo: true,
          },
          headers: authHeaders(),
          responseType: 'arraybuffer',
          timeout: config.IMAGE_TIMEOUT_MS,
          maxContentLength: 30 * 1024 * 1024,
        });
        const type = String(res.headers['content-type'] || '');
        const buffer = Buffer.from(res.data);
        if (!type.startsWith('image/') || buffer.length < 1000) {
          throw new Error(`Rasm qaytmadi (content-type: ${type || 'yo‘q'})`);
        }
        return { buffer, model: m };
      } catch (e) {
        lastErr = e;
        logErr(`generateImage urinish ${i + 1}/${order.length} (${m})`, e);
        const status = e.response && e.response.status;
        if (status === 401 || status === 402 || status === 403) break; // API kalit muammosi — qayta urinish foydasiz
        await sleep(status === 429 ? 3000 : 1200);
      }
    }
    throw lastErr || new Error('Noma’lum xatolik');
  } finally {
    release();
  }
}

module.exports = {
  STYLES,
  RATIOS,
  MODELS,
  getStyle,
  getModel,
  randomPrompt,
  enhancePrompt,
  buildPrompt,
  generateImage,
};
