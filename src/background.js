import { mapAdrBucket, mapLiquidityBucket, mapMovingAverageBucket } from "./utils/metrics.js";
import { getActualParamKeyAndDef } from "./utils/paramUtils.js";
import { calculateStockRsCategory } from "./utils/benchmarkUtils.js";
import { evaluateStageFromCandles } from "./utils/calculateStageMetric.ts";
import { evaluateVCPTightnessFromCandles } from "./utils/calculateVcpTightness.ts";
import { evaluateIPOTag } from "./utils/detectYoungIPO";
import { evaluateIPOBase } from "./utils/detectIPOBase";
import { getBulkStockVerdicts } from "./services/ai.js";
import { fetchStockData, fetchStockQuotes, isMarketOpenForCountry } from "./utils/yahooFinanceMap.js";
import { CONFIG } from "./constants/config.js";
import stockMetadata from "./constants/stockMetadata.json";
import { executeChartinkFetch } from "./services/chartinkService.js";
import { loadData, saveData } from "./services/storage.js";
import {
  consumeNotificationTarget,
  sendNotification,
} from "./services/notificationService.js";
import {
  evaluateEarningsAlerts,
  evaluateGttRiskAlerts,
  evaluateStopLossAlert,
  getOpenJournalPositions,
} from "./services/positionAlertService.js";
import {
  connectKiteMcp,
  clearKiteMcpToken,
  ensureKiteMcpOriginRule,
  fetchKiteMcpPortfolioData,
  getKiteMcpConnectionStatus,
} from "./services/kiteMcpClient.js";
import { reconcileKiteSync, cleanJournalSymbol } from "./utils/journalSyncReconciler.js";
import { autoDetectAndParseCSV, convertWorkbookToCSV } from "./utils/tradeImportParser.js";

ensureKiteMcpOriginRule();

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({
    url: chrome.runtime.getURL("dashboard.html"),
  });
});

let processingQueue = [];
let isProcessing = false;
let totalJobs = 0;
let completedJobs = 0;

let isAiProcessing = false;

// Helper functions for persistent MV3 Stock Metrics queue state
async function saveActiveMetricsQueue(queue, total, completed) {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  if (!queue || queue.length === 0) {
    await new Promise(r => chrome.storage.local.remove(["active_metrics_queue"], r));
  } else {
    await new Promise(r => chrome.storage.local.set({ active_metrics_queue: { queue, total, completed } }, r));
  }
}

async function getActiveMetricsQueue() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return null;
  const res = await new Promise(r => chrome.storage.local.get(["active_metrics_queue"], r));
  return res?.active_metrics_queue || null;
}

// Helper functions for persistent MV3 Bulk AI queue state
async function saveActiveBulkAiTask(taskData) {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  if (!taskData) {
    await new Promise(r => chrome.storage.local.remove(["active_bulk_ai_task"], r));
  } else {
    await new Promise(r => chrome.storage.local.set({ active_bulk_ai_task: taskData }, r));
  }
}

async function getActiveBulkAiTask() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return null;
  const res = await new Promise(r => chrome.storage.local.get(["active_bulk_ai_task"], r));
  return res?.active_bulk_ai_task || null;
}

