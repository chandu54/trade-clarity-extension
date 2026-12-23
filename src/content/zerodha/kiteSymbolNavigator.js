/**
 * kiteSymbolNavigator.js
 * Advanced utilities for extracting active stock ticker and switching charts on Zerodha Kite TVC
 * with full OHLC, candle data, and URL synchronization.
 */

import zerodhaInstrumentsMap from '../../constants/zerodhaInstrumentsMap.json';

// In-memory cache for Zerodha instrument tokens: key -> { token, tradingsymbol, exchange }
const instrumentTokenCache = new Map();
const DYNAMIC_TOKEN_STORAGE_KEY = 'tc_zerodha_dynamic_tokens';
const ZERODHA_SYMBOL_SUFFIXES = ['', '-SM', '-BE', '-ST', '-BZ', '-EQ'];
let dynamicCacheHydrated = false;
let currentNavigatedSymbol = null;
let lastSeenUrlPath = '';
let navigatedAt = 0;
let navigationSeq = 0;
let bridgeListenerRegistered = false;

export function resetNavigatedSymbol() {
  currentNavigatedSymbol = null;
  lastSeenUrlPath = '';
  navigatedAt = 0;
  navigationSeq += 1;
}

export function clearDynamicInstrumentCache() {
  instrumentTokenCache.clear();
  dynamicCacheHydrated = false;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(DYNAMIC_TOKEN_STORAGE_KEY);
    }
  } catch (_e) {}
}

/**
 * Normalizes a stock symbol and infers preferred exchange from prefix/suffix hints.
 */
export function parseSymbolAndExchange(symbol, defaultExchange = 'NSE') {
  if (!symbol || typeof symbol !== 'string') {
    return { cleanSymbol: '', preferredExchange: (defaultExchange || 'NSE').toUpperCase() };
  }
  const raw = symbol.trim().toUpperCase();
  let preferredExchange = (defaultExchange || 'NSE').toUpperCase();

  const prefixMatch = raw.match(/^(NSE|BSE|NFO|MCX):/);
  if (prefixMatch) {
    preferredExchange = prefixMatch[1];
  } else if (raw.endsWith('.BO')) {
    preferredExchange = 'BSE';
  } else if (raw.endsWith('.NS')) {
    preferredExchange = 'NSE';
  }

  const cleanSymbol = raw
    .replace(/^(NSE|BSE|NFO|MCX):/, '')
    .replace(/\.(NS|BO)$/, '')
    .trim();

  return { cleanSymbol, preferredExchange };
}

function hydrateDynamicCacheSync() {
  if (dynamicCacheHydrated) return;
  dynamicCacheHydrated = true;
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(DYNAMIC_TOKEN_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      Object.entries(parsed).forEach(([k, val]) => {
        if (!val) return;
        if (typeof val === 'string' || typeof val === 'number') {
          const [exPart, symPart] = k.includes(':') ? k.split(':') : ['NSE', k];
          instrumentTokenCache.set(k.toUpperCase(), {
            token: String(val),
            tradingsymbol: symPart.toUpperCase(),
            exchange: exPart.toUpperCase(),
          });
        } else if (typeof val === 'object' && val.token) {
          instrumentTokenCache.set(k.toUpperCase(), {
            token: String(val.token),
            tradingsymbol: (val.tradingsymbol || k.split(':').pop() || '').toUpperCase(),
            exchange: (val.exchange || 'NSE').toUpperCase(),
          });
        }
      });
    }
  } catch (_e) {}
}

function persistDynamicCache(entryMap) {
  try {
    if (typeof localStorage !== 'undefined') {
      const existingRaw = localStorage.getItem(DYNAMIC_TOKEN_STORAGE_KEY);
      const existing = existingRaw ? JSON.parse(existingRaw) : {};
      const merged = { ...(existing && typeof existing === 'object' ? existing : {}), ...entryMap };
      // Cap dynamic cache size at 5000 entries to prevent unbounded storage growth
      const keys = Object.keys(merged);
      if (keys.length > 5000) {
        keys.slice(0, keys.length - 5000).forEach((k) => delete merged[k]);
      }
      localStorage.setItem(DYNAMIC_TOKEN_STORAGE_KEY, JSON.stringify(merged));
    }
  } catch (_e) {}

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local && chrome.runtime?.id) {
      chrome.storage.local.get([DYNAMIC_TOKEN_STORAGE_KEY], (res) => {
        if (chrome.runtime?.lastError) return;
        const prev = res?.[DYNAMIC_TOKEN_STORAGE_KEY] && typeof res[DYNAMIC_TOKEN_STORAGE_KEY] === 'object'
          ? res[DYNAMIC_TOKEN_STORAGE_KEY]
          : {};
        const merged = { ...prev, ...entryMap };
        chrome.storage.local.set({ [DYNAMIC_TOKEN_STORAGE_KEY]: merged }, () => {});
      });
    }
  } catch (_e) {}
}

