import { CONFIG } from "../constants/config";

export const GEMINI_MODELS_CACHE_KEY = "tc_gemini_models_cache";
export const MODELS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const REMOTE_CONFIG_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export const COOLDOWN_MS = {
  "404": 24 * 60 * 60 * 1000, // 24h for retired / not found models
  "400": 6 * 60 * 60 * 1000,  // 6h for model-specific 400 errors
  "503": 5 * 60 * 1000,       // 5m for temporary overload / timeout
};

const NON_TEXT_MODEL_RE =
  /(embedding|imagen|veo|image|banana|tts|audio|speech|transcribe|music|lyria|live|aqa|robotics|computer-use|learnlm|tuned|gemma|bisect|medlm|nano)/i;

// Specialized/legacy families that should NOT be selected automatically by Auto Mode
const AUTO_EXCLUDED_RE = /(omni|deprecated|legacy)/i;

// Generic capability phrases in Google's model description (resilient to future brand names)
const NON_TEXT_DESCRIPTION_RE =
  /\b(image generation|generate images|text-to-speech|audio generation|speech synthesis|audio transcription|transcribe audio|video generation|music generation|embedding model)\b/i;

const MAX_PAGES = 5;
const PAGE_SIZE = 100;

let memoryCache = null;
let inFlightListPromise = null;
let inFlightListKeyFp = null;
let inFlightRemotePromise = null;

/**
 * Computes a short non-reversible fingerprint of an API key so caches
 * invalidate automatically when the user switches keys without storing the raw key.
 */
export function computeKeyFingerprint(apiKey = "") {
  const str = String(apiKey || "").trim();
  if (!str) return "";
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (
    (h2 >>> 0).toString(16).padStart(8, "0") +
    (h1 >>> 0).toString(16).padStart(8, "0")
  );
}

function emptyCache() {
  return {
    fetchedAt: 0,
    keyFingerprint: "",
    models: [],
    remoteConfig: null,
    remoteFetchedAt: 0,
    cooldowns: {},
    lastWorking: {},
    stats: {},
  };
}

export async function readModelCache() {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([GEMINI_MODELS_CACHE_KEY], (res) => {
          const entry = res?.[GEMINI_MODELS_CACHE_KEY];
          if (entry && typeof entry === "object") {
            memoryCache = { ...emptyCache(), ...entry, cooldowns: entry.cooldowns || {} };
            resolve(memoryCache);
          } else {
            resolve(memoryCache ? { ...emptyCache(), ...memoryCache } : emptyCache());
          }
        });
      } catch {
        resolve(memoryCache ? { ...emptyCache(), ...memoryCache } : emptyCache());
      }
    });
  }
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(GEMINI_MODELS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          memoryCache = { ...emptyCache(), ...parsed, cooldowns: parsed.cooldowns || {} };
          return memoryCache;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  return memoryCache ? { ...emptyCache(), ...memoryCache } : emptyCache();
}

async function writeModelCache(nextCache) {
  const normalized = { ...emptyCache(), ...nextCache, cooldowns: nextCache?.cooldowns || {} };
  memoryCache = normalized;

  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [GEMINI_MODELS_CACHE_KEY]: normalized }, () => resolve());
      } catch {
        resolve();
      }
    });
  }
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(GEMINI_MODELS_CACHE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
  }
}

export async function clearModelCache() {
  memoryCache = emptyCache();
  if (typeof chrome !== "undefined" && chrome.storage?.local?.remove) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.remove([GEMINI_MODELS_CACHE_KEY], () => resolve());
      } catch {
        resolve();
      }
    });
  }
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(GEMINI_MODELS_CACHE_KEY);
    } catch {
      // ignore
    }
  }
}

/**
 * Resets module-level in-memory caches (useful for unit tests).
 */
export function _resetModelRegistryMemoryForTests() {
  memoryCache = null;
  inFlightListPromise = null;
  inFlightListKeyFp = null;
  inFlightRemotePromise = null;
}

/**
 * Parses a version tuple [major, minor, patch] from a Gemini model ID.
 * Matches version numbers anywhere in the ID (e.g. `gemini-omni-1.1-flash` -> [1, 1, 0]).
 * Returns [0, 0, 0] for non-numeric or codename-based IDs.
 */
export function parseModelVersion(modelId = "") {
  const m = String(modelId).match(/(?:^|-)(\d+)(?:\.(\d+))?(?:\.(\d+))?(?=-|$)/);
  if (!m) return [0, 0, 0];
  return [
    parseInt(m[1] || "0", 10),
    parseInt(m[2] || "0", 10),
    parseInt(m[3] || "0", 10),
  ];
}

