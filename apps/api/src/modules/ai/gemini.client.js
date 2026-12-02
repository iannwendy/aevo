const {
  getCacheValue,
  setCacheValue,
  invalidateCacheKeys,
} = require('../../utils/redis');

const GEMINI_COOLDOWN_CACHE_KEY = 'ai:gemini:cooldown';
const GEMINI_COOLDOWN_TTL_SECONDS = 300;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';

let localCooldownUntil = 0;
let lastGeminiStatus = process.env.GEMINI_API_KEY ? 'configured' : 'unconfigured';
let lastGeminiNote = null;

function getGeminiApiKey() {
  return process.env.GEMINI_API_KEY || '';
}

function getGeminiModel() {
  return process.env.GEMINI_MODEL || GEMINI_MODEL;
}

function isGeminiConfigured() {
  return Boolean(getGeminiApiKey());
}

/**
 * Checks both process-local and Redis-shared cooldown state so horizontally
 * scaled replicas (`api-1`, `api-2`, ...) do not hammer an upstream rate-limited
 * or quota-depleted Gemini endpoint.
 */
async function isGeminiCoolingDown() {
  const now = Date.now();
  if (localCooldownUntil > now) {
    return true;
  }

  const shared = await getCacheValue(GEMINI_COOLDOWN_CACHE_KEY);
  if (shared && typeof shared.until === 'number' && shared.until > now) {
    localCooldownUntil = shared.until;
    if (shared.status) lastGeminiStatus = shared.status;
    if (shared.note !== undefined) lastGeminiNote = shared.note;
    return true;
  }

  if (localCooldownUntil > 0 && now >= localCooldownUntil) {
    localCooldownUntil = 0;
    lastGeminiStatus = isGeminiConfigured() ? 'configured' : 'unconfigured';
    lastGeminiNote = null;
  }

  return false;
}

async function persistGeminiCooldown(status, note, ttlSeconds = GEMINI_COOLDOWN_TTL_SECONDS) {
  const until = Date.now() + ttlSeconds * 1000;
  localCooldownUntil = until;
  lastGeminiStatus = status;
  lastGeminiNote = note;
  await setCacheValue(
    GEMINI_COOLDOWN_CACHE_KEY,
    { until, status, note },
    ttlSeconds
  );
}

async function resetGeminiCircuitBreaker() {
  localCooldownUntil = 0;
  lastGeminiStatus = isGeminiConfigured() ? 'configured' : 'unconfigured';
  lastGeminiNote = null;
  await invalidateCacheKeys([GEMINI_COOLDOWN_CACHE_KEY]);
}

async function getGeminiProviderStatus() {
  const configured = isGeminiConfigured();
  const coolingDown = await isGeminiCoolingDown();
  const status = !configured
    ? 'unconfigured'
    : coolingDown
    ? lastGeminiStatus
    : lastGeminiStatus === 'unconfigured'
    ? 'configured'
    : lastGeminiStatus;

  return {
    geminiConfigured: configured,
    geminiModel: getGeminiModel(),
    providerStatus: status,
    providerNote: lastGeminiNote,
    coolingDown,
  };
}

async function callGeminiGenerateContent(
  parts,
  { systemInstruction, jsonMode = false, maxOutputTokens = 750, timeoutMs = 5500 } = {}
) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    lastGeminiStatus = 'unconfigured';
    return null;
  }

  if (await isGeminiCoolingDown()) {
    return null;
  }

  const model = getGeminiModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    const body = {
      ...(systemInstruction
        ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
        : {}),
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.35,
        maxOutputTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const errMsg = errBody?.error?.message || `HTTP ${res.status}`;
      const errStatusText = String(errBody?.error?.status || '');
      const errDetailsText = JSON.stringify(errBody?.error?.details || '');
      lastGeminiNote = errMsg;
      // Only trigger global cluster-wide cooldown on auth/quota/rate-limit errors,
      // NOT on generic HTTP 400 bad-request payloads (e.g., malformed user image bytes).
      const isInvalidApiKey400 =
        res.status === 400 &&
        /API_KEY_INVALID|API key not valid/i.test(`${errStatusText} ${errMsg} ${errDetailsText}`);
      if (
        isInvalidApiKey400 ||
        res.status === 401 ||
        res.status === 402 ||
        res.status === 403 ||
        res.status === 429
      ) {
        const statusLabel =
          res.status === 402 ? 'quota-depleted-fallback' : 'auth-or-rate-limit-fallback';
        await persistGeminiCooldown(statusLabel, errMsg, GEMINI_COOLDOWN_TTL_SECONDS);
      }
      return null;
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (text) {
      lastGeminiStatus = 'active-live-llm';
      lastGeminiNote = null;
      return text.trim();
    }
    return null;
  } catch (err) {
    clearTimeout(timer);
    lastGeminiNote = err.message;
    return null;
  }
}

module.exports = {
  GEMINI_MODEL,
  GEMINI_COOLDOWN_CACHE_KEY,
  getGeminiModel,
  isGeminiConfigured,
  isGeminiCoolingDown,
  getGeminiProviderStatus,
  callGeminiGenerateContent,
  resetGeminiCircuitBreaker,
};