/**
 * Caches a dynamically resolved Zerodha instrument token in memory, localStorage, and chrome.storage.local.
 */
export function cacheKiteInstrumentToken(symbol, token, exchange = 'NSE', tradingsymbol = null) {
  if (!symbol || !token) return;
  const { cleanSymbol, preferredExchange } = parseSymbolAndExchange(symbol, exchange);
  if (!cleanSymbol) return;
  const ex = (preferredExchange || 'NSE').toUpperCase();
  const actualSym = (tradingsymbol || cleanSymbol).trim().replace(/^(NSE|BSE|NFO|MCX):/i, '').toUpperCase();
  const tokenStr = String(token);
  const record = { token: tokenStr, tradingsymbol: actualSym, exchange: ex };

  const keys = new Set([`${ex}:${cleanSymbol}`, `${ex}:${actualSym}`]);
  if (ex === 'NSE' || !instrumentTokenCache.has(cleanSymbol)) {
    keys.add(cleanSymbol);
  }
  if (ex === 'NSE' || !instrumentTokenCache.has(actualSym)) {
    keys.add(actualSym);
  }

  const toPersist = {};
  keys.forEach((k) => {
    instrumentTokenCache.set(k, record);
    toPersist[k] = record;
  });

  persistDynamicCache(toPersist);
}

/**
 * Returns true only when the current page is an external/popout chart window on Zerodha Kite.
 * Excludes general app pages like /holdings, /positions, /dashboard, /orders, etc.
 */
export function isZerodhaChartWindow(url = (typeof window !== 'undefined' ? window.location.href : '')) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes('zerodha.com')) return false;
    const path = parsed.pathname.toLowerCase();
    return (
      path.startsWith('/markets/ext') ||
      path.includes('/ext/chart') ||
      path.includes('/chart/web') ||
      path.includes('/chart/ext') ||
      path.includes('/tvc/')
    );
  } catch (_e) {
    return false;
  }
}

/**
 * Checks whether the current Zerodha page is a Kite portfolio/orders page where
 * the lightweight TradeClarity Sync pill should mount (without the chart sidebar).
 */
export function isZerodhaSyncPage(url = (typeof window !== 'undefined' ? window.location.href : '')) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes('kite.zerodha.com')) return false;
    const path = parsed.pathname.toLowerCase();
    // Mount on all authenticated Kite workspace pages (holdings, positions, orders, dashboard, etc.)
    if (path.startsWith('/login') || path.startsWith('/connect') || path.startsWith('/forgot')) {
      return false;
    }
    return true;
  } catch (_e) {
    return false;
  }
}

/**
 * Checks whether the current page is Zerodha Console where the multi-page
 * Tradebook capture & sync pill should mount.
 */
export function isConsoleTradebookPage(url = (typeof window !== 'undefined' ? window.location.href : '')) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes('console.zerodha.com')) return false;
    const path = parsed.pathname.toLowerCase();
    return path.startsWith('/reports/tradebook');
  } catch (_e) {
    return false;
  }
}

/**
 * Fast synchronous token & tradingsymbol resolver checking runtime dynamic cache first,
 * then the pre-compiled Zerodha NSE/BSE instruments map (including -SM/-BE/-ST/-BZ variants).
 */
export function resolveKiteInstrumentSync(symbol, exchange = 'NSE') {
  const { cleanSymbol, preferredExchange } = parseSymbolAndExchange(symbol, exchange);
  if (!cleanSymbol) return null;

  hydrateDynamicCacheSync();

  const exchangeOrder = preferredExchange === 'BSE' ? ['BSE', 'NSE'] : ['NSE', 'BSE'];

  // 1. Check runtime dynamic cache (0ms, includes previously discovered new IPOs)
  for (const suffix of ZERODHA_SYMBOL_SUFFIXES) {
    const candidateSym = `${cleanSymbol}${suffix}`;
    for (const ex of exchangeOrder) {
      const hit = instrumentTokenCache.get(`${ex}:${candidateSym}`);
      if (hit?.token) {
        return {
          token: String(hit.token),
          tradingsymbol: hit.tradingsymbol || candidateSym,
          exchange: hit.exchange || ex,
        };
      }
    }
    const bareHit = instrumentTokenCache.get(candidateSym);
    if (bareHit?.token) {
      return {
        token: String(bareHit.token),
        tradingsymbol: bareHit.tradingsymbol || candidateSym,
        exchange: bareHit.exchange || preferredExchange,
      };
    }
  }

  // 2. Check static bundled Zerodha instruments map
  for (const suffix of ZERODHA_SYMBOL_SUFFIXES) {
    const candidateSym = `${cleanSymbol}${suffix}`;
    for (const ex of exchangeOrder) {
      const exKey = `${ex}:${candidateSym}`;
      if (zerodhaInstrumentsMap[exKey]) {
        return {
          token: String(zerodhaInstrumentsMap[exKey]),
          tradingsymbol: candidateSym,
          exchange: ex,
        };
      }
    }
    if (zerodhaInstrumentsMap[candidateSym]) {
      return {
        token: String(zerodhaInstrumentsMap[candidateSym]),
        tradingsymbol: candidateSym,
        exchange: preferredExchange,
      };
    }
  }

  return null;
}

