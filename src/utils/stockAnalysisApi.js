class LRUFundamentalsCache {
  constructor(maxSize = 200) {
    this.maxSize = maxSize;
    this.cache = new Map();
  }

  get(key) {
    if (!this.cache.has(key)) return null;
    const item = this.cache.get(key);
    this.cache.delete(key);
    this.cache.set(key, item);
    return item;
  }

  set(key, data) {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxSize) {
      const oldestKey = this.cache.keys().next().value;
      this.cache.delete(oldestKey);
    }

    this.cache.set(key, {
      data,
      fetchedAt: Date.now()
    });

    this.saveToStorage();
  }

  isValid(key, ttlMs = 8 * 60 * 60 * 1000) {
    const item = this.get(key);
    if (!item || !item.data) return false;
    // Don't treat cached failed attempts (all N/A and no quarterly history) as valid
    if (item.data.hasRawData === false && (!item.data.fundamentals?.quarterlyHistory || item.data.fundamentals.quarterlyHistory.length === 0)) return false;
    if (item.data.fundamentals && item.data.fundamentals.marketCap === 'N/A' && item.data.fundamentals.peRatio === 'N/A' && (!item.data.fundamentals?.quarterlyHistory || item.data.fundamentals.quarterlyHistory.length === 0)) return false;
    // Invalidate old caches that do not have quarterlyHistory or lack netProfit / qoqProfitGrowth
    if (!item.data.fundamentals || !Array.isArray(item.data.fundamentals.quarterlyHistory)) return false;
    const qHist = item.data.fundamentals.quarterlyHistory;
    if (qHist.length > 0) {
      const hasQoqOrNet = qHist.some(q => q.netProfit && q.netProfit !== 'N/A');
      if (!hasQoqOrNet) return false;
    }
    return (Date.now() - item.fetchedAt) < ttlMs;
  }

  async saveToStorage() {
    try {
      const serialized = {};
      const now = Date.now();
      for (const [key, item] of this.cache.entries()) {
        if (item && item.data && item.data.hasRawData !== false && (now - item.fetchedAt < 8 * 60 * 60 * 1000)) {
          serialized[key] = item;
        }
      }
      const storageKey = 'trade_clarity_fundamentals_v5_cache';
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        await chrome.storage.local.set({ [storageKey]: serialized });
      } else if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem(storageKey, JSON.stringify(serialized));
      }
    } catch (e) {
      console.warn("Failed to persist fundamentals cache:", e);
    }
  }

  async loadFromStorage() {
    try {
      const storageKey = 'trade_clarity_fundamentals_v5_cache';
      let stored = null;
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const res = await new Promise(r => chrome.storage.local.get(storageKey, r));
        stored = res[storageKey];
      } else if (typeof window !== 'undefined' && window.localStorage) {
        stored = JSON.parse(localStorage.getItem(storageKey) || 'null');
      }

      if (stored) {
        const now = Date.now();
        Object.entries(stored).forEach(([key, item]) => {
          if (item && item.data && item.data.hasRawData !== false && (now - item.fetchedAt < 8 * 60 * 60 * 1000)) {
            const qHist = item.data.fundamentals?.quarterlyHistory;
            if (Array.isArray(qHist) && qHist.some(q => q.netProfit && q.netProfit !== 'N/A')) {
              this.cache.set(key, item);
            }
          }
        });
      }
    } catch (e) {
      console.warn("Failed to load fundamentals cache from storage:", e);
    }
  }

  async clear() {
    this.cache.clear();
    const storageKey = 'trade_clarity_fundamentals_v5_cache';
    if (typeof chrome !== 'undefined' && typeof chrome.storage?.local?.remove === 'function') {
      await chrome.storage.local.remove(storageKey);
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.removeItem(storageKey);
    }
  }
}

export const globalFundamentalsCache = new LRUFundamentalsCache(200);
globalFundamentalsCache.loadFromStorage();

// ─── NSE India Event Calendar Cache ───────────────────────────────────────────
// Caches the full NSE upcoming results calendar (all ~550 stocks) for 4h.
// Used as a free, auth-less fallback when Yahoo Finance returns no earningsDate.
let nseCalendarCache = null;     // Array of { symbol, date, purpose, bm_desc }
let nseCalendarFetchedAt = 0;
let nseCalendarFailedAt = 0;
let nseCalendarInFlight = null;
const NSE_CALENDAR_TTL = 4 * 60 * 60 * 1000; // 4 hours on success
const NSE_CALENDAR_FAIL_TTL = 30 * 60 * 1000; // 30 minutes cooldown on failure
const NSE_HEADERS = {
  'Accept': 'application/json, text/plain, */*'
};

export function resetNseCalendarCache() {
  nseCalendarCache = null;
  nseCalendarFetchedAt = 0;
  nseCalendarFailedAt = 0;
  nseCalendarInFlight = null;
}

// Global cross-component cache for stock earnings dates & daysAway
export const globalEarningsCache = new Map();

export const isExtensionContextValid = () => {
  try {
    return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
  } catch {
    return false;
  }
};

export const isContextInvalidError = (err) => {
  if (!err) return false;
  const msg = err.message || String(err);
  return (
    msg.includes('Extension context invalidated') ||
    msg.includes('context invalidated') ||
    !isExtensionContextValid()
  );
};

// Proxies third-party HTTP requests through background service worker to prevent CORS failures
async function safeFetch(url, options = {}) {
  const isTest = (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test') || (typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test');
  const isExtension = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id) && typeof chrome.runtime?.sendMessage === 'function';
  const isContentScript = !isTest && typeof window !== 'undefined' && window.location.protocol !== 'chrome-extension:';
  const isNseCrossDomain = Boolean(url && (url.includes('nseindia.com') || url.includes('nseindia.in')));

  if (!isTest && isExtension && (isContentScript || isNseCrossDomain)) {
    return new Promise((resolve, reject) => {
      if (options.signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      if (!isExtensionContextValid()) {
        return reject(new Error('Extension context invalidated'));
      }
      try {
        chrome.runtime.sendMessage(
          {
            action: 'PROXY_FETCH',
            payload: {
              url,
              method: options.method || 'GET',
              headers: options.headers || {},
            },
          },
          (res) => {
            if (chrome.runtime?.lastError) return reject(new Error(chrome.runtime.lastError.message));
            if (!res) return reject(new Error('No response from background proxy'));
            resolve({
              ok: Boolean(res.ok),
              status: res.status || (res.ok ? 200 : 500),
              statusText: res.statusText || (res.ok ? 'OK' : 'Error'),
              text: async () => res.text || '',
              json: async () => {
                try {
                  return JSON.parse(res.text || '{}');
                } catch {
                  return {};
                }
              },
            });
          }
        );
      } catch (sendErr) {
        reject(sendErr);
      }
    });
  }
  return fetch(url, options);
}