function calculateEstimatedEndTime(completed, total) {
  const remaining = Math.max(0, total - completed);
  if (remaining === 0) return Date.now();
  const chunkSize = CONFIG.AI_CHUNK_SIZE_VERDICTS || 7;
  const remainingChunks = Math.ceil(remaining / chunkSize);
  const pacingSecs = Math.ceil((CONFIG.AI_PACING_DELAY_MS || 18000) / 1000);
  const remainingSecs = remainingChunks * (pacingSecs + 2);
  return Date.now() + (remainingSecs * 1000);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "OPEN_DASHBOARD") {
    const targetUrl = message.symbol
      ? chrome.runtime.getURL(`dashboard.html?symbol=${encodeURIComponent(message.symbol)}`)
      : (message.url || chrome.runtime.getURL("dashboard.html"));
    chrome.tabs.create({
      url: targetUrl,
    });
    sendResponse({ success: true });
    return true;
  }

  // Cross-origin fetch proxy to bypass page CORS restrictions in MV3 content scripts (e.g. Zerodha Kite TVC)
  if (message.action === "PROXY_FETCH") {
    const { url, method = "GET", headers = {} } = message.payload || {};
    fetch(url, { method, headers })
      .then(async (res) => {
        const text = await res.text();
        sendResponse({
          ok: res.ok,
          status: res.status,
          statusText: res.statusText,
          text,
        });
      })
      .catch((err) => {
        sendResponse({
          ok: false,
          status: 0,
          statusText: err.message,
          error: err.message,
          text: "",
        });
      });
    return true;
  }

  // Direct batch stock quotes fetch executed in background with full host permissions
  if (message.action === "FETCH_STOCK_QUOTES") {
    const { symbols, country, forceRefresh } = message.payload || {};
    fetchStockQuotes(symbols, country, null, forceRefresh)
      .then((results) => {
        sendResponse({ success: true, results });
      })
      .catch((err) => {
        sendResponse({ success: false, error: err.message, results: [] });
      });
    return true;
  }

  if (message.action === "FETCH_CHARTINK_SCANNER") {
    executeChartinkFetch(message.screenerUrl)
      .then((symbols) => sendResponse({ success: true, symbols }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.action === "KITE_MCP_STATUS") {
    getKiteMcpConnectionStatus()
      .then((status) => sendResponse({ success: true, status }))
      .catch((err) => sendResponse({ success: false, error: err?.message || "Failed to read Kite MCP status" }));
    return true;
  }

  if (message.action === "KITE_MCP_CONNECT") {
    connectKiteMcp()
      .then((status) => sendResponse({ success: true, status }))
      .catch((err) => sendResponse({ success: false, error: err?.message || "Kite MCP connection failed" }));
    return true;
  }

  if (message.action === "KITE_MCP_DISCONNECT") {
    clearKiteMcpToken(true)
      .then(() => getKiteMcpConnectionStatus())
      .then((status) => sendResponse({ success: true, status }))
      .catch((err) => sendResponse({ success: false, error: err?.message || "Failed to disconnect Kite MCP" }));
    return true;
  }

  if (message.action === "KITE_MCP_FETCH_DATA") {
    fetchKiteMcpPortfolioData()
      .then((data) => sendResponse({ success: true, data }))
      .catch((err) => sendResponse({
        success: false,
        isAuthError: Boolean(err?.isAuthError),
        error: err?.message || "Failed to fetch Kite MCP data",
      }));
    return true;
  }

  if (message.action === "KITE_MCP_SYNC_TO_JOURNAL") {
    const { country = "IN", defaultRiskPct = 0.05, excludeEtfs = false, interactiveConnect = true } = message.payload || {};
    (async () => {
      try {
        let status = await getKiteMcpConnectionStatus();
        if (!status.connected && interactiveConnect) {
          status = await connectKiteMcp();
        }
        let mcpData;
        try {
          mcpData = await fetchKiteMcpPortfolioData();
        } catch (err) {
          if (err?.isAuthError && interactiveConnect) {
            await connectKiteMcp();
            mcpData = await fetchKiteMcpPortfolioData();
          } else {
            throw err;
          }
        }
        const appData = await loadData();
        const existingJournals = appData?.journals?.[country] || [];
        const { journals: nextJournals, stats } = reconcileKiteSync({
          existingJournals,
          trades: mcpData.trades,
          positions: mcpData.positions,
          holdings: mcpData.holdings,
          gtts: mcpData.gtts,
          defaultRiskPct,
          excludeEtfs,
        });

        const nextData = {
          ...appData,
          journals: {
            ...(appData?.journals || { IN: [], US: [] }),
            [country]: nextJournals,
          },
        };
        await saveData(nextData);
        notifyGttRiskIfNeeded(nextJournals, stats?.gttWarnings, country, appData?.uiConfig).catch(() => {});
        sendResponse({
          success: true,
          stats,
          fetchedAt: mcpData.fetchedAt,
          debug: mcpData.debug,
        });
      } catch (err) {
        sendResponse({
          success: false,
          isAuthError: Boolean(err?.isAuthError),
          error: err?.message || "Kite MCP sync failed",
        });
      }
    })();
    return true;
  }

  if (message.action === "CONSOLE_TRADEBOOK_IMPORT") {
    const {
      kind,
      csvText,
      base64,
      rows,
      country = "IN",
      defaultRiskPct = 0.05,
      excludeEtfs = false,
    } = message.payload || {};

    (async () => {
      try {
        let trades = [];

        if (kind === "json" && Array.isArray(rows)) {
          trades = rows
            .map((r) => ({
              trade_id: r.trade_id || null,
              order_id: r.order_id || null,
              tradingsymbol: r.tradingsymbol || r.symbol || "",
              transaction_type: String(r.trade_type || r.transaction_type || "").toUpperCase().includes("SELL") ? "SELL" : "BUY",
              quantity: Number(r.quantity || 0),
              average_price: Number(r.price || r.average_price || 0),
              fill_timestamp: r.order_execution_time || r.trade_date || "",
            }))
            .filter((t) => t.tradingsymbol && t.quantity > 0 && t.average_price > 0);
        } else {
          let resolvedCsv = csvText || "";
          if (!resolvedCsv && base64) {
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            resolvedCsv = kind === "xlsx"
              ? convertWorkbookToCSV(bytes.buffer)
              : new TextDecoder("utf-8").decode(bytes);
          }

          const parsed = autoDetectAndParseCSV(resolvedCsv);
          if (!parsed || !Array.isArray(parsed.data) || parsed.data.length === 0) {
            const firstLine = String(resolvedCsv || '').split(/\r?\n/).find((l) => l.trim()) || '';
            throw new Error(`Could not parse trades from Console export. Header: ${firstLine.slice(0, 120)}`);
          }

          if (parsed.type === "executions") {
            trades = parsed.data.map((e) => ({
              trade_id: e.trade_id || null,
              order_id: e.order_id || null,
              tradingsymbol: e.symbol,
              transaction_type: e.type === "Sell" ? "SELL" : "BUY",
              quantity: Number(e.qty || 0),
              average_price: Number(e.price || 0),
              fill_timestamp: e.timestamp || e.date || "",
            }));
          } else {
            throw new Error("Captured file looks like a summary P&L rather than a Tradebook. Use Import Trades modal for Tax P&L.");
          }
        }

        if (trades.length === 0) {
          throw new Error("No valid equity trades found in the captured Console Tradebook.");
        }

        const appData = await loadData();
        const existingJournals = appData?.journals?.[country] || [];
        const { journals: nextJournals, stats } = reconcileKiteSync({
          existingJournals,
          trades,
          positions: [],
          holdings: [],
          gtts: [],
          defaultRiskPct,
          defaultSetup: "Console Tradebook",
          excludeEtfs,
        });

        const nextData = {
          ...appData,
          journals: {
            ...(appData?.journals || { IN: [], US: [] }),
            [country]: nextJournals,
          },
        };
        await saveData(nextData);
        notifyGttRiskIfNeeded(nextJournals, stats?.gttWarnings, country, appData?.uiConfig).catch(() => {});
        sendResponse({ success: true, stats, tradeCount: trades.length });
      } catch (err) {
        sendResponse({
          success: false,
          error: err?.message || "Console Tradebook import failed",
        });
      }
    })();
    return true;
  }

  if (message.action === "WARM_KITE_INSTRUMENTS") {
    loadOrRefreshKiteInstruments(false)
      .then((cache) => {
        sendResponse({ success: true, count: Object.keys(cache?.map || {}).length });
      })
      .catch((err) => {
        sendResponse({ success: false, error: err?.message || "Failed to warm instruments" });
      });
    return true;
  }

  if (message.action === "RESOLVE_KITE_TOKEN") {
    const { symbol, exchange = "NSE" } = message.payload || {};
    resolveKiteTokenFromMaster(symbol, exchange)
      .then((resolved) => {
        if (resolved) {
          sendResponse({ success: true, ...resolved });
        } else {
          sendResponse({ success: false, token: null });
        }
      })
      .catch((err) => {
        sendResponse({ success: false, token: null, error: err?.message || "Resolution failed" });
      });
    return true;
  }

  if (message.action === "GET_METRICS_QUEUE_STATUS") {
    sendResponse({
      isProcessing,
      queueLength: processingQueue.length,
      totalJobs,
      completedJobs,
    });
    return true;
  }

  if (message.action === "FETCH_STOCK_METRICS") {
    const {
      symbols,
      country,
      weekKey,
      paramDefs,
      adrDays = 20,
      liquidityDays = 20,
    } = message.payload;

    if (!symbols || !Array.isArray(symbols) || symbols.length === 0) return;

    let addedCount = 0;
    // Add new symbols to the queue, avoiding duplicates
    symbols.forEach((symbol) => {
      const isAlreadyQueued = processingQueue.some(
        (item) =>
          item.symbol === symbol &&
          item.country === country &&
          item.weekKey === weekKey
      );
      if (!isAlreadyQueued) {
        processingQueue.push({
          symbol,
          country,
          weekKey,
          paramDefs,
          adrDays,
          liquidityDays,
        });
        addedCount++;
      }
    });

    if (addedCount > 0) {
      totalJobs += addedCount;
      saveActiveMetricsQueue(processingQueue, totalJobs, completedJobs);

      if (!isProcessing) {
        processQueue();
      }
    }

    sendResponse({ status: "queued", count: addedCount });
  }

  if (message.action === "RUN_BULK_AI_ANALYSIS") {
    isAiProcessing = false;
    const total = message.payload.stocks?.length || 0;
    const startTime = Date.now();
    const estimatedEndTime = calculateEstimatedEndTime(0, total);

    const newTaskState = {
      payload: message.payload,
      currentIndex: 0,
      total,
      startTime,
      estimatedEndTime,
      status: "processing",
      results: {}
    };

    saveActiveBulkAiTask(newTaskState).then(() => {
      chrome.runtime.sendMessage({
        action: "BULK_AI_PROGRESS",
        payload: { completed: 0, total, startTime, estimatedEndTime }
      }).catch(() => {});

      processAiQueue();
    });
    
    sendResponse({ status: "started" });
  }

  if (message.action === "SYNC_NOTIFICATION_ALARMS") {
    syncNotificationAlarms()
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err?.message || "Failed to sync notification alarms" }));
    return true;
  }

  if (message.action === "STOP_BULK_AI") {
    isAiProcessing = false;
    saveActiveBulkAiTask(null);
    if (typeof chrome !== "undefined" && chrome.alarms) {
      chrome.alarms.clear("BULK_AI_ALARM").catch(() => {});
    }
    chrome.runtime.sendMessage({
      action: "BULK_AI_PROGRESS",
      payload: { total: 0, completed: 0 }
    }).catch(() => {});
    chrome.runtime.sendMessage({
      action: "BULK_AI_RATE_LIMIT_WAIT",
      payload: null
    }).catch(() => {});
    sendResponse({ status: "stopped" });
  }
  return true;
});

// Zerodha Kite live instruments master resolver (supports newly listed IPOs & renamed tickers)
const KITE_INSTRUMENTS_CACHE_KEY = "tc_zerodha_api_instruments_cache";
const KITE_INSTRUMENTS_TTL_MS = 12 * 60 * 60 * 1000;
const KITE_MISS_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
const KITE_SUFFIXES = ["", "-SM", "-BE", "-ST", "-BZ", "-EQ"];

let kiteInstrumentsMemoryCache = null;
let kiteInstrumentsFetchPromise = null;

function splitKiteCsvLine(line) {
  if (!line.includes('"')) return line.split(",");
  const cols = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      cols.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

function parseKiteInstrumentsCsv(csvText, targetMap) {
  if (!csvText || typeof csvText !== "string") return 0;
  const lines = csvText.split(/\r?\n/);
  if (lines.length < 2) return 0;

  const headers = splitKiteCsvLine(lines[0]).map((h) => h.replace(/^"|"$/g, "").trim().toLowerCase());
  const tokIdx = headers.indexOf("instrument_token");
  const symIdx = headers.indexOf("tradingsymbol");
  const exIdx = headers.indexOf("exchange");
  const segIdx = headers.indexOf("segment");
  const typeIdx = headers.indexOf("instrument_type");
  if (tokIdx === -1 || symIdx === -1) return 0;

  let added = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = splitKiteCsvLine(line);
    if (cols.length <= Math.max(tokIdx, symIdx)) continue;

    const token = (cols[tokIdx] || "").replace(/^"|"$/g, "").trim();
    const sym = (cols[symIdx] || "").replace(/^"|"$/g, "").trim().toUpperCase();
    const ex = (exIdx !== -1 ? cols[exIdx] : segIdx !== -1 ? cols[segIdx] : "").replace(/^"|"$/g, "").trim().toUpperCase();
    const instType = (typeIdx !== -1 ? cols[typeIdx] : "").replace(/^"|"$/g, "").trim().toUpperCase();

    if (!token || !sym || !/^\d+$/.test(token)) continue;
    if (ex !== "NSE" && ex !== "BSE") continue;
    if (instType && !["EQ", "BE", "SM", "ST", "BZ"].includes(instType)) continue;
    // Skip T-Bills / Govt Securities / Non-convertible debentures to keep cache compact
    if (/^\d+.*-(TB|SG|GS|N\d)$/.test(sym)) continue;

    targetMap[`${ex}:${sym}`] = token;
    added++;
  }
  return added;
}