/**
 * Fast synchronous token lookup from runtime dynamic cache + pre-compiled Zerodha map.
 * Supports automatic fallback to BSE if stock is not listed on NSE.
 */
export function getKiteInstrumentToken(symbol, exchange = 'NSE') {
  const resolved = resolveKiteInstrumentSync(symbol, exchange);
  return resolved ? resolved.token : null;
}

function collectInstrumentsFromValue(val, bucket, depth = 0) {
  if (!val || depth > 3) return;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if ((trimmed.startsWith('[') || trimmed.startsWith('{')) && depth < 3) {
      try {
        collectInstrumentsFromValue(JSON.parse(trimmed), bucket, depth + 1);
      } catch (_je) {}
    }
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      const item = val[i];
      if (typeof item === 'string' && depth < 2) {
        collectInstrumentsFromValue(item, bucket, depth + 1);
      } else if (item && typeof item === 'object') {
        if ((item.instrument_token || item.token) && (item.tradingsymbol || item.symbol)) {
          bucket.push(item);
        } else if (depth < 2) {
          collectInstrumentsFromValue(item, bucket, depth + 1);
        }
      }
    }
    return;
  }
  if (typeof val === 'object') {
    if ((val.instrument_token || val.token) && (val.tradingsymbol || val.symbol)) {
      bucket.push(val);
      return;
    }
    const nestedKeys = ['value', 'data', 'instruments', 'list', 'items', 'NSE', 'BSE'];
    for (const nk of nestedKeys) {
      if (val[nk]) {
        collectInstrumentsFromValue(val[nk], bucket, depth + 1);
      }
    }
    if (depth === 0) {
      const entries = Object.entries(val);
      if (entries.length > 0 && entries.length <= 100000) {
        for (const [k, v] of entries) {
          if (v && typeof v === 'object' && (v.instrument_token || v.token)) {
            if (!v.tradingsymbol && !v.symbol && typeof k === 'string') {
              const parts = k.split(':');
              bucket.push({
                ...v,
                tradingsymbol: parts.length > 1 ? parts[1] : parts[0],
                exchange: v.exchange || (parts.length > 1 ? parts[0] : undefined),
              });
            } else {
              bucket.push(v);
            }
          }
        }
      }
    }
  }
}

function matchInstrumentRecord(records, cleanSymbol, exchangeOrder) {
  for (const suffix of ZERODHA_SYMBOL_SUFFIXES) {
    const targetSym = `${cleanSymbol}${suffix}`;
    for (const ex of exchangeOrder) {
      const match = records.find((it) => {
        const sym = (it?.tradingsymbol || it?.symbol || '').trim().toUpperCase();
        const itEx = (it?.exchange || it?.segment || '').trim().toUpperCase();
        return sym === targetSym && (!itEx || itEx === ex);
      });
      if (match && (match.instrument_token || match.token)) {
        return {
          token: String(match.instrument_token || match.token),
          tradingsymbol: (match.tradingsymbol || match.symbol || targetSym).trim().toUpperCase(),
          exchange: (match.exchange || match.segment || ex).trim().toUpperCase(),
        };
      }
    }
  }
  return null;
}

/**
 * Deep client-side token resolver querying Zerodha Kite's local IndexedDB cache.
 * Supports flat stores, indexed lookups, and nested localforage/keyval collections across NSE & BSE.
 */