function compareVersionsDesc(a = [0, 0, 0], b = [0, 0, 0]) {
  for (let i = 0; i < 3; i++) {
    if ((b[i] || 0) !== (a[i] || 0)) return (b[i] || 0) - (a[i] || 0);
  }
  return 0;
}

/**
 * Infers family & stability metadata using soft hints (never drops unknown families).
 */
export function normalizeGeminiModel(rawModel) {
  if (!rawModel || typeof rawModel !== "object") return null;
  const rawName = String(rawModel.name || rawModel.id || "");
  const id = rawName.replace(/^models\//, "").trim();
  if (!id || !id.toLowerCase().startsWith("gemini-")) return null;

  const methods = Array.isArray(rawModel.supportedGenerationMethods)
    ? rawModel.supportedGenerationMethods
    : [];
  if (methods.length > 0 && !methods.includes("generateContent")) {
    return null;
  }

  const displayName = String(rawModel.displayName || id);
  const description = String(rawModel.description || "");
  if (
    NON_TEXT_MODEL_RE.test(id) ||
    NON_TEXT_MODEL_RE.test(displayName) ||
    NON_TEXT_DESCRIPTION_RE.test(description)
  ) {
    return null;
  }

  const lower = id.toLowerCase();
  let family = "other";
  if (lower.includes("flash-lite") || lower.includes("lite")) family = "flash-lite";
  else if (lower.includes("flash")) family = "flash";
  else if (lower.includes("pro")) family = "pro";

  let stability = "stable";
  if (lower.includes("-exp") || lower.includes("experimental")) stability = "exp";
  else if (lower.includes("preview")) stability = "preview";
  else if (lower.endsWith("-latest")) stability = "alias";

    return {
      id,
      displayName,
      description: String(rawModel.description || ""),
    version: parseModelVersion(id),
    family,
    stability,
    inputTokenLimit: Number(rawModel.inputTokenLimit || 0),
    outputTokenLimit: Number(rawModel.outputTokenLimit || 0),
  };
}

const STABILITY_RANK = { stable: 0, preview: 1, alias: 2, exp: 3 };
const FAMILY_RANK_DISPLAY = { flash: 0, "flash-lite": 1, pro: 2, other: 3 };

export function sortModelsForDisplay(models = []) {
  return [...models].sort((a, b) => {
    const stabDiff = (STABILITY_RANK[a.stability] ?? 9) - (STABILITY_RANK[b.stability] ?? 9);
    if (stabDiff !== 0) return stabDiff;
    const verDiff = compareVersionsDesc(a.version, b.version);
    if (verDiff !== 0) return verDiff;
    const famDiff = (FAMILY_RANK_DISPLAY[a.family] ?? 9) - (FAMILY_RANK_DISPLAY[b.family] ?? 9);
    if (famDiff !== 0) return famDiff;
    return a.id.localeCompare(b.id);
  });
}

function getFamilyPriorityForTier(tier, { preferPro = false } = {}) {
  if (tier === CONFIG.MODEL_TIERS?.REASONING_TEXT || tier === "reasoning-text") {
    return preferPro
      ? ["pro", "flash", "other", "flash-lite"]
      : ["flash", "pro", "other", "flash-lite"];
  }
  if (tier === CONFIG.MODEL_TIERS?.BALANCED_JSON || tier === "balanced-json") {
    return preferPro
      ? ["flash", "pro", "other", "flash-lite"]
      : ["flash", "other", "pro", "flash-lite"];
  }
  // fast-json (default)
  return ["flash", "flash-lite", "other", "pro"];
}

export function rankModelsForTier(models = [], tier, { preferPro = false } = {}) {
  const familyOrder = getFamilyPriorityForTier(tier, { preferPro });
  // Exclude experimental, omni/legacy, and pre-2.0 models from automatic tier routing
  // (users can still manually select any discovered model in Settings).
  const eligible = models.filter((m) => {
    if (!m || !m.id) return false;
    if (m.stability === "exp") return false;
    if (AUTO_EXCLUDED_RE.test(m.id) || AUTO_EXCLUDED_RE.test(m.displayName || "")) {
      return false;
    }
    const major = Array.isArray(m.version) ? m.version[0] || 0 : 0;
    if (major > 0 && major < 2) return false;
    return true;
  });
  return [...eligible].sort((a, b) => {
    const stabA = STABILITY_RANK[a.stability] ?? 9;
    const stabB = STABILITY_RANK[b.stability] ?? 9;
    if (stabA !== stabB) return stabA - stabB;

    const famA = familyOrder.indexOf(a.family);
    const famB = familyOrder.indexOf(b.family);
    const rankA = famA === -1 ? familyOrder.length : famA;
    const rankB = famB === -1 ? familyOrder.length : famB;
    if (rankA !== rankB) return rankA - rankB;

    const verDiff = compareVersionsDesc(a.version, b.version);
    if (verDiff !== 0) return verDiff;

    return a.id.localeCompare(b.id);
  });
}

function validateRemoteConfig(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (!payload.tiers || typeof payload.tiers !== "object") return null;
  const tiers = {};
  for (const [k, v] of Object.entries(payload.tiers)) {
    if (Array.isArray(v)) {
      tiers[k] = v
        .map((id) => String(id || "").replace(/^models\//, "").trim())
        .filter(Boolean);
    }
  }
  const exclude = Array.isArray(payload.exclude)
    ? payload.exclude.map((id) => String(id || "").replace(/^models\//, "").trim()).filter(Boolean)
    : [];
  return {
    version: Number(payload.version || 1),
    updatedAt: String(payload.updatedAt || ""),
    tiers,
    exclude,
  };
}

/**
 * Optional Layer 1: Fetch curated remote models.json config (no-op if URL is blank).
 */
export async function fetchRemoteModelsConfig({ forceRefresh = false } = {}) {
  const url = (CONFIG.REMOTE_MODELS_CONFIG_URL || "").trim();
  if (!url) return null;

  const cache = await readModelCache();
  const isFresh =
    cache.remoteConfig &&
    cache.remoteFetchedAt &&
    Date.now() - cache.remoteFetchedAt < REMOTE_CONFIG_TTL_MS;

  if (!forceRefresh && isFresh) {
    return cache.remoteConfig;
  }

  if (inFlightRemotePromise) return inFlightRemotePromise;

  inFlightRemotePromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url, { method: "GET", signal: controller.signal });
      if (!res.ok) return cache.remoteConfig || null;
      const json = await res.json();
      const validated = validateRemoteConfig(json);
      if (validated) {
        const latest = await readModelCache();
        await writeModelCache({
          ...latest,
          remoteConfig: validated,
          remoteFetchedAt: Date.now(),
        });
        return validated;
      }
      return cache.remoteConfig || null;
    } catch {
      return cache.remoteConfig || null;
    } finally {
      clearTimeout(timer);
      inFlightRemotePromise = null;
    }
  })();

  return inFlightRemotePromise;
}

/**
 * Layer 2: Discover live Gemini models accessible to the user's API key.
 * Handles pagination, single-flight coalescing, 24h TTL, and key fingerprinting.
 */
export async function listLiveGeminiModels(apiKey, { forceRefresh = false } = {}) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey || cleanKey.length < 30) {
    return [];
  }

  const keyFp = computeKeyFingerprint(cleanKey);
  const cache = await readModelCache();
  const keyMatches = cache.keyFingerprint === keyFp;
  const isFresh =
    keyMatches &&
    Array.isArray(cache.models) &&
    cache.models.length > 0 &&
    cache.fetchedAt &&
    Date.now() - cache.fetchedAt < MODELS_CACHE_TTL_MS;

  if (!forceRefresh && isFresh) {
    return cache.models.filter(
      (m) =>
        m &&
        !NON_TEXT_MODEL_RE.test(m.id || "") &&
        !NON_TEXT_MODEL_RE.test(m.displayName || ""),
    );
  }

  if (inFlightListPromise && inFlightListKeyFp === keyFp && !forceRefresh) {
    return inFlightListPromise;
  }

  const baseUrl = (
    CONFIG.GEMINI_API_URL || "https://generativelanguage.googleapis.com/v1beta/models/"
  ).replace(/\/+$/, "");

  const task = (async () => {
    const collected = [];
    let pageToken = "";
    try {
      for (let page = 0; page < MAX_PAGES; page++) {
        const qs = new URLSearchParams({ pageSize: String(PAGE_SIZE) });
        if (pageToken) qs.set("pageToken", pageToken);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        let res;
        try {
          res = await fetch(`${baseUrl}?${qs.toString()}`, {
            method: "GET",
            headers: {
              "x-goog-api-key": cleanKey,
            },
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        if (!res.ok) {
          throw new Error(`Model discovery failed with HTTP ${res.status}`);
        }

        const data = await res.json();
        const rawList = Array.isArray(data?.models) ? data.models : [];
        for (const raw of rawList) {
          const normalized = normalizeGeminiModel(raw);
          if (normalized) collected.push(normalized);
        }

        if (data?.nextPageToken) {
          pageToken = data.nextPageToken;
        } else {
          break;
        }
      }

      // Deduplicate by ID
      const seen = new Set();
      const deduped = [];
      for (const m of collected) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          deduped.push(m);
        }
      }
      const sorted = sortModelsForDisplay(deduped);

      const latest = await readModelCache();
      await writeModelCache({
        ...latest,
        fetchedAt: Date.now(),
        keyFingerprint: keyFp,
        models: sorted,
        // Reset cooldowns if key changed
        cooldowns: keyMatches ? latest.cooldowns || {} : {},
      });

      return sorted;
    } catch {
      // Offline / transient error: keep last good cache for same key if available
      if (keyMatches && Array.isArray(cache.models) && cache.models.length > 0) {
        return cache.models;
      }
      return [];
    } finally {
      if (inFlightListPromise === task) {
        inFlightListPromise = null;
        inFlightListKeyFp = null;
      }
    }
  })();

  inFlightListPromise = task;
  inFlightListKeyFp = keyFp;
  return task;
}