async function fetchKiteCsvText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "Accept": "text/csv,text/plain,*/*",
      },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text && text.includes("instrument_token") && text.includes("tradingsymbol")) {
      return text;
    }
    return null;
  } catch (_err) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function loadOrRefreshKiteInstruments(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && kiteInstrumentsMemoryCache?.map && now - kiteInstrumentsMemoryCache.fetchedAt < KITE_INSTRUMENTS_TTL_MS) {
    return kiteInstrumentsMemoryCache;
  }

  if (!forceRefresh && typeof chrome !== "undefined" && chrome.storage?.local) {
    try {
      const stored = await new Promise((resolve) => chrome.storage.local.get([KITE_INSTRUMENTS_CACHE_KEY], resolve));
      const entry = stored?.[KITE_INSTRUMENTS_CACHE_KEY];
      if (entry?.map && entry.fetchedAt && now - entry.fetchedAt < KITE_INSTRUMENTS_TTL_MS && Object.keys(entry.map).length > 0) {
        kiteInstrumentsMemoryCache = entry;
        return entry;
      }
    } catch (_e) {}
  }

  if (kiteInstrumentsFetchPromise) {
    return kiteInstrumentsFetchPromise;
  }

  kiteInstrumentsFetchPromise = (async () => {
    const newMap = {};
    const [nseCsv, bseCsv] = await Promise.all([
      fetchKiteCsvText("https://api.kite.trade/instruments/NSE"),
      fetchKiteCsvText("https://api.kite.trade/instruments/BSE"),
    ]);

    let total = 0;
    if (nseCsv) total += parseKiteInstrumentsCsv(nseCsv, newMap);
    if (bseCsv) total += parseKiteInstrumentsCsv(bseCsv, newMap);

    if (total === 0) {
      const combinedCsv = await fetchKiteCsvText("https://api.kite.trade/instruments");
      if (combinedCsv) {
        total += parseKiteInstrumentsCsv(combinedCsv, newMap);
      }
    }

    if (total > 0) {
      const entry = { fetchedAt: Date.now(), map: newMap };
      kiteInstrumentsMemoryCache = entry;
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.set({ [KITE_INSTRUMENTS_CACHE_KEY]: entry }, () => {});
      }
      console.log(`[BG] Cached ${total} live Zerodha NSE/BSE instruments from api.kite.trade`);
      return entry;
    }

    return kiteInstrumentsMemoryCache || { fetchedAt: 0, map: {} };
  })();

  try {
    return await kiteInstrumentsFetchPromise;
  } finally {
    kiteInstrumentsFetchPromise = null;
  }
}

function lookupKiteInstrumentInMap(map, rawSymbol, preferredExchange = "NSE") {
  if (!map || !rawSymbol) return null;
  const raw = String(rawSymbol).trim().toUpperCase();
  let prefEx = (preferredExchange || "NSE").toUpperCase();
  if (raw.startsWith("BSE:") || raw.endsWith(".BO")) prefEx = "BSE";
  else if (raw.startsWith("NSE:") || raw.endsWith(".NS")) prefEx = "NSE";

  const clean = raw.replace(/^(NSE|BSE|NFO|MCX):/, "").replace(/\.(NS|BO)$/, "").trim();
  if (!clean) return null;

  const exOrder = prefEx === "BSE" ? ["BSE", "NSE"] : ["NSE", "BSE"];
  for (const suffix of KITE_SUFFIXES) {
    const symCandidate = `${clean}${suffix}`;
    for (const ex of exOrder) {
      const tok = map[`${ex}:${symCandidate}`];
      if (tok) {
        return {
          token: String(tok),
          tradingsymbol: symCandidate,
          exchange: ex,
        };
      }
    }
  }
  return null;
}

async function resolveKiteTokenFromMaster(symbol, exchange = "NSE") {
  if (!symbol) return null;
  let cache = await loadOrRefreshKiteInstruments(false);
  let hit = lookupKiteInstrumentInMap(cache?.map, symbol, exchange);
  if (hit) return hit;

  // If missed and cache is older than cooldown (5 min), force a fresh download to catch same-day IPOs/renames
  if (!cache?.fetchedAt || Date.now() - cache.fetchedAt > KITE_MISS_REFRESH_COOLDOWN_MS) {
    cache = await loadOrRefreshKiteInstruments(true);
    hit = lookupKiteInstrumentInMap(cache?.map, symbol, exchange);
    if (hit) return hit;
  }

  return null;
}

const OPEN_POSITIONS_SL_ALARM = "OPEN_POSITIONS_SL_ALARM";
const DAILY_EARNINGS_ALERT_ALARM = "DAILY_EARNINGS_ALERT_ALARM";

async function notifyGttRiskIfNeeded(journals, gttWarnings, country, uiConfig) {
  try {
    const alerts = evaluateGttRiskAlerts(journals, gttWarnings, country);
    for (const alert of alerts) {
      await sendNotification({
        title: alert.title,
        message: alert.message,
        uiConfig,
        category: "gtt",
        dedupeKey: alert.dedupeKey,
        signature: alert.signature,
      });
    }
  } catch (err) {
    console.warn("[BG] GTT risk notification check failed:", err?.message || err);
  }
}

async function runOpenPositionSlChecks() {
  const summary = { checked: 0, alertsTriggered: 0, notificationsSent: 0, skippedReason: null };
  try {
    const db = await _getStorageData();
    const uiConfig = db?.uiConfig || {};
    if (uiConfig.enableNotifications === false || uiConfig.notifyPriceAlerts === false) {
      summary.skippedReason = "SL alerts are disabled in Rules.";
      return summary;
    }

    const bufferPct = Number(uiConfig.notifySlBufferPct) > 0 ? Number(uiConfig.notifySlBufferPct) : 1;
    let anyMarketOpen = false;

    for (const country of ["IN", "US"]) {
      if (!isMarketOpenForCountry(country)) continue;
      anyMarketOpen = true;
      const journals = db?.journals?.[country] || [];
      const openWithSl = getOpenJournalPositions(journals).filter((p) => p.stopLoss);
      if (openWithSl.length === 0) continue;

      const symbols = openWithSl.map((p) => p.symbol);
      const quotes = await fetchStockQuotes(symbols, country, null, true);
      const priceMap = new Map();
      (Array.isArray(quotes) ? quotes : []).forEach((q) => {
        if (q?.symbol && Number(q.currentPrice) > 0) {
          priceMap.set(cleanJournalSymbol(q.symbol), Number(q.currentPrice));
        }
      });

      for (const pos of openWithSl) {
        summary.checked += 1;
        const px = priceMap.get(pos.symbol);
        if (!px) continue;
        const alert = evaluateStopLossAlert(pos, px, bufferPct);
        if (!alert) continue;
        summary.alertsTriggered += 1;

        const res = await sendNotification({
          title: alert.title,
          message: alert.message,
          uiConfig,
          category: "sl",
          dedupeKey: `${country}:${pos.symbol}`,
          signature: alert.level,
          symbol: pos.symbol,
        });
        if (res?.sent) summary.notificationsSent += 1;
      }
    }

    if (!anyMarketOpen) {
      summary.skippedReason = "Market is currently closed.";
    }
    console.log("[BG] Open position SL check summary:", summary);
    return summary;
  } catch (err) {
    console.warn("[BG] Open position SL check failed:", err?.message || err);
    summary.skippedReason = err?.message || "SL check failed.";
    return summary;
  }
}

async function runDailyEarningsAlertChecks() {
  try {
    const db = await _getStorageData();
    const uiConfig = db?.uiConfig || {};
    if (uiConfig.enableNotifications === false || uiConfig.notifyEarningsAlerts === false) {
      return;
    }

    const daysAhead =
      typeof uiConfig.notifyEarningsDaysAhead === "number" && uiConfig.notifyEarningsDaysAhead >= 0
        ? uiConfig.notifyEarningsDaysAhead
        : 3;

    for (const country of ["IN", "US"]) {
      const journals = db?.journals?.[country] || [];
      const openPositions = getOpenJournalPositions(journals);
      if (openPositions.length === 0) continue;

      const symbols = openPositions.map((p) => p.symbol);
      const quotes = await fetchStockQuotes(symbols, country, null, false);
      const alerts = evaluateEarningsAlerts(openPositions, quotes, daysAhead, country);

      for (const alert of alerts) {
        await sendNotification({
          title: alert.title,
          message: alert.message,
          uiConfig,
          category: "earnings",
          dedupeKey: alert.dedupeKey,
          signature: alert.signature,
          symbol: alert.symbol,
        });
      }
    }
  } catch (err) {
    console.warn("[BG] Daily earnings alert check failed:", err?.message || err);
  }
}