export async function resolveKiteInstrumentFromIndexedDB(symbol, exchange = 'NSE') {
  if (typeof window === 'undefined' || !window.indexedDB || typeof window.indexedDB.databases !== 'function') {
    return null;
  }
  const { cleanSymbol, preferredExchange } = parseSymbolAndExchange(symbol, exchange);
  if (!cleanSymbol) return null;

  const syncHit = resolveKiteInstrumentSync(cleanSymbol, preferredExchange);
  if (syncHit) return syncHit;

  const exchangeOrder = preferredExchange === 'BSE' ? ['BSE', 'NSE'] : ['NSE', 'BSE'];

  try {
    const dbList = await window.indexedDB.databases();
    for (const dbInfo of dbList) {
      if (!dbInfo.name) continue;
      let db = null;
      try {
        db = await new Promise((resolve, reject) => {
          const req = window.indexedDB.open(dbInfo.name);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      } catch (_openErr) {
        continue;
      }

      try {
        const storeNames = Array.from(db.objectStoreNames);
        for (const storeName of storeNames) {
          try {
            const tx = db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);

            // 1. Try finding via index with symbol and exchange-prefixed variants
            const indexNames = Array.from(store.indexNames);
            const indexQueries = [
              cleanSymbol,
              `${preferredExchange}:${cleanSymbol}`,
              `NSE:${cleanSymbol}`,
              `BSE:${cleanSymbol}`,
              `${cleanSymbol}-SM`,
              `${cleanSymbol}-BE`,
            ];
            for (const idxName of indexNames) {
              for (const q of indexQueries) {
                try {
                  const idx = store.index(idxName);
                  const res = await new Promise((res) => {
                    const r = idx.get(q);
                    r.onsuccess = () => res(r.result);
                    r.onerror = () => res(null);
                  });
                  if (res && (res.instrument_token || res.token)) {
                    const resolvedEx = (res.exchange || res.segment || preferredExchange).toUpperCase();
                    const resolvedSym = (res.tradingsymbol || res.symbol || cleanSymbol).toUpperCase();
                    const tokenStr = String(res.instrument_token || res.token);
                    cacheKiteInstrumentToken(cleanSymbol, tokenStr, resolvedEx, resolvedSym);
                    return { token: tokenStr, tradingsymbol: resolvedSym, exchange: resolvedEx };
                  }
                } catch (_e) {}
              }
            }

            // 2. Scan store entries (supports flat rows and nested localforage arrays/maps)
            const allItems = await new Promise((res) => {
              const r = store.getAll();
              r.onsuccess = () => res(r.result);
              r.onerror = () => res(null);
            });
            if (Array.isArray(allItems) && allItems.length > 0) {
              const collected = [];
              collectInstrumentsFromValue(allItems, collected, 0);
              if (collected.length > 0) {
                // Bulk-index NSE/BSE equities from this store for future 0ms lookups
                for (let i = 0; i < collected.length; i++) {
                  const it = collected[i];
                  const itEx = (it?.exchange || it?.segment || '').toUpperCase();
                  const itSym = (it?.tradingsymbol || it?.symbol || '').toUpperCase();
                  const itTok = it?.instrument_token || it?.token;
                  if (itTok && itSym && (!itEx || itEx === 'NSE' || itEx === 'BSE')) {
                    const targetEx = itEx || 'NSE';
                    instrumentTokenCache.set(`${targetEx}:${itSym}`, {
                      token: String(itTok),
                      tradingsymbol: itSym,
                      exchange: targetEx,
                    });
                    if (targetEx === 'NSE' || !instrumentTokenCache.has(itSym)) {
                      instrumentTokenCache.set(itSym, {
                        token: String(itTok),
                        tradingsymbol: itSym,
                        exchange: targetEx,
                      });
                    }
                  }
                }

                const matched = matchInstrumentRecord(collected, cleanSymbol, exchangeOrder);
                if (matched) {
                  cacheKiteInstrumentToken(cleanSymbol, matched.token, matched.exchange, matched.tradingsymbol);
                  return matched;
                }
              }
            }
          } catch (_e) {}
        }
      } finally {
        try {
          db.close();
        } catch (_e) {}
      }
    }
  } catch (err) {
    console.warn('[TradeClarity] IndexedDB token resolution error:', err);
  }

  return null;
}

export async function getKiteInstrumentTokenFromIndexedDB(symbol, exchange = 'NSE') {
  const resolved = await resolveKiteInstrumentFromIndexedDB(symbol, exchange);
  return resolved ? resolved.token : null;
}

export function extractKiteSymbol() {
  try {
    const path = typeof window !== 'undefined' ? window.location.pathname : '';
    const tvcMatch = path.match(/\/(?:tvc|ciq)\/(?:NSE|BSE|NFO|MCX)\/([^/]+)/i);
    let urlSym = null;
    if (tvcMatch && tvcMatch[1]) {
      try {
        urlSym = decodeURIComponent(tvcMatch[1]).toUpperCase();
      } catch (_e) {
        urlSym = tvcMatch[1].toUpperCase();
      }
    }

    // 1. If the URL path has changed since we last navigated, the live URL is the authoritative source!
    if (path && path !== lastSeenUrlPath && urlSym) {
      lastSeenUrlPath = path;
      currentNavigatedSymbol = null;
      return urlSym;
    }

    // 2. If URL has not changed yet and we recently dispatched a symbol switch (< 2500ms), prefer in-flight symbol
    if (currentNavigatedSymbol && (Date.now() - navigatedAt < 2500)) {
      return currentNavigatedSymbol;
    }

    if (urlSym) return urlSym;

    // 3. Generic path segment match
    const pathSegments = path.split('/').filter(Boolean);
    const tvcIdx = pathSegments.indexOf('tvc') !== -1 ? pathSegments.indexOf('tvc') : pathSegments.indexOf('ciq');
    if (tvcIdx !== -1 && pathSegments.length > tvcIdx + 2) {
      let segSym = pathSegments[tvcIdx + 2].toUpperCase();
      try {
        segSym = decodeURIComponent(pathSegments[tvcIdx + 2]).toUpperCase();
      } catch (_e) {}
      if (path !== lastSeenUrlPath) {
        lastSeenUrlPath = path;
        currentNavigatedSymbol = null;
      }
      return segSym;
    }

    // 4. Fallback: Parse document title (e.g. "SONACOMS ₹929.00 - Kite" or "BHEL ₹431.20 - Kite")
    if (typeof document !== 'undefined') {
      const titleMatch = document.title.match(/^([A-Z0-9_\-&]+)/);
      if (titleMatch && titleMatch[1] && titleMatch[1] !== 'KITE' && titleMatch[1] !== 'ZERODHA') {
        return titleMatch[1].toUpperCase();
      }

      // 5. Fallback: Search for TradingView or Kite symbol DOM nodes
      const symbolElement = document.querySelector(
        '.tv-symbol-input-box, .chart-symbol, [data-name="legend-source-title"], .symbol-search'
      );
      if (symbolElement && symbolElement.textContent) {
        const match = symbolElement.textContent.trim().match(/^([A-Z0-9_\-&]+)/);
        if (match && match[1] && match[1] !== 'KITE' && match[1] !== 'ZERODHA') {
          return match[1].toUpperCase();
        }
      }
    }

    if (currentNavigatedSymbol) {
      return currentNavigatedSymbol;
    }
  } catch (err) {
    console.warn('[TradeClarity] Could not extract Kite symbol:', err);
  }

  return currentNavigatedSymbol || null;
}

/**
 * Extracts live real-time quote (currentPrice, dailyChangePct, isAdvancing)
 * directly from Kite's chart on screen (TradingView legend, buy buttons, document title).
 */
export function extractKiteLiveChartQuote() {
  if (typeof document === 'undefined') return null;
  try {
    // 1. Search TradingView legend (.valuesWrapper, .pane-legend, etc.)
    const legendElements = document.querySelectorAll(
      '.valuesWrapper, .pane-legend, [data-name="legend-series-item"], [data-name="legend-source-title"], .chart-data'
    );
    for (const el of legendElements) {
      const text = el.textContent || '';
      // Pattern: C 442.60 -11.55 (-2.54%) or C: 442.60 -11.55 (-2.54%)
      const match = text.match(/C:?\s*([\d,]+(?:\.\d+)?)\s*([+\-−][\d,]+(?:\.\d+)?)\s*\(([+\-−][\d,]+(?:\.\d+)?)%\)/i);
      if (match) {
        const price = parseFloat(match[1].replace(/,/g, ''));
        const diff = parseFloat(match[2].replace(/−/g, '-').replace(/\+/g, '').replace(/,/g, ''));
        const pct = parseFloat(match[3].replace(/−/g, '-').replace(/\+/g, '').replace(/,/g, ''));
        if (!isNaN(price) && price > 0 && !isNaN(pct)) {
          return { currentPrice: price, priceDiff: diff, dailyChangePct: pct, isAdvancing: pct >= 0 };
        }
      }
    }

    // 2. Search iframes
    const iframes = document.querySelectorAll('iframe');
    for (const iframe of iframes) {
      try {
        const idoc = iframe.contentDocument || iframe.contentWindow?.document;
        if (!idoc) continue;
        const legendElements = idoc.querySelectorAll('.valuesWrapper, .pane-legend, [data-name="legend-series-item"]');
        for (const el of legendElements) {
          const text = el.textContent || '';
          const match = text.match(/C:?\s*([\d,]+(?:\.\d+)?)\s*([+\-−][\d,]+(?:\.\d+)?)\s*\(([+\-−][\d,]+(?:\.\d+)?)%\)/i);
          if (match) {
            const price = parseFloat(match[1].replace(/,/g, ''));
            const diff = parseFloat(match[2].replace(/−/g, '-').replace(/\+/g, '').replace(/,/g, ''));
            const pct = parseFloat(match[3].replace(/−/g, '-').replace(/\+/g, '').replace(/,/g, ''));
            if (!isNaN(price) && price > 0 && !isNaN(pct)) {
              return { currentPrice: price, priceDiff: diff, dailyChangePct: pct, isAdvancing: pct >= 0 };
            }
          }
        }
      } catch (_e) {}
    }

    // 3. Fallback: Parse from Document Title (e.g. "APOLLO ₹442.60 (-2.54%) - Kite")
    const titleMatch = document.title.match(/₹?\s*([\d,]+(?:\.\d+)?)\s*\(([+\-−]?[\d,]+(?:\.\d+)?)%\)/);
    if (titleMatch) {
      const price = parseFloat(titleMatch[1].replace(/,/g, ''));
      const pct = parseFloat(titleMatch[2].replace(/−/g, '-').replace(/\+/g, '').replace(/,/g, ''));
      if (!isNaN(price) && price > 0 && !isNaN(pct)) {
        return { currentPrice: price, dailyChangePct: pct, isAdvancing: pct >= 0 };
      }
    }
  } catch (_e) {}
  return null;
}

export function buildKiteChartUrl(pathname, exchange, tradingsymbol, token) {
  if (!pathname || !exchange || !tradingsymbol || !token) return null;
  const engine = pathname.includes('/ciq/') ? 'ciq' : 'tvc';
  const sym = String(tradingsymbol).trim().toUpperCase();
  const ex = String(exchange).trim().toUpperCase();
  const tok = String(token).trim();

  if (pathname.startsWith('/markets/ext/chart')) {
    return `/markets/ext/chart/web/${engine}/${ex}/${sym}/${tok}`;
  }
  if (pathname.startsWith('/chart/web/')) {
    return `/chart/web/${engine}/${ex}/${sym}/${tok}`;
  }
  if (pathname.startsWith('/chart/ext/')) {
    return `/chart/ext/${engine}/${ex}/${sym}/${tok}`;
  }
  return null;
}

function ensureBridgeTokenListener() {
  if (bridgeListenerRegistered || typeof document === 'undefined') return;
  bridgeListenerRegistered = true;

  document.addEventListener('tc_zerodha_token_resolved', (e) => {
    try {
      const detail = e?.detail;
      if (!detail || !detail.token) return;
      const sym = (detail.requestedSymbol || detail.tradingsymbol || detail.symbol || '').trim().toUpperCase();
      const ex = (detail.exchange || detail.segment || 'NSE').trim().toUpperCase();
      const tradingSym = (detail.tradingsymbol || sym).trim().toUpperCase();
      if (!sym) return;

      cacheKiteInstrumentToken(sym, detail.token, ex, tradingSym);

      if (currentNavigatedSymbol && (sym === currentNavigatedSymbol || tradingSym === currentNavigatedSymbol)) {
        const newUrl = buildKiteChartUrl(window.location.pathname, ex, tradingSym, detail.token);
        if (newUrl && window.location.pathname !== newUrl) {
          window.history.replaceState(null, '', newUrl);
          lastSeenUrlPath = window.location.pathname;
          window.dispatchEvent(new Event('tc:urlchange'));
        }
      }
    } catch (_err) {}
  });
}

const API_INSTRUMENTS_STORAGE_KEY = 'tc_zerodha_api_instruments_cache';

export function warmKiteInstruments() {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.id && typeof chrome.runtime?.sendMessage === 'function') {
      chrome.runtime.sendMessage({ action: 'WARM_KITE_INSTRUMENTS' }, () => {
        if (chrome.runtime?.lastError) {
          // Ignore inactive background worker errors
        }
      });
    }
  } catch (_e) {}
}