async function ensureNseCalendar() {
  const now = Date.now();
  if (nseCalendarCache && (now - nseCalendarFetchedAt < NSE_CALENDAR_TTL)) {
    return nseCalendarCache;
  }

  // If recently blocked or failed, observe cooldown to prevent network flooding and console spam
  if (nseCalendarFailedAt && (now - nseCalendarFailedAt < NSE_CALENDAR_FAIL_TTL)) {
    return null;
  }

  // Deduplicate concurrent in-flight requests across multiple stocks
  if (nseCalendarInFlight) {
    return nseCalendarInFlight;
  }

  nseCalendarInFlight = (async () => {
    const isLocalhost = typeof window !== 'undefined' && window.location.hostname === 'localhost';
    const baseUrl = isLocalhost ? '/nse-api' : 'https://www.nseindia.com';
    const primaryUrl = `${baseUrl}/api/event-calendar`;
    const fallbackUrl = `${baseUrl}/api/corporate-board-meetings?index=equities`;

    let calendarEntries = [];

    const fetchWithTimeout = async (url, options = {}, timeoutMs = 2500) => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const id = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const res = await safeFetch(url, { ...options, signal: controller?.signal });
        if (id) clearTimeout(id);
        return res;
      } catch (_err) {
        if (id) clearTimeout(id);
        return null;
      }
    };

    try {
      const res = await fetchWithTimeout(primaryUrl, {
        headers: NSE_HEADERS,
        credentials: 'include',
        cache: 'no-cache'
      }, 2500);
      if (res && res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          calendarEntries = data;
        }
      }
    } catch (_e) {
      // Primary event calendar fetch failed silently
    }

    // Fallback to board-meetings endpoint if primary calendar is empty or failed
    if (calendarEntries.length === 0) {
      try {
        const res = await fetchWithTimeout(fallbackUrl, {
          headers: NSE_HEADERS,
          credentials: 'include',
          cache: 'no-cache'
        }, 2500);
        if (res && res.ok) {
          const data = await res.json();
          const rows = Array.isArray(data) ? data : (data.data || data.rows || []);
          if (Array.isArray(rows) && rows.length > 0) {
            calendarEntries = rows;
          }
        }
      } catch (_e) {
        // Fallback fetch failed silently
      }
    }

    if (calendarEntries.length > 0) {
      // Normalize entries into standard { symbol, date, purpose } objects
      nseCalendarCache = calendarEntries.map(e => {
        const rawSymbol = (e.symbol || e.bm_symbol || e.sm_symbol || '').replace(/-EQ$/i, '').toUpperCase();
        const rawDate = e.date || e.bm_date || e.boardMeetingDate || e.bm_dt;
        const rawPurpose = e.purpose || e.bm_desc || e.desc || e.purpose_desc || '';
        return {
          symbol: rawSymbol,
          date: rawDate,
          purpose: rawPurpose
        };
      }).filter(e => Boolean(e.symbol && e.date));

      nseCalendarFetchedAt = Date.now();
      nseCalendarFailedAt = 0;
    } else {
      // Both endpoints failed or were blocked (e.g. 403 Forbidden by NSE WAF)
      // Set cooldown to prevent subsequent calls from spamming the network and console
      nseCalendarFailedAt = Date.now();
    }

    return nseCalendarCache;
  })().finally(() => {
    nseCalendarInFlight = null;
  });

  return nseCalendarInFlight;
}

export function calculateDaysAway(dateVal) {
  if (!dateVal) return null;
  try {
    const d = typeof dateVal === 'number' ? new Date(dateVal) : new Date(dateVal);
    if (isNaN(d.getTime())) return null;

    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

    return Math.round((targetStart - todayStart) / (1000 * 60 * 60 * 24));
  } catch (_e) {
    return null;
  }
}

export async function fetchNseEarningsDate(nseSymbol) {
  if (!nseSymbol) return null;
  const symbol = nseSymbol.replace(/\.(NS|BO)$/i, '').replace(/-EQ$/i, '').toUpperCase();
  if (globalEarningsCache.has(symbol)) {
    return globalEarningsCache.get(symbol);
  }

  try {
    const calendar = await ensureNseCalendar();
    if (!calendar || calendar.length === 0) return null;

    const now = Date.now();
    const pastWindowMs = 7 * 24 * 60 * 60 * 1000; // 7-day past buffer for recently announced earnings

    const isFinancialPurpose = (purposeStr) => {
      if (!purposeStr) return false;
      const p = String(purposeStr).toLowerCase();
      return p.includes('result') || p.includes('financial') || p.includes('quarter') || p.includes('account');
    };

    // Filter entries for this symbol matching financial results board meetings
    const results = calendar
      .filter(e => e.symbol === symbol && isFinancialPurpose(e.purpose))
      .map(e => {
        const d = new Date(e.date);
        return { ...e, parsed: d };
      })
      .filter(e => !isNaN(e.parsed.getTime()))
      .sort((a, b) => a.parsed - b.parsed);

    if (results.length === 0) return null;

    // Find the nearest date within past 7 days to future dates
    const upcomingOrRecent = results.find(e => e.parsed.getTime() >= now - pastWindowMs);
    const entry = upcomingOrRecent || results[results.length - 1];

    const d = entry.parsed;
    const dateStr = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    const daysAway = calculateDaysAway(d);
    const res = { dateStr, daysAway };
    globalEarningsCache.set(symbol, res);
    return res;
  } catch (e) {
    if (!isContextInvalidError(e)) {
      console.warn('[NSE Calendar] fetchNseEarningsDate error:', e.message);
    }
    return null;
  }
}

/**
 * Fetches historical quarterly financial results for an Indian stock directly from NSE India API.
 * Used as a fallback when Yahoo Finance does not supply quarterlyHistory.
 * @param {string} nseSymbol - Plain NSE symbol e.g. "KALYANKJIL" (without .NS)
 * @param {string} country - Country code ("IN")
 * @returns {Promise<Array<Object>>} Array of quarterly result objects
 */