export async function markModelCooldown(modelId, reason = "404") {
  const cleanId = String(modelId || "").replace(/^models\//, "").trim();
  if (!cleanId) return;
  const durationMs = COOLDOWN_MS[String(reason)] || COOLDOWN_MS["404"];
  const cache = await readModelCache();
  const nextCooldowns = {
    ...(cache.cooldowns || {}),
    [cleanId]: {
      until: Date.now() + durationMs,
      reason: String(reason),
    },
  };
  await writeModelCache({ ...cache, cooldowns: nextCooldowns });
}

export function computeHealthScore(stat) {
  if (!stat || typeof stat !== "object") return 0;
  const successes = Number(stat.successCount || 0);
  const failures = Number(stat.failureCount || 0);
  const total = successes + failures;
  if (total === 0) return 0;

  const successRate = successes / total; // 0..1
  const avgLatencyMs = Number(stat.avgLatencyMs || 0);
  const latencyScore =
    avgLatencyMs > 0
      ? avgLatencyMs < 8000
        ? 0.25
        : avgLatencyMs < 15000
          ? 0.1
          : avgLatencyMs > 30000
            ? -0.35
            : -0.1
      : 0;
  return Number((successRate - 0.5 + latencyScore - failures * 0.15).toFixed(3));
}

export async function recordModelOutcome(
  modelId,
  { ok = true, latencyMs = 0, status = ok ? 200 : 500, tier = "" } = {},
) {
  const cleanId = String(modelId || "").replace(/^models\//, "").trim();
  if (!cleanId || cleanId === CONFIG.AUTO_MODEL_ID) return;

  const cache = await readModelCache();
  const prev = cache.stats?.[cleanId] || {
    successCount: 0,
    failureCount: 0,
    avgLatencyMs: 0,
    lastSuccessAt: 0,
    lastStatus: 0,
  };

  const nextSuccessCount = prev.successCount + (ok ? 1 : 0);
  const nextFailureCount = prev.failureCount + (ok ? 0 : 1);
  const validLatency = Number.isFinite(latencyMs) && latencyMs > 0 ? latencyMs : 0;
  const nextAvgLatencyMs =
    ok && validLatency > 0
      ? prev.avgLatencyMs > 0
        ? Math.round(prev.avgLatencyMs * 0.7 + validLatency * 0.3)
        : Math.round(validLatency)
      : prev.avgLatencyMs;

  const nextStats = {
    ...(cache.stats || {}),
    [cleanId]: {
      successCount: nextSuccessCount,
      failureCount: nextFailureCount,
      avgLatencyMs: nextAvgLatencyMs,
      lastSuccessAt: ok ? Date.now() : prev.lastSuccessAt,
      lastStatus: Number(status || 0),
    },
  };

  const nextLastWorking = { ...(cache.lastWorking || {}) };
  if (ok && tier) {
    nextLastWorking[tier] = { modelId: cleanId, updatedAt: Date.now() };
  }

  await writeModelCache({
    ...cache,
    stats: nextStats,
    lastWorking: nextLastWorking,
  });
}

export async function recordWorkingModel(tier, modelId) {
  await recordModelOutcome(modelId, { ok: true, status: 200, tier });
}

export async function clearModelCooldown(modelId) {
  const cleanId = String(modelId || "").replace(/^models\//, "").trim();
  if (!cleanId) return;
  const cache = await readModelCache();
  if (!cache.cooldowns || !cache.cooldowns[cleanId]) return;
  const nextCooldowns = { ...cache.cooldowns };
  delete nextCooldowns[cleanId];
  await writeModelCache({ ...cache, cooldowns: nextCooldowns });
}

function isCoolingDown(cooldowns, modelId, now = Date.now()) {
  const entry = cooldowns?.[modelId];
  return Boolean(entry && entry.until && entry.until > now);
}

function dedupeIds(list = []) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const id = String(raw || "").replace(/^models\//, "").trim();
    if (!id || id === CONFIG.AUTO_MODEL_ID || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Resolves the ordered candidate model IDs for a task tier.
 *
 * Regression guard:
 * When an explicit userModel is supplied (not "auto"), we DO NOT issue a network
 * GET /v1beta/models call upfront—only cached models + bundled seed are consulted
 * for fallbacks, keeping latency and existing API-call expectations unchanged.
 */
export async function getCandidateModelsForTier(
  tier = "fast-json",
  {
    apiKey = "",
    userModel = "",
    preferPro = false,
    exclude = [],
    allowNetworkDiscovery = false,
    skipNetworkDiscovery = false,
  } = {},
) {
  const autoId = CONFIG.AUTO_MODEL_ID || "auto";
  const normalizedUserModel = String(userModel || "")
    .replace(/^models\//, "")
    .trim();
  const isAutoMode = !normalizedUserModel || normalizedUserModel === autoId;

  const cache = await readModelCache();
  const keyFp = computeKeyFingerprint(apiKey);
  const keyMatches = !keyFp || cache.keyFingerprint === keyFp;

  let liveModels = keyMatches && Array.isArray(cache.models) ? cache.models : [];
  let remoteConfig = cache.remoteConfig || null;

  if (!skipNetworkDiscovery && (isAutoMode || allowNetworkDiscovery)) {
    const [fetchedRemote, fetchedLive] = await Promise.all([
      fetchRemoteModelsConfig().catch(() => remoteConfig),
      apiKey && String(apiKey).trim().length >= 30
        ? listLiveGeminiModels(apiKey, { forceRefresh: false }).catch(() => liveModels)
        : Promise.resolve(liveModels),
    ]);
    if (fetchedRemote) remoteConfig = fetchedRemote;
    if (Array.isArray(fetchedLive) && fetchedLive.length > 0) liveModels = fetchedLive;
  }

  const remoteExclude = new Set(remoteConfig?.exclude || []);
  const liveIdSet = new Set(liveModels.map((m) => m.id));
  const remoteTierList = (remoteConfig?.tiers?.[tier] || []).filter((id) =>
    liveIdSet.size > 0 ? liveIdSet.has(id) : true,
  );
  const rankedLiveIds = rankModelsForTier(liveModels, tier, { preferPro })
    .sort((a, b) => {
      const scoreDiff =
        computeHealthScore(cache.stats?.[b.id]) -
        computeHealthScore(cache.stats?.[a.id]);
      if (Math.abs(scoreDiff) > 0.01) return scoreDiff;
      return 0;
    })
    .map((m) => m.id);
  const seedFallbacks = Array.isArray(CONFIG.FALLBACK_MODELS)
    ? CONFIG.FALLBACK_MODELS
    : ["gemini-2.5-flash", "gemini-2.0-flash"];

  const stickyModelId = cache.lastWorking?.[tier]?.modelId || "";
  const stickyIsValid =
    stickyModelId &&
    !AUTO_EXCLUDED_RE.test(stickyModelId) &&
    !isCoolingDown(cache.cooldowns, stickyModelId, Date.now());

  const rawOrdered = isAutoMode
    ? [
        ...(stickyIsValid ? [stickyModelId] : []),
        ...remoteTierList,
        ...rankedLiveIds,
        ...seedFallbacks,
      ]
    : [normalizedUserModel, ...remoteTierList, ...rankedLiveIds, ...seedFallbacks];

  const excludeSet = new Set(
    exclude.map((id) => String(id || "").replace(/^models\//, "").trim()),
  );

  // Filter out explicitly excluded and remote-excluded (unless explicitly pinned by user)
  const filtered = dedupeIds(rawOrdered).filter((id) => {
    if (excludeSet.has(id)) return false;
    if (id !== normalizedUserModel && remoteExclude.has(id)) return false;
    return true;
  });

  const now = Date.now();
  const active = filtered.filter((id) => !isCoolingDown(cache.cooldowns, id, now));

  // If every single candidate is currently on cooldown, relax cooldowns rather than bricking the app
  return active.length > 0 ? active : filtered;
}