async function ensureAlarmSchedule(name, periodInMinutes, delayInMinutes = undefined) {
  const existing = await new Promise((resolve) => {
    chrome.alarms.get(name, (alarm) => resolve(alarm || null));
  });
  if (existing && existing.periodInMinutes === periodInMinutes) {
    return; // Already scheduled with the same interval — don't reset the countdown!
  }
  const opts = { periodInMinutes };
  if (typeof delayInMinutes === "number") {
    opts.delayInMinutes = delayInMinutes;
  }
  chrome.alarms.create(name, opts);
}

// Click handler for native Chrome notifications (lazy-attached because "notifications" is optional_permissions)
let notificationClickListenerAttached = false;
function ensureNotificationClickListener() {
  if (notificationClickListenerAttached) return;
  if (typeof chrome !== "undefined" && chrome.notifications?.onClicked) {
    notificationClickListenerAttached = true;
    chrome.notifications.onClicked.addListener(async (notificationId) => {
      try {
        chrome.notifications.clear(notificationId);
        const target = await consumeNotificationTarget(notificationId);
        const url = target?.url
          ? target.url
          : target?.symbol
            ? chrome.runtime.getURL(`dashboard.html?symbol=${encodeURIComponent(target.symbol)}`)
            : chrome.runtime.getURL("dashboard.html");
        chrome.tabs.create({ url });
      } catch (_err) {}
    });
  }
}

async function syncNotificationAlarms() {
  if (typeof chrome === "undefined" || !chrome.alarms) return;
  try {
    ensureNotificationClickListener();
    const db = await _getStorageData();
    const uiConfig = db?.uiConfig || {};
    const masterOn = uiConfig.enableNotifications !== false;
    const slOn = masterOn && uiConfig.notifyPriceAlerts !== false;
    const earningsOn = masterOn && uiConfig.notifyEarningsAlerts !== false;

    const rawInterval = Number(uiConfig.notifyPriceIntervalMin);
    const intervalMin = [1, 5, 15].includes(rawInterval) ? rawInterval : 5;

    if (slOn) {
      await ensureAlarmSchedule(OPEN_POSITIONS_SL_ALARM, intervalMin);
    } else {
      await chrome.alarms.clear(OPEN_POSITIONS_SL_ALARM).catch(() => {});
    }

    if (earningsOn) {
      await ensureAlarmSchedule(DAILY_EARNINGS_ALERT_ALARM, 720, 2);
    } else {
      await chrome.alarms.clear(DAILY_EARNINGS_ALERT_ALARM).catch(() => {});
    }
  } catch (err) {
    console.warn("[BG] Failed to sync notification alarms:", err?.message || err);
  }
}

// Keep notification alarms & click listener in sync when persisted uiConfig changes
if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes?.trading_app_data) {
      syncNotificationAlarms();
    }
  });
}

ensureNotificationClickListener();

// Chrome MV3 Alarm Listener to wake up service worker if terminated during countdown delay
if (typeof chrome !== "undefined" && chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === "BULK_AI_ALARM") {
      console.log("[BG] BULK_AI_ALARM triggered. Checking persistent queue...");
      const task = await getActiveBulkAiTask();
      if (task && task.status !== "stopped") {
        if (!isAiProcessing) {
          processAiQueue();
        }
      }
    } else if (alarm.name === OPEN_POSITIONS_SL_ALARM) {
      await runOpenPositionSlChecks();
    } else if (alarm.name === DAILY_EARNINGS_ALERT_ALARM) {
      await runDailyEarningsAlertChecks();
    }
  });
}

syncNotificationAlarms();

// Restore active task when Service Worker starts up after being terminated by MV3 lifecycle
if (typeof chrome !== "undefined") {
  getActiveBulkAiTask().then(task => {
    if (task && task.status !== "stopped" && task.total > 0) {
      console.log("[BG] Restoring active Bulk AI task on startup:", task);
      if (!isAiProcessing) {
        processAiQueue();
      }
    }
  }).catch(() => {});

  getActiveMetricsQueue().then(task => {
    if (task && Array.isArray(task.queue) && task.queue.length > 0) {
      console.log(`[BG] Restoring active Stock Metrics queue on startup (${task.queue.length} items remaining)...`);
      processingQueue = task.queue;
      totalJobs = task.total || task.queue.length;
      completedJobs = task.completed || 0;
      if (!isProcessing) {
        processQueue();
      }
    }
  }).catch(() => {});
}

/**
 * Parse the "retry in Xs" wait from a Gemini rate-limit error message.
 * Returns milliseconds, defaulting to 65s if not found.
 */
function parseRetryAfterMs(errorMessage, fallbackMs = 65000) {
  if (!errorMessage) return fallbackMs;
  const match = errorMessage.match(/retry in ([\d.]+)s/i);
  if (match) {
    return Math.ceil(parseFloat(match[1]) * 1000) + 2000; // +2s safety buffer
  }
  return fallbackMs;
}

async function waitWithCountdown(seconds, completed, total) {
  if (typeof chrome !== "undefined" && chrome.alarms) {
    chrome.alarms.create("BULK_AI_ALARM", { when: Date.now() + (seconds * 1000) });
  }

  for (let s = seconds; s > 0; s--) {
    if (!isAiProcessing) {
      console.log("[BG] AI processing was cancelled. Stopping wait countdown.");
      break;
    }
    chrome.runtime.sendMessage({
      action: "BULK_AI_RATE_LIMIT_WAIT",
      payload: { waitSeconds: s, completed, total }
    }).catch(() => {});
    await new Promise(r => setTimeout(r, 1000));
  }

  if (typeof chrome !== "undefined" && chrome.alarms) {
    chrome.alarms.clear("BULK_AI_ALARM").catch(() => {});
  }
}