export async function fetchNseQuarterlyResults(nseSymbol, country = 'IN') {
  if (!nseSymbol) return [];
  // If NSE endpoints are currently blocked or failed, do not attempt to prevent 403 spam
  if (nseCalendarFailedAt && (Date.now() - nseCalendarFailedAt < NSE_CALENDAR_FAIL_TTL)) {
    return [];
  }

  const symbol = nseSymbol.replace(/\.(NS|BO)$/i, '').toUpperCase();

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 2500) : null;

  try {
    const url = `https://www.nseindia.com/api/results-comparision?symbol=${encodeURIComponent(symbol)}`;
    const res = await safeFetch(url, {
      headers: NSE_HEADERS,
      credentials: 'include',
      cache: 'no-cache',
      signal: controller?.signal
    });
    if (timeoutId) clearTimeout(timeoutId);

    if (!res.ok) {
      if (res.status === 403) {
        nseCalendarFailedAt = Date.now();
      }
      return [];
    }

    const json = await res.json();
    const data = json.resCmpData || [];
    if (!Array.isArray(data) || data.length === 0) return [];

    // Chronological order (oldest to newest)
    const items = [...data].reverse();

    const quarterlyHistory = items.map(q => {
      const endDate = q.re_to_dt || q.re_create_dt || '';
      let quarterFmt = endDate;
      if (endDate) {
        const d = new Date(endDate);
        if (!isNaN(d.getTime())) {
          quarterFmt = d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
        }
      }

      // Amounts from NSE are in Lakhs (1 Lakh = 100,000 INR)
      const rawRevLakhs = parseFloat(q.re_total_inc || q.re_net_sale || 0);
      const rawNetLakhs = parseFloat(q.re_net_profit || q.re_con_pro_loss || q.re_proloss_ord_act || 0);
      const eps = parseFloat(q.re_basic_eps_for_cont_dic_opr || q.re_basic_eps || 0);

      const rawRev = rawRevLakhs > 0 ? rawRevLakhs * 100000 : null;
      const rawNet = !isNaN(rawNetLakhs) ? rawNetLakhs * 100000 : null;

      let opm = 'N/A';
      if (rawRev && typeof rawNet === 'number') {
        opm = `${((rawNet / rawRev) * 100).toFixed(1)}%`;
      }

      return {
        quarter: quarterFmt,
        epsActual: !isNaN(eps) && eps !== 0 ? eps.toFixed(2) : 'N/A',
        epsEstimate: 'N/A',
        surprisePercent: null,
        revenue: rawRev !== null ? formatLargeNumber(rawRev, country) : 'N/A',
        netProfit: rawNet !== null ? formatLargeNumber(rawNet, country) : 'N/A',
        opm,
        ebitda: 'N/A',
        rawRev,
        rawNet
      };
    });

    // Calculate QoQ Growth (%) for Revenue and Net Profit across quarters
    for (let i = 0; i < quarterlyHistory.length; i++) {
      const curr = quarterlyHistory[i];
      const prev = quarterlyHistory[i - 1];

      if (prev && typeof curr.rawRev === 'number' && typeof prev.rawRev === 'number' && prev.rawRev > 0) {
        const growth = ((curr.rawRev - prev.rawRev) / Math.abs(prev.rawRev)) * 100;
        curr.qoqRevenueGrowth = `${growth >= 0 ? '+' : ''}${growth.toFixed(1)}%`;
      } else {
        curr.qoqRevenueGrowth = 'N/A';
      }

      if (prev && typeof curr.rawNet === 'number' && typeof prev.rawNet === 'number' && Math.abs(prev.rawNet) > 0) {
        const growth = ((curr.rawNet - prev.rawNet) / Math.abs(prev.rawNet)) * 100;
        curr.qoqProfitGrowth = `${growth >= 0 ? '+' : ''}${growth.toFixed(1)}%`;
      } else {
        curr.qoqProfitGrowth = 'N/A';
      }
    }

    return quarterlyHistory;
  } catch (e) {
    if (!isContextInvalidError(e)) {
      console.warn('[NSE Results Fallback] Error fetching quarterly results for', symbol, ':', e.message);
    }
    return [];
  }
}


let sessionCrumb = null;
let sessionCookie = null;
let crumbFetchedAt = 0;

async function getYahooCrumbAndCookie() {
  const isTest = (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test') || (typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test');
  const isContentScript = !isTest && typeof window !== 'undefined' && window.location.protocol !== 'chrome-extension:';
  if (isContentScript) {
    return { crumb: null, cookie: null };
  }

  const now = Date.now();
  if (sessionCrumb && (now - crumbFetchedAt < 12 * 60 * 60 * 1000)) {
    return { crumb: sessionCrumb, cookie: sessionCookie };
  }

  try {
    const isLocalhost = typeof window !== 'undefined' && window.location.hostname === 'localhost';
    if (isLocalhost) {
      return { crumb: null, cookie: null };
    }

    let cookieVal = sessionCookie || '';

    // Step 1: Initialize Yahoo session cookie quietly without triggering CORS errors
    try {
      const fcRes = await fetch('https://fc.yahoo.com', { mode: 'no-cors', credentials: 'include' });
      const setCookie = fcRes.headers ? fcRes.headers.get('set-cookie') : null;
      if (setCookie) {
        const a3Match = setCookie.match(/A3=[^;]+/);
        if (a3Match) cookieVal = a3Match[0];
      }
    } catch {
      // Ignore no-cors cookie preflight failure
    }

    const crumbHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'
    };
    if (cookieVal) {
      crumbHeaders['Cookie'] = cookieVal;
    }

    const crumbRes = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
      credentials: 'include',
      headers: crumbHeaders
    });

    if (crumbRes.ok) {
      const text = await crumbRes.text();
      if (text && !text.includes('<html')) {
        sessionCrumb = text.trim();
        sessionCookie = cookieVal;
        crumbFetchedAt = now;
        return { crumb: sessionCrumb, cookie: sessionCookie };
      }
    }
  } catch (e) {
    console.warn("Yahoo Session Crumb fetch failed:", e.message);
  }

  return { crumb: null, cookie: null };
}