function getTokenFromChromeStorage(cleanSymbol, exchangeOrder) {
  return new Promise((resolve) => {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage?.local || !chrome.runtime?.id) {
        resolve(null);
        return;
      }
      chrome.storage.local.get([DYNAMIC_TOKEN_STORAGE_KEY, API_INSTRUMENTS_STORAGE_KEY], (res) => {
        if (chrome.runtime?.lastError) {
          resolve(null);
          return;
        }
        const dynamicMap = res?.[DYNAMIC_TOKEN_STORAGE_KEY];
        const apiMap = res?.[API_INSTRUMENTS_STORAGE_KEY]?.map;
        const maps = [dynamicMap, apiMap].filter((m) => m && typeof m === 'object');

        for (const map of maps) {
          for (const suffix of ZERODHA_SYMBOL_SUFFIXES) {
            const candidateSym = `${cleanSymbol}${suffix}`;
            for (const ex of exchangeOrder) {
              const entry = map[`${ex}:${candidateSym}`] || map[candidateSym];
              if (entry && (entry.token || typeof entry === 'string' || typeof entry === 'number')) {
                const token = typeof entry === 'object' ? String(entry.token) : String(entry);
                const resolvedEx = typeof entry === 'object' ? (entry.exchange || ex).toUpperCase() : ex;
                const resolvedSym = typeof entry === 'object' ? (entry.tradingsymbol || candidateSym).toUpperCase() : candidateSym;
                resolve({ token, tradingsymbol: resolvedSym, exchange: resolvedEx });
                return;
              }
            }
          }
        }
        resolve(null);
      });
    } catch (_e) {
      resolve(null);
    }
  });
}