async function processAiQueue() {
  if (isAiProcessing) {
    console.log("[BG] processAiQueue already active. Skipping duplicate invocation.");
    return;
  }
  isAiProcessing = true;

  try {
    const taskState = await getActiveBulkAiTask();
    if (!taskState || taskState.status === "stopped") {
      return;
    }

    const { payload, currentIndex = 0, results = {} } = taskState;
    const { stocks, apiKey, model, country, weekKey, watchlistName } = payload;
    const total = stocks ? stocks.length : 0;
    const chunkSize = 7;
    const startTime = taskState.startTime || Date.now();
    const estimatedEndTime = taskState.estimatedEndTime || (startTime + (total * 60 * 1000));
    
    // Check if AI is currently blocked: wait out the block time rather than wiping the bulk task!
    const db = await _getStorageData();
    const blockedUntil = db.aiSettings?.aiState?.blockedUntil || 0;
    if (blockedUntil > Date.now()) {
      const waitSeconds = Math.ceil((blockedUntil - Date.now()) / 1000);
      console.warn(`[BG] AI is currently blocked until ${new Date(blockedUntil).toLocaleTimeString()}. Waiting ${waitSeconds}s before resuming bulk task...`);
      await waitWithCountdown(waitSeconds, currentIndex, total);
    }

    // Broadcast immediate progress so UI capsule shows instantly before network pre-fetch!
    chrome.runtime.sendMessage({
      action: "BULK_AI_PROGRESS",
      payload: { completed: currentIndex, total, startTime, estimatedEndTime }
    }).catch(() => {});

    // Use stocks directly — all technical metrics, prices, and parameters are already present
    let enrichedStocks = taskState.enrichedStocks || stocks;

    // Resolve custom active bulk prompt from promptLibrary if configured
    let activeBulkPrompt = payload.bulkPromptText || null;
    if (!activeBulkPrompt) {
      try {
        const storageRes = await new Promise(r => chrome.storage.local.get(["trading_app_data"], r));
        const dbObj = storageRes?.trading_app_data;
        const defaultBulkId = dbObj?.aiSettings?.promptLibrary?.defaults?.bulk;
        if (defaultBulkId && defaultBulkId !== "system" && defaultBulkId !== "default" && defaultBulkId !== "bulk_analysis") {
          const customObj = dbObj?.aiSettings?.promptLibrary?.bulk?.find(p => p.id === defaultBulkId);
          if (customObj) activeBulkPrompt = customObj.text;
        }
      } catch (err) {
        console.warn("[BG] Could not resolve custom active bulk prompt:", err);
      }
    }

    for (let i = currentIndex; i < total; i += chunkSize) {
      const liveCheck = await getActiveBulkAiTask();
      if (!isAiProcessing || !liveCheck || liveCheck.status === "stopped") {
        console.log("[BG] AI processing was cancelled. Stopping queue execution.");
        break;
      }

      await saveActiveBulkAiTask({
        ...taskState,
        currentIndex: i,
        results,
        status: "processing"
      });

      const currentEstEnd = calculateEstimatedEndTime(i, total);

      // Clear rate-limit wait pill state in UI when fetching starts
      chrome.runtime.sendMessage({
        action: "BULK_AI_RATE_LIMIT_WAIT",
        payload: null
      }).catch(() => {});

      chrome.runtime.sendMessage({
        action: "BULK_AI_PROGRESS",
        payload: { completed: i, total, startTime, estimatedEndTime: currentEstEnd }
      }).catch(() => {});

      const chunk = enrichedStocks.slice(i, i + chunkSize);

      // Retry loop for this chunk — handles per-chunk 429s with progressive backoff countdowns
      let chunkResults = null;
      let chunkAttempt = 0;
      const maxChunkRetries = 5;
      while (chunkAttempt < maxChunkRetries) {
        try {
          chunkResults = await getBulkStockVerdicts(apiKey, model, chunk, "3mo", activeBulkPrompt);
          break; // success
        } catch (chunkErr) {
          const errMsg = chunkErr.message || "";
          const isRateLimit = errMsg.includes("quota") || errMsg.includes("429") || errMsg.includes("rate") || errMsg.includes("RESOURCE_EXHAUSTED");
          if (isRateLimit && chunkAttempt < maxChunkRetries - 1) {
            const parsedWaitSecs = Math.round(parseRetryAfterMs(errMsg) / 1000);
            // Progressive backoff: gives Google API time to reset token bucket on repeated rate limits
            const waitSeconds = Math.min(120, Math.max(parsedWaitSecs, (chunkAttempt + 1) * 35));
            console.warn(`[BG] Rate limit on chunk ${i}–${i + chunkSize}. Waiting ${waitSeconds}s (attempt ${chunkAttempt + 1}/${maxChunkRetries})...`);
            await waitWithCountdown(waitSeconds, i, total);
            chunkAttempt++;
          } else if (isRateLimit) {
            console.warn(`[BG] Free-tier API rate limit reached after ${chunkAttempt + 1} retries at stock ${i}. Saving completed analysis for ${Object.keys(results).length} stocks.`);
            break; // Gracefully complete task with analyzed stocks saved
          } else if (chunkAttempt < 2) {
            console.warn(`[BG] Transient error on chunk ${i}–${i + chunkSize} (attempt ${chunkAttempt + 1}/2): ${errMsg}. Retrying in 2s...`);
            await new Promise(r => setTimeout(r, 2000));
            chunkAttempt++;
          } else {
            console.error(`[BG] Unrecoverable error on chunk ${i}–${i + chunkSize}:`, chunkErr);
            break; // Move on so single chunk failure does not destroy the whole run!
          }
        }
      }

      if (chunkResults) {
        Object.assign(results, chunkResults);

        await saveActiveBulkAiTask({
          ...taskState,
          currentIndex: i + chunk.length,
          results,
          status: "processing"
        });

        // Write this chunk's results to chrome.storage.local immediately so they populate UI right away
        await new Promise((resolve) => {
          chrome.storage.local.get(["trading_app_data"], (res) => {
            const db = res.trading_app_data;
            if (!db || !db.weeks || !db.weeks[country] || !db.weeks[country][weekKey]) {
              resolve();
              return;
            }

            const currentWeekData = db.weeks[country][weekKey];
            const newStocksData = { ...currentWeekData.stocks };
            const summary = { BUY: 0, WAIT: 0, SELL: 0, "STRONG BUY": 0 };
            let updatedCount = 0;

            const nowStr = new Date().toLocaleString();
            const isoStr = new Date().toISOString();

            Object.entries(results).forEach(([symbol, analysisData]) => {
              if (newStocksData[symbol] && analysisData && analysisData.verdict) {
                const verdict = analysisData.verdict.toUpperCase();
                if (summary[verdict] !== undefined) {
                  summary[verdict]++;
                } else {
                  summary[verdict] = 1;
                }

                let currentTags = newStocksData[symbol].tags || [];
                currentTags = currentTags.filter(t => !t.startsWith("AI: "));
                currentTags.push(`AI: ${verdict}`);

                newStocksData[symbol] = {
                  ...newStocksData[symbol],
                  tags: currentTags,
                  aiAnalysis: `**Verdict:** ${verdict}\n\n**Reasoning:** ${analysisData.reasoning || ""}`,
                  aiAnalysisDate: nowStr,
                  aiTaggedAt: isoStr
                };
                updatedCount++;
              }
            });

            const enrichedBulkAnalysis = {
              summary,
              timestamp: isoStr,
              stockCount: total,
              updatedCount,
              watchlistName: watchlistName
            };

            db.weeks[country][weekKey].bulkAnalysis = enrichedBulkAnalysis;
            db.weeks[country][weekKey].stocks = newStocksData;
            
            if (!db.uiConfig) db.uiConfig = {};
            if (!db.uiConfig.tags) db.uiConfig.tags = [];
            ["AI: STRONG BUY", "AI: BUY", "AI: WAIT", "AI: SELL"].forEach(t => {
              if (!db.uiConfig.tags.includes(t)) {
                db.uiConfig.tags.push(t);
              }
            });

            db._lastModified = Date.now();
            chrome.storage.local.set({ trading_app_data: db }, () => {
              resolve();
            });
          });
        });
      }

      // Pacing delay between chunks (18s default) ensures ~3.3 RPM, staying safely below Google's 5 RPM free-tier limit
      if (i + chunkSize < total) {
        const pacingSecs = Math.ceil((CONFIG.AI_PACING_DELAY_MS || 18000) / 1000);
        await saveActiveBulkAiTask({
          ...taskState,
          currentIndex: i + chunkSize,
          results,
          status: "waiting",
          nextResumeTime: Date.now() + (pacingSecs * 1000)
        });
        await waitWithCountdown(pacingSecs, i + chunkSize, total);
      }
    }

    isAiProcessing = false;
    await saveActiveBulkAiTask(null);

    chrome.runtime.sendMessage({
      action: "BULK_AI_PROGRESS",
      payload: { completed: total, total, startTime, estimatedEndTime }
    }).catch(() => {});

    // Send completion message with final counts
    const finalUpdatedCount = Object.keys(results).filter(symbol => {
      const data = results[symbol];
      return data && data.verdict;
    }).length;

    chrome.runtime.sendMessage({
      action: "BULK_AI_ANALYSIS_COMPLETE",
      payload: { updatedCount: finalUpdatedCount }
    }).catch(() => {});

    _getStorageData()
      .then((latestDb) =>
        sendNotification({
          title: "Bulk AI Analysis Complete",
          message: `${finalUpdatedCount} stock verdict${finalUpdatedCount === 1 ? "" : "s"} updated${watchlistName ? ` in ${watchlistName}` : ""}.`,
          uiConfig: latestDb?.uiConfig || {},
          category: "bulkAi",
        })
      )
      .catch(() => {});

  } catch (error) {
    console.error("Background AI Analysis Failed:", error);
    await saveActiveBulkAiTask(null);
    chrome.runtime.sendMessage({
      action: "BULK_AI_ANALYSIS_FAILED",
      payload: { error: error.message || String(error) }
    }).catch(() => {});

    _getStorageData()
      .then((dbData) =>
        sendNotification({
          title: "Bulk AI Analysis Failed",
          message: error?.message || String(error),
          uiConfig: dbData?.uiConfig || {},
          category: "bulkAi",
        })
      )
      .catch(() => {});
  } finally {
    isAiProcessing = false;
  }
}

async function processQueue() {
  if (processingQueue.length === 0) {
    isProcessing = false;
    return;
  }

  isProcessing = true;

  // Take the next batch
  const batch = processingQueue.splice(0, CONFIG.BATCH_SIZE);
  console.log(`[Sync] Processing batch of ${batch.length} symbols. Remaining in queue: ${processingQueue.length}`);

  const dbData = await _getStorageData();
  const uiConfig = dbData.uiConfig || {};

  const results = await Promise.allSettled(
    batch.map((item) =>
      fetchWithRetryAndTimeout(
        item.symbol,
        item.country,
        item.paramDefs,
        item.adrDays,
        item.liquidityDays,
        uiConfig,
      ),
    ),
  );

  const successfulUpdates = [];
  batch.forEach((item, index) => {
    const result = results[index];
    if (result.status === "fulfilled" && result.value) {
      successfulUpdates.push({
        ...item,
        metrics: result.value,
      });
    } else if (result.status === "rejected") {
      const reason = result.reason;
      const isAbort = reason?.name === "AbortError" || (typeof reason === "object" && reason?.toString()?.includes("AbortError"));
      const msg = isAbort ? "Network timeout (exceeded 15s)" : (reason?.message || String(reason));
      console.warn(`[Sync] Metrics fetch failed for ${item.symbol}: ${msg}`);
    }
  });

  if (successfulUpdates.length > 0) {
    await updateStorageWithMetrics(successfulUpdates);
    triggerBackgroundSectorClassification(successfulUpdates);
  }

  completedJobs += batch.length;
  saveActiveMetricsQueue(processingQueue, totalJobs, completedJobs);

  // Fire-and-forget message, catch error if no tab is listening
  chrome.runtime.sendMessage({
    action: "FETCH_PROGRESS",
    payload: { total: totalJobs, completed: completedJobs }
  }).catch(() => {});

  if (processingQueue.length > 0) {
    setTimeout(processQueue, CONFIG.BATCH_DELAY_MS);
  } else {
    isProcessing = false;
    saveActiveMetricsQueue(null);
    chrome.runtime.sendMessage({
      action: "FETCH_METRICS_COMPLETE",
      payload: { total: totalJobs, completed: completedJobs }
    }).catch(() => {});
    // reset trackers so next batch starts clean
    totalJobs = 0;
    completedJobs = 0;
  }
}