export function evaluateFundamentalHealth(fundamentals = {}, catalysts = {}) {
  const pros = [];
  const cons = [];

  // 1. Earnings Growth Check
  const eg = fundamentals.rawEarningsGrowth;
  if (typeof eg === 'number') {
    if (eg >= 0.20) {
      pros.push(`Strong Profit Surge: Earnings up ${(eg * 100).toFixed(1)}% YoY (exceeds 20% growth benchmark)`);
    } else if (eg > 0) {
      pros.push(`Positive Earnings Growth: Earnings up ${(eg * 100).toFixed(1)}% YoY`);
    } else {
      cons.push(`Profit Contraction: Earnings declined ${(Math.abs(eg) * 100).toFixed(1)}% YoY`);
    }
  }

  // 2. Revenue Growth Check
  const rg = fundamentals.rawRevenueGrowth;
  if (typeof rg === 'number') {
    if (rg >= 0.15) {
      pros.push(`Top-Line Expansion: Revenue growing ${(rg * 100).toFixed(1)}% YoY`);
    } else if (rg < 0) {
      cons.push(`Revenue Shrinkage: Sales dropped ${(Math.abs(rg) * 100).toFixed(1)}% YoY`);
    }
  }

  // 3. Forward P/E Expansion Check
  const tPE = fundamentals.rawTrailingPE;
  const fPE = fundamentals.rawForwardPE;
  if (typeof tPE === 'number' && typeof fPE === 'number' && tPE > 0 && fPE > 0) {
    if (fPE < tPE * 0.85) {
      pros.push(`Expected Earnings Expansion: Forward P/E (${fPE.toFixed(1)}) is significantly lower than current P/E (${tPE.toFixed(1)})`);
    }
  }

  // 4. Return on Equity (ROE) Check
  const roe = fundamentals.rawROE;
  if (typeof roe === 'number') {
    if (roe >= 0.15) {
      pros.push(`High Capital Efficiency: ROE of ${(roe * 100).toFixed(1)}% exceeds 15% benchmark`);
    } else if (roe < 0.05 && roe > 0) {
      cons.push(`Sub-par Capital Efficiency: Low ROE of ${(roe * 100).toFixed(1)}%`);
    }
  }

  // 5. Debt Risk Check
  const de = fundamentals.rawDebtToEquity;
  if (typeof de === 'number') {
    if (de > 2.5) {
      cons.push(`Heavy Debt Load: Debt-to-Equity is high at ${de.toFixed(2)}x`);
    } else if (de < 0.5 && de > 0) {
      pros.push(`Low Debt Risk: Conservative Debt-to-Equity ratio of ${de.toFixed(2)}x`);
    }
  }

  // 6. Upcoming Earnings Notice & Gap Risk
  if (catalysts.earningsDaysAway !== null && catalysts.earningsDaysAway !== undefined) {
    const days = catalysts.earningsDaysAway;
    if (days >= 0 && days <= 7) {
      cons.push(`⚠️ Imminent Earnings Notice: Company reports earnings in ${days === 0 ? 'today' : `${days} day${days > 1 ? 's' : ''}`} (${catalysts.earningsDate})`);
    } else if (days > 7 && days <= 30) {
      pros.push(`Upcoming Earnings Release scheduled for ${catalysts.earningsDate} (in ${days} days)`);
    }
  }

  let baseScore = 5;
  baseScore += pros.length * 1.5;
  baseScore -= cons.length * 1.0;
  const score = Math.max(1, Math.min(10, Math.round(baseScore * 10) / 10));

  let verdict = "NEUTRAL SETUP";
  if (score >= 8.0) verdict = "STRONG GROWTH SETUP";
  else if (score >= 6.5) verdict = "MODERATE GROWTH SETUP";
  else if (score <= 4.0) verdict = "WEAK FUNDAMENTAL PROFILE";

  return { pros, cons, score, verdict };
}