function resolveKiteTokenViaBackground(cleanSymbol, preferredExchange) {
  return new Promise((resolve) => {
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime?.id || typeof chrome.runtime?.sendMessage !== 'function') {
        resolve(null);
        return;
      }
      chrome.runtime.sendMessage(
        {
          action: 'RESOLVE_KITE_TOKEN',
          payload: { symbol: cleanSymbol, exchange: preferredExchange },
        },
        (res) => {
          if (chrome.runtime?.lastError || !res || !res.success || !res.token) {
            resolve(null);
            return;
          }
          resolve({
            token: String(res.token),
            tradingsymbol: (res.tradingsymbol || cleanSymbol).toUpperCase(),
            exchange: (res.exchange || preferredExchange || 'NSE').toUpperCase(),
          });
        }
      );
    } catch (_e) {
      resolve(null);
    }
  });
}

function ensureBridgeInjected() {
  if (typeof document === 'undefined') return;
  const scriptId = 'tc-zerodha-bridge-script';
  if (!document.getElementById(scriptId)) {
    const s = document.createElement('script');
    s.id = scriptId;
    s.src = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('zerodhaBridge.js') : '';
    if (s.src) {
      (document.head || document.documentElement).appendChild(s);
    }
  }
}

/**
 * Switch the active stock chart on Zerodha Kite TVC with full OHLC / candle updates.
 * Supports instant cached/static resolution as well as race-free dynamic resolution for new IPOs.
 */