async function fetchWithRetryAndTimeout(symbol, country, paramDefs, adrDays, liquidityDays, uiConfig = {}, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      return await fetchAndCalculateMetrics(symbol, country, paramDefs, adrDays, liquidityDays, uiConfig);
    } catch (err) {
      if (i === retries || err.message?.includes("404")) throw err;
      const errMsg = err.message || "";
      const isRateLimit = errMsg.includes("429") || errMsg.includes("rate") || errMsg.includes("quota");
      
      const waitTime = isRateLimit ? 1200 * (i + 1) : 600 * (i + 1);
      console.warn(`[Sync] Fetch failed for ${symbol} (attempt ${i + 1}/${retries + 1}). Retrying in ${waitTime}ms... error:`, err);
      await new Promise(r => setTimeout(r, waitTime));
    }
  }
}

function _getStorageData() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["trading_app_data"], (res) => {
      resolve(res?.trading_app_data || {});
    });
  });
}

let benchmarkReturnCache = {};

async function getCachedBenchmarkReturn(country, timeframe = "3mo") {
  const benchSymbol = country === "IN" ? "^NSEI" : "^GSPC";
  const cacheKey = `${benchSymbol}_${timeframe}`;
  const now = Date.now();
  if (benchmarkReturnCache[cacheKey] && benchmarkReturnCache[cacheKey].pct !== 0 && (now - benchmarkReturnCache[cacheKey].fetchedAt < 1800000)) {
    return benchmarkReturnCache[cacheKey].pct;
  }
  try {
    const res = await fetchStockData([benchSymbol], country, timeframe, null, null, false);
    const pct = res?.[0]?.periodChangePct || 0;
    benchmarkReturnCache[cacheKey] = { pct, fetchedAt: now };
    return pct;
  } catch (_err) {
    return 0;
  }
}

async function fetchAndCalculateMetrics(
  symbol,
  country,
  paramDefs = null,
  adrDays = 20,
  liquidityDays = 20,
  uiConfig = {},
) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CONFIG.FETCH_TIMEOUT_MS);

  try {
    let ticker = symbol;
    if (country === "IN" && !symbol.endsWith(".NS") && !symbol.endsWith(".BO") && !symbol.startsWith("^")) {
      ticker = `${symbol}.NS`;
    }

    const maxDays = uiConfig?.autoCalculateStage !== false
      ? Math.max(adrDays, liquidityDays, 250)
      : Math.max(adrDays, liquidityDays);
    let range = "1mo";
    if (maxDays > 20) range = "3mo";
    if (maxDays > 60) range = "6mo";
    if (maxDays >= 120) range = "1y";

    // Fetch Data (Consolidating everything into the v8/chart API which is currently WORKING and bypasses 401s)
    let url = `${CONFIG.YAHOO_FINANCE_URL}${ticker}?range=${range}&interval=1d`;
    console.log(`[Sync] Fetching historical data for ${symbol} via primary URL...`);
    let response = await fetch(url, { 
       signal: controller.signal,
       headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });

    if (response.status === 429) {
      const fallbackUrl = `https://query2.finance.yahoo.com/v8/finance/chart/${ticker}?range=${range}&interval=1d`;
      console.warn(`[Sync] Primary query returned 429 for ${symbol}. Failing over to query2...`);
      response = await fetch(fallbackUrl, { 
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
      });
    }

    clearTimeout(timeoutId);

    if (!response.ok) {
      if (response.status === 404) {
        return { isInvalid: true, name: "" };
      }
      throw new Error(`Data fetch error! status: ${response.status}`);
    }
    const data = await response.json();
    const result = data.chart?.result?.[0];
    const meta = result?.meta || {};

    if (
      !result ||
      !result.indicators ||
      !result.indicators.quote ||
      !result.indicators.quote[0]
    ) {
      return { isInvalid: true, name: meta.longName || meta.shortName || "" };
    }

    const companyName = meta.longName || meta.shortName || "";

    const quotes = result.indicators.quote[0];
    const adjCloses = result.indicators.adjclose?.[0]?.adjclose || [];
    const timestamps = result.timestamp || [];
    const highs = quotes.high || [];
    const lows = quotes.low || [];
    const closes = quotes.close || [];
    const volumes = quotes.volume || [];

    // Filter and build historical bars with timestamps for sorting
    let rawBars = [];
    for (let i = 0; i < timestamps.length; i++) {
        let closeVal = null;
        if (adjCloses[i] !== null && adjCloses[i] !== undefined && adjCloses[i] > 0) {
          closeVal = adjCloses[i];
        } else if (closes[i] !== null && closes[i] !== undefined && closes[i] > 0) {
          closeVal = closes[i];
        }

        const rawClose = (closes[i] !== null && closes[i] !== undefined && closes[i] > 0) ? closes[i] : closeVal;

        if (timestamps[i] != null && closeVal != null && closeVal > 0) {
          const highVal = (highs[i] != null && highs[i] > 0) ? highs[i] : closeVal;
          const lowVal = (lows[i] != null && lows[i] > 0) ? lows[i] : closeVal;
          const volumeVal = (volumes[i] != null && volumes[i] >= 0) ? volumes[i] : 0;

          rawBars.push({
            timestamp: timestamps[i],
            high: highVal,
            low: lowVal,
            close: closeVal,
            rawClose: rawClose,
            volume: volumeVal,
          });
        }
    }

    if (rawBars.length === 0) return null;

    // Strict chronological sort: Oldest -> Newest
    const validDays = rawBars.sort((a, b) => a.timestamp - b.timestamp);

    let totalAdR = 0;

    const adrPeriod = validDays.slice(-adrDays);
    adrPeriod.forEach((day) => {
      const dailyRangePct = ((day.high - day.low) / day.low) * 100;
      totalAdR += dailyRangePct;
    });

    // Liquidity: compute per-day turnover (volume × unadjusted close), then average
    // Using unadjusted close because Yahoo Finance volume data is NOT split-adjusted
    const liqPeriod = validDays.slice(-liquidityDays);
    let totalTurnover = 0;
    liqPeriod.forEach((day) => {
      totalTurnover += day.volume * day.rawClose;
    });

    const avgAdr = adrPeriod.length > 0 ? totalAdR / adrPeriod.length : 0;
    const liquidityValue = liqPeriod.length > 0 ? totalTurnover / liqPeriod.length : 0;
    const lastClosePrice = validDays[validDays.length - 1].close;

    // Synthesize quote metrics from the latest bars to avoid redundant ?range=5d network calls
    const lastBar = validDays[validDays.length - 1];
    const prevBar = validDays.length >= 2 ? validDays[validDays.length - 2] : null;
    const currentPrice = lastBar ? Number(lastBar.close.toFixed(2)) : undefined;
    const previousClose = prevBar ? Number(prevBar.close.toFixed(2)) : currentPrice;
    let dailyChangePct = 0;
    let isAdvancing = true;
    if (currentPrice !== undefined && previousClose && previousClose > 0) {
      const diff = currentPrice - previousClose;
      dailyChangePct = Number(((diff / previousClose) * 100).toFixed(2));
      isAdvancing = diff >= 0;
    }

    const adrMatch = getActualParamKeyAndDef(paramDefs, "adr", "adr", country);
    const liqMatch = getActualParamKeyAndDef(
      paramDefs,
      "liquidity",
      "liquidity",
      country,
    );

    let formattedAdr = "";
    let formattedLiquidity = "";

    const adrDef = adrMatch.def;
    const liqDef = liqMatch.def;

    // --- ADR MAPPING ---
    formattedAdr = mapAdrBucket(avgAdr, adrDef);

    // --- LIQUIDITY MAPPING ---
    formattedLiquidity = mapLiquidityBucket(liquidityValue, liqDef, country);

    // --- MOVING AVERAGES MAPPING ---
    const maMatch = getActualParamKeyAndDef(paramDefs, "movingAverages", "Moving Averages", country);
    const maBucket = mapMovingAverageBucket(validDays.map(d => d.close), lastClosePrice);

    // --- RELATIVE STRENGTH (RS) MAPPING ---
    const rsMatch = getActualParamKeyAndDef(paramDefs, "rs", "rs", country);
    let rsCategory = "Neutral";
    // For fresh IPOs (<20 trading days), keep RS as Neutral to avoid skewed comparison against multi-month benchmark
    if (validDays.length >= 20) {
      const timeframe = uiConfig?.rsTimeframe || "3mo";
      // Map RS timeframe to approximate trading days
      const rsTradingDays = { '1mo': 21, '3mo': 63, '6mo': 126, '1y': 252 };
      const rsWindow = rsTradingDays[timeframe] || 63;
      // Slice only the RS timeframe window from the end of validDays
      const rsDays = validDays.slice(-Math.min(rsWindow, validDays.length));
      const firstClose = rsDays[0].close;
      const lastClose = rsDays[rsDays.length - 1].close;
      const stockPct = firstClose > 0 ? ((lastClose - firstClose) / firstClose) * 100 : 0;
      const benchPct = await getCachedBenchmarkReturn(country, timeframe);
      const { category } = calculateStockRsCategory(stockPct, benchPct, uiConfig || {});
      rsCategory = category;
    }

    // --- STAGE MAPPING (Stan Weinstein Stage Analysis) ---
    const stageMatch = getActualParamKeyAndDef(paramDefs, "stage", "Stage", country);
    let stageCategory = "";
    if (uiConfig?.autoCalculateStage !== false && validDays.length >= 200) {
      const stageResult = evaluateStageFromCandles(symbol, validDays);
      if (stageResult.status === "SUCCESS" && stageResult.mappedOption) {
        stageCategory = stageResult.mappedOption;
      }
    }

    // --- VCP TIGHTNESS MAPPING ---
    const vcpResult = evaluateVCPTightnessFromCandles(validDays);
    const vcpCategory = vcpResult.category;
    const vcpDisplayText = vcpResult.displayText;
    const isTightVCP = vcpResult.isTight;

    // --- IPO TAG MAPPING ---
    const ipoResult = evaluateIPOTag(symbol, validDays);
    const isYoungIPO = ipoResult.isYoungIPO;
    const isRecentListing = validDays.length >= 180 ? false : ipoResult.isRecentListing;

    // --- IPO BASE PATTERN MAPPING ---
    const ipoBaseResult = evaluateIPOBase(symbol, validDays);
    const isIPOBase = ipoBaseResult.isIPOBase;

    console.log(`[Sync] Computed for ${symbol}: ADR=${formattedAdr}, Liquidity=${formattedLiquidity}, MAs=${maBucket}, RS=${rsCategory}, Stage=${stageCategory}, VCP=${vcpDisplayText}, YoungIPO=${isYoungIPO}, RecentListing=${isRecentListing}, IPOBase=${isIPOBase}`);

    return {
      currentPrice,
      previousClose,
      dailyChangePct,
      isAdvancing,
      adr: formattedAdr,
      liquidity: formattedLiquidity,
      movingAverages: maBucket,
      rs: rsCategory,
      stage: stageCategory,
      vcp_tightness: vcpCategory,
      vcp_tightness_display: vcpDisplayText,
      isTightVCP: isTightVCP,
      isYoungIPO: isYoungIPO,
      isRecentListing: isRecentListing,
      isIPOBase: isIPOBase,
      name: companyName,
      isInvalid: false,
      adrKey: adrMatch.key,
      liquidityKey: liqMatch.key,
      movingAveragesKey: maMatch.key,
      rsKey: rsMatch.key,
      stageKey: stageMatch.key,
      turnoverCr: country === "IN" ? liquidityValue / 10000000 : liquidityValue / 1000000,
      liquidityValue: liquidityValue,
    };
  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
}