export function formatLargeNumber(val, country = 'US') {
  if (val === undefined || val === null || isNaN(val)) return 'N/A';
  const num = Number(val);

  if (country === 'IN') {
    const symbolStr = '₹';
    if (Math.abs(num) >= 1e12) {
      return `${symbolStr}${(num / 1e12).toFixed(2)} Lakh Cr`;
    }
    if (Math.abs(num) >= 1e7) {
      return `${symbolStr}${(num / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;
    }
    if (Math.abs(num) >= 1e5) {
      return `${symbolStr}${(num / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Lakh`;
    }
    return `${symbolStr}${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  } else {
    const symbolStr = '$';
    if (Math.abs(num) >= 1e12) return `${symbolStr}${(num / 1e12).toFixed(2)}T`;
    if (Math.abs(num) >= 1e9) return `${symbolStr}${(num / 1e9).toFixed(2)}B`;
    if (Math.abs(num) >= 1e6) return `${symbolStr}${(num / 1e6).toFixed(2)}M`;
    if (Math.abs(num) >= 1e3) return `${symbolStr}${(num / 1e3).toFixed(2)}K`;
    return `${symbolStr}${num.toFixed(2)}`;
  }
}

export function formatRelativeTime(timestamp) {
  if (!timestamp) return 'Recent';
  const diffMs = Date.now() - timestamp;
  if (diffMs < 0) return 'Just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export async function fetchStockNews(symbol, country = 'US') {
  if (!symbol) return [];

  const isLocalhost = typeof window !== 'undefined' && window.location.hostname === 'localhost';
  const cleanSymbol = symbol.replace(/\.(NS|BO)$/i, '').trim().toUpperCase();
  const effectiveCountry = (country === 'IN' || symbol.endsWith('.NS') || symbol.endsWith('.BO')) ? 'IN' : 'US';
  const yahooBaseUrl = isLocalhost ? '/yahoo-api' : 'https://query2.finance.yahoo.com';
  const googleBaseUrl = isLocalhost ? '/google-news' : 'https://news.google.com';

  const isTest = typeof process !== 'undefined' && process.env && (process.env.NODE_ENV === 'test' || process.env.VITEST);
  const timeoutMs = isTest ? 2000 : 7000;

  const allItems = [];
  const symbolWordRegex = new RegExp(`\\b${cleanSymbol}\\b`, 'i');

  // 1. Google News RSS with cascading time filter (when:14d -> when:30d -> all)
  const gController = new AbortController();
  const gTimerId = setTimeout(() => gController.abort(), timeoutMs);
  try {
    const hl = effectiveCountry === 'IN' ? 'en-IN' : 'en-US';
    const gl = effectiveCountry === 'IN' ? 'IN' : 'US';
    const ceid = effectiveCountry === 'IN' ? 'IN:en' : 'US:en';
    const baseQuery = effectiveCountry === 'IN' ? `${cleanSymbol} India stock` : `${cleanSymbol} stock`;

    for (const timeFilter of ['when:14d', 'when:30d', '']) {
      if (gController.signal.aborted) break;
      const queryStr = timeFilter ? `${baseQuery} ${timeFilter}` : baseQuery;
      const rssUrl = `${googleBaseUrl}/rss/search?q=${encodeURIComponent(queryStr)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;

      try {
        const res = await safeFetch(rssUrl, { signal: gController.signal });
        if (!res.ok) continue;
        const xmlText = await res.text();
        const itemsXml = xmlText.split('<item>').slice(1);
        const googleBatch = [];

        for (const itemXml of itemsXml) {
          const titleMatch = itemXml.match(/<title>(.*?)<\/title>/);
          const linkMatch = itemXml.match(/<link>(.*?)<\/link>/);
          const pubDateMatch = itemXml.match(/<pubDate>(.*?)<\/pubDate>/);
          const sourceMatch = itemXml.match(/<source[^>]*>(.*?)<\/source>/);
          if (!titleMatch) continue;

          const source = (sourceMatch?.[1] || 'News').replace(/&amp;/g, '&').trim();
          let rawTitle = (titleMatch[1] || '')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .trim();

          if (source && source !== 'News') {
            const escapedSource = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            rawTitle = rawTitle.replace(new RegExp(`\\s*-\\s*${escapedSource}$`, 'i'), '').trim();
          }

          const link = linkMatch?.[1] || '';
          const pubDateStr = pubDateMatch?.[1] || '';
          const pubTimestamp = pubDateStr ? new Date(pubDateStr).getTime() : null;

          googleBatch.push({
            id: link || rawTitle,
            title: rawTitle,
            publisher: source,
            timestamp: pubTimestamp,
            link,
            relatedTickers: [cleanSymbol]
          });
        }

        if (googleBatch.length >= 2) {
          allItems.push(...googleBatch);
          break;
        }
      } catch (_batchErr) {
        // proceed to next time filter
      }
    }
  } catch (gErr) {
    if (!isContextInvalidError(gErr)) {
      console.warn(`[stockAnalysisApi] Google RSS news fetch failed for ${symbol}:`, gErr.message);
    }
  } finally {
    clearTimeout(gTimerId);
  }

  // 2. Yahoo Finance Search (for US stocks or additional corporate announcements)
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const searchTicker = effectiveCountry === 'IN' ? cleanSymbol : symbol;
    const newsUrl = `${yahooBaseUrl}/v1/finance/search?q=${encodeURIComponent(searchTicker)}&newsCount=15`;
    const res = await safeFetch(newsUrl, { credentials: 'include', signal: controller.signal });
    if (res.ok) {
      const json = await res.json();
      const rawNews = json.news || [];
      const filtered = rawNews.filter(n => {
        const tickers = (n.relatedTickers || []).map(t => t.toUpperCase());
        const title = (n.title || '');
        if (tickers.includes(cleanSymbol) || tickers.includes(`${cleanSymbol}.NS`) || tickers.includes(`${cleanSymbol}.BO`)) return true;
        if (symbolWordRegex.test(title)) return true;
        return false;
      });

      filtered.forEach(n => {
        const pubMs = n.providerPublishTime ? n.providerPublishTime * 1000 : null;
        allItems.push({
          id: n.uuid || n.link,
          title: n.title,
          publisher: n.publisher || 'Yahoo Finance',
          timestamp: pubMs,
          link: n.link,
          relatedTickers: n.relatedTickers || [cleanSymbol]
        });
      });
    }
  } catch (e) {
    if (!isContextInvalidError(e)) {
      console.warn(`[stockAnalysisApi] Yahoo news fetch failed for ${symbol}:`, e.message);
    }
  } finally {
    clearTimeout(timerId);
  }

  // 3. Deduplicate by normalized title
  const seen = new Set();
  const deduped = [];
  for (const item of allItems) {
    const key = (item.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  // 4. Strict Chronological Sort: newest news ALWAYS first
  deduped.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  // 5. Purge stale news from months ago if recent news exists
  const now = Date.now();
  const hasRecentArticles = deduped.some(item => item.timestamp && (now - item.timestamp < 30 * 24 * 60 * 60 * 1000));
  const finalFiltered = hasRecentArticles
    ? deduped.filter(item => !item.timestamp || (now - item.timestamp <= 45 * 24 * 60 * 60 * 1000))
    : deduped;

  // 6. Format timestamps and return top 10 freshest articles
  return finalFiltered.slice(0, 10).map(item => ({
    id: item.id,
    title: item.title,
    publisher: item.publisher,
    timestamp: item.timestamp,
    date: item.timestamp ? new Date(item.timestamp).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'N/A',
    timeAgo: item.timestamp ? formatRelativeTime(item.timestamp) : 'Recent',
    link: item.link,
    relatedTickers: item.relatedTickers
  }));
}

export async function fetchStockSummary(symbol, country = 'US', forceRefresh = false) {
  if (!symbol) return null;

  let ticker = symbol;
  if (country === 'IN' && !symbol.endsWith('.NS') && !symbol.endsWith('.BO') && !symbol.startsWith('^')) {
    ticker = `${symbol}.NS`;
  }

  const cacheKey = `${ticker}_${country}`;
  if (!forceRefresh && globalFundamentalsCache.isValid(cacheKey)) {
    return globalFundamentalsCache.get(cacheKey).data;
  }

  const isLocalhost = typeof window !== 'undefined' && window.location.hostname === 'localhost';
  const baseUrl = isLocalhost ? '/yahoo-api' : 'https://query2.finance.yahoo.com';

  let rawSummary = null;
  let rawEvents = {};

  try {
    const { crumb, cookie } = await getYahooCrumbAndCookie();
    const modules = 'summaryDetail,financialData,defaultKeyStatistics,assetProfile,calendarEvents,incomeStatementHistoryQuarterly,earnings,earningsHistory';
    let summaryUrl = `${baseUrl}/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=${modules}`;
    if (crumb) {
      summaryUrl += `&crumb=${encodeURIComponent(crumb)}`;
    }

    const headers = {};
    if (cookie) {
      headers['Cookie'] = cookie;
    }

    const summaryRes = await safeFetch(summaryUrl, { headers, credentials: 'include' });
    if (summaryRes.ok) {
      const summaryJson = await summaryRes.json();
      rawSummary = summaryJson.quoteSummary?.result?.[0] || null;
    }

    // Automatic fallback: If rawSummary is null/empty and symbol doesn't end with .NS/.BO, retry with .NS (Indian stock)
    if (!rawSummary && !ticker.endsWith('.NS') && !ticker.endsWith('.BO') && !ticker.startsWith('^')) {
      const nsTicker = `${ticker}.NS`;
      let nsSummaryUrl = `${baseUrl}/v10/finance/quoteSummary/${encodeURIComponent(nsTicker)}?modules=${modules}`;
      if (crumb) {
        nsSummaryUrl += `&crumb=${encodeURIComponent(crumb)}`;
      }
      try {
        const nsRes = await safeFetch(nsSummaryUrl, { headers, credentials: 'include' });
        if (nsRes.ok) {
          const nsJson = await nsRes.json();
          const nsSummary = nsJson.quoteSummary?.result?.[0] || null;
          if (nsSummary) {
            rawSummary = nsSummary;
            ticker = nsTicker; // Successfully resolved as Indian stock!
          }
        }
      } catch (nsErr) {
        if (!isContextInvalidError(nsErr)) {
          console.warn(`[stockAnalysisApi] Failed .NS fallback fetch for ${nsTicker}:`, nsErr.message);
        }
      }
    }
  } catch (e) {
    if (!isContextInvalidError(e)) {
      console.warn(`[stockAnalysisApi] Failed quoteSummary fetch for ${ticker}:`, e.message);
    }
  }

  const cleanSymbol = ticker.replace(/\.(NS|BO)$/, '').toUpperCase();
  const effectiveCountry = (country === 'IN' || ticker?.endsWith('.NS') || ticker?.endsWith('.BO') || symbol?.endsWith('.NS') || symbol?.endsWith('.BO')) ? 'IN' : 'US';

  // 2. Fetch News Catalysts
  let finalNews = [];
  try {
    finalNews = await fetchStockNews(cleanSymbol, effectiveCountry);
  } catch (e) {
    if (!isContextInvalidError(e)) {
      console.warn(`[stockAnalysisApi] Failed news fetch for ${cleanSymbol}:`, e.message);
    }
  }

  // 3. Fetch Chart Events (Dividends & Splits)
  try {
    const chartUrl = `${baseUrl}/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d&events=div%7Csplit`;
    const chartRes = await safeFetch(chartUrl, { credentials: 'include' });
    if (chartRes.ok) {
      const chartJson = await chartRes.json();
      rawEvents = chartJson.chart?.result?.[0]?.events || {};
    }
  } catch (e) {
    if (!isContextInvalidError(e)) {
      console.warn(`[stockAnalysisApi] Failed chart events fetch for ${ticker}:`, e.message);
    }
  }

  // Map Summary Data
  const summaryDetail = rawSummary?.summaryDetail || {};
  const financialData = rawSummary?.financialData || {};
  const keyStats = rawSummary?.defaultKeyStatistics || {};
  const assetProfile = rawSummary?.assetProfile || {};
  const calendarEvents = rawSummary?.calendarEvents || {};

  // Accurate Earnings date parsing
  let earningsDateStr = null;
  let earningsDaysAway = null;
  let isEarningsEstimate = false;
  if (calendarEvents.earnings?.earningsDate?.[0]?.raw || calendarEvents.earnings?.earningsDate?.[0]?.fmt) {
    const rawSec = calendarEvents.earnings.earningsDate[0].raw;
    const fmtStr = calendarEvents.earnings.earningsDate[0].fmt;
    const d = rawSec ? new Date(rawSec * 1000) : new Date(fmtStr);
    if (!isNaN(d.getTime())) {
      earningsDateStr = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      earningsDaysAway = calculateDaysAway(d);
    }
    isEarningsEstimate = !!calendarEvents.earnings?.isEarningsDateEstimate;
  }

  // NSE India fallback: if Yahoo gave us no earningsDate and this is an Indian stock,
  // look it up in the NSE event calendar (fetched once and cached for 4 hours).
  if (!earningsDateStr && effectiveCountry === 'IN') {
    try {
      const nseResult = await fetchNseEarningsDate(symbol);
      if (nseResult) {
        earningsDateStr = nseResult.dateStr;
        earningsDaysAway = nseResult.daysAway;
        isEarningsEstimate = true; // NSE dates are official board meeting dates, not "estimates" per se, but mark for transparency
      }
    } catch (nseErr) {
      if (!isContextInvalidError(nseErr)) {
        console.warn('[NSE Fallback] Error fetching NSE earnings date for', symbol, ':', nseErr.message);
      }
    }
  }


  // 3-tier Fallback Parser for Quarterly Financial Performance (with Profit, OPM, EBITDA & Revenue)
  let quarterlyHistory = [];
  const rawHistory = rawSummary?.earningsHistory?.history || [];
  const rawFinChart = rawSummary?.earnings?.financialsChart?.quarterly || [];
  const rawIncomeStmt = rawSummary?.incomeStatementHistoryQuarterly?.incomeStatementHistory || [];

  const incomeMap = {};
  if (Array.isArray(rawIncomeStmt)) {
    rawIncomeStmt.forEach(s => {
      const qDate = s.endDate?.fmt || '';
      const rev = s.totalRevenue?.raw;
      const opInc = s.operatingIncome?.raw;
      const netInc = s.netIncome?.raw;
      const ebitdaVal = s.ebitda?.raw || opInc;
      const opMargin = (rev && opInc) ? `${((opInc / rev) * 100).toFixed(1)}%` : ((rev && netInc) ? `${((netInc / rev) * 100).toFixed(1)}%` : null);
      if (qDate) {
        incomeMap[qDate] = {
          rawRev: rev,
          rawNet: netInc,
          rawOpInc: opInc,
          rawEbitda: ebitdaVal,
          netProfit: netInc !== undefined ? formatLargeNumber(netInc, effectiveCountry) : null,
          opm: opMargin,
          ebitda: ebitdaVal !== undefined ? formatLargeNumber(ebitdaVal, effectiveCountry) : null,
          revenue: rev !== undefined ? formatLargeNumber(rev, effectiveCountry) : null
        };
      }
    });
  }

  if (Array.isArray(rawFinChart)) {
    rawFinChart.forEach((fc, idx) => {
      const rev = fc.revenue?.raw;
      const netInc = fc.earnings?.raw;
      const key = fc.date || `idx_${idx}`;
      if (!incomeMap[key]) {
        incomeMap[key] = {
          rawRev: rev,
          rawNet: netInc,
          netProfit: netInc !== undefined ? formatLargeNumber(netInc, effectiveCountry) : null,
          opm: (rev && netInc) ? `${((netInc / rev) * 100).toFixed(1)}%` : null,
          ebitda: null,
          revenue: rev !== undefined ? formatLargeNumber(rev, effectiveCountry) : null
        };
      }
    });
  }

  if (rawHistory.length > 0) {
    quarterlyHistory = rawHistory.map((h, idx) => {
      const qDate = h.quarter?.fmt || 'N/A';
      const incData = incomeMap[qDate] || (rawIncomeStmt[idx] ? {
        rawRev: rawIncomeStmt[idx].totalRevenue?.raw,
        rawNet: rawIncomeStmt[idx].netIncome?.raw,
        netProfit: rawIncomeStmt[idx].netIncome?.raw !== undefined ? formatLargeNumber(rawIncomeStmt[idx].netIncome.raw, effectiveCountry) : null,
        opm: (rawIncomeStmt[idx].totalRevenue?.raw && rawIncomeStmt[idx].operatingIncome?.raw) ? `${((rawIncomeStmt[idx].operatingIncome.raw / rawIncomeStmt[idx].totalRevenue.raw) * 100).toFixed(1)}%` : null,
        ebitda: (rawIncomeStmt[idx].ebitda?.raw || rawIncomeStmt[idx].operatingIncome?.raw) !== undefined ? formatLargeNumber(rawIncomeStmt[idx].ebitda?.raw || rawIncomeStmt[idx].operatingIncome?.raw, effectiveCountry) : null,
        revenue: rawIncomeStmt[idx].totalRevenue?.raw !== undefined ? formatLargeNumber(rawIncomeStmt[idx].totalRevenue.raw, effectiveCountry) : null
      } : (rawFinChart[idx] ? {
        rawRev: rawFinChart[idx].revenue?.raw,
        rawNet: rawFinChart[idx].earnings?.raw,
        netProfit: rawFinChart[idx].earnings?.raw !== undefined ? formatLargeNumber(rawFinChart[idx].earnings.raw, effectiveCountry) : null,
        opm: (rawFinChart[idx].revenue?.raw && rawFinChart[idx].earnings?.raw) ? `${((rawFinChart[idx].earnings.raw / rawFinChart[idx].revenue.raw) * 100).toFixed(1)}%` : null,
        revenue: rawFinChart[idx].revenue?.raw !== undefined ? formatLargeNumber(rawFinChart[idx].revenue.raw, effectiveCountry) : null
      } : {}));

      return {
        quarter: qDate,
        epsActual: h.epsActual?.fmt ?? (h.epsActual?.raw !== undefined ? h.epsActual.raw.toFixed(2) : 'N/A'),
        epsEstimate: h.epsEstimate?.fmt ?? (h.epsEstimate?.raw !== undefined ? h.epsEstimate.raw.toFixed(2) : 'N/A'),
        surprisePercent: h.surprisePercent?.fmt ?? (h.surprisePercent?.raw !== undefined ? `${(h.surprisePercent.raw * 100).toFixed(1)}%` : null),
        netProfit: incData.netProfit || 'N/A',
        opm: incData.opm || 'N/A',
        ebitda: incData.ebitda || 'N/A',
        revenue: incData.revenue || 'N/A',
        rawRev: incData.rawRev,
        rawNet: incData.rawNet
      };
    });
  } else if (rawFinChart.length > 0) {
    quarterlyHistory = rawFinChart.map(q => ({
      quarter: q.date || 'N/A',
      epsActual: 'N/A',
      epsEstimate: 'N/A',
      surprisePercent: null,
      revenue: formatLargeNumber(q.revenue?.raw, effectiveCountry),
      netProfit: formatLargeNumber(q.earnings?.raw, effectiveCountry),
      opm: (q.revenue?.raw && q.earnings?.raw) ? `${((q.earnings.raw / q.revenue.raw) * 100).toFixed(1)}%` : 'N/A',
      ebitda: 'N/A',
      rawRev: q.revenue?.raw,
      rawNet: q.earnings?.raw
    }));
  } else if (rawIncomeStmt.length > 0) {
    quarterlyHistory = rawIncomeStmt.map(s => {
      const rev = s.totalRevenue?.raw;
      const opInc = s.operatingIncome?.raw;
      const netInc = s.netIncome?.raw;
      const opMargin = (rev && opInc) ? `${((opInc / rev) * 100).toFixed(1)}%` : ((rev && netInc) ? `${((netInc / rev) * 100).toFixed(1)}%` : 'N/A');
      return {
        quarter: s.endDate?.fmt || 'N/A',
        epsActual: 'N/A',
        epsEstimate: 'N/A',
        surprisePercent: null,
        revenue: s.totalRevenue?.fmt || formatLargeNumber(rev, effectiveCountry),
        netProfit: s.netIncome?.fmt || formatLargeNumber(netInc, effectiveCountry),
        opm: opMargin,
        ebitda: formatLargeNumber(s.ebitda?.raw || opInc, effectiveCountry),
        rawRev: rev,
        rawNet: netInc
      };
    });
  }

  // NSE India Fallback for Quarterly Financial Performance (if Yahoo yielded no quarterlyHistory)
  if (quarterlyHistory.length === 0 && effectiveCountry === 'IN') {
    try {
      const nseQuarters = await fetchNseQuarterlyResults(symbol, effectiveCountry);
      if (nseQuarters && nseQuarters.length > 0) {
        quarterlyHistory = nseQuarters;
      }
    } catch (nseQErr) {
      console.warn('[NSE Quarterly Fallback] Error fetching results for', symbol, ':', nseQErr.message);
    }
  }

  // Calculate QoQ Growth (%) for Revenue and Net Profit across quarters
  for (let i = 0; i < quarterlyHistory.length; i++) {
    const curr = quarterlyHistory[i];
    const prev = quarterlyHistory[i - 1]; // Previous quarter in sequence

    if (prev && typeof curr.rawRev === 'number' && typeof prev.rawRev === 'number' && prev.rawRev > 0) {
      const growth = ((curr.rawRev - prev.rawRev) / Math.abs(prev.rawRev)) * 100;
      curr.qoqRevenueGrowth = `${growth >= 0 ? '+' : ''}${growth.toFixed(1)}%`;
    } else {
      curr.qoqRevenueGrowth = 'N/A';
    }

    if (prev && typeof curr.rawNet === 'number' && typeof prev.rawNet === 'number' && Math.abs(prev.rawNet) > 0) {
      const growth = ((curr.rawNet - prev.rawNet) / Math.abs(prev.rawNet)) * 100;
      curr.qoqProfitGrowth = `${growth >= 0 ? '+' : ''}${growth.toFixed(1)}%`;
    } else {
      curr.qoqProfitGrowth = 'N/A';
    }
  }

  // Latest Dividend parsing
  let latestDiv = null;
  if (rawEvents.dividends && Object.keys(rawEvents.dividends).length > 0) {
    const sortedDivs = Object.values(rawEvents.dividends).sort((a, b) => b.date - a.date);
    const topDiv = sortedDivs[0];
    if (topDiv) {
      latestDiv = {
        amount: topDiv.amount,
        date: new Date(topDiv.date * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
      };
    }
  }

  // Splits parsing
  const splitsList = rawEvents.splits ? Object.values(rawEvents.splits).map(s => ({
    numerator: s.numerator,
    denominator: s.denominator,
    splitRatio: s.splitRatio,
    date: new Date(s.date * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  })) : [];

  let rawRevenueGrowth = financialData.revenueGrowth?.raw || null;
  let rawEarningsGrowth = financialData.earningsGrowth?.raw || null;

  if (rawRevenueGrowth === null && quarterlyHistory.length >= 2) {
    const latestQ = quarterlyHistory[quarterlyHistory.length - 1];
    const prevQ = quarterlyHistory[quarterlyHistory.length - 2];
    if (typeof latestQ.rawRev === 'number' && typeof prevQ.rawRev === 'number' && prevQ.rawRev > 0) {
      rawRevenueGrowth = (latestQ.rawRev - prevQ.rawRev) / Math.abs(prevQ.rawRev);
    }
  }

  if (rawEarningsGrowth === null && quarterlyHistory.length >= 2) {
    const latestQ = quarterlyHistory[quarterlyHistory.length - 1];
    const prevQ = quarterlyHistory[quarterlyHistory.length - 2];
    if (typeof latestQ.rawNet === 'number' && typeof prevQ.rawNet === 'number' && Math.abs(prevQ.rawNet) > 0) {
      rawEarningsGrowth = (latestQ.rawNet - prevQ.rawNet) / Math.abs(prevQ.rawNet);
    }
  }

  const fundamentals = {
    marketCap: formatLargeNumber(summaryDetail.marketCap?.raw, effectiveCountry),
    rawMarketCap: summaryDetail.marketCap?.raw || null,

    peRatio: summaryDetail.trailingPE?.fmt || (summaryDetail.trailingPE?.raw ? summaryDetail.trailingPE.raw.toFixed(2) : 'N/A'),
    rawTrailingPE: summaryDetail.trailingPE?.raw || null,

    forwardPE: summaryDetail.forwardPE?.fmt || (summaryDetail.forwardPE?.raw ? summaryDetail.forwardPE.raw.toFixed(2) : 'N/A'),
    rawForwardPE: summaryDetail.forwardPE?.raw || null,

    priceToBook: keyStats.priceToBook?.fmt || (keyStats.priceToBook?.raw ? keyStats.priceToBook.raw.toFixed(2) : 'N/A'),
    epsTrailing: keyStats.trailingEps?.fmt || (keyStats.trailingEps?.raw ? keyStats.trailingEps.raw.toFixed(2) : 'N/A'),

    revenueGrowth: financialData.revenueGrowth?.fmt || (typeof rawRevenueGrowth === 'number' ? `${(rawRevenueGrowth * 100).toFixed(1)}%` : 'N/A'),
    rawRevenueGrowth,

    earningsGrowth: financialData.earningsGrowth?.fmt || (typeof rawEarningsGrowth === 'number' ? `${(rawEarningsGrowth * 100).toFixed(1)}%` : 'N/A'),
    rawEarningsGrowth,

    profitMargins: financialData.profitMargins?.fmt || (financialData.profitMargins?.raw ? `${(financialData.profitMargins.raw * 100).toFixed(1)}%` : 'N/A'),
    operatingMargins: financialData.operatingMargins?.fmt || (financialData.operatingMargins?.raw ? `${(financialData.operatingMargins.raw * 100).toFixed(1)}%` : 'N/A'),

    returnOnEquity: financialData.returnOnEquity?.fmt || (financialData.returnOnEquity?.raw ? `${(financialData.returnOnEquity.raw * 100).toFixed(1)}%` : 'N/A'),
    rawROE: financialData.returnOnEquity?.raw || null,

    totalDebt: formatLargeNumber(financialData.totalDebt?.raw, effectiveCountry),
    debtToEquity: financialData.debtToEquity?.fmt || (financialData.debtToEquity?.raw ? (financialData.debtToEquity.raw / 100).toFixed(2) : 'N/A'),
    rawDebtToEquity: financialData.debtToEquity?.raw ? (financialData.debtToEquity.raw / 100) : null,

    sector: assetProfile.sector || 'N/A',
    industry: assetProfile.industry || 'N/A',

    quarterlyHistory,
    effectiveCountry
  };

  const catalysts = {
    earningsDate: earningsDateStr,
    earningsDaysAway,
    isEarningsEstimate,
    dividendYield: summaryDetail.dividendYield?.fmt || (summaryDetail.dividendYield?.raw ? `${(summaryDetail.dividendYield.raw * 100).toFixed(2)}%` : null),
    latestDividend: latestDiv,
    splits: splitsList,
    newsFeed: finalNews.slice(0, 10)
  };

  if (earningsDateStr || typeof earningsDaysAway === 'number') {
    const eData = { earningsDate: earningsDateStr, earningsDaysAway };
    globalEarningsCache.set(symbol, eData);
    globalEarningsCache.set(cleanSymbol, eData);
  }

  const hasRawData = !!rawSummary || (quarterlyHistory && quarterlyHistory.length > 0);

  const parsedData = {
    symbol,
    country,
    fetchedAt: Date.now(),
    hasRawData,
    fundamentals,
    catalysts
  };

  if (hasRawData) {
    globalFundamentalsCache.set(cacheKey, parsedData);
  }
  return parsedData;
}
