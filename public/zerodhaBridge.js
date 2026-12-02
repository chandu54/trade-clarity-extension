/**
 * zerodhaBridge.js
 * Injected in "world": "MAIN" on kite.zerodha.com at document_start.
 * Runs in the page's execution context with direct access to window.kiteAPI,
 * TradingView charting library instances, iframes, Vue/Pinia stores, and IndexedDB
 * to resolve any stock including new IPOs.
 */
(function() {
  if (window.__TC_ZERODHA_BRIDGE_LOADED__) return;
  window.__TC_ZERODHA_BRIDGE_LOADED__ = true;

  console.log('[TradeClarity Bridge] Initialized in MAIN world on Kite');

  const DYNAMIC_CACHE_KEY = 'tc_zerodha_dynamic_tokens';
  const ZERODHA_SUFFIXES = ['', '-SM', '-BE', '-ST', '-BZ', '-EQ'];
  const bridgeInstrumentIndex = new Map();
  const inFlightResolutions = new Map();

  let latestBridgeSwitchSeq = 0;
  let lastHandledRequestSeq = null;
  let lastAppliedSwitchKey = '';
  let lastAppliedSwitchAt = 0;

  function cleanSym(raw) {
    return String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/^(NSE|BSE|NFO|MCX):/, '')
      .replace(/\.(NS|BO)$/, '');
  }

  function persistTokenToLocalStorage(keyMap) {
    try {
      const existingRaw = localStorage.getItem(DYNAMIC_CACHE_KEY);
      const existing = existingRaw ? JSON.parse(existingRaw) : {};
      const merged = { ...(existing && typeof existing === 'object' ? existing : {}), ...keyMap };
      const keys = Object.keys(merged);
      if (keys.length > 5000) {
        keys.slice(0, keys.length - 5000).forEach((k) => delete merged[k]);
      }
      localStorage.setItem(DYNAMIC_CACHE_KEY, JSON.stringify(merged));
    } catch (_e) {}
  }

  function indexInstrument(item, persist = false) {
    if (!item || typeof item !== 'object') return null;
    const numericTicker = item.ticker && /^\d+$/.test(String(item.ticker).trim()) ? String(item.ticker).trim() : null;
    const rawToken = item.instrument_token || item.token || numericTicker;
    const rawSym = item.tradingsymbol || item.symbol || (numericTicker ? item.name : null);
    if (!rawToken || !rawSym) return null;

    const tok = String(rawToken).trim();
    if (!/^\d+$/.test(tok)) return null;

    const sym = String(rawSym).trim().toUpperCase();
    const rawEx = String(item.exchange || item.segment || '').trim().toUpperCase();
    // Ignore derivative contracts for bare equity symbol indexing
    if (rawEx && rawEx !== 'NSE' && rawEx !== 'BSE') {
      const exKey = `${rawEx}:${sym}`;
      const rec = { token: tok, tradingsymbol: sym, exchange: rawEx };
      bridgeInstrumentIndex.set(exKey, rec);
      return rec;
    }

    const ex = rawEx || 'NSE';
    const rec = { token: tok, tradingsymbol: sym, exchange: ex };
    bridgeInstrumentIndex.set(`${ex}:${sym}`, rec);
    if (ex === 'NSE' || !bridgeInstrumentIndex.has(sym)) {
      bridgeInstrumentIndex.set(sym, rec);
    }

    if (persist) {
      const toSave = { [`${ex}:${sym}`]: rec };
      if (ex === 'NSE' || !bridgeInstrumentIndex.has(sym)) {
        toSave[sym] = rec;
      }
      persistTokenToLocalStorage(toSave);
    }
    return rec;
  }

  // Hydrate previously resolved dynamic tokens from localStorage
  try {
    const savedRaw = localStorage.getItem(DYNAMIC_CACHE_KEY);
    if (savedRaw) {
      const saved = JSON.parse(savedRaw);
      if (saved && typeof saved === 'object') {
        Object.entries(saved).forEach(([k, val]) => {
          if (!val) return;
          if (typeof val === 'object' && val.token) {
            bridgeInstrumentIndex.set(k.toUpperCase(), {
              token: String(val.token),
              tradingsymbol: String(val.tradingsymbol || k.split(':').pop() || '').toUpperCase(),
              exchange: String(val.exchange || 'NSE').toUpperCase(),
            });
          } else if (typeof val === 'string' || typeof val === 'number') {
            const parts = k.split(':');
            bridgeInstrumentIndex.set(k.toUpperCase(), {
              token: String(val),
              tradingsymbol: (parts.length > 1 ? parts[1] : parts[0]).toUpperCase(),
              exchange: (parts.length > 1 ? parts[0] : 'NSE').toUpperCase(),
            });
          }
        });
      }
    }
  } catch (_e) {}

  function lookupInBridgeIndex(sym, seg) {
    const clean = cleanSym(sym);
    if (!clean) return null;
    const exOrder = seg === 'BSE' ? ['BSE', 'NSE'] : ['NSE', 'BSE'];

    for (const suffix of ZERODHA_SUFFIXES) {
      const candidate = `${clean}${suffix}`;
      for (const ex of exOrder) {
        const hit = bridgeInstrumentIndex.get(`${ex}:${candidate}`);
        if (hit && hit.token) return hit;
      }
      const bare = bridgeInstrumentIndex.get(candidate);
      if (bare && bare.token) return bare;
    }
    return null;
  }

  function splitCsvRow(line) {
    if (!line.includes('"')) return line.split(',');
    const cols = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cols.push(current.trim());
    return cols;
  }

  function parseInstrumentsCsv(csvText) {
    if (!csvText || typeof csvText !== 'string') return 0;
    const lines = csvText.split(/\r?\n/);
    if (lines.length < 2) return 0;

    const headers = splitCsvRow(lines[0]).map((h) => h.replace(/^"|"$/g, '').trim().toLowerCase());
    const tokIdx = headers.indexOf('instrument_token');
    const symIdx = headers.indexOf('tradingsymbol');
    const exIdx = headers.indexOf('exchange');
    const segIdx = headers.indexOf('segment');
    const typeIdx = headers.indexOf('instrument_type');
    if (tokIdx === -1 || symIdx === -1) return 0;

    let count = 0;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const cols = splitCsvRow(line);
      if (cols.length <= Math.max(tokIdx, symIdx)) continue;

      const token = (cols[tokIdx] || '').replace(/^"|"$/g, '').trim();
      const tradingsymbol = (cols[symIdx] || '').replace(/^"|"$/g, '').trim();
      const exchange = (exIdx !== -1 ? cols[exIdx] : (segIdx !== -1 ? cols[segIdx] : '')).replace(/^"|"$/g, '').trim().toUpperCase();
      const instType = (typeIdx !== -1 ? cols[typeIdx] : '').replace(/^"|"$/g, '').trim().toUpperCase();

      if (!token || !tradingsymbol) continue;
      if (exchange && exchange !== 'NSE' && exchange !== 'BSE') continue;
      if (instType && instType !== 'EQ' && instType !== 'BE' && instType !== 'SM' && instType !== 'ST' && instType !== '') continue;

      if (indexInstrument({ instrument_token: token, tradingsymbol, exchange: exchange || 'NSE' }, false)) {
        count++;
      }
    }
    return count;
  }

  function collectAndIndexFromPayload(payload, depth) {
    if (!payload || (depth || 0) > 4) return;
    const d = depth || 0;
    if (typeof payload === 'string') {
      const trimmed = payload.trim();
      if ((trimmed.startsWith('[') || trimmed.startsWith('{')) && d < 3) {
        try {
          collectAndIndexFromPayload(JSON.parse(trimmed), d + 1);
        } catch (_je) {}
      } else if (trimmed.includes('instrument_token') && trimmed.includes('tradingsymbol')) {
        parseInstrumentsCsv(trimmed);
      }
      return;
    }
    if (Array.isArray(payload)) {
      for (let i = 0; i < payload.length; i++) {
        const item = payload[i];
        if (typeof item === 'string' && d < 3) {
          collectAndIndexFromPayload(item, d + 1);
        } else if (item && typeof item === 'object') {
          const hasToken = item.instrument_token || item.token || (item.ticker && /^\d+$/.test(String(item.ticker).trim()));
          const hasSym = item.tradingsymbol || item.symbol || (item.ticker && item.name);
          if (hasToken && hasSym) {
            indexInstrument(item, false);
          } else if (d < 3) {
            collectAndIndexFromPayload(item, d + 1);
          }
        }
      }
      return;
    }
    if (typeof payload === 'object') {
      const hasToken = payload.instrument_token || payload.token || (payload.ticker && /^\d+$/.test(String(payload.ticker).trim()));
      const hasSym = payload.tradingsymbol || payload.symbol || (payload.ticker && payload.name);
      if (hasToken && hasSym) {
        indexInstrument(payload, false);
        return;
      }
      const nestedKeys = ['data', 'instruments', 'results', 'items', 'list', 'value', 'NSE', 'BSE'];
      for (const k of nestedKeys) {
        if (payload[k]) collectAndIndexFromPayload(payload[k], d + 1);
      }
    }
  }

  function searchCollectionForSymbol(collection, clean, exOrder) {
    if (!collection) return null;

    if (collection instanceof Map) {
      for (const suffix of ZERODHA_SUFFIXES) {
        const candidate = `${clean}${suffix}`;
        for (const ex of exOrder) {
          const hit = collection.get(`${ex}:${candidate}`) || collection.get(candidate);
          if (hit && (hit.instrument_token || hit.token)) {
            return indexInstrument({ ...hit, exchange: hit.exchange || ex }, true);
          }
        }
      }
      for (const val of collection.values()) {
        if (val && typeof val === 'object') {
          const s = String(val.tradingsymbol || val.symbol || '').toUpperCase();
          if (ZERODHA_SUFFIXES.some((sfx) => s === `${clean}${sfx}`)) {
            const ex = String(val.exchange || val.segment || 'NSE').toUpperCase();
            if (!val.exchange || ex === 'NSE' || ex === 'BSE') {
              return indexInstrument({ ...val, exchange: ex }, true);
            }
          }
        }
      }
      return null;
    }

    if (Array.isArray(collection)) {
      for (const suffix of ZERODHA_SUFFIXES) {
        const candidate = `${clean}${suffix}`;
        for (const ex of exOrder) {
          const match = collection.find((it) => {
            const itSym = String(it?.tradingsymbol || it?.symbol || '').toUpperCase();
            const itEx = String(it?.exchange || it?.segment || '').toUpperCase();
            return itSym === candidate && (!itEx || itEx === ex);
          });
          if (match && (match.instrument_token || match.token)) {
            return indexInstrument({ ...match, exchange: match.exchange || ex }, true);
          }
        }
      }
      return null;
    }

    if (typeof collection === 'object') {
      for (const suffix of ZERODHA_SUFFIXES) {
        const candidate = `${clean}${suffix}`;
        for (const ex of exOrder) {
          const direct = collection[`${ex}:${candidate}`] || collection[candidate];
          if (direct && (direct.instrument_token || direct.token)) {
            return indexInstrument({
              ...direct,
              tradingsymbol: direct.tradingsymbol || candidate,
              exchange: direct.exchange || ex,
            }, true);
          }
        }
      }
    }

    return null;
  }

  function resolveSyncInPage(sym, seg) {
    const clean = cleanSym(sym);
    if (!clean) return null;
    const exOrder = seg === 'BSE' ? ['BSE', 'NSE'] : ['NSE', 'BSE'];

    // 1. Bridge in-memory + localStorage dynamic index
    const cached = lookupInBridgeIndex(clean, seg);
    if (cached) return cached;

    // 2. Vue 2 / Vue 3 / Pinia store inspection
    try {
      const appEl = document.querySelector('#app');
      const vue2Store = appEl?.__vue__?.$store;
      const vue3Store = appEl?.__vue_app__?.config?.globalProperties?.$store;
      const stores = [vue2Store, vue3Store].filter(Boolean);

      for (const store of stores) {
        const state = store?.state || {};
        const candidates = [
          state.instruments,
          state.market?.instruments,
          state.watchlist?.instruments,
          state.marketwatch?.instruments,
          state.symbols,
        ];
        for (const col of candidates) {
          const hit = searchCollectionForSymbol(col, clean, exOrder);
          if (hit) return hit;
        }
      }
    } catch (_e) {}

    // 3. window.kiteAPI instrument stores if exposed
    try {
      if (window.kiteAPI) {
        for (const prop of ['instruments', 'instrumentMap', 'symbols']) {
          if (window.kiteAPI[prop]) {
            const hit = searchCollectionForSymbol(window.kiteAPI[prop], clean, exOrder);
            if (hit) return hit;
          }
        }
      }
    } catch (_e) {}

    return null;
  }

  function getTvWidgets() {
    const widgets = [];
    const seen = new Set();
    const pushIfWidget = (obj) => {
      if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
      if (typeof obj.activeChart === 'function' || obj._options?.datafeed || obj.options?.datafeed || obj.datafeed ||
          typeof obj.resolveSymbol === 'function' || typeof obj.searchSymbols === 'function') {
        seen.add(obj);
        widgets.push(obj);
      }
    };

    const globals = ['tvWidget', 'chartWidget', 'tvChart', 'TradingView', '_tvWidget', 'widget', 'tradingViewWidget', '__tvWidget'];
    for (const g of globals) {
      try { pushIfWidget(window[g]); } catch (_e) {}
    }
    try {
      if (window.kiteAPI && typeof window.kiteAPI === 'object') {
        for (const prop of ['widget', 'tvWidget', 'chartWidget', '_widget', 'chart', 'datafeed']) {
          pushIfWidget(window.kiteAPI[prop]);
        }
      }
    } catch (_e) {}
    try {
      const iframes = document.querySelectorAll('iframe');
      for (const iframe of iframes) {
        try {
          const win = iframe.contentWindow;
          if (!win) continue;
          for (const g of globals) {
            pushIfWidget(win[g]);
          }
          if (win.kiteAPI && typeof win.kiteAPI === 'object') {
            for (const prop of ['widget', 'tvWidget', 'chartWidget', '_widget', 'chart', 'datafeed']) {
              pushIfWidget(win.kiteAPI[prop]);
            }
          }
        } catch (_e) {}
      }
    } catch (_e) {}
    return widgets;
  }

  async function resolveViaTvDatafeed(sym, seg) {
    const clean = cleanSym(sym);
    const exOrder = seg === 'BSE' ? ['BSE', 'NSE'] : ['NSE', 'BSE'];
    const widgets = getTvWidgets();

    for (const w of widgets) {
      const datafeed = w?._options?.datafeed || w?.options?.datafeed || w?.datafeed ||
        ((typeof w?.resolveSymbol === 'function' || typeof w?.searchSymbols === 'function') ? w : null);
      if (!datafeed) continue;

      // Try resolveSymbol
      if (typeof datafeed.resolveSymbol === 'function') {
        const queries = [];
        for (const suffix of ZERODHA_SUFFIXES.slice(0, 3)) {
          for (const ex of exOrder) {
            queries.push({ q: `${ex}:${clean}${suffix}`, ex, s: `${clean}${suffix}` });
          }
        }
        queries.push({ q: clean, ex: seg, s: clean });

        for (const item of queries) {
          try {
            const symbolInfo = await new Promise((resolve) => {
              let settled = false;
              const timer = setTimeout(() => {
                if (!settled) { settled = true; resolve(null); }
              }, 1200);
              try {
                datafeed.resolveSymbol(
                  item.q,
                  (info) => { if (!settled) { settled = true; clearTimeout(timer); resolve(info); } },
                  () => { if (!settled) { settled = true; clearTimeout(timer); resolve(null); } }
                );
              } catch (_err) {
                if (!settled) { settled = true; clearTimeout(timer); resolve(null); }
              }
            });

            const tok = symbolInfo?.ticker || symbolInfo?.instrument_token || symbolInfo?.token;
            if (tok && /^\d+$/.test(String(tok))) {
              return indexInstrument({
                instrument_token: String(tok),
                tradingsymbol: symbolInfo.name || symbolInfo.tradingsymbol || item.s,
                exchange: (symbolInfo.exchange || item.ex || 'NSE').toUpperCase(),
              }, true);
            }
          } catch (_e) {}
        }
      }

      // Try searchSymbols
      if (typeof datafeed.searchSymbols === 'function') {
        for (const ex of [...exOrder, '']) {
          try {
            const results = await new Promise((resolve) => {
              let settled = false;
              const timer = setTimeout(() => {
                if (!settled) { settled = true; resolve([]); }
              }, 1500);
              try {
                datafeed.searchSymbols(clean, ex, '', (items) => {
                  if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(Array.isArray(items) ? items : []);
                  }
                });
              } catch (_err) {
                if (!settled) { settled = true; clearTimeout(timer); resolve([]); }
              }
            });

            for (const suffix of ZERODHA_SUFFIXES) {
              const target = `${clean}${suffix}`;
              const match = results.find((r) => {
                const rs = String(r?.symbol || r?.tradingsymbol || '').toUpperCase();
                const rex = String(r?.exchange || '').toUpperCase();
                return rs === target && (!rex || rex === 'NSE' || rex === 'BSE');
              });
              const tok = match?.ticker || match?.instrument_token || match?.token;
              if (tok && /^\d+$/.test(String(tok))) {
                return indexInstrument({
                  instrument_token: String(tok),
                  tradingsymbol: match.symbol || match.tradingsymbol || target,
                  exchange: (match.exchange || ex || 'NSE').toUpperCase(),
                }, true);
              }
            }
          } catch (_e) {}
        }
      }
    }
    return null;
  }

  async function scanIndexedDBInPage(sym, seg) {
    if (!window.indexedDB || typeof window.indexedDB.databases !== 'function') return null;
    const clean = cleanSym(sym);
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
          const storeNames = Array.from(db.objectStoreNames);
          for (const storeName of storeNames) {
            try {
              const tx = db.transaction(storeName, 'readonly');
              const store = tx.objectStore(storeName);
              const allItems = await new Promise((res) => {
                const r = store.getAll();
                r.onsuccess = () => res(r.result);
                r.onerror = () => res(null);
              });
              if (Array.isArray(allItems) && allItems.length > 0) {
                collectAndIndexFromPayload(allItems, 0);
                const hit = lookupInBridgeIndex(clean, seg);
                if (hit) {
                  indexInstrument({
                    instrument_token: hit.token,
                    tradingsymbol: hit.tradingsymbol,
                    exchange: hit.exchange,
                  }, true);
                  return hit;
                }
              }
            } catch (_se) {}
          }
        } catch (_oe) {
        } finally {
          try { if (db) db.close(); } catch (_ce) {}
        }
      }
    } catch (_e) {}
    return null;
  }

  async function resolveAsyncInPage(sym, seg) {
    const clean = cleanSym(sym);
    const key = `${seg}:${clean}`;
    if (inFlightResolutions.has(key)) {
      return inFlightResolutions.get(key);
    }

    const promise = (async () => {
      // Tier 1: TradingView datafeed (if exposed on page/iframe)
      let hit = await resolveViaTvDatafeed(clean, seg);
      if (hit) return hit;

      // Tier 2: Deep scan Kite's IndexedDB (localforage / keyval / flat stores)
      hit = await scanIndexedDBInPage(clean, seg);
      if (hit) return hit;

      return null;
    })();

    inFlightResolutions.set(key, promise);
    try {
      return await promise;
    } finally {
      inFlightResolutions.delete(key);
    }
  }

  function updateBrowserUrl(seg, sym, token) {
    try {
      if (!token || !sym) return;
      const pathname = window.location.pathname || '';
      const engine = pathname.includes('/ciq/') ? 'ciq' : 'tvc';
      let newUrl = null;
      if (pathname.startsWith('/markets/ext/chart')) {
        newUrl = `/markets/ext/chart/web/${engine}/${seg}/${sym}/${token}`;
      } else if (pathname.startsWith('/chart/web/')) {
        newUrl = `/chart/web/${engine}/${seg}/${sym}/${token}`;
      } else if (pathname.startsWith('/chart/ext/')) {
        newUrl = `/chart/ext/${engine}/${seg}/${sym}/${token}`;
      }
      if (newUrl && pathname !== newUrl) {
        window.history.replaceState(null, '', newUrl);
      }
    } catch (_e) {}
  }

  function applyChartSwitch(token, sym, seg) {
    const url = window.location.href;
    const switchKey = `${seg}:${sym}:${token || 'NONE'}`;
    if (switchKey === lastAppliedSwitchKey && Date.now() - lastAppliedSwitchAt < 800) {
      return true;
    }
    lastAppliedSwitchKey = switchKey;
    lastAppliedSwitchAt = Date.now();

    console.log('[TradeClarity Bridge] Switching Kite chart:', { token, tradingsymbol: sym, segment: seg });

    if (token) {
      updateBrowserUrl(seg, sym, token);
    }

    // 1. Zerodha Native kiteAPI (requires valid numeric instrument token)
    if (token && window.kiteAPI) {
      const fn = url.includes('/ciq/') ? window.kiteAPI.changeSymbol : window.kiteAPI.onChangeSymbol;
      if (typeof fn === 'function') {
        try {
          console.log('[TradeClarity Bridge] Calling native window.kiteAPI.onChangeSymbol!');
          fn.call(window.kiteAPI, {
            token: Number(token) || token,
            tradingsymbol: sym,
            segment: seg,
          });
          return true;
        } catch (err) {
          console.warn('[TradeClarity Bridge] Error in window.kiteAPI:', err);
        }
      }
    }

    // 2. Fallback: TradingView widget activeChart()
    const globals = ['tvWidget', 'chartWidget', 'tvChart', 'TradingView', '_tvWidget', 'widget'];
    const tvSymbol = token ? String(token) : `${seg}:${sym}`;
    for (const g of globals) {
      try {
        const obj = window[g];
        if (obj && typeof obj.activeChart === 'function') {
          const chart = obj.activeChart();
          if (chart && typeof chart.setSymbol === 'function') {
            console.log(`[TradeClarity Bridge] Calling ${g}.activeChart().setSymbol with:`, tvSymbol);
            chart.setSymbol(tvSymbol);
            return true;
          }
        }
      } catch (_e) {}
    }

    // 3. Fallback: Check iframes
    try {
      const iframes = document.querySelectorAll('iframe');
      for (const iframe of iframes) {
        try {
          const win = iframe.contentWindow;
          if (!win) continue;
          for (const g of globals) {
            const obj = win[g];
            if (obj && typeof obj.activeChart === 'function') {
              obj.activeChart().setSymbol(tvSymbol);
              return true;
            }
          }
          win.postMessage({ name: 'change-symbol', data: { symbol: tvSymbol } }, '*');
        } catch (_e) {}
      }
    } catch (_e) {}

    return false;
  }

  function switchSymbol(detail) {
    if (!detail) return false;
    let token = detail.token ? (Number(detail.token) || detail.token) : null;
    const rawSym = detail.tradingsymbol || detail.symbol || '';
    const sym = cleanSym(rawSym);
    if (!sym) return false;
    const seg = (detail.segment || detail.exchange || 'NSE').toUpperCase();
    const requestedSym = cleanSym(detail.requestedSymbol || sym);

    // Deduplicate identical multi-channel dispatches (open_symbol_chart + TC_ZERODHA_SWITCH_SYMBOL + postMessage)
    if (detail.requestSeq !== undefined && detail.requestSeq !== null) {
      const reqKey = `${detail.requestSeq}:${token ? 'T' : 'N'}:${sym}`;
      if (reqKey === lastHandledRequestSeq) {
        return true;
      }
      lastHandledRequestSeq = reqKey;
    }

    // If token was explicitly provided, cache it and switch immediately
    if (token) {
      indexInstrument({ instrument_token: token, tradingsymbol: sym, exchange: seg }, false);
      latestBridgeSwitchSeq++;
      return applyChartSwitch(token, sym, seg);
    }

    // Track sequence so stale async resolutions from rapid arrow presses don't hijack newer switches
    const mySeq = ++latestBridgeSwitchSeq;

    // Try synchronous in-page lookups first (cache, Vue/Pinia store, kiteAPI)
    const syncHit = resolveSyncInPage(sym, seg);
    if (syncHit && syncHit.token) {
      document.dispatchEvent(new CustomEvent('tc_zerodha_token_resolved', {
        detail: {
          requestedSymbol: requestedSym,
          token: syncHit.token,
          tradingsymbol: syncHit.tradingsymbol,
          exchange: syncHit.exchange,
          segment: syncHit.exchange,
        },
      }));
      return applyChartSwitch(syncHit.token, syncHit.tradingsymbol, syncHit.exchange);
    }

    // Otherwise resolve asynchronously via TradingView datafeed or IndexedDB
    // IMPORTANT: Never call kiteAPI.onChangeSymbol({ token: null })!
    resolveAsyncInPage(sym, seg)
      .then((resolved) => {
        if (resolved && resolved.token) {
          document.dispatchEvent(new CustomEvent('tc_zerodha_token_resolved', {
            detail: {
              requestedSymbol: requestedSym,
              token: resolved.token,
              tradingsymbol: resolved.tradingsymbol,
              exchange: resolved.exchange,
              segment: resolved.exchange,
            },
          }));
          if (mySeq === latestBridgeSwitchSeq) {
            applyChartSwitch(resolved.token, resolved.tradingsymbol, resolved.exchange);
          }
        } else if (mySeq === latestBridgeSwitchSeq && getTvWidgets().length > 0) {
          // Last-resort TradingView symbol fallback only when a TradingView widget is directly accessible
          applyChartSwitch(null, sym, seg);
        }
      })
      .catch(() => {
        if (mySeq === latestBridgeSwitchSeq && getTvWidgets().length > 0) {
          applyChartSwitch(null, sym, seg);
        }
      });

    return true;
  }

  // Extract and dispatch live quote from Kite / TradingView
  function broadcastLiveQuote() {
    try {
      // 1. Check TradingView legend
      const legendEls = document.querySelectorAll('.valuesWrapper, .pane-legend, [data-name="legend-series-item"], [data-name="legend-source-title"]');
      for (const el of legendEls) {
        const text = el.textContent || '';
        const match = text.match(/C:?\s*([\d,]+(?:\.\d+)?)\s*([+\-−][\d,]+(?:\.\d+)?)\s*\(([+\-−][\d,]+(?:\.\d+)?)%\)/i);
        if (match) {
          const price = parseFloat(match[1].replace(/,/g, ''));
          const diff = parseFloat(match[2].replace(/−/g, '-').replace(/\+/g, '').replace(/,/g, ''));
          const pct = parseFloat(match[3].replace(/−/g, '-').replace(/\+/g, '').replace(/,/g, ''));
          if (!isNaN(price) && price > 0 && !isNaN(pct)) {
            document.dispatchEvent(new CustomEvent('tc_zerodha_quote_update', {
              detail: { price, diff, changePct: pct }
            }));
            return;
          }
        }
      }
    } catch (_e) {}
  }
  const quoteInterval = setInterval(broadcastLiveQuote, 1000);

  function handleOpenSymbolChart(e) {
    if (e.detail && e.detail.token && (e.detail.tradingsymbol || e.detail.symbol)) {
      indexInstrument({
        instrument_token: e.detail.token,
        tradingsymbol: e.detail.tradingsymbol || e.detail.symbol,
        exchange: e.detail.segment || e.detail.exchange || 'NSE',
      }, false);
    }
    switchSymbol(e.detail);
  }

  function handleCustomSwitchEvent(e) {
    switchSymbol(e.detail);
  }

  function handlePostMessage(e) {
    if (e.data && (e.data.type === 'TC_ZERODHA_SWITCH_SYMBOL' || e.data.type === 'open_symbol_chart')) {
      switchSymbol(e.data.detail || e.data);
    }
  }

  // Listen for open_symbol_chart (standard event)
  document.addEventListener('open_symbol_chart', handleOpenSymbolChart);

  // Listen for TC_ZERODHA_SWITCH_SYMBOL
  window.addEventListener('TC_ZERODHA_SWITCH_SYMBOL', handleCustomSwitchEvent);

  // Listen for window postMessage
  window.addEventListener('message', handlePostMessage);

  window.__TC_ZERODHA_BRIDGE_UNLOAD__ = function() {
    clearInterval(quoteInterval);
    document.removeEventListener('open_symbol_chart', handleOpenSymbolChart);
    window.removeEventListener('TC_ZERODHA_SWITCH_SYMBOL', handleCustomSwitchEvent);
    window.removeEventListener('message', handlePostMessage);
    delete window.__TC_ZERODHA_BRIDGE_LOADED__;
    delete window.__TC_ZERODHA_BRIDGE_UNLOAD__;
  };
})();