async function updateStorageWithMetrics(updates) {
  return new Promise((resolve) => {
    chrome.storage.local.get(["trading_app_data"], (result) => {
      const db = result.trading_app_data;
      if (!db || !db.weeks) {
        resolve();
        return;
      }

      let dataChanged = false;

      // Ensure system tags exist in uiConfig.tags
      if (!db.uiConfig) db.uiConfig = {};
      if (!db.uiConfig.tags) db.uiConfig.tags = [];
      ["Young IPO", "Recent Listing", "IPO Base", "AI:Tight VCP"].forEach(t => {
        if (!db.uiConfig.tags.includes(t)) {
          db.uiConfig.tags.push(t);
          dataChanged = true;
        }
      });

      updates.forEach(({ symbol, country, weekKey, metrics }) => {
        if (!db.weeks) db.weeks = {};
        if (!db.weeks[country]) db.weeks[country] = {};
        if (!db.weeks[country][weekKey]) db.weeks[country][weekKey] = { stocks: {} };
        const weekData = db.weeks[country][weekKey];
        if (!weekData.stocks) weekData.stocks = {};
        if (!weekData.stocks[symbol]) {
          weekData.stocks[symbol] = {
            symbol,
            sector: "",
            macroTheme: "",
            thematicVectors: [],
            businessScope: [],
            dependentIndustries: [],
            tradable: false,
            notes: "",
            tags: [],
            params: {},
            watchlists: [],
          };
          dataChanged = true;
        }

        const stock = weekData.stocks[symbol];
        stock.params = stock.params || {};
        if (metrics.turnoverCr !== undefined) stock.turnoverCr = metrics.turnoverCr;
        if (metrics.liquidityValue !== undefined) stock.liquidityVal = metrics.liquidityValue;
        if (metrics.currentPrice !== undefined) stock.currentPrice = metrics.currentPrice;
        if (metrics.previousClose !== undefined) stock.previousClose = metrics.previousClose;
        if (metrics.dailyChangePct !== undefined) stock.dailyChangePct = metrics.dailyChangePct;
        if (metrics.isAdvancing !== undefined) stock.isAdvancing = metrics.isAdvancing;

        const adrKey = metrics.adrKey || "adr";
        const liqKey = metrics.liquidityKey || "liquidity";
        const maKey = metrics.movingAveragesKey || "movingAverages";
        const rsKey = metrics.rsKey || "rs";
        const stageKey = metrics.stageKey || "stage";

          // Auto-apply Young IPO (<60d) or Recent Listing (60-250d)
          if (metrics.isYoungIPO) {
            const currentTags = stock.tags || [];
            if (!currentTags.includes("Young IPO")) {
              stock.tags = [...currentTags.filter(t => t !== "Recent Listing"), "Young IPO"];
              dataChanged = true;
            }
          } else if (metrics.isRecentListing) {
            const currentTags = stock.tags || [];
            if (!currentTags.includes("Recent Listing")) {
              stock.tags = [...currentTags.filter(t => t !== "Young IPO"), "Recent Listing"];
              dataChanged = true;
            }
          } else {
            // Clean up any legacy Recent Listing tag on established stocks
            const currentTags = stock.tags || [];
            if (currentTags.includes("Recent Listing") || currentTags.includes("Young IPO")) {
              stock.tags = currentTags.filter(t => t !== "Recent Listing" && t !== "Young IPO");
              dataChanged = true;
            }
          }

          // Auto-apply IPO Base tag if constructive IPO cup/recovery pattern detected
          if (metrics.isIPOBase) {
            const currentTags = stock.tags || [];
            if (!currentTags.includes("IPO Base")) {
              stock.tags = [...currentTags, "IPO Base"];
              dataChanged = true;
            }
          }

          // Auto-apply AI:Tight VCP tag if 10-day tightness is < 4%
          if (metrics.isTightVCP) {
            const currentTags = stock.tags || [];
            if (!currentTags.includes("AI:Tight VCP")) {
              stock.tags = [...currentTags, "AI:Tight VCP"];
              dataChanged = true;
            }
          }

          // Only update if changed
          if (
            stock.params[adrKey] !== metrics.adr ||
            stock.params[liqKey] !== metrics.liquidity ||
            stock.params[maKey] !== metrics.movingAverages ||
            stock.params[rsKey] !== metrics.rs ||
            (metrics.stage && stock.params[stageKey] !== metrics.stage) ||
            stock.params['vcp_tightness'] !== metrics.vcp_tightness ||
            stock.name !== metrics.name ||
            stock.isInvalid !== metrics.isInvalid
          ) {
            stock.params[adrKey] = metrics.adr;
            stock.params['adr'] = metrics.adr;
            stock.params[`${country.toLowerCase()}.adr`] = metrics.adr;

            stock.params[liqKey] = metrics.liquidity;
            stock.params['liquidity'] = metrics.liquidity;
            stock.params[`${country.toLowerCase()}.liquidity`] = metrics.liquidity;

            stock.params[maKey] = metrics.movingAverages;
            stock.params['movingAverages'] = metrics.movingAverages;

            stock.params[rsKey] = metrics.rs;
            stock.params['rs'] = metrics.rs;
            stock.params[`${country.toLowerCase()}.rs`] = metrics.rs;

            if (metrics.stage) {
              stock.params[stageKey] = metrics.stage;
              stock.params['stage'] = metrics.stage;
              stock.params[`${country.toLowerCase()}.stage`] = metrics.stage;
            }

            if (metrics.vcp_tightness) {
              stock.params['vcp_tightness'] = metrics.vcp_tightness;
              stock.params['vcpTightness'] = metrics.vcp_tightness;
              stock.params[`${country.toLowerCase()}.vcp_tightness`] = metrics.vcp_tightness;
              stock.params['vcp_tightness_display'] = metrics.vcp_tightness_display;
            }

            stock.name = metrics.name;
            stock.isInvalid = metrics.isInvalid;
            dataChanged = true;
          }



          // Mark stock as successfully synced today
          stock.lastSyncTime = Date.now();
          dataChanged = true;

          // Update the week-level timestamp whenever we process a successful sync
          weekData.lastUpdatedTime = Date.now();
      });

      console.log(`[Sync] Saving metrics changes to storage for ${updates.map(u => u.symbol).join(', ')}. dataChanged=${dataChanged}`);

      if (dataChanged) {
        db._lastModified = Date.now();
        chrome.storage.local.set({ trading_app_data: db }, () => {
          if (chrome.runtime.lastError) {
            console.error(
              "Background API Sync Failed - Storage Error:",
              chrome.runtime.lastError.message,
            );
          }
          resolve();
        });
      } else {
        resolve();
      }
    });
  });
}

