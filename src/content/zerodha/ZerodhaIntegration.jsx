import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import ZerodhaHeaderDock from './ZerodhaHeaderDock';
import ZerodhaWatchlistPanel from './ZerodhaWatchlistPanel';
import ZerodhaContextMenu from './ZerodhaContextMenu';
import { extractKiteSymbol, switchKiteSymbol, isZerodhaChartWindow, extractKiteLiveChartQuote, warmKiteInstruments } from './kiteSymbolNavigator';
import { getSundayOfWeek, getLocalDateString, getLatestWeekKey } from '../../utils/weekHelpers';
import { saveData } from '../../services/storage';

const isExtension = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;

const safeStorage = {
  get: (keys, callback) => {
    if (isExtension) {
      try {
        chrome.storage.local.get(keys, callback);
      } catch (_e) {
        console.warn('[ZerodhaIntegration] Chrome storage unavailable, falling back to localStorage');
      }
    } else {
      const result = {};
      const keyList = Array.isArray(keys) ? keys : [keys];
      keyList.forEach((k) => {
        const val = localStorage.getItem(k);
        if (val) {
          try {
            result[k] = JSON.parse(val);
          } catch {
            result[k] = val;
          }
        }
      });
      if (callback) callback(result);
    }
  },
  set: (items, callback) => {
    if (isExtension) {
      try {
        chrome.storage.local.set(items, () => {
          if (chrome.runtime.lastError) {
            console.error('[ZerodhaIntegration] Storage set error:', chrome.runtime.lastError);
            if (callback) callback(chrome.runtime.lastError);
          } else if (callback) {
            callback(null);
          }
        });
      } catch (_e) {
        console.warn('[ZerodhaIntegration] Chrome storage unavailable');
      }
    } else {
      try {
        Object.entries(items).forEach(([k, v]) => localStorage.setItem(k, JSON.stringify(v)));
        if (callback) callback(null);
      } catch (err) {
        if (callback) callback(err);
      }
    }
  },
};