export function switchKiteSymbol(symbol, exchange = 'NSE') {
  if (!symbol) return false;
  const { cleanSymbol, preferredExchange } = parseSymbolAndExchange(symbol, exchange);
  if (!cleanSymbol) return false;

  const seq = ++navigationSeq;
  currentNavigatedSymbol = cleanSymbol;
  lastSeenUrlPath = typeof window !== 'undefined' ? window.location.pathname : '';
  navigatedAt = Date.now();
  if (typeof document !== 'undefined') {
    document.title = `${cleanSymbol} - Kite`;
  }

  ensureBridgeInjected();
  ensureBridgeTokenListener();

  // Instant synchronous resolution from dynamic runtime cache or static Zerodha map
  const syncResolved = resolveKiteInstrumentSync(cleanSymbol, preferredExchange);
  const effectiveExchange = syncResolved?.exchange || preferredExchange;
  const effectiveTradingSym = syncResolved?.tradingsymbol || cleanSymbol;
  const token = syncResolved?.token || null;

  const dispatchSwitch = (resolvedInfo) => {
    try {
      const targetToken = resolvedInfo?.token ? String(resolvedInfo.token) : null;
      const targetEx = resolvedInfo?.exchange || effectiveExchange;
      const targetSym = resolvedInfo?.tradingsymbol || effectiveTradingSym;
      const p = {
        token: targetToken,
        tradingsymbol: targetSym,
        requestedSymbol: cleanSymbol,
        segment: targetEx,
        exchange: targetEx,
        requestSeq: seq,
      };
      // 1. Native Kite document event used by Watchlist Pro and Kite chart
      document.dispatchEvent(new CustomEvent('open_symbol_chart', { detail: p }));
      // 2. Custom bridge event
      window.dispatchEvent(new CustomEvent('TC_ZERODHA_SWITCH_SYMBOL', { detail: p }));
      // 3. Window postMessage
      window.postMessage({ type: 'TC_ZERODHA_SWITCH_SYMBOL', detail: p }, '*');
      window.postMessage({ type: 'open_symbol_chart', detail: p }, '*');
      // 4. Post to all iframes
      const iframes = document.querySelectorAll('iframe');
      for (const iframe of iframes) {
        try {
          iframe.contentWindow?.postMessage({ type: 'TC_ZERODHA_SWITCH_SYMBOL', detail: p }, '*');
          iframe.contentWindow?.postMessage({ type: 'open_symbol_chart', detail: p }, '*');
          if (targetToken) {
            iframe.contentWindow?.postMessage(
              { name: 'change-symbol', data: { symbol: String(targetToken) } },
              '*'
            );
          }
        } catch (_e) {}
      }

      // Update URL in chart window so it reflects the switch
      if (targetToken) {
        const newUrl = buildKiteChartUrl(window.location.pathname, targetEx, targetSym, targetToken);
        if (newUrl) {
          window.history.replaceState(null, '', newUrl);
          lastSeenUrlPath = window.location.pathname;
          window.dispatchEvent(new Event('tc:urlchange'));
        }
      }
    } catch (_e) {}
  };

  // Helper to discover the active TradingView chart and its document context
  const getChartContext = () => {
    try {
      if (window.tvWidget && typeof window.tvWidget.activeChart === 'function') {
        return { widget: window.tvWidget, chart: window.tvWidget.activeChart(), doc: document };
      }
      for (const key of ['tvWidget', 'chartWidget', 'tvChart', 'TradingView']) {
        const obj = window[key];
        if (obj && typeof obj.activeChart === 'function') {
          return { widget: obj, chart: obj.activeChart(), doc: document };
        }
      }
      const iframes = document.querySelectorAll('iframe');
      for (const iframe of iframes) {
        try {
          const win = iframe.contentWindow;
          if (win) {
            if (win.tvWidget && typeof win.tvWidget.activeChart === 'function') {
              return { widget: win.tvWidget, chart: win.tvWidget.activeChart(), doc: iframe.contentDocument || win.document };
            }
            if (win.TradingView && typeof win.TradingView.activeChart === 'function') {
              return { widget: win.TradingView, chart: win.TradingView.activeChart(), doc: iframe.contentDocument || win.document };
            }
          }
        } catch (_frameErr) {
          // Cross-origin iframe
        }
      }
    } catch (_e) {}
    return null;
  };

  const chartCtx = getChartContext();

  // Dispatch immediately (if token is null, zerodhaBridge.js resolves it asynchronously before calling kiteAPI)
  dispatchSwitch(syncResolved);

  // Direct Chart setSymbol fallback for local test environment or directly exposed TradingView widget
  if (chartCtx?.chart && typeof chartCtx.chart.setSymbol === 'function') {
    try {
      const fullSymbol = `${effectiveExchange}:${effectiveTradingSym}`;
      chartCtx.chart.setSymbol(token ? String(token) : fullSymbol);
    } catch (_e) {}
  }

  // Asynchronous fallback chain if token wasn't in static map or synchronous cache (e.g. brand-new IPO)
  if (!token) {
    const exchangeOrder = preferredExchange === 'BSE' ? ['BSE', 'NSE'] : ['NSE', 'BSE'];
    (async () => {
      try {
        // 1. Check chrome.storage.local shared dynamic & live instruments cache
        let resolved = await getTokenFromChromeStorage(cleanSymbol, exchangeOrder);
        // 2. Deep scan Kite's IndexedDB (NSE, BSE, nested localforage stores)
        if (!resolved) {
          resolved = await resolveKiteInstrumentFromIndexedDB(cleanSymbol, preferredExchange);
        }
        // 3. Query background service worker (fetches live Zerodha api.kite.trade/instruments/NSE & BSE CSVs)
        if (!resolved) {
          resolved = await resolveKiteTokenViaBackground(cleanSymbol, preferredExchange);
        }

        if (resolved?.token) {
          cacheKiteInstrumentToken(cleanSymbol, resolved.token, resolved.exchange, resolved.tradingsymbol);
          // Only apply switch if user hasn't already navigated to another stock (e.g. rapid arrow presses)
          if (seq === navigationSeq) {
            dispatchSwitch(resolved);
            if (chartCtx?.chart && typeof chartCtx.chart.setSymbol === 'function') {
              try {
                chartCtx.chart.setSymbol(String(resolved.token));
              } catch (_e) {}
            }
          }
        }
      } catch (_err) {}
    })();
  }

  return true;
}