const SECTOR_ALIASES = {
  "banking": "Banks",
  "bank": "Banks",
  "banks": "Banks",
  "it services": "IT",
  "information technology": "IT",
  "software": "IT",
  "software services": "IT",
  "pharmaceuticals": "Pharma",
  "pharmaceutical": "Pharma",
  "pharma": "Pharma",
  "automobile": "Auto",
  "automobiles": "Auto",
  "defense": "Defence",
  "defence": "Defence",
  "aerospace & defense": "Defence",
  "aerospace & defence": "Defence",
  "financial services": "Finance",
  "financial": "Finance",
  "oil & gas": "Oil Refinery",
  "refinery": "Oil Refinery",
  "metals": "Metals/Minerals",
  "minerals": "Metals/Minerals",
  "metals/minerals": "Metals/Minerals",
  "mining": "Metals/Minerals",
  "electricals": "Electricals",
  "electrical equipment": "Electricals",
  "construction": "Construction",
  "real estate": "Construction",
  "infrastructure": "Construction",
  "telecom": "Communications",
  "communications": "Communications",
  "telecommunications": "Communications"
};

function normalizeSectorName(name, existingSectors = []) {
  if (!name) return "Miscellaneous";
  const clean = name.trim().toLowerCase();
  
  // 1. Check alias dictionary
  if (SECTOR_ALIASES[clean]) {
    return SECTOR_ALIASES[clean];
  }
  
  // 2. Case-insensitive exact check in user's existing sectors
  const matchedSector = existingSectors.find(
    (s) => (s.name || "").toLowerCase() === clean
  );
  if (matchedSector) {
    return matchedSector.name || matchedSector;
  }
  
  // 3. Fallback: stem matching (plurals/singulars)
  const cleanStem = clean.replace(/s$/, ""); // remove plural 's'
  const matchedStem = existingSectors.find((s) => {
    const sClean = (s.name || "").toLowerCase().replace(/s$/, "");
    return sClean === cleanStem;
  });
  if (matchedStem) {
    return matchedStem.name || matchedStem;
  }
  
  // Return the original capitalized sector
  return name;
}

async function updateStorageWithSectors(mappings, country, weekKey) {
  return new Promise((resolve) => {
    chrome.storage.local.get(["trading_app_data"], (result) => {
      const db = result.trading_app_data;
      if (!db || !db.weeks) {
        resolve();
        return;
      }

      let dataChanged = false;
      let cacheChanged = false;
      
      if (!db.stockSectorCache) {
        db.stockSectorCache = {};
      }

      Object.entries(mappings).forEach(([symbol, valObj]) => {
        let resolvedSector = valObj?.sector;
        if (!resolvedSector) return;

        const symUpper = symbol.toUpperCase();
        if (db.stockSectorCache[symUpper] !== resolvedSector) {
          db.stockSectorCache[symUpper] = resolvedSector;
          cacheChanged = true;
        }

        const weekData = db.weeks[country]?.[weekKey];
        if (weekData && weekData.stocks && weekData.stocks[symbol]) {
          const stock = weekData.stocks[symbol];
          
          // Update sector if currently unset/empty
          if (resolvedSector && !stock.sector) {
            // Normalize resolved sector name using aliases & user's configuration
            db.uiConfig = db.uiConfig || {};
            db.uiConfig.sectors = db.uiConfig.sectors || [];
            
            resolvedSector = normalizeSectorName(resolvedSector, db.uiConfig.sectors);
            
            stock.sector = resolvedSector;
            dataChanged = true;

            // Register sector in config if missing
            const existingSector = db.uiConfig.sectors.find(
              (s) => (s.name || "").toLowerCase() === resolvedSector.toLowerCase()
            );

            if (!existingSector) {
              const newSector = { name: resolvedSector, countries: [country] };
              db.uiConfig.sectors.push(newSector);
              if (Array.isArray(db.sectors)) {
                db.sectors.push(newSector);
              }
            } else {
              existingSector.countries = existingSector.countries || [];
              if (!existingSector.countries.includes(country)) {
                existingSector.countries.push(country);
                if (Array.isArray(db.sectors)) {
                  const legacySector = db.sectors.find(
                    (s) => (s.name || "").toLowerCase() === resolvedSector.toLowerCase()
                  );
                  if (legacySector) {
                    legacySector.countries = legacySector.countries || [];
                    if (!legacySector.countries.includes(country)) {
                      legacySector.countries.push(country);
                    }
                  }
                }
              }
            }
          }
        }
      });

      if (dataChanged || cacheChanged) {
        db._lastModified = Date.now();
        chrome.storage.local.set({ trading_app_data: db }, resolve);
      } else {
        resolve();
      }
    });
  });
}

async function triggerBackgroundSectorClassification(updates) {
  chrome.storage.local.get(["trading_app_data"], async (result) => {
    const db = result.trading_app_data;
    if (!db || !db.weeks) return;
    
    const uiConfig = db.uiConfig || {};
    const autoIdentify = uiConfig.autoIdentifySectors !== false;
    if (!autoIdentify) return;
    
    const localResolvedMappingsByGroup = {}; // keyed by `country_weekKey`

    updates.forEach(({ symbol, country, weekKey }) => {
      const weekData = db.weeks[country]?.[weekKey];
      const stock = weekData?.stocks?.[symbol];
      if (stock && !stock.sector) {
        const symUpper = symbol.toUpperCase();
        // 1. Try global cache first
        const cachedSector = db.stockSectorCache?.[symUpper];
        if (cachedSector) {
          const groupKey = `${country}_${weekKey}`;
          if (!localResolvedMappingsByGroup[groupKey]) {
            localResolvedMappingsByGroup[groupKey] = {};
          }
          localResolvedMappingsByGroup[groupKey][symbol] = {
            sector: cachedSector
          };
          console.log(`[Sync] Cache resolved sector for ${symbol}: ${cachedSector}`);
        } else {
          // 2. Try local stockMetadata JSON lookup
          const localMeta = stockMetadata[country]?.[symUpper];
          if (localMeta && localMeta.sector) {
            const groupKey = `${country}_${weekKey}`;
            if (!localResolvedMappingsByGroup[groupKey]) {
              localResolvedMappingsByGroup[groupKey] = {};
            }
            localResolvedMappingsByGroup[groupKey][symbol] = {
              sector: localMeta.sector
            };
            console.log(`[Sync] Locally resolved sector for ${symbol}: ${localMeta.sector}`);
          }
        }
      }
    });

    // Save any locally resolved sector mappings immediately
    for (const [groupKey, mappings] of Object.entries(localResolvedMappingsByGroup)) {
      const [country, weekKey] = groupKey.split("_");
      await updateStorageWithSectors(mappings, country, weekKey);
      chrome.runtime.sendMessage({ action: "SECTORS_UPDATED" }).catch(() => {});
    }
  });
}