const cleanKiteSym = (val = '') =>
  String(val || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').trim().toUpperCase();

const baseKiteSym = (val = '') =>
  cleanKiteSym(val).replace(/-(SM|BE|ST|BZ|EQ)$/i, '');

const isSameKiteSymbol = (a, b) => {
  const ca = cleanKiteSym(a);
  const cb = cleanKiteSym(b);
  if (!ca || !cb) return false;
  return ca === cb || baseKiteSym(ca) === baseKiteSym(cb);
};

export default function ZerodhaIntegration() {
  const [isChart, setIsChart] = useState(() => isZerodhaChartWindow());
  const [appData, setAppData] = useState(null);
  const appDataRef = useRef(appData);
  appDataRef.current = appData;
  const [activeSymbol, setActiveSymbol] = useState(() => extractKiteSymbol() || 'SONACOMS');
  const [region] = useState('IN');
  const [selectedDate, setSelectedDate] = useState(() => {
    try {
      const saved = localStorage.getItem('tc_zerodha_selected_date');
      if (saved) return saved;
    } catch (_e) {}
    return getLocalDateString(new Date());
  });
  const [selectedWatchlist, setSelectedWatchlist] = useState('ALL');
  const selectedWatchlistRef = useRef(selectedWatchlist);
  selectedWatchlistRef.current = selectedWatchlist;

  const handleDateChange = useCallback((newDate) => {
    if (!newDate) return;
    setSelectedDate(newDate);
    try {
      localStorage.setItem('tc_zerodha_selected_date', newDate);
    } catch (_e) {}
  }, []);

  const [headerPortalNode, setHeaderPortalNode] = useState(null);
  const [visibleStocks, setVisibleStocks] = useState([]);

  // Check chart window status on single page app navigation
  useEffect(() => {
    const handleUrl = () => {
      setIsChart(isZerodhaChartWindow());
    };
    window.addEventListener('popstate', handleUrl);
    window.addEventListener('hashchange', handleUrl);
    const interval = setInterval(handleUrl, 500);
    return () => {
      window.removeEventListener('popstate', handleUrl);
      window.removeEventListener('hashchange', handleUrl);
      clearInterval(interval);
    };
  }, []);

  // Warm live Zerodha NSE/BSE instruments master in background when entering Chart Mode
  useEffect(() => {
    if (isChart) {
      warmKiteInstruments();
    }
  }, [isChart]);

  // Guards to prevent background URL poll from overriding user's intentional keyboard/click navigation
  const lastUserNavigatedSymbolRef = useRef(null);
  const lastUserNavigatedTimeRef = useRef(0);
  const handleDeleteStockRef = useRef(null);

  // Setup Edit Modal state
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingStock, setEditingStock] = useState(null);
  const [editSector, setEditSector] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editTradable, setEditTradable] = useState(false);
  const [editTags, setEditTags] = useState([]);
  const [newTagInput, setNewTagInput] = useState('');

  // Context Menu state
  const [contextMenu, setContextMenu] = useState({
    isOpen: false,
    x: 0,
    y: 0,
    stock: null,
    weekKey: null,
    initialSubmenu: null,
  });

  // Live quotes cache shared across Watchlist and Header Dock
  const [liveQuotes, setLiveQuotes] = useState({});

  const weekKey = useMemo(() => {
    if (!selectedDate) return getSundayOfWeek(getLocalDateString(new Date()));
    const regionBucket = appData?.weeks?.[region] || appData?.weeks;
    if (regionBucket && regionBucket[selectedDate]) {
      return selectedDate;
    }
    return getSundayOfWeek(selectedDate);
  }, [selectedDate, appData, region]);

  // Align selectedDate with latest week in appData if user has not explicitly navigated
  useEffect(() => {
    if (!appData?.weeks) return;
    const regionBucket = appData.weeks[region] || appData.weeks;
    const latestWeek = getLatestWeekKey(regionBucket);
    if (!latestWeek) return;
    try {
      const saved = localStorage.getItem('tc_zerodha_selected_date');
      if (!saved || (!regionBucket[saved] && getSundayOfWeek(saved) !== latestWeek && !regionBucket[getSundayOfWeek(saved)])) {
        setSelectedDate(latestWeek);
      }
    } catch (_e) {}
  }, [appData, region]);

  // Load initial appData from storage
  const loadData = useCallback(() => {
    safeStorage.get('trading_app_data', (res) => {
      if (res?.trading_app_data) {
        setAppData(res.trading_app_data);
        appDataRef.current = res.trading_app_data;
      }
    });
  }, []);

  useEffect(() => {
    loadData();

    if (isExtension) {
      const handleStorageChange = (changes, area) => {
        if (area === 'local' && changes.trading_app_data?.newValue) {
          setAppData(changes.trading_app_data.newValue);
          appDataRef.current = changes.trading_app_data.newValue;
        }
      };
      chrome.storage.onChanged.addListener(handleStorageChange);
      return () => chrome.storage.onChanged.removeListener(handleStorageChange);
    }
  }, [loadData]);

  // Track Kite Active Symbol from URL, Title, and Search navigation (0ms two-way sync)
  useEffect(() => {
    const checkSymbol = () => {
      const sym = extractKiteSymbol();
      if (!sym) return;

      // If user recently clicked a stock inside TradeClarity, wait only until the URL catches up to that clicked symbol
      if (Date.now() - lastUserNavigatedTimeRef.current < 3500) {
        if (lastUserNavigatedSymbolRef.current) {
          if (!isSameKiteSymbol(sym, lastUserNavigatedSymbolRef.current)) {
            // URL has not yet caught up to what the user clicked in TradeClarity
            return;
          }
        }
      }

      if (!isSameKiteSymbol(sym, activeSymbol)) {
        setActiveSymbol(sym);
      }
    };

    checkSymbol();
    const interval = setInterval(checkSymbol, 800);

    const titleEl = document.querySelector('title');
    let observer = null;
    if (titleEl) {
      observer = new MutationObserver(checkSymbol);
      observer.observe(titleEl, { childList: true });
    }

    // Intercept pushState & replaceState to detect Zerodha's search bar symbol navigation with 0ms latency
    const origPushState = history.pushState;
    const origReplaceState = history.replaceState;
    history.pushState = function (...args) {
      const res = origPushState.apply(this, args);
      window.dispatchEvent(new Event('tc:urlchange'));
      return res;
    };
    history.replaceState = function (...args) {
      const res = origReplaceState.apply(this, args);
      window.dispatchEvent(new Event('tc:urlchange'));
      return res;
    };

    window.addEventListener('tc:urlchange', checkSymbol);
    window.addEventListener('popstate', checkSymbol);

    return () => {
      clearInterval(interval);
      if (observer) observer.disconnect();
      history.pushState = origPushState;
      history.replaceState = origReplaceState;
      window.removeEventListener('tc:urlchange', checkSymbol);
      window.removeEventListener('popstate', checkSymbol);
    };
  }, [activeSymbol]);

  // Synchronize real-time LTP and % change directly from Kite's chart on screen
  useEffect(() => {
    const handleBridgeQuote = (e) => {
      const detail = e.detail;
      if (!detail || typeof detail.price !== 'number' || detail.price <= 0) return;
      const clean = (activeSymbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
      if (!clean) return;

      setLiveQuotes((prev) => {
        const existing = prev[clean] || {};
        if (existing.currentPrice === detail.price && existing.dailyChangePct === detail.changePct) {
          return prev;
        }
        return {
          ...prev,
          [clean]: {
            ...existing,
            symbol: clean,
            currentPrice: detail.price,
            priceDiff: detail.diff,
            dailyChangePct: detail.changePct,
            isAdvancing: detail.changePct >= 0,
          },
        };
      });
    };

    document.addEventListener('tc_zerodha_quote_update', handleBridgeQuote);

    // Fast DOM inspection fallback (legend C <price> <change> (<pct>%), buy button, etc.)
    const pollQuote = () => {
      const quote = extractKiteLiveChartQuote();
      if (quote && quote.currentPrice > 0) {
        const clean = (activeSymbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
        if (!clean) return;

        setLiveQuotes((prev) => {
          const existing = prev[clean] || {};
          if (existing.currentPrice === quote.currentPrice && existing.dailyChangePct === quote.dailyChangePct) {
            return prev;
          }
          return {
            ...prev,
            [clean]: {
              ...existing,
              symbol: clean,
              currentPrice: quote.currentPrice,
              priceDiff: quote.priceDiff,
              dailyChangePct: quote.dailyChangePct,
              isAdvancing: quote.isAdvancing,
            },
          };
        });
      }
    };

    const interval = setInterval(pollQuote, 1000);
    pollQuote();

    return () => {
      document.removeEventListener('tc_zerodha_quote_update', handleBridgeQuote);
      clearInterval(interval);
    };
  }, [activeSymbol]);

  // Stocks in current week's bucket
  const currentWeekStocksList = useMemo(() => {
    if (!appData?.weeks) return [];
    const regionBucket = appData.weeks[region] || appData.weeks;
    const stocksMap = regionBucket?.[weekKey]?.stocks || {};
    const customOrder = regionBucket?.[weekKey]?.customOrder || [];

    let list = Object.values(stocksMap);
    if (Array.isArray(customOrder) && customOrder.length > 0) {
      list.sort((a, b) => {
        const idxA = customOrder.indexOf(a.symbol);
        const idxB = customOrder.indexOf(b.symbol);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        return (a.symbol || '').localeCompare(b.symbol || '');
      });
    }
    return list;
  }, [appData, region, weekKey]);

  // Stock data for active symbol in current week (or across weeks if from another watchlist/week)
  const activeStockData = useMemo(() => {
    if (!appData?.weeks || !activeSymbol) return null;
    const regionBucket = appData.weeks[region] || appData.weeks;
    const cleanActive = cleanKiteSym(activeSymbol);

    // 1. Check weekKey stocks first
    const stocksMap = regionBucket?.[weekKey]?.stocks || {};
    if (stocksMap[activeSymbol]) return stocksMap[activeSymbol];
    if (stocksMap[cleanActive]) return stocksMap[cleanActive];
    const inCurrentWeek =
      Object.values(stocksMap).find((s) => cleanKiteSym(s?.symbol) === cleanActive) ||
      Object.values(stocksMap).find((s) => isSameKiteSymbol(s?.symbol, cleanActive));
    if (inCurrentWeek) return inCurrentWeek;

    // 2. Search across ALL other weeks in regionBucket
    for (const wk of Object.keys(regionBucket)) {
      if (wk !== weekKey && regionBucket[wk]?.stocks) {
        for (const k of Object.keys(regionBucket[wk].stocks)) {
          if (isSameKiteSymbol(k, cleanActive)) {
            return regionBucket[wk].stocks[k];
          }
        }
      }
    }
    return null;
  }, [appData, region, weekKey, activeSymbol]);

  // Global Arrow Keys Navigation & Quick Shortcuts (W: Watchlists, S: Sector)
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Don't intercept if context menu is open, user is typing in any text box, or modal is open
      if (contextMenu.isOpen) return;

      const activeEl = document.activeElement?.shadowRoot?.activeElement || document.activeElement;
      const targetEl = e.target?.shadowRoot?.activeElement || e.target;
      const tag = activeEl?.tagName || targetEl?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        activeEl?.isContentEditable ||
        targetEl?.isContentEditable ||
        isEditModalOpen
      ) {
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      const navList = visibleStocks.length > 0 ? visibleStocks : currentWeekStocksList;

      // Quick Delete Shortcut: 'Delete' or 'Backspace' removes the active stock from watchlist
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (activeSymbol && handleDeleteStockRef.current) {
          e.preventDefault();
          e.stopPropagation();
          handleDeleteStockRef.current(activeSymbol, weekKey, selectedWatchlistRef.current);
          return;
        }
      }

      const key = e.key.toLowerCase();

      // Quick Shortcuts: 'W' for Watchlist management, 'S' for Sector assignment
      if (key === 'w' || key === 's') {
        const cleanActive = (activeSymbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
        const targetStock = activeStockData || navList.find((s) => {
          const sym = (s.symbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
          return sym === cleanActive;
        }) || (activeSymbol ? { symbol: activeSymbol } : navList[0]);

        if (targetStock) {
          e.preventDefault();
          e.stopPropagation();

          const clean = (targetStock.symbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
          const rowEl = document.getElementById(`tc-stock-row-${clean}`) || document.getElementById(`tc-stock-row-${targetStock.symbol}`);
          const rect = rowEl?.getBoundingClientRect();

          const posX = rect ? Math.max(10, rect.left - 240) : Math.max(10, window.innerWidth - 380);
          const posY = rect ? Math.min(rect.top, window.innerHeight - 300) : 150;

          setContextMenu({
            isOpen: true,
            x: posX,
            y: posY,
            stock: targetStock,
            weekKey,
            initialSubmenu: key === 'w' ? 'watchlist' : 'sector',
          });
          return;
        }
      }

      if (navList.length === 0) return;

      let direction = 0;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        direction = 1;
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        direction = -1;
      } else if (e.key === ' ' && !e.target?.closest('button')) {
        direction = 1;
      }

      if (direction !== 0) {
        e.preventDefault();
        e.stopPropagation();

        const cleanActive = cleanKiteSym(activeSymbol);
        let currentIdx = navList.findIndex((s) => cleanKiteSym(s.symbol) === cleanActive);
        if (currentIdx === -1) {
          currentIdx = navList.findIndex((s) => isSameKiteSymbol(s.symbol, cleanActive));
        }

        let nextIdx = 0;
        if (currentIdx !== -1) {
          nextIdx = (currentIdx + direction + navList.length) % navList.length;
        } else if (direction === -1) {
          nextIdx = navList.length - 1;
        }

        const nextStock = navList[nextIdx];
        if (nextStock && nextStock.symbol) {
          lastUserNavigatedSymbolRef.current = nextStock.symbol;
          lastUserNavigatedTimeRef.current = Date.now();
          setActiveSymbol(nextStock.symbol);
          switchKiteSymbol(nextStock.symbol, nextStock.exchange || 'NSE');
          // Auto scroll into view
          const el = document.getElementById(`tc-stock-row-${nextStock.symbol}`);
          if (typeof el?.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [currentWeekStocksList, visibleStocks, activeSymbol, activeStockData, isEditModalOpen, contextMenu.isOpen]);

  // Mount Header Dock Portal (appended to document.body so dock can be freely dragged anywhere on screen)
  useEffect(() => {
    let portalContainer = document.getElementById('trade-clarity-header-dock-container');

    if (!portalContainer) {
      portalContainer = document.createElement('div');
      portalContainer.id = 'trade-clarity-header-dock-container';
      portalContainer.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 0;
        height: 0;
        z-index: 99999;
        pointer-events: none;
      `;
      document.body.appendChild(portalContainer);
    }

    setHeaderPortalNode(portalContainer);

    return () => {
      if (portalContainer && portalContainer.parentNode) {
        portalContainer.parentNode.removeChild(portalContainer);
      }
    };
  }, []);

  // Handle selecting a stock from the watchlist
  const handleSelectStock = (stock) => {
    if (!stock?.symbol) return;
    lastUserNavigatedSymbolRef.current = stock.symbol;
    lastUserNavigatedTimeRef.current = Date.now();
    setActiveSymbol(stock.symbol);
    switchKiteSymbol(stock.symbol, stock.exchange || 'NSE');
  };

  // Reorder stocks via Drag & Drop
  const handleReorderStocks = (newOrderArray, targetWeekKey = null) => {
    const currentData = appDataRef.current || appData;
    if (!currentData) return;
    const updated = structuredClone(currentData);
    let targetWeeks = updated.weeks;
    if (updated.weeks?.US || updated.weeks?.IN) {
      if (!updated.weeks[region]) updated.weeks[region] = {};
      targetWeeks = updated.weeks[region];
    }
    const wk = targetWeekKey || weekKey;
    if (targetWeeks[wk]) {
      targetWeeks[wk].customOrder = newOrderArray;
      targetWeeks[wk].lastUpdatedTime = Date.now();
      updated._lastModified = Date.now();
      appDataRef.current = updated;
      setAppData(updated);
      safeStorage.set({ trading_app_data: updated });
      saveData(updated).catch(() => {});
    }
  };

  // Move stock to another section (sector/flag/tag) and reorder via Drag & Drop
  const handleMoveStockToSection = useCallback(
    (draggedSymbol, targetSection, newOrderArray, targetWeekKey = null) => {
      const currentData = appDataRef.current || appData;
      if (!draggedSymbol || !currentData) return;
      const clean = draggedSymbol.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
      const updated = structuredClone(currentData);
      let targetWeeks = updated.weeks;
      if (updated.weeks?.US || updated.weeks?.IN) {
        if (!updated.weeks[region]) updated.weeks[region] = {};
        targetWeeks = updated.weeks[region];
      }

      const wk = targetWeekKey || weekKey;
      if (!targetWeeks[wk]) {
        targetWeeks[wk] = { displayName: `Week of ${wk}`, stocks: {} };
      }
      if (!targetWeeks[wk].stocks) {
        targetWeeks[wk].stocks = {};
      }

      let stockKey = Object.keys(targetWeeks[wk].stocks).find(
        (k) => k.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase() === clean
      );

      if (!stockKey) {
        stockKey = clean;
        let cachedSector = updated.stockSectorCache?.[clean] || '';
        targetWeeks[wk].stocks[clean] = {
          symbol: clean,
          sector: cachedSector,
          tradable: false,
          notes: '',
          tags: [],
          watchlists: [],
          params: {},
        };
      }

      const foundStock = targetWeeks[wk].stocks[stockKey];

      // Apply section attribute update
      if (targetSection) {
        if (targetSection.grouping === 'sector') {
          foundStock.sector = targetSection.sector === 'Unassigned' ? '' : (targetSection.sector || '');
          if (updated.stockSectorCache) {
            updated.stockSectorCache[clean] = foundStock.sector;
          }
        } else if (targetSection.grouping === 'flag') {
          foundStock.flagColor = targetSection.flagColor === 'no_flag' ? null : targetSection.flagColor;
        } else if (targetSection.grouping === 'tag') {
          if (targetSection.tag && targetSection.tag !== 'no_tags') {
            const currentTags = Array.isArray(foundStock.tags) ? [...foundStock.tags] : [];
            if (!currentTags.includes(targetSection.tag)) {
              foundStock.tags = [targetSection.tag, ...currentTags];
            }
          }
        }
      }

      // Apply customOrder in target week
      if (Array.isArray(newOrderArray)) {
        targetWeeks[wk].customOrder = newOrderArray;
      }

      targetWeeks[wk].lastUpdatedTime = Date.now();
      updated._lastModified = Date.now();
      appDataRef.current = updated;
      setAppData(updated);

      safeStorage.set({ trading_app_data: updated });
      saveData(updated).catch(() => {});
    },
    [region, weekKey, appData]
  );

  // Extract all available watchlists comprehensively across appData and all stocks
  const allWatchlists = useMemo(() => {
    const map = new Map();
    if (Array.isArray(appData?.watchlists)) {
      appData.watchlists.forEach((w) => {
        if (typeof w === 'string') {
          map.set(w, { id: w, name: w });
        } else if (w && typeof w === 'object') {
          const id = w.id || w.name;
          const name = w.name || w.id;
          if (id) map.set(id, { id, name });
        }
      });
    }
    if (Array.isArray(appData?.uiConfig?.watchlists)) {
      appData.uiConfig.watchlists.forEach((w) => {
        if (typeof w === 'string') {
          if (!map.has(w)) map.set(w, { id: w, name: w });
        } else if (w && typeof w === 'object') {
          const id = w.id || w.name;
          const name = w.name || w.id;
          if (id && !map.has(id)) map.set(id, { id, name });
        }
      });
    }
    const weeksObj = appData?.weeks?.[region] || appData?.weeks || {};
    Object.values(weeksObj).forEach((wk) => {
      if (wk?.stocks) {
        Object.values(wk.stocks).forEach((st) => {
          if (Array.isArray(st.watchlists)) {
            st.watchlists.forEach((w) => {
              if (w && !map.has(w)) map.set(w, { id: w, name: w });
            });
          }
        });
      }
    });
    return Array.from(map.values());
  }, [appData, region]);

  // Extract all available tags comprehensively across appData and all stocks
  const allTags = useMemo(() => {
    const set = new Set();
    if (Array.isArray(appData?.uiConfig?.tags)) {
      appData.uiConfig.tags.forEach((t) => typeof t === 'string' && set.add(t));
    }
    if (Array.isArray(appData?.tags)) {
      appData.tags.forEach((t) => typeof t === 'string' && set.add(t));
    }
    const weeksObj = appData?.weeks?.[region] || appData?.weeks || {};
    Object.values(weeksObj).forEach((wk) => {
      if (wk?.stocks) {
        Object.values(wk.stocks).forEach((st) => {
          if (Array.isArray(st.tags)) {
            st.tags.forEach((t) => t && typeof t === 'string' && set.add(t));
          }
        });
      }
    });
    return Array.from(set).filter((t) => !t.toUpperCase().startsWith('AI:'));
  }, [appData, region]);

  // Extract all available sectors comprehensively across appData and all stocks
  const allSectors = useMemo(() => {
    const set = new Set();
    if (Array.isArray(appData?.sectors)) {
      appData.sectors.forEach((sec) => typeof sec === 'string' && sec.trim() && set.add(sec.trim()));
    }
    if (Array.isArray(appData?.uiConfig?.sectors)) {
      appData.uiConfig.sectors.forEach((sec) => typeof sec === 'string' && sec.trim() && set.add(sec.trim()));
    }
    if (appData?.stockSectorCache && typeof appData.stockSectorCache === 'object') {
      Object.values(appData.stockSectorCache).forEach((sec) => {
        if (typeof sec === 'string' && sec.trim()) set.add(sec.trim());
      });
    }
    const weeksObj = appData?.weeks?.[region] || appData?.weeks || {};
    Object.values(weeksObj).forEach((wk) => {
      if (wk?.stocks) {
        Object.values(wk.stocks).forEach((st) => {
          if (st?.sector && typeof st.sector === 'string' && st.sector.trim()) {
            set.add(st.sector.trim());
          }
        });
      }
    });
    if (set.size === 0) {
      ['Auto', 'Banking', 'Capital Goods', 'Chemicals', 'Consumer Durables', 'Energy', 'FMCG', 'Healthcare', 'IT', 'Metals', 'Pharma', 'Telecom'].forEach((s) => set.add(s));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [appData, region]);

  // Unified resilient stock updater targeted specifically to the active week
  const updateStockInAppData = useCallback(
    (symbol, updater, specificWeekKey = null) => {
      const currentData = appDataRef.current || appData;
      if (!symbol || !currentData) return;
      const clean = symbol.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
      const updated = structuredClone(currentData);
      let targetWeeks = updated.weeks;
      if (updated.weeks?.US || updated.weeks?.IN) {
        if (!updated.weeks[region]) updated.weeks[region] = {};
        targetWeeks = updated.weeks[region];
      }
      if (!targetWeeks) {
        updated.weeks = { [region]: {} };
        targetWeeks = updated.weeks[region];
      }

      // Determine the exact week to update
      const targetWeekKey = specificWeekKey || contextMenu.weekKey || weekKey;
      if (!targetWeeks[targetWeekKey]) {
        targetWeeks[targetWeekKey] = { displayName: `Week of ${targetWeekKey}`, stocks: {} };
      }
      if (!targetWeeks[targetWeekKey].stocks || typeof targetWeeks[targetWeekKey].stocks !== 'object') {
        targetWeeks[targetWeekKey].stocks = {};
      }

      // Locate stock in targetWeekKey
      let stockKey = Object.keys(targetWeeks[targetWeekKey].stocks).find(
        (k) => k.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase() === clean
      );

      // If stock not found in targetWeekKey, create it in targetWeekKey
      if (!stockKey) {
        stockKey = clean;
        let cachedSector = updated.stockSectorCache?.[clean] || '';
        let cachedName = '';
        let cachedNotes = '';
        let cachedTags = [];
        let cachedParams = {};

        // Borrow metadata from historical weeks if available
        for (const wk of Object.keys(targetWeeks)) {
          if (targetWeeks[wk]?.stocks) {
            for (const [k, st] of Object.entries(targetWeeks[wk].stocks)) {
              if (k.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase() === clean) {
                if (!cachedSector && st.sector) cachedSector = st.sector;
                if (!cachedName && st.name) cachedName = st.name;
                if (!cachedNotes && st.notes) cachedNotes = st.notes;
                if (cachedTags.length === 0 && Array.isArray(st.tags) && st.tags.length > 0) cachedTags = [...st.tags];
                if (Object.keys(cachedParams).length === 0 && st.params) cachedParams = { ...st.params };
                break;
              }
            }
          }
        }

        targetWeeks[targetWeekKey].stocks[stockKey] = {
          symbol: clean,
          name: cachedName,
          sector: cachedSector,
          tradable: false,
          notes: cachedNotes,
          tags: cachedTags,
          watchlists: [],
          params: cachedParams,
        };
      }

      const targetStock = targetWeeks[targetWeekKey].stocks[stockKey];
      updater(targetStock, targetWeeks[targetWeekKey], updated);

      targetWeeks[targetWeekKey].lastUpdatedTime = Date.now();
      updated._lastModified = Date.now();
      appDataRef.current = updated;
      setAppData(updated);

      safeStorage.set({ trading_app_data: updated });
      saveData(updated).catch(() => {});
    },
    [region, weekKey, contextMenu.weekKey, appData]
  );

  // Handle updating stock flag color
  const handleUpdateStockFlag = (symbol, flagColor, fromWeekKey = null) => {
    const targetWk = fromWeekKey || contextMenu.weekKey || weekKey;
    updateStockInAppData(
      symbol,
      (sObj) => {
        sObj.flagColor = flagColor;
        setContextMenu((prev) => (prev.stock?.symbol === symbol ? {
          ...prev,
          stock: { ...prev.stock, flagColor }
        } : prev));
      },
      targetWk
    );
  };

  // Open Edit Modal for a stock
  const handleOpenEditModal = (stock = null) => {
    const target = stock || activeStockData || { symbol: activeSymbol };
    setEditingStock(target);
    setEditSector(target.sector || '');
    setEditNotes(target.notes || '');
    setEditTradable(Boolean(target.tradable));
    setEditTags(Array.isArray(target.tags) ? [...target.tags] : []);
    setIsEditModalOpen(true);
  };

  // Save stock edits
  const handleSaveEditModal = () => {
    if (!editingStock?.symbol || !appData) return;
    const symbol = editingStock.symbol;
    const targetWk = contextMenu.weekKey || weekKey;
    updateStockInAppData(
      symbol,
      (currentStock) => {
        currentStock.sector = editSector;
        currentStock.notes = editNotes;
        currentStock.tradable = editTradable;
        currentStock.tags = editTags;
      },
      targetWk
    );
    setIsEditModalOpen(false);
  };

  // Quick Add Stock to Watchlist (supports optional direct symbol without prompt and binds to active watchlist)
  const handleAddStock = (customSymbol = null, targetWatchlist = null) => {
    let cleanSym = '';
    if (typeof customSymbol === 'string' && customSymbol.trim()) {
      cleanSym = customSymbol.trim().toUpperCase();
    } else {
      const symInput = prompt('Enter symbol to add to Weekly Watchlist (e.g. TATAMOTORS):');
      if (!symInput || !symInput.trim()) return;
      cleanSym = symInput.trim().toUpperCase();
    }

    const currentWl = targetWatchlist !== undefined && targetWatchlist !== null
      ? targetWatchlist
      : (selectedWatchlistRef.current || selectedWatchlist);

    const updated = structuredClone(appData || { weeks: {} });
    let targetWeeks = updated.weeks;
    if (updated.weeks?.US || updated.weeks?.IN) {
      if (!updated.weeks[region]) updated.weeks[region] = {};
      targetWeeks = updated.weeks[region];
    }
    if (!targetWeeks[weekKey]) targetWeeks[weekKey] = { displayName: `Week of ${weekKey}`, stocks: {} };

    const initialWatchlists = [];
    if (currentWl && currentWl !== 'ALL') {
      const matchedWl = allWatchlists.find((w) => w.id === currentWl || w.name === currentWl);
      const targetId = matchedWl?.id || currentWl;
      initialWatchlists.push(targetId);
    }

    if (!targetWeeks[weekKey].stocks[cleanSym]) {
      targetWeeks[weekKey].stocks[cleanSym] = {
        symbol: cleanSym,
        sector: updated.stockSectorCache?.[cleanSym] || 'Unassigned',
        tradable: false,
        notes: '',
        tags: [],
        watchlists: initialWatchlists,
        params: {},
      };
    } else if (currentWl && currentWl !== 'ALL') {
      // Stock exists in the week, ensure current watchlist is assigned so it shows up in active watchlist
      const sObj = targetWeeks[weekKey].stocks[cleanSym];
      if (!Array.isArray(sObj.watchlists)) sObj.watchlists = [];
      const matchedWl = allWatchlists.find((w) => w.id === currentWl || w.name === currentWl);
      const targetId = matchedWl?.id || currentWl;
      if (!sObj.watchlists.includes(targetId) && (!matchedWl?.name || !sObj.watchlists.includes(matchedWl.name))) {
        sObj.watchlists.push(targetId);
      }
    }

    // Append to customOrder if customOrder exists and doesn't contain symbol
    if (Array.isArray(targetWeeks[weekKey].customOrder)) {
      if (!targetWeeks[weekKey].customOrder.includes(cleanSym)) {
        targetWeeks[weekKey].customOrder.push(cleanSym);
      }
    }

    targetWeeks[weekKey].lastUpdatedTime = Date.now();
    updated._lastModified = Date.now();
    appDataRef.current = updated;

    safeStorage.set({ trading_app_data: updated }, () => {
      setAppData(updated);
      saveData(updated).catch(() => {});
      setActiveSymbol(cleanSym);
      switchKiteSymbol(cleanSym);
    });
  };

  // Create New Watchlist directly inside Kite integration
  const handleCreateWatchlist = (name, assignStockSymbol = null) => {
    if (!name || !name.trim()) return null;
    const trimmed = name.trim();
    const id = `wl_${Date.now()}`;

    const currentData = appDataRef.current || appData || {};
    const updated = structuredClone(currentData);
    const paramDefs = updated.paramDefinitions || {};
    const newWl = {
      id,
      name: trimmed,
      color: 'blue',
      isDefault: false,
      visibleParams: Object.keys(paramDefs),
      visibleFilters: Object.keys(paramDefs).filter((k) => paramDefs[k]?.filterable),
    };
    if (!Array.isArray(updated.watchlists)) {
      updated.watchlists = [];
    }

    // Check if name already exists
    const existing = updated.watchlists.find(
      (w) => (typeof w === 'string' ? w : w.name)?.toLowerCase() === trimmed.toLowerCase()
    );
    const finalId = existing ? (typeof existing === 'string' ? existing : existing.id) : id;
    if (!existing) {
      updated.watchlists.push(newWl);
    }

    if (assignStockSymbol) {
      const clean = assignStockSymbol.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
      let targetWeeks = updated.weeks;
      if (updated.weeks?.US || updated.weeks?.IN) {
        if (!updated.weeks[region]) updated.weeks[region] = {};
        targetWeeks = updated.weeks[region];
      }
      const wk = contextMenu.weekKey || weekKey;
      if (targetWeeks?.[wk]?.stocks?.[clean]) {
        const sObj = targetWeeks[wk].stocks[clean];
        if (!Array.isArray(sObj.watchlists)) sObj.watchlists = [];
        if (!sObj.watchlists.includes(finalId) && !sObj.watchlists.includes(trimmed)) {
          sObj.watchlists.push(finalId);
        }
      }
    }

    updated._lastModified = Date.now();
    appDataRef.current = updated;
    setAppData(updated);
    safeStorage.set({ trading_app_data: updated });
    saveData(updated).catch(() => {});

    setSelectedWatchlist(finalId);
    return finalId;
  };

  // Context Menu handlers
  const handleOpenContextMenu = (e, stock, fromWeekKey = null, fromWatchlist = null) => {
    setContextMenu({
      isOpen: true,
      x: e.clientX,
      y: e.clientY,
      stock,
      weekKey: fromWeekKey || weekKey,
      selectedWatchlist: fromWatchlist !== undefined && fromWatchlist !== null ? fromWatchlist : selectedWatchlistRef.current,
    });
  };

  const handleCloseContextMenu = () => {
    setContextMenu((prev) => ({
      ...prev,
      isOpen: false,
      weekKey: null,
      selectedWatchlist: null,
      initialSubmenu: null,
    }));
  };

  const handleSelectSector = (newSector) => {
    if (!contextMenu.stock?.symbol) return;
    const sym = contextMenu.stock.symbol;
    const clean = sym.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
    const trimmedSector = (newSector || '').trim();
    const targetWk = contextMenu.weekKey || weekKey;

    updateStockInAppData(
      sym,
      (sObj, _weekObj, rootAppData) => {
        sObj.sector = trimmedSector;
        if (rootAppData) {
          if (trimmedSector) {
            if (!Array.isArray(rootAppData.sectors)) rootAppData.sectors = [];
            if (!rootAppData.sectors.includes(trimmedSector)) {
              rootAppData.sectors.push(trimmedSector);
            }
          }
          if (!rootAppData.stockSectorCache) rootAppData.stockSectorCache = {};
          rootAppData.stockSectorCache[clean] = trimmedSector;
        }
      },
      targetWk
    );

    setContextMenu((prev) => (prev.stock?.symbol === sym ? {
      ...prev,
      stock: { ...prev.stock, sector: trimmedSector },
    } : prev));
    handleCloseContextMenu();
  };

  const handleToggleWatchlist = (wlId) => {
    if (!contextMenu.stock?.symbol) return;
    const sym = contextMenu.stock.symbol;
    const targetWk = contextMenu.weekKey || weekKey;
    updateStockInAppData(
      sym,
      (sObj) => {
        const wls = Array.isArray(sObj.watchlists) ? [...sObj.watchlists] : [];
        const matchedWl = allWatchlists.find((w) => w.id === wlId || w.name === wlId);
        const targetId = matchedWl?.id || wlId;
        const targetName = matchedWl?.name;

        const idx = wls.findIndex((x) => x === targetId || (targetName && x === targetName));
        if (idx !== -1) {
          wls.splice(idx, 1);
        } else {
          wls.push(targetId);
        }
        sObj.watchlists = wls;

        // Update active context menu stock immediately so checkmarks toggle live
        setContextMenu((prev) => (prev.stock?.symbol === sym ? {
          ...prev,
          stock: { ...prev.stock, watchlists: wls }
        } : prev));
      },
      targetWk
    );
    handleCloseContextMenu();
  };

  const handleToggleTag = (tag) => {
    if (!contextMenu.stock?.symbol) return;
    const sym = contextMenu.stock.symbol;
    const targetWk = contextMenu.weekKey || weekKey;
    updateStockInAppData(
      sym,
      (sObj) => {
        const tags = Array.isArray(sObj.tags) ? [...sObj.tags] : [];
        const idx = tags.indexOf(tag);
        if (idx !== -1) tags.splice(idx, 1);
        else tags.push(tag);
        sObj.tags = tags;

        setContextMenu((prev) => (prev.stock?.symbol === sym ? {
          ...prev,
          stock: { ...prev.stock, tags }
        } : prev));
      },
      targetWk
    );
    handleCloseContextMenu();
  };

  const handleToggleTradable = () => {
    if (!contextMenu.stock?.symbol) return;
    const sym = contextMenu.stock.symbol;
    const targetWk = contextMenu.weekKey || weekKey;
    updateStockInAppData(
      sym,
      (sObj) => {
        sObj.tradable = !sObj.tradable;

        setContextMenu((prev) => (prev.stock?.symbol === sym ? {
          ...prev,
          stock: { ...prev.stock, tradable: sObj.tradable }
        } : prev));
      },
      targetWk
    );
    handleCloseContextMenu();
  };

  const handleDeleteStock = useCallback(
    (targetSymbol, specificWeekKey = null, specificWatchlist = null) => {
      const symbol =
        (typeof targetSymbol === 'string' && targetSymbol) ||
        targetSymbol?.symbol ||
        contextMenu.stock?.symbol ||
        activeSymbol;
      if (!symbol) return;

      const currentWk = specificWeekKey || contextMenu.weekKey || weekKey;
      const targetWl = specificWatchlist !== undefined && specificWatchlist !== null
        ? specificWatchlist
        : (contextMenu.selectedWatchlist !== undefined && contextMenu.selectedWatchlist !== null
          ? contextMenu.selectedWatchlist
          : selectedWatchlistRef.current);

      const isWatchlistSpecific = Boolean(targetWl && targetWl !== 'ALL');
      const cleanTarget = symbol.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
      const cleanActive = (activeSymbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();

      const navList = visibleStocks.length > 0 ? visibleStocks : currentWeekStocksList;

      let nextStockToSelect = null;
      if (cleanActive === cleanTarget && navList.length > 1) {
        const currentIdx = navList.findIndex((s) => {
          const sym = (s.symbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
          return sym === cleanTarget;
        });
        if (currentIdx !== -1) {
          const nextIdx = currentIdx < navList.length - 1 ? currentIdx + 1 : currentIdx - 1;
          nextStockToSelect = navList[nextIdx];
        }
      }

      // Resiliently update and persist appData
      const currentData = appDataRef.current || appData;
      if (currentData) {
        const updated = structuredClone(currentData);
        let targetWeeks = updated.weeks;
        if (updated.weeks?.US || updated.weeks?.IN) {
          if (!updated.weeks[region]) updated.weeks[region] = {};
          targetWeeks = updated.weeks[region];
        }
        if (!targetWeeks) {
          updated.weeks = { [region]: {} };
          targetWeeks = updated.weeks[region];
        }

        // Determine candidate week keys (targeted week first, then search any other weeks)
        const weekKeysToCheck = [currentWk];
        if (targetWeeks && typeof targetWeeks === 'object') {
          Object.keys(targetWeeks).forEach((wk) => {
            if (!weekKeysToCheck.includes(wk)) weekKeysToCheck.push(wk);
          });
        }

        let modified = false;

        // Resolve matched watchlist ID and name for matching
        let matchedWlId = targetWl;
        let matchedWlName = targetWl;
        if (Array.isArray(updated.watchlists)) {
          const found = updated.watchlists.find((w) => w.id === targetWl || w.name === targetWl);
          if (found) {
            matchedWlId = found.id || targetWl;
            matchedWlName = found.name || targetWl;
          }
        }

        for (const wk of weekKeysToCheck) {
          const weekObj = targetWeeks[wk];
          if (!weekObj || !weekObj.stocks) continue;

          const matchingKeys = Object.keys(weekObj.stocks).filter((k) => {
            const cleanK = k.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
            return cleanK === cleanTarget || k === symbol;
          });

          if (matchingKeys.length === 0) continue;

          const isDefaultOrAll = !targetWl || targetWl === 'ALL' || targetWl === 'wl_default' || targetWl === 'Default Watchlist';

          if (isWatchlistSpecific && !isDefaultOrAll) {
            matchingKeys.forEach((k) => {
              const st = weekObj.stocks[k];
              let remainingWls = [];
              if (st && Array.isArray(st.watchlists)) {
                remainingWls = st.watchlists.filter(
                  (w) => w !== targetWl && w !== matchedWlId && w !== matchedWlName
                );
                st.watchlists = remainingWls;
              }
              // If the stock has no other watchlists left (or only belonged to this one), permanently delete it from the week
              if (remainingWls.length === 0) {
                delete weekObj.stocks[k];
                if (Array.isArray(weekObj.customOrder)) {
                  weekObj.customOrder = weekObj.customOrder.filter((s) => {
                    const sc = (s || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
                    return s !== symbol && sc !== cleanTarget;
                  });
                }
              }
              modified = true;
            });
          } else {
            // Permanently remove the stock from this week
            matchingKeys.forEach((k) => {
              delete weekObj.stocks[k];
              modified = true;
            });
            if (Array.isArray(weekObj.customOrder)) {
              weekObj.customOrder = weekObj.customOrder.filter((s) => {
                const sc = (s || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
                return s !== symbol && sc !== cleanTarget;
              });
            }
          }

          weekObj.lastUpdatedTime = Date.now();
          if (wk === currentWk && modified) break;
        }

        if (modified) {
          updated._lastModified = Date.now();
          appDataRef.current = updated;
          setAppData(updated);

          safeStorage.set({ trading_app_data: updated });
          saveData(updated).catch(() => {});
        }
      }

      if (cleanActive === cleanTarget) {
        if (nextStockToSelect && nextStockToSelect.symbol) {
          lastUserNavigatedSymbolRef.current = nextStockToSelect.symbol;
          lastUserNavigatedTimeRef.current = Date.now();
          setActiveSymbol(nextStockToSelect.symbol);
          switchKiteSymbol(nextStockToSelect.symbol);
          const el = document.getElementById(`tc-stock-row-${nextStockToSelect.symbol}`);
          if (typeof el?.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        } else {
          // If no adjacent stock in current list, select first remaining stock from current week if available
          const remaining = (navList || []).find((s) => {
            const sym = (s.symbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
            return sym !== cleanTarget;
          });
          if (remaining?.symbol) {
            lastUserNavigatedSymbolRef.current = remaining.symbol;
            lastUserNavigatedTimeRef.current = Date.now();
            setActiveSymbol(remaining.symbol);
            switchKiteSymbol(remaining.symbol);
          }
        }
      }

      handleCloseContextMenu();
    },
    [contextMenu.stock, contextMenu.weekKey, contextMenu.selectedWatchlist, activeSymbol, visibleStocks, currentWeekStocksList, weekKey, region, appData]
  );
  handleDeleteStockRef.current = handleDeleteStock;

  if (!isChart) {
    return null;
  }

  const cleanActiveSym = (activeSymbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
  const activeQuote = liveQuotes[cleanActiveSym] || liveQuotes[activeSymbol] || liveQuotes[`${cleanActiveSym}.NS`] || null;

  return (
    <>
      {/* 1. TOP HEADER DOCK (Portaled into Kite Navbar) */}
      {headerPortalNode &&
        createPortal(
          <ZerodhaHeaderDock
            symbol={activeSymbol}
            stockData={activeStockData}
            liveQuote={activeQuote}
            currentPrice={activeQuote?.currentPrice}
            dailyChangePct={activeQuote?.dailyChangePct}
            region={region}
            onOpenEditModal={() => handleOpenEditModal(activeStockData)}
          />,
          headerPortalNode
        )}

      {/* 2. RIGHT WATCHLIST SIDEBAR PANEL */}
      <ZerodhaWatchlistPanel
        appData={appData}
        region={region}
        activeSymbol={activeSymbol}
        selectedDate={selectedDate}
        onDateChange={handleDateChange}
        weekKey={weekKey}
        selectedWatchlist={selectedWatchlist}
        onWatchlistChange={setSelectedWatchlist}
        onCreateWatchlist={handleCreateWatchlist}
        onSelectStock={handleSelectStock}
        onOpenContextMenu={handleOpenContextMenu}
        onUpdateStockFlag={handleUpdateStockFlag}
        onOpenEditModal={handleOpenEditModal}
        onAddStock={handleAddStock}
        onDeleteStock={handleDeleteStock}
        onReorderStocks={handleReorderStocks}
        onMoveStockToSection={handleMoveStockToSection}
        onVisibleStocksChange={setVisibleStocks}
        onQuotesChange={setLiveQuotes}
      />

      {/* 3. DEDICATED HIGH-Z-INDEX ZERODHA CONTEXT MENU */}
      <ZerodhaContextMenu
        isOpen={contextMenu.isOpen}
        x={contextMenu.x}
        y={contextMenu.y}
        stock={contextMenu.stock}
        initialSubmenu={contextMenu.initialSubmenu}
        watchlists={allWatchlists}
        availableSectors={allSectors}
        availableTags={allTags}
        selectedWatchlist={contextMenu.selectedWatchlist || selectedWatchlist}
        weekKey={contextMenu.weekKey || weekKey}
        onClose={handleCloseContextMenu}
        onCreateWatchlist={handleCreateWatchlist}
        onToggleWatchlist={handleToggleWatchlist}
        onSelectSector={handleSelectSector}
        onSelectFlagColor={(col) => {
          if (contextMenu.stock) handleUpdateStockFlag(contextMenu.stock.symbol, col, contextMenu.weekKey || weekKey);
          handleCloseContextMenu();
        }}
        onToggleTag={handleToggleTag}
        onToggleTradable={handleToggleTradable}
        onCopySymbol={() => {
          if (contextMenu.stock?.symbol) {
            navigator.clipboard?.writeText(contextMenu.stock.symbol);
          }
          handleCloseContextMenu();
        }}
        onOpenTradingView={() => {
          if (contextMenu.stock?.symbol) {
            window.open(`https://www.tradingview.com/chart/?symbol=NSE:${contextMenu.stock.symbol}`, '_blank');
          }
          handleCloseContextMenu();
        }}
        onOpenScreener={() => {
          if (contextMenu.stock?.symbol) {
            window.open(`https://www.screener.in/company/${contextMenu.stock.symbol}/`, '_blank');
          }
          handleCloseContextMenu();
        }}
        onOpenDashboard={() => {
          if (contextMenu.stock?.symbol) {
            const clean = contextMenu.stock.symbol.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
            if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
              chrome.runtime.sendMessage({ action: 'OPEN_DASHBOARD', symbol: clean }, (_res) => {
                if (chrome.runtime.lastError) {
                  window.open(chrome.runtime.getURL(`dashboard.html?symbol=${encodeURIComponent(clean)}`), '_blank');
                }
              });
            } else {
              window.open(chrome.runtime.getURL(`dashboard.html?symbol=${encodeURIComponent(clean)}`), '_blank');
            }
          }
          handleCloseContextMenu();
        }}
        onEditStock={() => {
          handleOpenEditModal(contextMenu.stock);
          handleCloseContextMenu();
        }}
        onDeleteStock={handleDeleteStock}
      />

      {/* 4. EDIT SETUP MODAL OVERLAY */}
      {isEditModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsEditModalOpen(false);
          }}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100vw',
            height: '100vh',
            background: 'rgba(0, 0, 0, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 2147483647,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          }}
        >
          <div
            style={{
              width: '520px',
              background: '#131823',
              border: '1px solid rgba(56, 189, 248, 0.3)',
              borderRadius: '10px',
              boxShadow: '0 16px 40px rgba(0, 0, 0, 0.8)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: '12px 16px',
                background: '#182030',
                borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '14px', fontWeight: 700, color: '#fff' }}>
                  Edit Setup · {editingStock?.symbol}
                </span>
                <span style={{ fontSize: '11px', color: '#38bdf8', fontWeight: 600 }}>({weekKey})</span>
              </div>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#94a3b8',
                  fontSize: '16px',
                  cursor: 'pointer',
                }}
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
                    Sector
                  </label>
                  <input
                    type="text"
                    value={editSector}
                    onChange={(e) => setEditSector(e.target.value)}
                    placeholder="e.g. Auto Components, IT"
                    style={{
                      background: '#1c2233',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      borderRadius: '5px',
                      color: '#fff',
                      padding: '6px 8px',
                      fontSize: '12px',
                      outline: 'none',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', justifyContent: 'center' }}>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
                    Tradable
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditTradable(!editTradable)}
                    style={{
                      background: editTradable ? 'rgba(34, 197, 94, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                      border: editTradable ? '1px solid #22c55e' : '1px solid #ef4444',
                      color: editTradable ? '#4ade80' : '#f87171',
                      borderRadius: '5px',
                      padding: '6px 12px',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {editTradable ? '✓ Tradable' : '✗ Untradable'}
                  </button>
                </div>
              </div>

              {/* Notes */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
                  Notes & Analysis Thesis
                </label>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Record trade setup, catalyst, stop loss, resistance..."
                  style={{
                    background: '#1c2233',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '5px',
                    color: '#fff',
                    padding: '8px',
                    fontSize: '12px',
                    outline: 'none',
                    resize: 'vertical',
                  }}
                />
              </div>

              {/* Tags */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
                  Tags
                </label>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                  {editTags.map((tag) => (
                    <span
                      key={tag}
                      style={{
                        background: 'rgba(56, 189, 248, 0.15)',
                        color: '#38bdf8',
                        fontSize: '10px',
                        fontWeight: 600,
                        padding: '2px 6px',
                        borderRadius: '4px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      {tag}
                      <span
                        onClick={() => setEditTags(editTags.filter((t) => t !== tag))}
                        style={{ cursor: 'pointer', fontWeight: 700 }}
                      >
                        ×
                      </span>
                    </span>
                  ))}
                  <input
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newTagInput.trim()) {
                        e.preventDefault();
                        if (!editTags.includes(newTagInput.trim())) {
                          setEditTags([...editTags, newTagInput.trim()]);
                        }
                        setNewTagInput('');
                      }
                    }}
                    placeholder="+ Add tag (Enter)"
                    style={{
                      background: 'transparent',
                      border: '1px dashed rgba(255, 255, 255, 0.2)',
                      borderRadius: '4px',
                      color: '#fff',
                      padding: '2px 6px',
                      fontSize: '10px',
                      outline: 'none',
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div
              style={{
                padding: '10px 16px',
                background: '#10141e',
                borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '8px',
              }}
            >
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                style={{
                  background: '#252f44',
                  color: '#cbd5e1',
                  border: 'none',
                  padding: '5px 12px',
                  borderRadius: '4px',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEditModal}
                style={{
                  background: '#0284c7',
                  color: '#ffffff',
                  border: 'none',
                  padding: '5px 14px',
                  borderRadius: '4px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
