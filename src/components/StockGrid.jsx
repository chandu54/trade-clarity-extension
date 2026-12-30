import { useCallback, useMemo, useState, useEffect, useRef } from "react";
import AddStockModal from "./AddStockModal";
import MultiSelectDropdown from "./MultiSelectDropdown";
import EditStockModal from "./EditStockModal";
import ImportWatchlistModal from "./ImportWatchlistModal";
import ExportTradingViewModal from "./ExportTradingViewModal";
import WatchlistFilterDrawer from "./WatchlistFilterDrawer";
import TrashIcon from "./icons/TrashIcon";
import { StockRow } from "./StockRow";
import StockContextMenu from "./StockContextMenu";
import { useStockShortcuts } from "../hooks/useStockShortcuts";
import { useToast } from "./ToastContext";
import { useConfirm } from "./ConfirmContext";
import { classifySectorsInBulk } from "../services/ai";
import { CONFIG } from "../constants/config";
import stockMetadata from "../constants/stockMetadata.json";
import { searchStockUniverse, searchYahooSymbols } from "../services/stockUniverseService";
import {
  normalizeMacroTheme,
  extractStockThematicThemes,
} from "../constants/thematicCatalog";

import {
  doesParamPassCheck,
  isParamRelevantForCountry,
  getActualParamKeyAndDef,
} from "../utils/paramUtils";
import { getLocalDateString } from "../utils/weekHelpers";

import { parseInstitutionalDate } from "../utils/dateUtils";
import MovingAverageRibbon from "./MovingAverageRibbon";
import { fetchStockQuotes } from "../utils/yahooFinanceMap";
import { hydrateStockRsValues } from "../utils/benchmarkUtils";
import { getActiveRunningAutomation } from "../services/automation/automationStateStore";


const FLAG_COLOR_MAP = {
  red: '#ef4444',
  blue: '#3b82f6',
  green: '#22c55e',
  orange: '#f97316',
  purple: '#a855f7'
};

function getWeekRangeLabel(sundayDateStr) {
  if (!sundayDateStr) return "";
  const [y, m, d] = sundayDateStr.split("-").map(Number);
  const sunday = new Date(y, m - 1, d);
  const monday = new Date(sunday);
  monday.setDate(sunday.getDate() + 1);
  const friday = new Date(sunday);
  friday.setDate(sunday.getDate() + 5);

  const formatDate = (date) => {
    const d = String(date.getDate()).padStart(2, "0");
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const y = date.getFullYear();
    return `${d}-${m}-${y}`;
  };

  return `${formatDate(monday)} to ${formatDate(friday)}`;
}

export function MovingAverageFilter({ value, onChange, id }) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);
  const availableMAs = ["5", "10", "21", "50", "200"];
  
  // value is an object: { "5": "below", "50": "above" }
  const activeConditions = useMemo(() => value || {}, [value]);

  useEffect(() => {
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const handleSetMA = (ma, mode) => {
    const next = { ...activeConditions };
    if (next[ma] === mode) {
      delete next[ma]; // Toggle off if same mode clicked
    } else {
      next[ma] = mode;
    }
    onChange(Object.keys(next).length === 0 ? "" : next);
  };

  const displayText = useMemo(() => {
    const keys = Object.keys(activeConditions);
    if (keys.length === 0) return "All";
    
    const above = keys.filter(k => activeConditions[k] === 'above').sort((a,b)=>a-b);
    const below = keys.filter(k => activeConditions[k] === 'below').sort((a,b)=>a-b);
    
    let parts = [];
    if (above.length > 0) parts.push(`Above ${above.join(", ")}`);
    if (below.length > 0) parts.push(`Below ${below.join(", ")}`);
    
    return parts.join(" | ");
  }, [activeConditions]);

  return (
    <div className="ma-popover-container" ref={containerRef}>
      <button
        type="button"
        id={id}
        className={`ma-popover-trigger ${isOpen ? "open" : ""} ${Object.keys(activeConditions).length > 0 ? "has-value" : ""}`}
        onClick={() => setIsOpen(!isOpen)}
        title={displayText !== "All" ? displayText : undefined}
      >
        <span className="ma-popover-text">{displayText}</span>
        <span className="ma-popover-icon">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </span>
      </button>

      {isOpen && (
        <div className="ma-popover-dropdown matrix-style">
          <div className="ma-matrix-header">
            <span className="col-period">Period</span>
            <span className="col-opt">Above</span>
            <span className="col-opt">Below</span>
          </div>
          <div className="ma-matrix-body">
            {availableMAs.map((ma) => {
              const currentMode = activeConditions[ma];
              return (
                <div key={ma} className="ma-matrix-row">
                  <span className="ma-period-label">{ma} MA</span>
                  <div 
                    className={`ma-matrix-cell ${currentMode === 'above' ? 'active' : ''}`}
                    onClick={() => handleSetMA(ma, 'above')}
                  >
                    <div className="ma-matrix-check"></div>
                  </div>
                  <div 
                    className={`ma-matrix-cell ${currentMode === 'below' ? 'active' : ''}`}
                    onClick={() => handleSetMA(ma, 'below')}
                  >
                    <div className="ma-matrix-check"></div>
                  </div>
                </div>
              );
            })}
          </div>
          {Object.keys(activeConditions).length > 0 && (
            <div className="ma-matrix-footer">
              <button className="ma-matrix-reset" onClick={() => onChange("")}>
                Clear
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function parseTradingViewData(content, sectorList) {
  // We split by comma or newline to handle both:
  // 1. Single-line comma-separated strings (like TradingView export Case 2)
  // 2. Multi-line strings (if pasted from a file)
  const parts = content
    .split(/[\n,]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const parsedStocks = [];
  let currentSector = "";
  let hasInvalidFormat = false;

  for (const part of parts) {
    // Check for section header (e.g. ###AUTO)
    if (part.startsWith("###")) {
      const rawSector = part.replace(/^###/, "").trim();
      const match = sectorList.find(
        (s) => s.toLowerCase() === rawSector.toLowerCase(),
      );
      if (match) {
        currentSector = match;
      } else {
        currentSector = "";
      }
      continue;
    }

    // Parse stock symbol (e.g. NSE:RELIANCE -> RELIANCE)
    let symbol = part;
    if (part.includes(":")) {
      const split = part.split(":");
      if (split.length > 1) {
        symbol = split[1].trim();
      }
    }

    // Strict validation: Reject if symbol contains invalid characters
    // Allowed: Alphanumeric, dot, hyphen, underscore, ampersand, exclamation, caret, slash, asterisk, plus
    if (/[^A-Z0-9.\-_&!^/*+]/i.test(symbol) || symbol.length > 20) {
      hasInvalidFormat = true;
      break;
    }

    if (symbol) {
      if (!parsedStocks.some((s) => s.symbol === symbol)) {
        parsedStocks.push({ symbol, sector: currentSector });
      }
    }
  }

  if (hasInvalidFormat) {
    throw new Error(
      "Invalid format. Please ensure it is a valid TradingView export.",
    );
  }

  if (parsedStocks.length === 0) {
    throw new Error("No valid stocks found in the input.");
  }

  return parsedStocks;
}

const cleanNumeric = (val) => {
  if (val === undefined || val === null || val === "") return NaN;
  if (typeof val === "number") return val;
  const s = String(val).toLowerCase();
  
  // Check for units before stripping non-numeric chars
  let multiplier = 1;
  if (s.includes("cr")) multiplier = 10000000;
  else if (s.includes("m")) multiplier = 1000000;
  else if (s.includes("k")) multiplier = 1000;

  // Remove everything except digits, dots, and negative signs
  const cleaned = s.replace(/[^0-9.-]/g, "");
  const num = parseFloat(cleaned);
  return isNaN(num) ? NaN : num * multiplier;
};

export const ClearButton = ({ onClick, isSelect }) => (
  <button
    className={`clear-filter-btn ${isSelect ? 'is-select' : 'is-default'}`}
    onClick={onClick}
    title="Clear"
  >
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      className="clear-filter-icon"
    >
      <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
    </svg>
  </button>
);

function checkCondition(value, filter, type) {
  if (filter === undefined || filter === "" || filter === null) return true;
  const strFilter = String(filter).trim();
  if (strFilter === "") return true;

  // Handle Range (e.g. 10-20)
  if (
    strFilter.includes("-") &&
    !strFilter.startsWith("-") &&
    !strFilter.startsWith("<") &&
    !strFilter.startsWith(">") &&
    !strFilter.startsWith("=")
  ) {
    const parts = strFilter.split("-");
    if (parts.length === 2) {
      const minStr = parts[0].trim();
      const maxStr = parts[1].trim();
      if (minStr !== "" && maxStr !== "") {
        if (type === "number") {
          const min = cleanNumeric(minStr);
          const max = cleanNumeric(maxStr);
          const numVal = cleanNumeric(value);
          if (!isNaN(min) && !isNaN(max) && !isNaN(numVal)) {
            return numVal >= min && numVal <= max;
          }
        } else if (type === "date") {
          const dVal = parseInstitutionalDate(value);
          const dMin = parseInstitutionalDate(minStr);
          const dMax = parseInstitutionalDate(maxStr);
          if (dVal && dMin && dMax) {
            return dVal >= dMin && dVal <= dMax;
          }
          return value >= minStr && value <= maxStr;
        }
      }
    }
  }

  // Handle Operators
  const operators = [">=", "<=", ">", "<", "==", "="];
  for (const op of operators) {
    if (strFilter.startsWith(op)) {
      const targetVal = strFilter.slice(op.length).trim();
      if (targetVal === "") return true;

      if (type === "number") {
        const numStock = cleanNumeric(value);
        const numTarget = cleanNumeric(targetVal);
        if (isNaN(numStock) || isNaN(numTarget)) return false;
        if (op === ">=") return numStock >= numTarget;
        if (op === "<=") return numStock <= numTarget;
        if (op === ">") return numStock > numTarget;
        if (op === "<") return numStock < numTarget;
        if (op === "==" || op === "=") return numStock === numTarget;
      } else if (type === "date") {
        const dVal = parseInstitutionalDate(value);
        const dTarget = parseInstitutionalDate(targetVal);
        if (!dVal || !dTarget) return false;

        if (op === ">=") return dVal >= dTarget;
        if (op === "<=") return dVal <= dTarget;
        if (op === ">") return dVal > dTarget;
        if (op === "<") return dVal < dTarget;
        if (op === "==" || op === "=") return dVal.getTime() === dTarget.getTime();
      }
    }
  }

  // Plain Numeric check (no operator)
  if (type === "number") {
    const numFilter = cleanNumeric(strFilter);
    if (!isNaN(numFilter)) {
      const numStock = cleanNumeric(value);
      if (!isNaN(numStock)) return numStock === numFilter;
      return false;
    }
  }

  // Fallback: String Includes
  return String(value || "")
    .toLowerCase()
    .includes(strFilter.toLowerCase());
}

export default function StockGrid({
  data,
  weekKey,
  setWeekKey: _setWeekKey,
  setData,
  isReadOnly,
  country,
  selectedWatchlistId,
  setSelectedWatchlistId: _setSelectedWatchlistId,
  onExportAll,
  onImportAll,
  availableTags,
  aiSettings,
  onQuickLog,
  externalFilter,
}) {
  const week = data.weeks?.[country]?.[weekKey];
  const params = data.paramDefinitions;
  const { showToast } = useToast();
  const { confirm } = useConfirm();

  const allStocks = useMemo(() => Object.values(week?.stocks || {}), [week]);

  const symbolsSerialized = useMemo(() => {
    return allStocks.map((s) => s.symbol).sort().join(",");
  }, [allStocks]);

  const [quotes, setQuotes] = useState({});
  const [loadingQuotes, setLoadingQuotes] = useState(false);
  const [detectingSectors, setDetectingSectors] = useState(false);
  const [sectorProgress, setSectorProgress] = useState({ completed: 0, total: 0 });
  const fetchQuotesCountRef = useRef(0);
  const fetchAbortControllerRef = useRef(null);

  const applySectorMappings = useCallback((mappings) => {
    if (!mappings || Object.keys(mappings).length === 0) return;
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek) return prev;
      const newStocks = { ...prevWeek.stocks };
      const newSectorCache = { ...(prev.stockSectorCache || {}) };
      const newThematicCache = { ...(prev.stockThematicCache || {}) };
      const newSectorsList = [...(prev.uiConfig?.sectors || prev.sectors || [])];

      Object.entries(mappings).forEach(([symbol, mapping]) => {
        if (newStocks[symbol]) {
          const symUpper = symbol.toUpperCase();
          const sectorName = typeof mapping === "object" ? mapping.sector : mapping;
          const macroTheme = typeof mapping === "object" && typeof mapping.macroTheme === "string" ? mapping.macroTheme.trim() : null;
          const thematicVectors = typeof mapping === "object" && Array.isArray(mapping.thematicVectors) ? mapping.thematicVectors : null;
          const businessScope = typeof mapping === "object" && Array.isArray(mapping.businessScope) ? mapping.businessScope : null;
          const dependentIndustries = typeof mapping === "object" && Array.isArray(mapping.dependentIndustries) ? mapping.dependentIndustries : null;

          const localMeta = stockMetadata[country]?.[symUpper];
          const cachedThematic = newThematicCache[symUpper];

          const finalSector = sectorName || newStocks[symbol].sector || cachedThematic?.sector || localMeta?.sector || "";
          const finalMacroTheme = macroTheme || newStocks[symbol].macroTheme || cachedThematic?.macroTheme || localMeta?.macroTheme || "";
          const finalThematicVectors = (thematicVectors && thematicVectors.length > 0)
            ? thematicVectors
            : (newStocks[symbol].thematicVectors?.length > 0
                ? newStocks[symbol].thematicVectors
                : (cachedThematic?.thematicVectors?.length > 0
                    ? cachedThematic.thematicVectors
                    : localMeta?.thematicVectors || []));
          const finalBusinessScope = (businessScope && businessScope.length > 0)
            ? businessScope
            : (newStocks[symbol].businessScope?.length > 0
                ? newStocks[symbol].businessScope
                : (cachedThematic?.businessScope?.length > 0
                    ? cachedThematic.businessScope
                    : localMeta?.businessScope || []));
          const finalDependentIndustries = (dependentIndustries && dependentIndustries.length > 0)
            ? dependentIndustries
            : (newStocks[symbol].dependentIndustries?.length > 0
                ? newStocks[symbol].dependentIndustries
                : (cachedThematic?.dependentIndustries?.length > 0
                    ? cachedThematic.dependentIndustries
                    : localMeta?.dependentIndustries || []));

          newStocks[symbol] = {
            ...newStocks[symbol],
            sector: finalSector,
            macroTheme: finalMacroTheme,
            thematicVectors: finalThematicVectors,
            businessScope: finalBusinessScope,
            dependentIndustries: finalDependentIndustries,
          };

          if (finalSector) {
            newSectorCache[symUpper] = finalSector;
            const exists = newSectorsList.some(
              (s) => (s.name || "").toLowerCase() === finalSector.toLowerCase()
            );
            if (!exists) {
              newSectorsList.push({ name: finalSector, countries: [country] });
            } else {
              const existing = newSectorsList.find(
                (s) => (s.name || "").toLowerCase() === finalSector.toLowerCase()
              );
              if (existing && existing.countries && !existing.countries.includes(country)) {
                existing.countries.push(country);
              }
            }
          }

          // Save complete profile to institutional thematic cache
          if (finalMacroTheme || finalThematicVectors.length > 0 || finalBusinessScope.length > 0) {
            newThematicCache[symUpper] = {
              sector: finalSector,
              macroTheme: finalMacroTheme,
              thematicVectors: finalThematicVectors,
              businessScope: finalBusinessScope,
              dependentIndustries: finalDependentIndustries,
              updatedAt: Date.now(),
            };
          }
        }
      });

      return {
        ...prev,
        stockSectorCache: newSectorCache,
        stockThematicCache: newThematicCache,
        uiConfig: {
          ...(prev.uiConfig || {}),
          sectors: newSectorsList,
        },
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
            },
          },
        },
      };
    });
  }, [country, weekKey, setData]);

  const handleDetectSectors = useCallback(async () => {
    const isAiBlocked = aiSettings?.aiState?.blockedUntil && aiSettings.aiState.blockedUntil > Date.now();
    if (isAiBlocked) {
      const remainingSecs = Math.ceil((aiSettings.aiState.blockedUntil - Date.now()) / 1000);
      showToast(`AI Credit Limit Reached. Available again in ${remainingSecs}s.`, "error");
      return;
    }

    const watchlistStocks = allStocks.filter(
      (s) => selectedWatchlistId === "all" || s.watchlists?.includes(selectedWatchlistId)
    );

    // Target stocks missing sector, macroTheme, thematicVectors, businessScope, or dependentIndustries
    let stocksToResolve = watchlistStocks.filter(
      (s) => !s.sector || !s.macroTheme || !s.thematicVectors || s.thematicVectors.length === 0 || !s.businessScope || s.businessScope.length === 0 || !s.dependentIndustries || s.dependentIndustries.length === 0
    );

    // If ALL stocks in current view already have values, re-evaluate all stocks in the active view
    if (stocksToResolve.length === 0) {
      stocksToResolve = watchlistStocks;
    }

    if (stocksToResolve.length === 0) {
      showToast("No stocks found in current watchlist.", "warning");
      return;
    }

    const totalToResolve = stocksToResolve.length;
    setDetectingSectors(true);
    setSectorProgress({ completed: 0, total: totalToResolve });

    if (aiAbortControllerRef.current) {
      aiAbortControllerRef.current.abort();
    }
    aiAbortControllerRef.current = new AbortController();

    try {
      const resolvedMappings = {};
      const remainingForAi = [];

      // 1. Local / Cache lookup first (Check institutional thematic cache, then sector cache, then stockMetadata)
      stocksToResolve.forEach((s) => {
        const symUpper = s.symbol.toUpperCase();
        const cachedThematic = data.stockThematicCache?.[symUpper];
        const cachedSector = data.stockSectorCache?.[symUpper];
        const localMeta = stockMetadata[country]?.[symUpper];

        const hasFullThematic = cachedThematic && (
          cachedThematic.macroTheme ||
          (cachedThematic.thematicVectors && cachedThematic.thematicVectors.length > 0) ||
          (cachedThematic.businessScope && cachedThematic.businessScope.length > 0)
        );

        if (hasFullThematic) {
          resolvedMappings[s.symbol] = {
            sector: cachedThematic.sector || cachedSector || localMeta?.sector || s.sector || "",
            macroTheme: cachedThematic.macroTheme || "",
            thematicVectors: cachedThematic.thematicVectors || [],
            businessScope: cachedThematic.businessScope || [],
            dependentIndustries: cachedThematic.dependentIndustries || [],
          };
        } else if (localMeta && localMeta.sector && localMeta.businessScope && localMeta.businessScope.length > 0) {
          resolvedMappings[s.symbol] = localMeta;
        } else {
          if (cachedSector || localMeta?.sector) {
            resolvedMappings[s.symbol] = {
              sector: s.sector || localMeta?.sector || cachedSector,
            };
          }
          remainingForAi.push(s);
        }
      });

      const fullyResolvedLocalCount = stocksToResolve.length - remainingForAi.length;
      if (Object.keys(resolvedMappings).length > 0) {
        applySectorMappings(resolvedMappings);
      }
      setSectorProgress({ completed: Math.min(fullyResolvedLocalCount, totalToResolve), total: totalToResolve });

      // 2. AI Fallback for missing sector, scope, or themes
      if (remainingForAi.length > 0) {
        const apiKey = aiSettings?.apiKey;
        const model = aiSettings?.model || CONFIG.DEFAULT_AI_MODEL;

        if (!apiKey || !apiKey.trim()) {
          if (fullyResolvedLocalCount > 0) {
            showToast(`Resolved ${fullyResolvedLocalCount} stocks locally. Configure Gemini API Key in settings for full AI discovery.`, "warning");
          } else {
            showToast("Gemini API Key is missing. Please configure it in Settings.", "error");
          }
          setDetectingSectors(false);
          setSectorProgress({ completed: 0, total: 0 });
          return;
        }

        showToast(`Detecting sector & business scope for ${remainingForAi.length} stocks using AI...`, "info");
        
        const availableSectors = data.uiConfig?.sectors || [];
        const aiMappings = await classifySectorsInBulk(
          apiKey,
          model,
          remainingForAi.map((s) => ({
            symbol: s.symbol,
            companyName:
              s.name ||
              quotes[s.symbol]?.longName ||
              stockMetadata[country]?.[s.symbol.toUpperCase()]?.name ||
              quotes[s.symbol]?.shortName ||
              "",
          })),
          country,
          availableSectors,
          aiAbortControllerRef.current.signal,
          ({ completed, total: _aiTotal, chunkResults, statusText, isWaitingForQuota, retryInSecs }) => {
            if (chunkResults && Object.keys(chunkResults).length > 0) {
              applySectorMappings(chunkResults);
            }
            setSectorProgress({
              completed: Math.min(totalToResolve, fullyResolvedLocalCount + completed),
              total: totalToResolve,
              statusText,
              isWaitingForQuota,
              retryInSecs,
            });
          }
        );

        const aiResolvedCount = Object.keys(aiMappings).length;
        Object.entries(aiMappings).forEach(([sym, valObj]) => {
          if (valObj) {
            resolvedMappings[sym] = valObj;
          }
        });

        if (aiResolvedCount === 0 && remainingForAi.length > 0) {
          showToast("AI was unable to resolve sector & scope for remaining stocks. Please check Gemini API quota.", "warning");
          setSectorProgress({ completed: 0, total: 0 });
          return;
        }
      }

      const totalResolved = Object.keys(resolvedMappings).length;
      if (totalResolved > 0) {
        setSectorProgress({ completed: totalResolved, total: totalToResolve });
        applySectorMappings(resolvedMappings);
        showToast(`Successfully resolved sector & business scope for ${totalResolved} stocks!`, "success");
      } else {
        setSectorProgress({ completed: 0, total: 0 });
        showToast("No sectors could be resolved. Please check API quota or model settings.", "warning");
      }
      
      setTimeout(() => {
        setSectorProgress({ completed: 0, total: 0 });
      }, 1500);

    } catch (err) {
      if (err.name === 'AbortError' || err.message?.includes('aborted')) {
        console.log("Sector detection aborted by user.");
        showToast("AI Scope detection stopped.", "info");
      } else if (
        err.message?.includes('AI Request Limit Reached') ||
        err.message?.includes('RESOURCE_EXHAUSTED') ||
        err.message?.includes('Quota') ||
        err.message?.includes('quota') ||
        err.message?.includes('429')
      ) {
        showToast("Gemini API Quota Exceeded (429). Daily free-tier or rate limit reached. Please check your Google Gemini quota.", "error");
      } else {
        console.error("Manual sector detection failed:", err);
        showToast(`Sector detection failed: ${err.message || err}`, "error");
      }
      setSectorProgress({ completed: 0, total: 0 });
    } finally {
      setDetectingSectors(false);
    }
  }, [aiSettings, allStocks, selectedWatchlistId, data.stockSectorCache, data.stockThematicCache, data.uiConfig?.sectors, country, showToast, applySectorMappings, quotes]);

  const fetchQuotesForGrid = useCallback(async (forceRefresh = false) => {
    const symbols = symbolsSerialized ? symbolsSerialized.split(",") : [];
    if (symbols.length === 0) {
      setQuotes({});
      return;
    }

    // Suppress redundant grid quote requests if Automation is actively hydrating
    if (getActiveRunningAutomation()) {
      console.log("[StockGrid] Automation is running. Suppressing redundant 5d quote polling.");
      setLoadingQuotes(false);
      return;
    }

    if (fetchAbortControllerRef.current) {
      fetchAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    fetchAbortControllerRef.current = controller;

    setLoadingQuotes(true);
    let pendingBatchQuotes = [];
    let quoteFlushTimer = null;

    const flushQuotes = () => {
      if (pendingBatchQuotes.length === 0 || controller.signal.aborted) return;
      const toFlush = [...pendingBatchQuotes];
      pendingBatchQuotes = [];
      setQuotes(prev => {
        const updated = { ...prev };
        toFlush.forEach((r) => {
          if (r && r.symbol && r.currentPrice) {
            const existingDate = r.earningsDate || prev[r.symbol]?.earningsDate || week?.stocks?.[r.symbol]?.earningsDate || week?.stocks?.[r.symbol]?.params?.earningsDate;
            updated[r.symbol] = {
              currentPrice: r.currentPrice,
              dailyChangePct: r.dailyChangePct,
              isAdvancing: r.isAdvancing,
              longName: r.longName || r.name,
              earningsDate: existingDate,
            };
          }
        });
        return updated;
      });
    };

    try {
      const symbolsList = symbols;
      const results = await fetchStockQuotes(symbolsList, country, controller.signal, forceRefresh, (partialBatch) => {
        if (controller.signal.aborted) return;
        pendingBatchQuotes.push(...partialBatch);
        if (!quoteFlushTimer) {
          quoteFlushTimer = setTimeout(() => {
            quoteFlushTimer = null;
            flushQuotes();
          }, 450);
        }
      });
      if (quoteFlushTimer) {
        clearTimeout(quoteFlushTimer);
        quoteFlushTimer = null;
      }
      flushQuotes();
      if (controller.signal.aborted) return;

      if (results && results.length > 0) {
        setQuotes(prev => {
          const updated = { ...prev };
          results.forEach((r) => {
            if (r && r.symbol && r.currentPrice) {
              const existingDate = r.earningsDate || prev[r.symbol]?.earningsDate || week?.stocks?.[r.symbol]?.earningsDate || week?.stocks?.[r.symbol]?.params?.earningsDate;
              updated[r.symbol] = {
                currentPrice: r.currentPrice,
                dailyChangePct: r.dailyChangePct,
                isAdvancing: r.isAdvancing,
                longName: r.longName || r.name,
                earningsDate: existingDate,
              };
            }
          });
          return updated;
        });
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error("Failed to fetch stock quotes for grid:", err);
      }
    } finally {
      setLoadingQuotes(false);
      if (fetchAbortControllerRef.current === controller) {
        fetchAbortControllerRef.current = null;
      }
    }
     
  }, [symbolsSerialized, country]);

  const hydrateRsForGrid = useCallback(async () => {
    const rsAutoCalc = data?.uiConfig?.rsAutoCalc;
    if (rsAutoCalc === false || !week?.stocks) return;

    const stockList = Object.values(week.stocks);
    if (stockList.length === 0) return;

    try {
      const updatedStocks = await hydrateStockRsValues(stockList, country, data.uiConfig || {});
      const stocksMap = {};
      updatedStocks.forEach(stk => {
        if (stk && stk.symbol) {
          stocksMap[stk.symbol] = stk;
        }
      });

      setData(prev => {
        const prevWeek = prev.weeks?.[country]?.[weekKey];
        if (!prevWeek) return prev;
        
        let hasChanges = false;
        const mergedStocks = { ...prevWeek.stocks };

        const rsInfo = getActualParamKeyAndDef(data?.paramDefinitions, 'rs', 'rs', country);
        const rsKey = rsInfo?.key || (country === 'IN' ? 'in.rs' : 'us.rs');

        const activeRsTf = data?.uiConfig?.rsTimeframe || '3mo';
        const nowTs = Date.now();
        Object.keys(stocksMap).forEach(sym => {
          if (!mergedStocks[sym]) return;
          const newRs = stocksMap[sym]?.params?.rs || stocksMap[sym]?.parameters?.rs || stocksMap[sym]?.params?.[rsKey] || stocksMap[sym]?.parameters?.[rsKey];
          const oldRs = mergedStocks[sym]?.params?.[rsKey] || mergedStocks[sym]?.params?.rs;
          if (newRs && (newRs !== oldRs || !mergedStocks[sym]?.params?.rsUpdatedAt)) {
            hasChanges = true;
            mergedStocks[sym] = {
              ...mergedStocks[sym],
              params: {
                ...(mergedStocks[sym].params || {}),
                rs: newRs,
                [rsKey]: newRs,
                'in.rs': newRs,
                'us.rs': newRs,
                rsUpdatedAt: nowTs,
                rsTimeframe: activeRsTf
              },
              parameters: {
                ...(mergedStocks[sym].parameters || {}),
                rs: newRs,
                [rsKey]: newRs,
                'in.rs': newRs,
                'us.rs': newRs,
                rsUpdatedAt: nowTs,
                rsTimeframe: activeRsTf
              }
            };
          }
        });

        if (!hasChanges) return prev;

        return {
          ...prev,
          weeks: {
            ...(prev?.weeks || {}),
            [country]: {
              ...(prev?.weeks?.[country] || {}),
              [weekKey]: {
                ...prevWeek,
                stocks: mergedStocks
              }
            }
          }
        };
      });
    } catch (err) {
      console.warn("Failed to auto-hydrate RS for grid:", err);
    }
  }, [week?.stocks, country, weekKey, data?.uiConfig, data?.paramDefinitions, setData]);

  useEffect(() => {
    let active = true;
    setTimeout(() => {
      if (active) {
        fetchQuotesForGrid();
      }
    }, 0);
    return () => {
      active = false;
      fetchQuotesCountRef.current += 1;
      if (fetchAbortControllerRef.current) {
        fetchAbortControllerRef.current.abort();
      }
    };
  }, [symbolsSerialized, country, weekKey, fetchQuotesForGrid]);

  const hydrateRsForGridRef = useRef(hydrateRsForGrid);
  useEffect(() => {
    hydrateRsForGridRef.current = hydrateRsForGrid;
  }, [hydrateRsForGrid]);

  const rsHydratedKeyRef = useRef("");
  useEffect(() => {
    const currentKey = `${symbolsSerialized}:${country}:${weekKey}`;
    if (rsHydratedKeyRef.current === currentKey) return;
    rsHydratedKeyRef.current = currentKey;

    hydrateRsForGridRef.current();
  }, [symbolsSerialized, country, weekKey]);

  const [importPendingStocks, setImportPendingStocks] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchDropdownOpen, setIsSearchDropdownOpen] = useState(false);
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [universeVersion, setUniverseVersion] = useState(0);
  const searchContainerRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target)) {
        setIsSearchDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Live dynamic Yahoo Search fallback
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || q.length < 2) {
      setIsSearchingOnline(false);
      return;
    }

    let isCurrent = true;
    const timer = setTimeout(async () => {
      setIsSearchingOnline(true);
      try {
        const liveResults = await searchYahooSymbols(q, country);
        if (isCurrent && liveResults.length > 0) {
          setUniverseVersion((v) => v + 1);
        }
      } catch (_e) {
        // silent fallback
      } finally {
        if (isCurrent) setIsSearchingOnline(false);
      }
    }, 280);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [searchQuery, country]);

  const currentViewStocks = useMemo(() => {
    if (selectedWatchlistId === "all") return allStocks;
    return allStocks.filter((s) => s.watchlists?.includes(selectedWatchlistId));
  }, [allStocks, selectedWatchlistId]);

  const universeSearchResults = useMemo(() => {
    if (!searchQuery.trim()) {
      return { inWatchlistMatches: [], directoryMatches: [] };
    }
    return searchStockUniverse({
      query: searchQuery,
      country,
      currentWatchlistStocks: currentViewStocks,
      limit: 8
    });
  }, [searchQuery, country, currentViewStocks, universeVersion]);
  const [filters, setFilters] = useState({});
  const [showFilters, setShowFilters] = useState(false);
  const [sortBy, setSortBy] = useState("symbol");

  const [prevExternalFilter, setPrevExternalFilter] = useState(externalFilter);

  if (externalFilter !== prevExternalFilter) {
    setPrevExternalFilter(externalFilter);
    if (externalFilter) {
      let nextSector = undefined;
      let nextSymbols = undefined;
      if (externalFilter.sector) {
        nextSector = externalFilter.sector;
      } else if (externalFilter.symbols && Array.isArray(externalFilter.symbols)) {
        nextSymbols = externalFilter.symbols;
      } else if (externalFilter.symbol) {
        nextSymbols = [externalFilter.symbol];
      }

      if (nextSector !== undefined || nextSymbols !== undefined) {
        setFilters(prev => ({ ...prev, __sector__: nextSector, __symbols__: nextSymbols }));
        setShowFilters(true);
      }
    }
  }
  const [sortDir, setSortDir] = useState("asc");
  const [priceTrendFilter, setPriceTrendFilter] = useState(null); // 'up' | 'down' | null

  const [activeTagDropdown, setActiveTagDropdown] = useState(null);
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);

  // Multi-select state for bulk actions
  const [selectedSymbols, setSelectedSymbols] = useState(new Set());

  const handleToggleSelect = useCallback((symbol) => {
    setSelectedSymbols((prev) => {
      const next = new Set(prev);
      if (next.has(symbol)) {
        next.delete(symbol);
      } else {
        next.add(symbol);
      }
      return next;
    });
  }, []);

  const handleSelectAll = useCallback((checked, symbolsToToggle) => {
    if (checked) {
      setSelectedSymbols(new Set(symbolsToToggle));
    } else {
      setSelectedSymbols(new Set());
    }
  }, []);

  const [editingStock, setEditingStock] = useState(null);
  const [activeFlagMenuSymbol, setActiveFlagMenuSymbol] = useState(null);
  const urlParamHandledRef = useRef(false);

  const handleToggleTagDropdown = useCallback((symbol) => {
    setActiveTagDropdown((prev) => (prev === symbol ? null : symbol));
  }, []);

  const handleToggleFlagMenu = useCallback((symbol) => {
    setActiveFlagMenuSymbol((prev) => (prev === symbol ? null : symbol));
  }, []);

  const handleSelectFlagColor = useCallback((symbol, colorName) => {
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek || !prevWeek.stocks?.[symbol]) return prev;
      return {
        ...prev,
        weeks: {
          ...prev.weeks,
          [country]: {
            ...prev.weeks?.[country],
            [weekKey]: {
              ...prevWeek,
              stocks: {
                ...prevWeek.stocks,
                [symbol]: {
                  ...prevWeek.stocks[symbol],
                  flagColor: colorName,
                },
              },
            },
          },
        },
      };
    });
    setActiveFlagMenuSymbol(null);
  }, [country, weekKey, setData]);

  const [contextMenu, setContextMenu] = useState({
    isOpen: false,
    x: 0,
    y: 0,
    stock: null,
    initialSubmenu: null,
  });
  const [hoveredStock, setHoveredStock] = useState(null);
  const mousePosRef = useRef({ x: 300, y: 200 });

  useEffect(() => {
    const handleMouseMove = (e) => {
      mousePosRef.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

  const handleOpenContextMenu = useCallback((e, stock) => {
    e.preventDefault();
    setContextMenu({
      isOpen: true,
      x: e.clientX,
      y: e.clientY,
      stock,
      initialSubmenu: null,
    });
  }, []);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenu((prev) => ({ ...prev, isOpen: false, stock: null, initialSubmenu: null }));
  }, []);

  const handleToggleWatchlistForStock = useCallback((symbol, watchlistId) => {
    let wasAdded = false;
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek?.stocks?.[symbol]) return prev;
      const stock = prevWeek.stocks[symbol];
      const currentWls = stock.watchlists || [];
      wasAdded = !currentWls.includes(watchlistId);
      const nextWls = wasAdded
        ? [...currentWls, watchlistId]
        : currentWls.filter((id) => id !== watchlistId);
      return {
        ...prev,
        weeks: {
          ...(prev.weeks || {}),
          [country]: {
            ...(prev.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: {
                ...prevWeek.stocks,
                [symbol]: {
                  ...stock,
                  watchlists: nextWls,
                },
              },
              lastUpdatedTime: Date.now(),
            },
          },
        },
      };
    });
    showToast(`${wasAdded ? "Added to" : "Removed from"} watchlist and saved`, "success");
  }, [country, weekKey, setData, showToast]);

  const handleToggleTagForStock = useCallback((symbol, tag) => {
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek?.stocks?.[symbol]) return prev;
      const stock = prevWeek.stocks[symbol];
      const currentTags = stock.tags || [];
      const nextTags = currentTags.includes(tag)
        ? currentTags.filter((t) => t !== tag)
        : [...currentTags, tag];
      return {
        ...prev,
        weeks: {
          ...(prev.weeks || {}),
          [country]: {
            ...(prev.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: {
                ...prevWeek.stocks,
                [symbol]: {
                  ...stock,
                  tags: nextTags,
                },
              },
              lastUpdatedTime: Date.now(),
            },
          },
        },
      };
    });
  }, [country, weekKey, setData]);

  const handleToggleTradable = useCallback((symbol) => {
    let nextStatus = false;
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek?.stocks?.[symbol]) return prev;
      const stock = prevWeek.stocks[symbol];
      nextStatus = !stock.tradable;
      return {
        ...prev,
        weeks: {
          ...(prev.weeks || {}),
          [country]: {
            ...(prev.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: {
                ...prevWeek.stocks,
                [symbol]: {
                  ...stock,
                  tradable: nextStatus,
                },
              },
              lastUpdatedTime: Date.now(),
            },
          },
        },
      };
    });
    showToast(`${symbol} marked as ${nextStatus ? "Tradable" : "Untradable"} and saved`, "info");
  }, [country, weekKey, setData, showToast]);

  const handleCopySymbol = useCallback((symbol) => {
    navigator.clipboard.writeText(symbol).then(() => {
      showToast(`Copied ${symbol} to clipboard`, "success");
    });
  }, [showToast]);

  const handleOpenTradingView = useCallback((symbol, ctry) => {
    const prefix = ctry === "IN" ? "NSE:" : "";
    window.open(`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(prefix + symbol)}`, "_blank", "noopener,noreferrer");
  }, []);

  const handleCycleFlagColor = useCallback((symbol) => {
    const colors = ["red", "blue", "green", "orange", "purple", null];
    const currentStock = week?.stocks?.[symbol];
    const currentColor = currentStock?.flagColor || null;
    const currentIndex = colors.indexOf(currentColor);
    const nextColor = colors[(currentIndex + 1) % colors.length];
    handleSelectFlagColor(symbol, nextColor);
  }, [week?.stocks, handleSelectFlagColor]);

  const activeTargetStock = contextMenu.isOpen ? contextMenu.stock : hoveredStock;

  useStockShortcuts({
    stock: activeTargetStock ? (week?.stocks?.[activeTargetStock.symbol] || activeTargetStock) : null,
    country,
    enabled: !editingStock && Boolean(activeTargetStock) && !contextMenu.isOpen,
    onCycleFlagColor: handleCycleFlagColor,
    onToggleWatchlistModal: (stk) => {
      setContextMenu({
        isOpen: true,
        x: mousePosRef.current?.x || 300,
        y: mousePosRef.current?.y || 200,
        stock: stk,
        initialSubmenu: "watchlist",
      });
    },
    onToggleTagDropdown: (symbol) => {
      const stk = activeTargetStock || (week?.stocks?.[symbol] ? { ...week.stocks[symbol], symbol } : null);
      if (stk) {
        setContextMenu({
          isOpen: true,
          x: mousePosRef.current?.x || 300,
          y: mousePosRef.current?.y || 200,
          stock: stk,
          initialSubmenu: "tags",
        });
      }
    },
    onToggleTradable: handleToggleTradable,
    onCopySymbol: handleCopySymbol,
    onOpenTradingView: handleOpenTradingView,
    onQuickLog: onQuickLog,
    onAnalyzeStock: (stk) => setEditingStock({ ...stk, initialTab: "ai" }),
    onEditStock: setEditingStock,
    onDeleteStock: deleteStock,
  });

  const [showAddStock, setShowAddStock] = useState(false);
  const [fetchProgress, setFetchProgress] = useState({
    total: 0,
    completed: 0,
  });
  const [aiProgress, setAiProgress] = useState({
    total: 0,
    completed: 0,
  });
  const [rateLimitWait, setRateLimitWait] = useState(null); // { waitSeconds, completed, total }
  const aiAbortControllerRef = useRef(null);

  const handleStopBulkAi = useCallback(() => {
    if (aiAbortControllerRef.current) {
      aiAbortControllerRef.current.abort();
    }
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ action: "STOP_BULK_AI" }).catch(() => {});
    }
    setDetectingSectors(false);
    setAiProgress({ total: 0, completed: 0 });
    setRateLimitWait(null);
    showToast("Bulk AI Analysis stopped.", "info");
  }, [showToast]);

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef(null);
  const [showTvExportModal, setShowTvExportModal] = useState(false);

  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const importMenuRef = useRef(null);
  const fileInputRef = useRef(null);
  const importTypeRef = useRef("stocks"); // 'stocks', 'backup', or 'tv'
  const [copiedStocks, setCopiedStocks] = useState(false);
  const [bulkAddMenuOpen, setBulkAddMenuOpen] = useState(false);
  const bulkAddMenuRef = useRef(null);
  const isFiltering = searchQuery.length > 0 || Object.keys(filters).length > 0;

  const updateStockField = useCallback((symbol, field, value) => {
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek) return prev;
      const newStocks = { ...prevWeek.stocks };
      
      const newData = { ...prev };
      if (newStocks[symbol]) {
        newStocks[symbol] = {
          ...newStocks[symbol],
          [field]: value,
        };
      }
      
      if (field === "sector") {
        newData.stockSectorCache = {
          ...(prev.stockSectorCache || {}),
          [symbol.toUpperCase()]: value,
        };
      }

      newData.weeks = {
        ...(prev?.weeks || {}),
        [country]: {
          ...(prev?.weeks?.[country] || {}),
          [weekKey]: {
            ...prevWeek,
            stocks: newStocks,
          },
        },
      };
      return newData;
    });
  }, [country, weekKey, setData]);

  const updateStockParam = useCallback((symbol, paramKey, value) => {
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek) return prev;
      const newStocks = { ...prevWeek.stocks };
      if (newStocks[symbol]) {
        newStocks[symbol] = {
          ...newStocks[symbol],
          params: {
            ...(newStocks[symbol].params || {}),
            [paramKey]: value,
          },
        };
      }
      return {
        ...prev,
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
            },
          },
        },
      };
    });
  }, [country, weekKey, setData]);

  const triggerFullSync = useCallback((force = false) => {
    const allSymbols = Object.keys(week?.stocks || {});
    if (allSymbols.length === 0) return;

    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

    // Extract dynamic parameter keys based on current country
    const adrInfo = getActualParamKeyAndDef(data?.paramDefinitions, 'adr', 'adr', country);
    const liqInfo = getActualParamKeyAndDef(data?.paramDefinitions, 'liquidity', 'liquidity', country);
    const adrKey = adrInfo?.key || 'adr';
    const liqKey = liqInfo?.key || 'liquidity';

    const symbols = allSymbols.filter(symbol => {
      if (force) return true;
      const stock = week.stocks[symbol];
      if (!stock) return true;

      // Check if metrics are missing
      const params = stock.params || {};
      const rsInfo = getActualParamKeyAndDef(data?.paramDefinitions, 'rs', 'rs', country);
      const rsKey = rsInfo?.key || 'rs';
      const hasAdr = params[adrKey] !== undefined && params[adrKey] !== null && params[adrKey] !== "";
      const hasLiq = params[liqKey] !== undefined && params[liqKey] !== null && params[liqKey] !== "";
      const hasMa = params['movingAverages'] !== undefined && params['movingAverages'] !== null && params['movingAverages'] !== "";
      const hasRs = params[rsKey] !== undefined && params[rsKey] !== null && params[rsKey] !== "";
      const hasVcp = params['vcp_tightness'] !== undefined && params['vcp_tightness'] !== null && params['vcp_tightness'] !== "";

      if (!hasAdr || !hasLiq || !hasMa || !hasRs || !hasVcp) return true;

      // Check if last sync was before today
      if (!stock.lastSyncTime || stock.lastSyncTime < todayStart) return true;

      return false;
    });

    if (symbols.length === 0) {
      console.log("[Sync] All stocks are already up-to-date for today. Skipping sync.");
      return;
    }

    console.log(`[Sync] Triggering incremental sync for ${symbols.length}/${allSymbols.length} stocks...`);

    if (chrome?.runtime?.sendMessage) {
      chrome.runtime.sendMessage({
        action: "FETCH_STOCK_METRICS",
        payload: {
          symbols: symbols,
          country,
          weekKey,
          paramDefs: data.paramDefinitions,
          adrDays: data.uiConfig?.adrDays || 20,
          liquidityDays: data.uiConfig?.liquidityDays || 20,
        },
      });

      // Update local timestamp immediately to show activity
      setData(prev => {
        const newData = structuredClone(prev);
        if (newData.weeks?.[country]?.[weekKey]) {
          newData.weeks[country][weekKey].lastUpdatedTime = Date.now();
        }
        return newData;
      });
    }

    // Refresh quotes simultaneously only when explicitly forced by user
    if (force) {
      fetchQuotesForGrid(true);
    }
  }, [week, country, weekKey, data?.paramDefinitions, data?.uiConfig?.adrDays, data?.uiConfig?.liquidityDays, setData, fetchQuotesForGrid]);

  // --- AUTOMATED DAILY REFRESH ---
  const autoSyncTriggeredRef = useRef(false);
  const currentWeekSyncDate = data?.weeks?.[country]?.[weekKey]?.lastSyncDate;
  const autoRefreshMetrics = data?.uiConfig?.autoRefreshMetrics;

  useEffect(() => {
    if (!data || !weekKey || !data.weeks?.[country]?.[weekKey]) return;

    const todayStr = getLocalDateString(new Date());
    const weekData = data.weeks?.[country]?.[weekKey] || { stocks: {} };
    
    // Check setting and date
    const autoRefreshEnabled = autoRefreshMetrics !== false;
    const isSyncedToday = weekData.lastSyncDate === todayStr;

    if (autoRefreshEnabled && !isSyncedToday && !isReadOnly && !autoSyncTriggeredRef.current) {
      autoSyncTriggeredRef.current = true;
      console.log(`[AutoSync] New day detected (${todayStr}). Triggering refresh for ${country} watchlist...`);
      triggerFullSync();
      
      setData(prev => {
        const prevWeek = prev.weeks?.[country]?.[weekKey];
        if (!prevWeek || prevWeek.lastSyncDate === todayStr) return prev;
        
        return {
          ...prev,
          weeks: {
            ...(prev?.weeks || {}),
            [country]: {
              ...(prev?.weeks?.[country] || {}),
              [weekKey]: {
                ...prevWeek,
                lastSyncDate: todayStr
              }
            }
          }
        };
      });
    }
     
  }, [weekKey, country, currentWeekSyncDate, autoRefreshMetrics, isReadOnly, triggerFullSync, setData]);

  const searchInputRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target)
      ) {
        setExportMenuOpen(false);
      }
      if (
        importMenuRef.current &&
        !importMenuRef.current.contains(event.target)
      ) {
        setImportMenuOpen(false);
      }
      if (
        bulkAddMenuRef.current &&
        !bulkAddMenuRef.current.contains(event.target)
      ) {
        setBulkAddMenuOpen(false);
      }
      // Close tag dropdown if click is outside
      if (!event.target.closest(".add-tag-wrapper")) {
        setActiveTagDropdown(null);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const activeTag = document.activeElement?.tagName;
      const isInputFocused =
        activeTag === "INPUT" ||
        activeTag === "TEXTAREA" ||
        activeTag === "SELECT";

      // Alt + N -> Add Stock
      if (e.altKey && e.key.toLowerCase() === "n") {
        if (!isInputFocused) {
          e.preventDefault();
          setShowAddStock(true);
        }
      }

      // Ctrl + K (or Cmd + K) -> Focus Search Bar
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showFilters]);

  useEffect(() => {
    setTimeout(() => {
      setCurrentPage(1);
    }, 0);
  }, [weekKey, pageSize, filters, sortBy, sortDir, searchQuery]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return;

    const msgListener = (req) => {
      if (req.action === "FETCH_PROGRESS") {
        setFetchProgress(req.payload);
        if (req.payload.total > 0 && req.payload.completed >= req.payload.total) {
          setTimeout(() => {
            setFetchProgress({ total: 0, completed: 0 });
          }, 300);
        }
      } else if (req.action === "FETCH_METRICS_COMPLETE") {
        setFetchProgress({ total: 0, completed: 0 });
        showToast("Metrics updated successfully!", "success");
      } else if (req.action === "BULK_AI_PROGRESS") {
        setAiProgress(req.payload);
      } else if (req.action === "BULK_AI_RATE_LIMIT_WAIT") {
        if (!req.payload) {
          setRateLimitWait(null);
        } else {
          setRateLimitWait(req.payload);
          setAiProgress(p => ({
            ...p,
            completed: req.payload.completed !== undefined ? req.payload.completed : p.completed,
            total: req.payload.total !== undefined ? req.payload.total : p.total
          }));
        }
      } else if (req.action === "MODEL_FALLBACK_TRIGGERED") {
        const fallMsg = `Quota limit on ${req.payload.primaryModel}. Automatically switched to ${req.payload.fallbackModel}...`;
        showToast(fallMsg, "info");
      } else if (req.action === "BULK_AI_ANALYSIS_COMPLETE") {
        setAiProgress({ total: 0, completed: 0 });
        setRateLimitWait(null);
        showToast(`Background Bulk AI Analysis completed for ${req.payload.updatedCount} stocks!`, "success");
      } else if (req.action === "BULK_AI_ANALYSIS_FAILED" || req.action === "AI_LIMIT_REACHED") {
        setAiProgress({ total: 0, completed: 0 });
        setRateLimitWait(null);
        const errText = req.payload?.error || "AI Request Limit Reached. Available again shortly.";
        showToast(`AI Analysis Stopped: ${errText}`, "error");
      }
    };

    chrome.runtime.onMessage.addListener(msgListener);
    return () => chrome.runtime.onMessage.removeListener(msgListener);
  }, [showToast]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return;
    chrome.storage.local.get(["active_bulk_ai_task"], (res) => {
      const task = res?.active_bulk_ai_task;
      if (task && task.total > 0 && task.status !== "stopped") {
        setAiProgress({
          completed: task.currentIndex || 0,
          total: task.total,
          startTime: task.startTime,
          estimatedEndTime: task.estimatedEndTime
        });
        if (task.status === "waiting" && task.nextResumeTime && task.nextResumeTime > Date.now()) {
          const waitSeconds = Math.ceil((task.nextResumeTime - Date.now()) / 1000);
          setRateLimitWait({
            waitSeconds,
            completed: task.currentIndex || 0,
            total: task.total
          });
        }
      }
    });
  }, []);

  // Watchdog timer: Guarantee loadingQuotes never gets stuck spinning indefinitely.
  // Resets countdown whenever new quotes stream in, only firing if stalled for >35s.
  const quotesCount = Object.keys(quotes).length;
  useEffect(() => {
    if (!loadingQuotes) return;
    const stallTimeoutMs = 35000;
    const timer = setTimeout(() => {
      console.warn(`[Watchdog] loadingQuotes stalled for ${Math.round(stallTimeoutMs / 1000)}s without new quotes. Forcing reset.`);
      fetchAbortControllerRef.current?.abort();
      fetchAbortControllerRef.current = null;
      setLoadingQuotes(false);
    }, stallTimeoutMs);
    return () => clearTimeout(timer);
  }, [loadingQuotes, quotesCount]);

  // Watchdog timer: Guarantee fetchProgress (metrics sync) never gets stuck spinning indefinitely
  useEffect(() => {
    if (fetchProgress.total <= 0 || fetchProgress.completed >= fetchProgress.total) return;
    const timer = setTimeout(() => {
      console.warn("[Watchdog] fetchProgress stuck for >30s. Forcing reset.");
      setFetchProgress({ total: 0, completed: 0 });
    }, 30000);
    return () => clearTimeout(timer);
  }, [fetchProgress.total, fetchProgress.completed]);

  /* =====================
     BASE DATASET
  ===================== */

  /* =====================
     COLUMN CONFIG
  ===================== */
  const columnConfig = useMemo(() => {
    return data.uiConfig?.columnVisibility || {};
  }, [data.uiConfig?.columnVisibility]);
  const showNotes = columnConfig["__notes__"] !== false;
  const showLivePrice = columnConfig["__livePrice__"] !== false;
  const showBusinessScope = columnConfig["__businessScope__"] !== false;
  const showDependentIndustries = columnConfig["__dependentIndustries__"] !== false;
  const showMacroTheme = columnConfig["__macroTheme__"] !== false;


  const activeWatchlist = (data.watchlists || []).find(
    (w) => w.id === selectedWatchlistId,
  );

  const visibleParams = useMemo(() => {
    return Object.entries(params)
      .filter(([key, p]) => {
        if (!isParamRelevantForCountry(p, country)) return false;
        if (selectedWatchlistId !== "all" && activeWatchlist) {
          return (activeWatchlist.visibleParams || []).includes(key);
        }
        return columnConfig[key] !== false;
      })
      .sort((a, b) => (a[1].order ?? 999) - (b[1].order ?? 999));
  }, [params, country, selectedWatchlistId, activeWatchlist, columnConfig]);

  const colCount =
    1 + // Stock
    (showLivePrice ? 1 : 0) + // Live Price
    1 + // Sector
    (showBusinessScope ? 1 : 0) +
    (showDependentIndustries ? 1 : 0) +
    (showMacroTheme ? 1 : 0) +
    visibleParams.length +
    1 + // Checks Passed
    (showNotes ? 1 : 0) +
    1 + // Tradable
    1; // Delete

  /* =====================
     FILTERABLE PARAMS
  ===================== */
  const filterableParams = useMemo(() => {
    return Object.entries(params)
      .filter(([key, p]) => {
        if (!isParamRelevantForCountry(p, country)) return false;
        if (selectedWatchlistId !== "all" && activeWatchlist) {
          return (activeWatchlist.visibleFilters || []).includes(key);
        }
        return p.filterable;
      })
      .sort((a, b) => (a[1].order ?? 999) - (b[1].order ?? 999));
  }, [params, selectedWatchlistId, activeWatchlist, country]);

  const isSectorFilterable = data.uiConfig?.sectorFilterable === true;
  const isTradableFilterable = data.uiConfig?.tradableFilterable === true;
  const isTagFilterable = data.uiConfig?.tagFilterable === true;
  const showTags = data.uiConfig?.showTags !== false;

  const sectors = useMemo(() => {
    const rawSectors = data.uiConfig?.sectors || [];
    return rawSectors
      .filter((s) => {
        // Handle legacy string format or items with empty countries array
        if (typeof s === "string") return true;
        if (!s.countries || s.countries.length === 0) return true;
        return s.countries.includes(country);
      })
      .map((s) => (typeof s === "string" ? s : s.name))
      .sort((a, b) => a.localeCompare(b));
  }, [data.uiConfig?.sectors, country]);

  const availableScopes = useMemo(() => {
    const scopeSet = new Set();
    allStocks.forEach((s) => {
      if (Array.isArray(s.businessScope)) {
        s.businessScope.forEach((b) => scopeSet.add(b));
      }
    });
    return Array.from(scopeSet).sort();
  }, [allStocks]);

  const availableThemes = useMemo(() => {
    const themeSet = new Set();
    allStocks.forEach((s) => {
      if (Array.isArray(s.dependentIndustries)) {
        s.dependentIndustries.forEach((t) => themeSet.add(t));
      }
    });
    return Array.from(themeSet).sort();
  }, [allStocks]);

  const availableMacroThemes = useMemo(() => {
    const themeSet = new Set();
    allStocks.forEach((s) => {
      const themes = extractStockThematicThemes(s);
      themes.forEach((t) => themeSet.add(t));
    });
    return Array.from(themeSet).sort();
  }, [allStocks]);

  // Helper for export/sort logic
  const getChecksCount = useCallback((stock) => {
    const checkParams = visibleParams.filter(([, p]) => p.isCheck === true);
    let passed = 0;
    checkParams.forEach(([key, p]) => {
      if (doesParamPassCheck(stock.params?.[key], p)) {
        passed++;
      }
    });
    return passed;
  }, [visibleParams]);

  /* =====================
     FILTER LOGIC (FULL DATASET)
  ===================== */
  const filteredStocks = useMemo(() => {
    return allStocks.filter((stock) => {
      /* WATCHLIST FILTER */
      if (selectedWatchlistId !== "all") {
        const stockWatchlists = stock.watchlists || [];
        if (!stockWatchlists.includes(selectedWatchlistId)) return false;
      }

      /* SMART HYBRID SEARCH FILTER */
      if (searchQuery) {
        const rawQ = searchQuery.trim().toLowerCase();
        let mode = 'default';
        let q = rawQ;

        if (rawQ.startsWith('theme:') || rawQ.startsWith('t:')) {
          mode = 'theme';
          q = rawQ.replace(/^(theme:|t:)s*/, '');
        } else if (rawQ.startsWith('scope:') || rawQ.startsWith('s:')) {
          mode = 'scope';
          q = rawQ.replace(/^(scope:|s:)s*/, '');
        } else if (rawQ.startsWith('sector:') || rawQ.startsWith('sec:')) {
          mode = 'sector';
          q = rawQ.replace(/^(sector:|sec:)s*/, '');
        } else if (rawQ.startsWith('notes:') || rawQ.startsWith('n:')) {
          mode = 'notes';
          q = rawQ.replace(/^(notes:|n:)s*/, '');
        }

        if (q) {
          if (mode === 'theme') {
            const macroMatch = (stock.macroTheme || "").toLowerCase().includes(q);
            const vectorMatch = Array.isArray(stock.thematicVectors) && stock.thematicVectors.some(v =>
              (v.theme || "").toLowerCase().includes(q) ||
              (v.thesis || "").toLowerCase().includes(q) ||
              (v.role || "").toLowerCase().includes(q)
            );
            const themeMatch = Array.isArray(stock.dependentIndustries) && stock.dependentIndustries.some(t => (t || "").toLowerCase().includes(q));
            if (!macroMatch && !vectorMatch && !themeMatch) return false;
          } else if (mode === 'scope') {
            const scopeMatch = Array.isArray(stock.businessScope) && stock.businessScope.some(b => (b || "").toLowerCase().includes(q));
            if (!scopeMatch) return false;
          } else if (mode === 'sector') {
            const sectorMatch = (stock.sector || "").toLowerCase().includes(q);
            if (!sectorMatch) return false;
          } else if (mode === 'notes') {
            const notesMatch = (stock.notes || "").toLowerCase().includes(q);
            if (!notesMatch) return false;
          } else {
            // Default: Clean Symbol and Company Name matching only
            const symbolMatch = stock.symbol.toLowerCase().includes(q);
            const nameMatch = (stock.name || stock.longName || "").toLowerCase().includes(q);
            if (!symbolMatch && !nameMatch) return false;
          }
        }
      }

      /*SECTOR FILTER*/
      if (isSectorFilterable) {
        const sectorFilter = filters.__sector__;
        if (Array.isArray(sectorFilter) && sectorFilter.length > 0) {
          if (!sectorFilter.includes(stock.sector)) return false;
        } else if (typeof sectorFilter === "string" && sectorFilter !== "") {
          if (stock.sector !== sectorFilter) return false;
        }
      }

      /* BUSINESS SCOPE FILTER */
      const scopeFilter = filters.__businessScope__;
      if (Array.isArray(scopeFilter) && scopeFilter.length > 0) {
        const stockScopes = stock.businessScope || [];
        if (!scopeFilter.some(sf => stockScopes.includes(sf))) return false;
      } else if (typeof scopeFilter === "string" && scopeFilter !== "") {
        if (!(stock.businessScope || []).includes(scopeFilter)) return false;
      }

      /* MACRO THEME FILTER */
      const macroFilter = filters.__macroTheme__;
      if (Array.isArray(macroFilter) && macroFilter.length > 0) {
        const stockThemes = extractStockThematicThemes(stock);
        if (!macroFilter.some(mf => stockThemes.includes(mf))) return false;
      } else if (typeof macroFilter === "string" && macroFilter !== "") {
        const stockThemes = extractStockThematicThemes(stock);
        if (!stockThemes.includes(macroFilter)) return false;
      }

      /* DEPENDENT THEMES FILTER */
      const themeFilter = filters.__dependentIndustries__;
      if (Array.isArray(themeFilter) && themeFilter.length > 0) {
        const stockThemes = stock.dependentIndustries || [];
        if (!themeFilter.some(tf => stockThemes.includes(tf))) return false;
      } else if (typeof themeFilter === "string" && themeFilter !== "") {
        if (!(stock.dependentIndustries || []).includes(themeFilter)) return false;
      }
      /* SYMBOLS FILTER */
      const symbolsFilter = filters.__symbols__;
      if (Array.isArray(symbolsFilter) && symbolsFilter.length > 0) {
        if (!symbolsFilter.includes(stock.symbol)) return false;
      } else if (typeof symbolsFilter === "string" && symbolsFilter !== "") {
        if (stock.symbol !== symbolsFilter) return false;
      }
      /* TRADABLE FILTER */
      const tradableFilter = filters.__tradable__;
      if (tradableFilter !== undefined && tradableFilter !== "") {
        if (stock.tradable !== tradableFilter) {
          return false;
        }
      }
      /* TAG FILTER */
      if (isTagFilterable) {
        const tagFilter = filters.__tag__;
        if (Array.isArray(tagFilter) && tagFilter.length > 0) {
          if (!stock.tags || !stock.tags.some((t) => tagFilter.includes(t)))
            return false;
        } else if (typeof tagFilter === "string" && tagFilter !== "") {
          if (!stock.tags || !stock.tags.includes(tagFilter)) return false;
        }
      }
      /*Param FILTER*/
      const passesParams = filterableParams.every(([key, p]) => {
        const filterVal = filters[key];
        if (
          filterVal === undefined ||
          filterVal === "" ||
          (Array.isArray(filterVal) && filterVal.length === 0)
        )
          return true;

        const stockVal = stock.params?.[key];

        // --- SMART MOVING AVERAGE FILTERING (COMBO CASE SUPPORT) ---
        if (key === "movingAverages" && stockVal && filterVal) {
          const parseMAs = (str) => {
            if (!str || typeof str !== 'string') return [];
            if (str.toLowerCase().includes("below all")) return ["below"];
            return str.match(/\d+/g) || [];
          };

          const stockAboveMAs = parseMAs(stockVal);
          const isStockBelowAll = stockAboveMAs.includes("below");

          if (filterVal && typeof filterVal === 'object' && !Array.isArray(filterVal)) {
            const conditions = Object.entries(filterVal);
            if (conditions.length === 0) return true;

            return conditions.every(([ma, mode]) => {
              if (mode === "below") {
                // Below condition: Price is NOT in the "above" set for that period
                if (isStockBelowAll) return true;
                return !stockAboveMAs.includes(ma);
              } else {
                // Above condition: Price IS in the "above" set for that period
                if (isStockBelowAll) return false;
                return stockAboveMAs.includes(ma);
              }
            });
          }

          // Fallback / Initial State support
          return true;
        }

        if (stockVal === undefined) return false;

        if (p.type === "checkbox") {
          return Boolean(stockVal) === Boolean(filterVal);
        }

        if (p.type === "select") {
          const filterArr = Array.isArray(filterVal)
            ? filterVal
            : filterVal
              ? [filterVal]
              : [];
          if (filterArr.length === 0) return true;
          return filterArr.includes(stockVal);
        }

        if (p.type === "number") {
          let effectiveFilterVal = String(filterVal);
          if (key.toLowerCase().includes("liquidity") || (p.label && p.label.toLowerCase().includes("liquidity"))) {
             if (!/[MCr]/i.test(effectiveFilterVal)) {
                const unit = country === "IN" ? "Cr" : "M";
                // Append unit to any number in the filter (handles ranges and operators)
                effectiveFilterVal = effectiveFilterVal.replace(/(\d+(?:\.\d+)?)/g, `$1${unit}`);
             }
          }
          return checkCondition(stockVal, effectiveFilterVal, "number");
        }

        if (p.type === "date") {
          return checkCondition(stockVal, filterVal, "date");
        }

        if (p.type === "text") {
          return (String(stockVal || ""))
            .toLowerCase()
            .includes(String(filterVal).toLowerCase());
        }

        return true;
      });

      if (!passesParams) return false;

      /* PRICE TREND FILTER */
      if (priceTrendFilter === "up") {
        const q = quotes[stock.symbol] || stock;
        if (!q || q.dailyChangePct === undefined || q.dailyChangePct <= 0) return false;
      } else if (priceTrendFilter === "down") {
        const q = quotes[stock.symbol] || stock;
        if (!q || q.dailyChangePct === undefined || q.dailyChangePct >= 0) return false;
      }

      return true;
    });
  }, [
    allStocks,
    filters,
    filterableParams,
    isSectorFilterable,
    isTagFilterable,
    searchQuery,
    selectedWatchlistId,
    country,
    priceTrendFilter,
    quotes,
  ]);


  /* =====================
     SORT LOGIC (FULL FILTERED DATA)
  ===================== */
  const sortedStocks = useMemo(() => {
    if (!sortBy) return filteredStocks;

    return [...filteredStocks].sort((a, b) => {
      let aVal, bVal;

      if (sortBy === "__checks__") {
        aVal = getChecksCount(a);
        bVal = getChecksCount(b);
      } else if (sortBy === "__livePrice__") {
        const aNum = (quotes[a.symbol]?.dailyChangePct ?? a.dailyChangePct) ?? 0;
        const bNum = (quotes[b.symbol]?.dailyChangePct ?? b.dailyChangePct) ?? 0;
        return sortDir === "asc" ? aNum - bNum : bNum - aNum;
      } else if (sortBy === "__macroTheme__") {
        const aRaw = a.macroTheme || (Array.isArray(a.dependentIndustries) && a.dependentIndustries[0]) || "";
        const bRaw = b.macroTheme || (Array.isArray(b.dependentIndustries) && b.dependentIndustries[0]) || "";
        aVal = normalizeMacroTheme(aRaw) || aRaw;
        bVal = normalizeMacroTheme(bRaw) || bRaw;
      } else {
        aVal = a[sortBy] ?? a.params?.[sortBy];
        bVal = b[sortBy] ?? b.params?.[sortBy];
      }

      if (aVal == null) return 1;
      if (bVal == null) return -1;



      // Numeric Sort
      const paramDef = params[sortBy];
      if (paramDef?.type === "number") {
        const aNum = cleanNumeric(aVal);
        const bNum = cleanNumeric(bVal);
        if (isNaN(aNum) && isNaN(bNum)) return 0;
        if (isNaN(aNum)) return 1;
        if (isNaN(bNum)) return -1;
        return sortDir === "asc" ? aNum - bNum : bNum - aNum;
      }

      if (paramDef?.type === "select" && Array.isArray(paramDef.options)) {
        const aIdx = paramDef.options.indexOf(aVal);
        const bIdx = paramDef.options.indexOf(bVal);
        // If one of the values is not found in options, it will be -1
        return sortDir === "asc" ? aIdx - bIdx : bIdx - aIdx;
      }

      if (typeof aVal === "boolean") {
        return sortDir === "asc"
          ? Number(aVal) - Number(bVal)
          : Number(bVal) - Number(aVal);
      }

      if (paramDef?.type === "date") {
        const dA = parseInstitutionalDate(aVal);
        const dB = parseInstitutionalDate(bVal);
        if (!dA && !dB) return 0;
        if (!dA) return 1;
        if (!dB) return -1;
        return sortDir === "asc" ? dA - dB : dB - dA;
      }

      return sortDir === "asc"
        ? String(aVal).localeCompare(String(bVal))
        : String(bVal).localeCompare(String(aVal));
    });
  }, [filteredStocks, sortBy, sortDir, quotes, getChecksCount, params]);

  const advancesAndDeclines = useMemo(() => {
    let advances = 0;
    let declines = 0;
    let unchanged = 0;
    let totalWithQuotes = 0;

    filteredStocks.forEach((stock) => {
      const q = quotes[stock.symbol] || stock;
      if (q && q.dailyChangePct !== undefined) {
        totalWithQuotes++;
        if (q.dailyChangePct > 0) {
          advances++;
        } else if (q.dailyChangePct < 0) {
          declines++;
        } else {
          unchanged++;
        }
      }
    });

    return { advances, declines, unchanged, total: totalWithQuotes };
  }, [filteredStocks, quotes]);

  const totalPages = Math.max(1, Math.ceil(sortedStocks.length / pageSize));

  const start = (currentPage - 1) * pageSize;
  const end = start + pageSize;

  const stocks = sortedStocks.slice(start, end);

  // Auto-open stock modal if ?symbol=XYZ or ?edit=XYZ is present in URL
  useEffect(() => {
    if (urlParamHandledRef.current) return;
    try {
      if (typeof window !== 'undefined' && window.location.search) {
        const params = new URLSearchParams(window.location.search);
        const urlSymbol = params.get('symbol') || params.get('edit');
        if (urlSymbol) {
          urlParamHandledRef.current = true;
          const clean = urlSymbol.replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
          const found = (sortedStocks || []).find(
            (s) => (s?.symbol || '').replace(/^(NSE|BSE|NFO|MCX):/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase() === clean
          );
          if (found) {
            setEditingStock(found);
          } else {
            setEditingStock({ symbol: clean });
          }
        }
      }
    } catch (_e) {}
  }, [sortedStocks]);

  function toggleSort(col) {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir("asc");
    }
  }

  function setFilter(key, value) {
    setFilters((f) => ({ ...f, [key]: value }));
  }


  const activeFilters = useMemo(() => {
    return Object.entries(filters).filter(([_key, value]) => {
      if (value === undefined || value === "") return false;
      if (Array.isArray(value) && value.length === 0) return false;
      // MA toggle filter object: active only if mas has selections
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return Object.keys(value).length > 0;
      }
      return true;
    });
  }, [filters]);

  const [colWidths, setColWidths] = useState(() => {
    try {
      const saved = localStorage.getItem('tradeclarity_stockgrid_col_widths');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const handleMouseDown = (e, colKey) => {
    e.preventDefault();
    e.stopPropagation();
    const th = e.target.closest("th");
    const startX = e.clientX;
    const startWidth = th.getBoundingClientRect().width;
    let latestWidth = startWidth;

    const handleMouseMove = (moveEvent) => {
      latestWidth = Math.max(60, startWidth + (moveEvent.clientX - startX));
      setColWidths((prev) => ({ ...prev, [colKey]: latestWidth }));
    };

    const handleMouseUp = () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.body.classList.remove("resizing");

      setColWidths((prev) => {
        const next = { ...prev, [colKey]: latestWidth };
        try {
          localStorage.setItem('tradeclarity_stockgrid_col_widths', JSON.stringify(next));
        } catch (err) {
          console.warn("Failed to save column widths to localStorage:", err);
        }
        return next;
      });
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    document.body.classList.add("resizing");
  };

  const resetColWidth = (e, colKey) => {
    e.stopPropagation();
    setColWidths((prev) => {
      const newWidths = { ...prev };
      delete newWidths[colKey];
      try {
        localStorage.setItem('tradeclarity_stockgrid_col_widths', JSON.stringify(newWidths));
      } catch (err) {
        console.warn("Failed to save column widths to localStorage:", err);
      }
      return newWidths;
    });
  };

  /* =====================
     CRUD
  ===================== */
  const handleAddStock = useCallback((input, selectedWlIds = [], overrideWeekKey = null) => {
    const effectiveWeek = overrideWeekKey || weekKey;
    const symbols = input
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (symbols.length === 0) return [];

    const currentWeek = data.weeks?.[country]?.[effectiveWeek] || { stocks: {} };
    const currentStocks = currentWeek.stocks || {};
    const newSymbolsAdded = symbols.filter((symbol) => !currentStocks[symbol]);
    const unhydratedSymbols = symbols.filter((symbol) => {
      const s = currentStocks[symbol];
      if (!s) return false;
      return !s.lastSyncTime && !s.params?.movingAverages && !s.isInvalid;
    });
    const symbolsToHydrate = Array.from(new Set([...newSymbolsAdded, ...unhydratedSymbols]));

    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[effectiveWeek] || { stocks: {} };
      const newStocks = { ...(prevWeek.stocks || {}) };
      const newCache = { ...(prev.stockSectorCache || {}) };
      const newSectorsList = [...(prev.uiConfig?.sectors || prev.sectors || [])];

      symbols.forEach((symbol) => {
        const symUpper = symbol.toUpperCase();
        const cachedThematic = prev.stockThematicCache?.[symUpper];
        const cachedSector =
          newCache[symUpper] || cachedThematic?.sector || stockMetadata[country]?.[symUpper]?.sector || "";

        if (cachedSector) {
          if (!newCache[symUpper]) {
            newCache[symUpper] = cachedSector;
          }
          const exists = newSectorsList.some(
            (sec) => (sec.name || "").toLowerCase() === cachedSector.toLowerCase()
          );
          if (!exists) {
            newSectorsList.push({ name: cachedSector, countries: [country] });
          }
        }

        const localMeta = stockMetadata[country]?.[symUpper];
        const initialMacroTheme = cachedThematic?.macroTheme || localMeta?.macroTheme || "";
        const initialThematicVectors = cachedThematic?.thematicVectors || localMeta?.thematicVectors || [];
        const initialBusinessScope = cachedThematic?.businessScope || localMeta?.businessScope || [];
        const initialDependentIndustries = cachedThematic?.dependentIndustries || localMeta?.dependentIndustries || [];

        if (!newStocks[symbol]) {
          newStocks[symbol] = {
            symbol,
            sector: cachedSector,
            macroTheme: initialMacroTheme,
            thematicVectors: initialThematicVectors,
            businessScope: initialBusinessScope,
            dependentIndustries: initialDependentIndustries,
            tradable: false,
            notes: "",
            tags: [],
            params: {},
            watchlists: [...selectedWlIds],
          };
        } else if (selectedWlIds.length > 0) {
          const existing = newStocks[symbol];
          const mergedWls = Array.from(
            new Set([...(existing.watchlists || []), ...selectedWlIds]),
          );
          newStocks[symbol] = {
            ...existing,
            sector: existing.sector || cachedSector,
            watchlists: mergedWls,
          };
        }
      });

      return {
        ...prev,
        stockSectorCache: newCache,
        uiConfig: {
          ...(prev.uiConfig || {}),
          sectors: newSectorsList,
        },
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [effectiveWeek]: {
              ...prevWeek,
              stocks: newStocks,
            },
          },
        },
      };
    });

    // Trigger background API hydration immediately if enabled
    if (
      symbolsToHydrate.length > 0 &&
      data?.uiConfig?.enableApiHydration !== false
    ) {
      if (chrome?.runtime?.sendMessage) {
        chrome.runtime.sendMessage({
          action: "FETCH_STOCK_METRICS",
          payload: {
            symbols: symbolsToHydrate,
            country,
            weekKey: effectiveWeek,
            paramDefs: data.paramDefinitions,
            adrDays: data.uiConfig?.adrDays || 20,
            liquidityDays: data.uiConfig?.liquidityDays || 20,
          },
        });
      }
    }

    showToast(`Added ${symbols.length} stock(s) to watchlist`, "success");
    return symbolsToHydrate;
  }, [country, data, weekKey, showToast, setData]);

  function handleUpdateStock(updatedStock) {
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey] || { stocks: {} };
      const newStocks = { ...(prevWeek.stocks || {}) };
      newStocks[updatedStock.symbol] = updatedStock;

      return {
        ...prev,
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
              lastUpdatedTime: Date.now(),
            },
          },
        },
      };
    });
  }

  async function deleteStock(symbol) {
    const isWatchlistSpecific = selectedWatchlistId && selectedWatchlistId !== "all" && activeWatchlist;
    const confirmMessage = isWatchlistSpecific
      ? `Remove ${symbol} from watchlist "${activeWatchlist.name}"?`
      : `Delete ${symbol}?`;

    if (!(await confirm(confirmMessage, { confirmSettingsKey: 'skipDeleteConfirm' }))) return false;

    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey] || { stocks: {} };
      const newStocks = { ...(prevWeek.stocks || {}) };

      if (isWatchlistSpecific) {
        const stock = newStocks[symbol];
        if (stock) {
          const updatedWatchlists = (stock.watchlists || []).filter((id) => id !== selectedWatchlistId);
          newStocks[symbol] = {
            ...stock,
            watchlists: updatedWatchlists,
          };
        }
      } else {
        delete newStocks[symbol];
      }

      return {
        ...prev,
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
            },
          },
        },
      };
    });

    showToast(isWatchlistSpecific ? `Removed ${symbol} from watchlist` : `Deleted ${symbol}`, "success");
    return true;
  }

  const handleBulkDeleteSelected = useCallback(async () => {
    if (selectedSymbols.size === 0) return;
    const count = selectedSymbols.size;
    const isWatchlistSpecific = selectedWatchlistId && selectedWatchlistId !== "all" && activeWatchlist;
    const confirmMessage = isWatchlistSpecific
      ? `Remove all ${count} selected stocks from watchlist "${activeWatchlist.name}"?`
      : `Permanently delete all ${count} selected stocks?`;

    if (!(await confirm(confirmMessage, { confirmSettingsKey: "skipDeleteConfirm" }))) return;

    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey] || { stocks: {} };
      const newStocks = { ...(prevWeek.stocks || {}) };

      selectedSymbols.forEach((sym) => {
        if (isWatchlistSpecific) {
          const stk = newStocks[sym];
          if (stk) {
            newStocks[sym] = {
              ...stk,
              watchlists: (stk.watchlists || []).filter((id) => id !== selectedWatchlistId),
            };
          }
        } else {
          delete newStocks[sym];
        }
      });

      return {
        ...prev,
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
              lastUpdatedTime: Date.now(),
            },
          },
        },
      };
    });

    setSelectedSymbols(new Set());
    showToast(
      isWatchlistSpecific
        ? `Removed ${count} stocks from watchlist "${activeWatchlist.name}"`
        : `Deleted ${count} stocks`,
      "success"
    );
  }, [selectedSymbols, selectedWatchlistId, activeWatchlist, confirm, country, weekKey, setData, showToast]);

  const handleBulkAddToWatchlist = useCallback((targetWlId) => {
    if (selectedSymbols.size === 0 || !targetWlId) return;
    const count = selectedSymbols.size;
    const targetWl = (data.watchlists || []).find((w) => w.id === targetWlId);
    const targetName = targetWl?.name || targetWlId;

    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey] || { stocks: {} };
      const newStocks = { ...(prevWeek.stocks || {}) };

      selectedSymbols.forEach((sym) => {
        const stk = newStocks[sym];
        if (stk) {
          const existing = stk.watchlists || [];
          if (!existing.includes(targetWlId)) {
            newStocks[sym] = {
              ...stk,
              watchlists: [...existing, targetWlId],
            };
          }
        }
      });

      return {
        ...prev,
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
              lastUpdatedTime: Date.now(),
            },
          },
        },
      };
    });

    setSelectedSymbols(new Set());
    showToast(`Added ${count} stocks to "${targetName}"`, "success");
  }, [selectedSymbols, data.watchlists, country, weekKey, setData, showToast]);

  const _handleBulkMoveToWatchlist = useCallback((targetWlId) => {
    if (selectedSymbols.size === 0 || !targetWlId) return;
    const count = selectedSymbols.size;
    const targetWl = (data.watchlists || []).find((w) => w.id === targetWlId);
    const targetName = targetWl?.name || targetWlId;
    const isWatchlistSpecific = selectedWatchlistId && selectedWatchlistId !== "all";

    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey] || { stocks: {} };
      const newStocks = { ...(prevWeek.stocks || {}) };

      selectedSymbols.forEach((sym) => {
        const stk = newStocks[sym];
        if (stk) {
          let existing = stk.watchlists || [];
          if (isWatchlistSpecific) {
            existing = existing.filter((id) => id !== selectedWatchlistId);
          }
          if (!existing.includes(targetWlId)) {
            existing = [...existing, targetWlId];
          }
          newStocks[sym] = {
            ...stk,
            watchlists: existing,
          };
        }
      });

      return {
        ...prev,
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
              lastUpdatedTime: Date.now(),
            },
          },
        },
      };
    });

    setSelectedSymbols(new Set());
    showToast(`Moved ${count} stock${count > 1 ? "s" : ""} to "${targetName}"`, "success");
  }, [selectedSymbols, selectedWatchlistId, data.watchlists, country, weekKey, setData, showToast]);

  function addTag(stock, tag) {
    if (!tag || stock.tags?.includes(tag)) return;

    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek) return prev;
      const newStocks = { ...prevWeek.stocks };
      if (newStocks[stock.symbol]) {
        newStocks[stock.symbol] = {
          ...newStocks[stock.symbol],
          tags: [...(newStocks[stock.symbol].tags || []), tag],
        };
      }
      return {
        ...prev,
        weeks: {
          ...prev.weeks,
          [country]: {
            ...prev.weeks[country],
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
            },
          },
        },
      };
    });
  }

  function removeTag(stock, tagToRemove) {
    setData((prev) => {
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek) return prev;
      const newStocks = { ...prevWeek.stocks };
      if (newStocks[stock.symbol]) {
        newStocks[stock.symbol] = {
          ...newStocks[stock.symbol],
          tags: (newStocks[stock.symbol].tags || []).filter((t) => t !== tagToRemove),
        };
      }
      return {
        ...prev,
        weeks: {
          ...prev.weeks,
          [country]: {
            ...prev.weeks[country],
            [weekKey]: {
              ...prevWeek,
              stocks: newStocks,
            },
          },
        },
      };
    });
  }

  function renderSortIndicator(col) {
    const isActive = sortBy === col;
    return (
      <span className={`sort-indicator-v3 ${isActive ? "active" : ""}`}>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`sort-up ${isActive && sortDir === "asc" ? "on" : ""}`}
        >
          <path d="m18 15-6-6-6 6" />
        </svg>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`sort-down ${isActive && sortDir === "desc" ? "on" : ""}`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </span>
    );
  }

  function getExportFilename(extension, scope) {
    let dateLabel = "all";
    if (weekKey) {
      const [y, m, d] = weekKey.split("-").map(Number);
      const sunday = new Date(y, m - 1, d);
      const monday = new Date(sunday);
      monday.setDate(sunday.getDate() + 1);
      const friday = new Date(sunday);
      friday.setDate(sunday.getDate() + 5);

      const formatDate = (date) => {
        const d = String(date.getDate()).padStart(2, "0");
        const m = String(date.getMonth() + 1).padStart(2, "0");
        const y = date.getFullYear();
        return `${d}-${m}-${y}`;
      };
      dateLabel = `${formatDate(monday)}_to_${formatDate(friday)}`;
    }
    return `stocks_export_${scope}_${dateLabel}.${extension}`;
  }

  // Exported for CSV export
  function handleExport(format, scope) {
    setExportMenuOpen(false);
    if (format === "csv") {
      handleExportCSV(scope);
    } else if (format === "json") {
      handleExportJSON(scope);
    }
  }

  function handleExportCSV(scope = "filtered") {
    const exportData = scope === "all" ? allStocks : sortedStocks;

    if (!exportData || exportData.length === 0) {
      showToast("No data to export!", "warning");
      return;
    }
    const headers = [
      "Symbol",
      "Sector",
      ...visibleParams.map(([key]) => data.paramDefinitions[key]?.label || key),
      "Checks Passed",
      "Tags",
      "Tradable",
      "Notes",
    ];

    const rows = exportData.map((stock) => {
      const checks = getChecksCount(stock);
      return [
        stock.symbol,
        stock.sector,
        ...visibleParams.map(([key]) => stock.params?.[key] ?? ""),
        checks,
        (stock.tags || []).join(", "),
        stock.tradable ? "Yes" : "No",
        stock.notes ?? "",
      ];
    });

    const csvContent = [
      headers.join(","),
      ...rows.map((r) => r.join(",")),
    ].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", getExportFilename("csv", scope));
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("Exported CSV successfully", "success");
  }

  function handleExportJSON(scope = "filtered") {
    const exportData = scope === "all" ? allStocks : sortedStocks;

    if (!exportData || exportData.length === 0) {
      showToast("No data to export!", "warning");
      return;
    }

    const blob = new Blob([JSON.stringify(exportData, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", getExportFilename("json", scope));
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("Exported JSON successfully", "success");
  }

  function handleFileChange(e) {
    const file = e.target.files[0];
    if (!file) return;

    // Reset input value to allow re-importing the same file if needed
    e.target.value = "";

    const reader = new FileReader();

    reader.onload = (event) => {
      const content = event.target.result;

      if (importTypeRef.current === "tv") {
        try {
          const sectorList = sectors || [];
          const parsedStocks = parseTradingViewData(content, sectorList);
          setImportPendingStocks(parsedStocks);
        } catch (err) {
          showToast(err.message || "Failed to parse text file", "error");
        }
        return;
      }

      try {
        const json = JSON.parse(content);

        if (importTypeRef.current === "backup") {
          onImportAll(json);
        } else {
          // Stock Import Validation
          if (!Array.isArray(json)) {
            const example = [
              { symbol: "AAPL", sector: "Technology", tradable: true },
            ];
            alert(
              `Invalid Import File.\n\nExpected a JSON Array of stocks.\n\nExample Format:\n${JSON.stringify(example, null, 2)}`,
            );
            return;
          }
          if (json.length > 0 && !json[0].symbol) {
            const example = [{ symbol: "AAPL", sector: "Technology" }];
            alert(
              `Invalid Stock Data.\n\nItems in the array are missing the 'symbol' property.\n\nExample Format:\n${JSON.stringify(example, null, 2)}`,
            );
            return;
          }
          setImportPendingStocks(json);
        }
      } catch (_err) {
        showToast("Failed to parse JSON file", "error");
      }
    };

    reader.readAsText(file);
  }

  function triggerImport(type) {
    importTypeRef.current = type;
    setImportMenuOpen(false);
    if (fileInputRef.current) {
      if (type === "tv") {
        fileInputRef.current.accept = ".txt,.csv";
      } else {
        fileInputRef.current.accept = ".json";
      }
      fileInputRef.current.click();
    }
  }

  function importStocks(stocksArray) {
    if (!stocksArray || stocksArray.length === 0) return;

    const currentWeekData = data.weeks?.[country]?.[weekKey] || { stocks: {} };
    const currentStocks = currentWeekData.stocks || {};
    const newSymbolsAdded = [];
    let count = 0;

    stocksArray.forEach((s) => {
      if (s.symbol) {
        if (!currentStocks[s.symbol]) {
          newSymbolsAdded.push(s.symbol);
        }
        count++;
      }
    });

    setData((prev) => {
      const prevWeekData = prev.weeks[country]?.[weekKey] || { stocks: {} };
      const newStocks = { ...prevWeekData.stocks };
      const newSectorCache = { ...(prev.stockSectorCache || {}) };
      const newThematicCache = { ...(prev.stockThematicCache || {}) };
      const newSectorsList = [...(prev.uiConfig?.sectors || prev.sectors || [])];

      stocksArray.forEach((s) => {
        if (s.symbol) {
          const symUpper = s.symbol.toUpperCase();
          const existing = newStocks[s.symbol];
          const cachedThematic = newThematicCache[symUpper];
          const localMeta = stockMetadata[country]?.[symUpper];

          const resolvedSector =
            s.sector ||
            existing?.sector ||
            newSectorCache[symUpper] ||
            cachedThematic?.sector ||
            localMeta?.sector ||
            "";

          if (resolvedSector) {
            if (!newSectorCache[symUpper]) {
              newSectorCache[symUpper] = resolvedSector;
            }
            const exists = newSectorsList.some(
              (sec) => (sec.name || "").toLowerCase() === resolvedSector.toLowerCase()
            );
            if (!exists) {
              newSectorsList.push({ name: resolvedSector, countries: [country] });
            }
          }

          const resolvedMacroTheme =
            s.macroTheme ||
            existing?.macroTheme ||
            cachedThematic?.macroTheme ||
            localMeta?.macroTheme ||
            "";
          const resolvedThematicVectors =
            (s.thematicVectors && s.thematicVectors.length > 0)
              ? s.thematicVectors
              : (existing?.thematicVectors && existing.thematicVectors.length > 0)
                ? existing.thematicVectors
                : (cachedThematic?.thematicVectors && cachedThematic.thematicVectors.length > 0)
                  ? cachedThematic.thematicVectors
                  : (localMeta?.thematicVectors || []);
          const resolvedBusinessScope =
            (s.businessScope && s.businessScope.length > 0)
              ? s.businessScope
              : (existing?.businessScope && existing.businessScope.length > 0)
                ? existing.businessScope
                : (cachedThematic?.businessScope && cachedThematic.businessScope.length > 0)
                  ? cachedThematic.businessScope
                  : (localMeta?.businessScope || []);
          const resolvedDependentIndustries =
            (s.dependentIndustries && s.dependentIndustries.length > 0)
              ? s.dependentIndustries
              : (existing?.dependentIndustries && existing.dependentIndustries.length > 0)
                ? existing.dependentIndustries
                : (cachedThematic?.dependentIndustries && cachedThematic.dependentIndustries.length > 0)
                  ? cachedThematic.dependentIndustries
                  : (localMeta?.dependentIndustries || []);

          const base = {
            symbol: s.symbol,
            sector: resolvedSector,
            macroTheme: resolvedMacroTheme,
            thematicVectors: resolvedThematicVectors,
            businessScope: resolvedBusinessScope,
            dependentIndustries: resolvedDependentIndustries,
            tradable: false,
            notes: "",
            tags: [],
            params: {},
          };

          newStocks[s.symbol] = {
            ...base,
            ...existing,
            ...s,
            // Preserve existing populated fields — don't let empty import data wipe them
            sector: resolvedSector,
            macroTheme: resolvedMacroTheme,
            thematicVectors: resolvedThematicVectors,
            businessScope: resolvedBusinessScope,
            dependentIndustries: resolvedDependentIndustries,
            notes: s.notes || existing?.notes || "",
            tradable: (s.tradable !== undefined && s.tradable !== false) ? s.tradable : (existing?.tradable || false),
            params: { ...(existing?.params || {}), ...(s.params || {}) },
            tags: (s.tags && s.tags.length > 0) ? s.tags : (existing?.tags || []),
            watchlists: Array.from(
              new Set([
                ...(existing?.watchlists || []),
                ...(s.watchlists || []),
              ]),
            ),
          };
        }
      });

      return {
        ...prev,
        stockSectorCache: newSectorCache,
        stockThematicCache: newThematicCache,
        uiConfig: {
          ...(prev.uiConfig || {}),
          sectors: newSectorsList,
        },
        weeks: {
          ...(prev?.weeks || {}),
          [country]: {
            ...(prev?.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeekData,
              stocks: newStocks,
            },
          },
        },
      };
    });

    // Trigger background API hydration immediately if enabled
    if (
      newSymbolsAdded.length > 0 &&
      data?.uiConfig?.enableApiHydration !== false
    ) {
      if (chrome?.runtime?.sendMessage) {
        chrome.runtime.sendMessage({
          action: "FETCH_STOCK_METRICS",
          payload: {
            symbols: newSymbolsAdded,
            country,
            weekKey,
            paramDefs: data.paramDefinitions,
            adrDays: data.uiConfig?.adrDays || 20,
            liquidityDays: data.uiConfig?.liquidityDays || 20,
          },
        });
      }
    }

    if (count > 0) {
      showToast(`Imported ${count} stocks successfully.`, "success");
    }
  }

  /* =====================
     RENDER
  ===================== */
  return (
    <div 
      className="grid-wrapper stock-grid-container"
      style={{
        "--progress-width": `${(fetchProgress.completed / Math.max(1, fetchProgress.total)) * 100}%`,
        "--ai-progress-width": `${(aiProgress.completed / Math.max(1, aiProgress.total)) * 100}%`,
        "--filter-summary-offset": (activeFilters.length > 0 || priceTrendFilter !== null) ? "44px" : "0px",
        "--cw-symbol": colWidths["symbol"] ? `${colWidths["symbol"]}px` : "auto",
        "--cw-livePrice": colWidths["__livePrice__"] ? `${colWidths["__livePrice__"]}px` : "auto",
        "--cw-sector": colWidths["sector"] ? `${colWidths["sector"]}px` : "auto",
        "--cw-checks": colWidths["__checks__"] ? `${colWidths["__checks__"]}px` : "auto",
        "--cw-tradable": colWidths["tradable"] ? `${colWidths["tradable"]}px` : "auto",
        "--cw-businessScope": colWidths["__businessScope__"] ? `${colWidths["__businessScope__"]}px` : "auto",
        "--cw-dependentIndustries": colWidths["__dependentIndustries__"] ? `${colWidths["__dependentIndustries__"]}px` : "auto",
        "--cw-macroTheme": colWidths["__macroTheme__"] ? `${colWidths["__macroTheme__"]}px` : "190px",
        "--cw-notes": colWidths["__notes__"] ? `${colWidths["__notes__"]}px` : "auto",
        ...visibleParams.reduce((acc, [key]) => {
          acc[`--cw-${key}`] = colWidths[key] ? `${colWidths[key]}px` : "auto";
          return acc;
        }, {})
      }}
    >
      {/* WATCHLIST FILTER DRAWER (RIGHT SIDE SLIDE-OVER) */}
      <WatchlistFilterDrawer
        isOpen={showFilters}
        onClose={() => setShowFilters(false)}
        filters={filters}
        setFilter={setFilter}
        setFilters={setFilters}
        priceTrendFilter={priceTrendFilter}
        setPriceTrendFilter={setPriceTrendFilter}
        activeFilters={activeFilters}
        isSectorFilterable={isSectorFilterable}
        sectors={sectors}
        isTagFilterable={isTagFilterable}
        availableTags={availableTags}
        availableScopes={availableScopes}
        availableThemes={availableThemes}
        availableMacroThemes={availableMacroThemes}
        filterableParams={filterableParams}
        isTradableFilterable={isTradableFilterable}
        country={country}
      />

      {/* COMPACT ACTIVE FILTERS SUMMARY BAR */}
      {(activeFilters.length > 0 || priceTrendFilter !== null) && (
        <div className="active-filters-summary-bar">
          <div className="summary-pills-list">
            {priceTrendFilter && (
              <span className="summary-pill active-trend">
                Price Action: <strong>{priceTrendFilter === 'up' ? '▲ Advances' : '▼ Declines'}</strong>
                <button
                  type="button"
                  onClick={() => setPriceTrendFilter(null)}
                  className="pill-remove-btn"
                  title="Remove price action filter"
                >
                  ✕
                </button>
              </span>
            )}
            {activeFilters.map(([key, value]) => {
              let label;
              if (key === "__sector__") label = "Sector";
              else if (key === "__businessScope__") label = "Business Scope";
              else if (key === "__dependentIndustries__") label = "Dependent Themes";
              else if (key === "__macroTheme__") label = "Macro Theme";
              else if (key === "__symbols__") label = "AI Selection";
              else if (key === "__tag__") label = "Tag";
              else if (key === "__tradable__") label = "Tradable";
              else label = params[key]?.label || key;

              let displayValue = value;
              if (typeof value === "boolean") displayValue = value ? "Yes" : "No";
              else if (value && typeof value === "object" && !Array.isArray(value)) {
                const keys = Object.keys(value);
                const above = keys.filter((k) => value[k] === "above").sort((a, b) => a - b);
                const below = keys.filter((k) => value[k] === "below").sort((a, b) => a - b);
                let parts = [];
                if (above.length > 0) parts.push(`${above.join(", ")} (Above)`);
                if (below.length > 0) parts.push(`${below.join(", ")} (Below)`);
                displayValue = parts.join(" | ");
              } else if (Array.isArray(value)) {
                displayValue = value.length > 2 ? `${value.length} Selected` : value.join(", ");
              }

              return (
                <span key={key} className="summary-pill">
                  {label}: <strong>{displayValue}</strong>
                  <button
                    type="button"
                    onClick={() => setFilter(key, Array.isArray(value) ? [] : "")}
                    className="pill-remove-btn"
                    title={`Remove ${label} filter`}
                  >
                    ✕
                  </button>
                </span>
              );
            })}
          </div>
          <button
            type="button"
            className="reset-all-pill-btn"
            onClick={() => {
              setFilters({});
              setPriceTrendFilter(null);
            }}
            title="Clear all active filters"
          >
            Reset All
          </button>
        </div>
      )}

      <div className="grid-header">
        <div className="command-left">
          {(week?.lastUpdatedTime || week?.lastSyncDate) && (
            <div className="last-updated-note flex items-center gap-2 text-[11px] text-slate-400 font-medium py-1">
              <div className="flex items-center gap-1.5">
                <svg className="w-4 h-4 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>
                  <strong className="text-slate-300 font-bold">Last synced:</strong> {week.lastUpdatedTime 
                    ? new Date(week.lastUpdatedTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) 
                    : (week.lastSyncDate ? week.lastSyncDate.split('-').reverse().join('-') : 'Never')}
                </span>
              </div>

              {advancesAndDeclines.total > 0 && (
                <div className="advances-declines-summary flex items-center gap-1.5 ml-2 pl-2 border-l border-slate-700">
                  <span
                    className={`advances-badge-interactive ${priceTrendFilter === "up" ? "active-up" : ""}`}
                    onClick={() => setPriceTrendFilter(prev => prev === "up" ? null : "up")}
                    title="Advances (Price Up)"
                  >
                    ▲ {advancesAndDeclines.advances}
                  </span>
                  <span
                    className={`declines-badge-interactive ${priceTrendFilter === "down" ? "active-down" : ""}`}
                    onClick={() => setPriceTrendFilter(prev => prev === "down" ? null : "down")}
                    title="Declines (Price Down)"
                  >
                    ▼ {advancesAndDeclines.declines}
                  </span>
                  {advancesAndDeclines.unchanged > 0 && (
                    <span className="text-slate-400 font-semibold cursor-default select-none" title="Unchanged">
                      ■ {advancesAndDeclines.unchanged}
                    </span>
                  )}
                </div>
              )}
              
              {!isReadOnly && (
                <>
                  {(() => {
                    const isSyncingMetrics = fetchProgress.total > 0 && fetchProgress.completed < fetchProgress.total;
                    const isRefreshing = isSyncingMetrics || loadingQuotes;
                    return (
                      <button 
                        className={`force-sync-btn ${isRefreshing ? 'is-syncing' : ''}`}
                        onClick={() => {
                          if (isRefreshing) {
                            setLoadingQuotes(false);
                            setFetchProgress({ total: 0, completed: 0 });
                            if (fetchAbortControllerRef.current) {
                              fetchAbortControllerRef.current.abort();
                              fetchAbortControllerRef.current = null;
                            }
                            showToast("Sync reset.", "info");
                          } else {
                            triggerFullSync(true);
                          }
                        }}
                        title={isRefreshing ? "Syncing in progress... Click to cancel/reset" : "Force refresh all stock metrics"}
                      >
                        <svg 
                          xmlns="http://www.w3.org/2000/svg" 
                          width="14" 
                          height="14" 
                          viewBox="0 0 24 24" 
                          fill="none" 
                          stroke="currentColor" 
                          strokeWidth="2.5" 
                          strokeLinecap="round" 
                          strokeLinejoin="round"
                        >
                          <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0118.8-4.3M22 12.5a10 10 0 01-18.8 4.3" />
                        </svg>
                      </button>
                    );
                  })()}

                  <div className="flex items-center">
                    {detectingSectors ? (
                      <div
                        className="force-sync-btn radium-style relative overflow-hidden flex items-center"
                        style={{ minWidth: '175px', padding: '0 8px 0 10px', cursor: 'default' }}
                        title={sectorProgress.statusText || `Detecting Sector & Scope: ${sectorProgress.completed}/${sectorProgress.total}`}
                      >
                        <div className="flex items-center gap-1.5 z-10 relative text-cyan-700 dark:text-cyan-300 font-bold text-[11px] whitespace-nowrap">
                          <span
                            className="spinner-mini"
                            style={{
                              borderTopColor: sectorProgress.isWaitingForQuota ? '#f59e0b' : '#06b6d4',
                              width: '10px',
                              height: '10px',
                            }}
                          />
                          {sectorProgress.isWaitingForQuota ? (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              Wait ({sectorProgress.retryInSecs || 0}s)
                            </span>
                          ) : (
                            <span>AI Scope {sectorProgress.total > 0 ? `${Math.round((sectorProgress.completed / Math.max(1, sectorProgress.total)) * 100)}%` : ''}</span>
                          )}
                          <span className="text-[10px] text-cyan-900/80 dark:text-cyan-200/80">({sectorProgress.completed}/{sectorProgress.total})</span>
                          <button
                            type="button"
                            className="btn-stop-ai-mini ml-1"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (aiAbortControllerRef.current) {
                                aiAbortControllerRef.current.abort();
                              }
                              setDetectingSectors(false);
                              setSectorProgress({ completed: 0, total: 0 });
                              showToast("AI Scope detection stopped.", "info");
                            }}
                            title="Stop AI Scope detection"
                            style={{
                              cursor: "pointer",
                              pointerEvents: "auto",
                              position: "relative",
                              zIndex: 30,
                              padding: "2px 6px",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <svg
                              width="8"
                              height="8"
                              viewBox="0 0 24 24"
                              fill="#ef4444"
                              style={{ animation: "none", transform: "none", color: "#ef4444" }}
                            >
                              <rect width="24" height="24" rx="3" fill="#ef4444" />
                            </svg>
                          </button>
                        </div>
                        {sectorProgress.total > 0 && (
                          <div
                            className={`absolute left-0 top-0 bottom-0 ${sectorProgress.isWaitingForQuota ? 'bg-amber-500/25 dark:bg-amber-500/30' : 'bg-cyan-500/25 dark:bg-cyan-500/30'} transition-all duration-300 pointer-events-none`}
                            style={{ width: `${Math.round((sectorProgress.completed / Math.max(1, sectorProgress.total)) * 100)}%` }}
                          />
                        )}
                      </div>
                    ) : (
                      <>
                        <button
                          className="force-sync-btn radium-style"
                          onClick={handleDetectSectors}
                          title="Detect missing sectors and business scope using Cache & AI"
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            fill="none"
                            viewBox="0 0 24 24"
                            strokeWidth={2.5}
                            stroke="currentColor"
                            width="13"
                            height="13"
                          >
                            <rect x="3" y="3" width="7" height="9" rx="1.5" />
                            <rect x="14" y="3" width="7" height="5" rx="1.5" />
                            <rect x="14" y="12" width="7" height="9" rx="1.5" />
                            <rect x="3" y="16" width="7" height="5" rx="1.5" />
                          </svg>
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="command-right">
          {((fetchProgress.total > 0 && fetchProgress.completed < fetchProgress.total) ||
            (aiProgress.total > 0 && aiProgress.completed < aiProgress.total)) && (
            <div className="sync-badges-container">
              <div className={`dual-activity-capsule-hub ${aiProgress.total > 0 && aiProgress.completed < aiProgress.total ? "has-ai" : ""}`}>
                {fetchProgress.total > 0 && fetchProgress.completed < fetchProgress.total && (
                  <div className="activity-capsule-item metric-sync">
                    <div className="pulse-dot green" />
                    <span className="capsule-label">Fetching Metrics</span>
                    <span className="capsule-percent">{Math.round((fetchProgress.completed / fetchProgress.total) * 100)}%</span>
                    <span className="capsule-count">({fetchProgress.completed}/{fetchProgress.total})</span>
                    <div className="capsule-progress-track">
                      <div 
                        className="capsule-progress-bar green-bar" 
                        style={{ width: `${Math.round((fetchProgress.completed / fetchProgress.total) * 100)}%` }} 
                      />
                    </div>
                  </div>
                )}

                {aiProgress.total > 0 && aiProgress.completed < aiProgress.total && (
                  <>
                    {fetchProgress.total > 0 && fetchProgress.completed < fetchProgress.total && (
                      <div className="activity-capsule-divider" />
                    )}
                    <div 
                      className={`activity-capsule-item ai-analysis ${rateLimitWait ? "is-waiting" : ""}`}
                      title={rateLimitWait 
                        ? `Rate limit hit. Resuming in ~${rateLimitWait.waitSeconds}s... (${rateLimitWait.completed}/${rateLimitWait.total} stocks done)`
                        : (aiProgress.startTime && aiProgress.estimatedEndTime 
                          ? (() => {
                              const remMs = Math.max(0, aiProgress.estimatedEndTime - aiProgress.startTime);
                              const remMins = Math.ceil(remMs / 60000);
                              const triggerStr = new Date(aiProgress.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                              const estStr = new Date(aiProgress.estimatedEndTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                              const remText = remMins > 0 ? ` (~${remMins} min remaining)` : " (Finishing...)";
                              return `Bulk AI Analysis: Evaluates all stocks in the watchlist & applies tags automatically.\nTriggered: ${triggerStr}\nEstimated Completion: ${estStr}${remText}`;
                            })()
                          : "Bulk AI Analysis: Evaluates all stocks in the watchlist & applies tags automatically")}
                    >
                      <svg className="ai-sparkle-icon" viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                        <path d="M12 0C12 6.627 6.627 12 0 12C6.627 12 12 17.373 12 24C12 17.373 17.373 12 24 12C17.373 12 12 6.627 12 0Z" />
                      </svg>
                      <span className="capsule-label">
                        {rateLimitWait ? `AI Wait (${rateLimitWait.waitSeconds}s)` : "Bulk AI"}
                      </span>
                      <span className="capsule-percent">{Math.round((aiProgress.completed / aiProgress.total) * 100)}%</span>
                      <span className="capsule-count">({aiProgress.completed}/{aiProgress.total})</span>
                      <button
                        type="button"
                        className="btn-stop-ai-mini"
                        onClick={handleStopBulkAi}
                        title="Cancel running AI analysis"
                      >
                        ⏹ Stop
                      </button>
                      <div className="capsule-progress-track">
                        <div 
                          className={`capsule-progress-bar ${rateLimitWait ? "amber-bar" : "purple-bar"}`} 
                          style={{ width: `${Math.round((aiProgress.completed / aiProgress.total) * 100)}%` }} 
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* SEARCH BOX */}
          <div className="search-box-v2" ref={searchContainerRef}>
            <span className="search-icon-v2">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </span>
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Search symbols... (Ctrl+K)"
              aria-label="Search symbols"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setIsSearchDropdownOpen(true);
              }}
              onFocus={() => setIsSearchDropdownOpen(true)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setIsSearchDropdownOpen(false);
                }
              }}
            />
            {searchQuery && (
              <button
                className="search-clear-btn"
                onClick={() => {
                  setSearchQuery("");
                  setIsSearchDropdownOpen(false);
                }}
                title="Clear search"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}

            {/* AUTOCOMPLETE DROPDOWN */}
            {isSearchDropdownOpen && searchQuery.trim().length >= 1 && (
              <div className="grid-search-dropdown themed-scroll">
                {/* 1. MATCHES ALREADY IN WATCHLIST */}
                {universeSearchResults.inWatchlistMatches.length > 0 && (
                  <>
                    <div className="grid-search-dropdown-header">
                      <span>In Current Watchlist ({universeSearchResults.inWatchlistMatches.length})</span>
                    </div>
                    {universeSearchResults.inWatchlistMatches.map((stk) => (
                      <div
                        key={`wl-${stk.symbol}`}
                        className="grid-search-item in-watchlist-item"
                        onClick={() => {
                          setEditingStock(stk);
                          setIsSearchDropdownOpen(false);
                        }}
                        title="Click to view details in Research Modal"
                      >
                        <div className="grid-search-item-info">
                          <div className="grid-search-item-row-top">
                            <span className="grid-search-item-symbol">{stk.symbol}</span>
                            {stk.sector && <span className="grid-search-item-sector">{stk.sector}</span>}
                            <span className="in-watchlist-pill">In Watchlist</span>
                          </div>
                          <span className="grid-search-item-name">{stk.name || stk.longName || ""}</span>
                        </div>
                      </div>
                    ))}
                  </>
                )}

                {/* 2. MATCHES FROM DIRECTORY / LIVE SEARCH */}
                {universeSearchResults.directoryMatches.length > 0 && (
                  <>
                    <div className="grid-search-dropdown-header">
                      <span>Stock Directory ({universeSearchResults.directoryMatches.length})</span>
                    </div>
                    {universeSearchResults.directoryMatches.map((stk) => (
                      <div
                        key={`search-dir-${stk.symbol}`}
                        className="grid-search-item"
                        onClick={() => {
                          setEditingStock(stk);
                          setIsSearchDropdownOpen(false);
                        }}
                        title="Click to view details in Research Modal"
                      >
                        <div className="grid-search-item-info">
                          <div className="grid-search-item-row-top">
                            <span className="grid-search-item-symbol">{stk.symbol}</span>
                            {stk.sector && <span className="grid-search-item-sector">{stk.sector}</span>}
                          </div>
                          <span className="grid-search-item-name">{stk.name || stk.longName || ""}</span>
                        </div>
                        <button
                          type="button"
                          className="grid-search-add-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddStock(stk.symbol, selectedWatchlistId !== "all" ? [selectedWatchlistId] : []);
                            showToast(`Added ${stk.symbol} to watchlist!`, "success");
                            setIsSearchDropdownOpen(false);
                            setSearchQuery("");
                          }}
                          title={`Add ${stk.symbol} directly to watchlist`}
                        >
                          + Add
                        </button>
                      </div>
                    ))}
                  </>
                )}

                {/* 3. SEARCHING ONLINE STATUS */}
                {isSearchingOnline && (
                  <div className="grid-search-live-indicator">
                    <span className="loading-spinner-micro" /> Searching online market for "{searchQuery}"...
                  </div>
                )}

                {/* 4. NO MATCHES FOUND */}
                {!isSearchingOnline && 
                 universeSearchResults.inWatchlistMatches.length === 0 &&
                 universeSearchResults.directoryMatches.length === 0 && (
                  <div className="grid-search-empty">
                    No stocks found for "{searchQuery}"
                  </div>
                )}
              </div>
            )}
          </div>

          {/* FUNNEL FILTER ICON BUTTON */}
          <button
            type="button"
            className={`action-pill funnel-filter-btn ${activeFilters.length > 0 || priceTrendFilter ? "active" : ""}`}
            onClick={() => setShowFilters(!showFilters)}
            title="Open Watchlist Filters"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
              className="icon-14"
            >
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
            <span>Filters</span>
            {(activeFilters.length > 0 || priceTrendFilter) && (
              <span className="funnel-badge">
                {activeFilters.length + (priceTrendFilter ? 1 : 0)}
              </span>
            )}
          </button>

          <div className="dropdown-action-group" ref={exportMenuRef}>
            <button
              className="action-pill"
              onClick={() => setExportMenuOpen(!exportMenuOpen)}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
                className="icon-14"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"
                />
              </svg>
              <span>Export</span>
            </button>
            {exportMenuOpen && (
              <ul className="action-dropdown shadow">
                <li
                  onClick={() => {
                    setExportMenuOpen(false);
                    setShowTvExportModal(true);
                  }}
                >
                  TradingView Export
                </li>
                <li className="divider" />
                <li onClick={() => handleExport("csv", "all")}>CSV / All</li>
                <li onClick={() => handleExport("csv", "filtered")}>
                  CSV / Filtered
                </li>
                <li onClick={() => handleExport("json", "all")}>JSON / All</li>
                <li onClick={() => handleExport("json", "filtered")}>
                  JSON / Filtered
                </li>
                <li className="divider" />
                <li
                  onClick={() => {
                    setExportMenuOpen(false);
                    onExportAll();
                  }}
                >
                  JSON / Backup
                </li>
              </ul>
            )}
          </div>

          <div className="dropdown-action-group" ref={importMenuRef}>
            <button
              className="action-pill"
              onClick={() => setImportMenuOpen(!importMenuOpen)}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
                className="icon-14"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M12 3v13.5m0 0-4.5-4.5M12 16.5l4.5-4.5"
                />
              </svg>
              <span>Import</span>
            </button>
            {importMenuOpen && (
              <ul className="action-dropdown shadow">
                <li onClick={() => triggerImport("stocks")}>
                  JSON / Current Week
                </li>
                <li onClick={() => triggerImport("tv")}>TXT / TradingView</li>
                <li className="divider" />
                <li onClick={() => triggerImport("backup")}>
                  JSON / Full Backup
                </li>
              </ul>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              onChange={handleFileChange}
              hidden
            />
          </div>

          <button
            className="add-stock-cta"
            onClick={() => setShowAddStock(true)}
          >
            <span className="cta-icon">＋</span>
            Add
          </button>
        </div>
      </div>

      {isReadOnly && (
        <div className="readonly-banner">
          <span className="lock-icon">🔒</span>
          <span>This is a previous week. Editing is disabled.</span>
        </div>
      )}

      {showAddStock && (
        <AddStockModal
          isOpen={true}
          onAdd={handleAddStock}
          onImport={importStocks}
          onClose={() => setShowAddStock(false)}
          existingStocks={week?.stocks}
          sectors={sectors}
          onParseTv={(content) => parseTradingViewData(content, sectors)}
          watchlists={data.watchlists || []}
          selectedWatchlistId={selectedWatchlistId}
        />
      )}

      {importPendingStocks && (
        <ImportWatchlistModal
          isOpen={true}
          stocks={importPendingStocks}
          watchlists={data.watchlists || []}
          selectedWatchlistId={selectedWatchlistId}
          onConfirm={(finalStocks) => {
            importStocks(finalStocks);
            setImportPendingStocks(null);
          }}
          onClose={() => setImportPendingStocks(null)}
        />
      )}

      {editingStock && (
        <EditStockModal
          isOpen={true}
          onClose={() => setEditingStock(null)}
          stock={week?.stocks?.[editingStock.symbol] || editingStock}
          onSave={handleUpdateStock}
          onDeleteStock={async (symbol) => {
            const deleted = await deleteStock(symbol);
            if (deleted) {
              setEditingStock(null);
            }
          }}
          paramDefinitions={data.paramDefinitions}
          sectors={sectors}
          availableTags={availableTags}
          weekInfo={getWeekRangeLabel(weekKey)}
          country={country}
          showTags={showTags}
          isDeepView={true}
          watchlists={data.watchlists || []}
          aiSettings={aiSettings}
          sortedStocks={sortedStocks}
          onSelectStock={setEditingStock}
          watchlistName={selectedWatchlistId === "all" ? "All Stocks" : (activeWatchlist?.name || "Watchlist")}
          onQuickLog={onQuickLog}
          journals={data?.journals?.[country] || []}
        />
      )}

      {showTvExportModal && (
        <ExportTradingViewModal
          isOpen={true}
          onClose={() => setShowTvExportModal(false)}
          stocks={week?.stocks || {}}
          stockSectorCache={data.stockSectorCache || {}}
          watchlists={data.watchlists || []}
          selectedWatchlistId={selectedWatchlistId}
          country={country}
        />
      )}

      {contextMenu.isOpen && (
        <StockContextMenu
          isOpen={contextMenu.isOpen}
          x={contextMenu.x}
          y={contextMenu.y}
          stock={contextMenu.stock ? (week?.stocks?.[contextMenu.stock.symbol] || contextMenu.stock) : null}
          country={country}
          watchlists={data.watchlists || []}
          availableTags={availableTags || []}
          initialSubmenu={contextMenu.initialSubmenu || null}
          onClose={handleCloseContextMenu}
          onToggleWatchlist={handleToggleWatchlistForStock}
          onSelectFlagColor={handleSelectFlagColor}
          onToggleTag={handleToggleTagForStock}
          onToggleTradable={handleToggleTradable}
          onCopySymbol={handleCopySymbol}
          onOpenTradingView={handleOpenTradingView}
          onQuickLog={onQuickLog}
          onAnalyzeStock={(stk) => {
            setEditingStock({ ...stk, initialTab: "ai" });
          }}
          onEditStock={setEditingStock}
          onDeleteStock={deleteStock}
        />
      )}







      <div className="grid-scroll relative">
        {/* GRID SYNC PROGRESS BAR */}
        {fetchProgress.total > 0 && (
          <div className={`grid-sync-progress ${fetchProgress.completed >= fetchProgress.total ? "sync-finished" : ""}`}>
            <div className="grid-sync-progress-bar"></div>
          </div>
        )}
        {aiProgress.total > 0 && (
          <div className={`grid-sync-progress ${aiProgress.completed >= aiProgress.total ? "sync-finished" : ""}`} style={{ top: fetchProgress.total > 0 ? "2px" : "0px" }}>
            <div className="grid-sync-progress-bar" style={{ backgroundColor: "var(--color-primary)", width: "var(--ai-progress-width)" }}></div>
          </div>
        )}

        {/* BULK ACTION BAR */}
        {selectedSymbols.size > 0 && !isReadOnly && (
          <div className="bulk-selection-toolbar animate-fadeIn">
            {/* Left: Multi Select badge & Clear */}
            <div className="bulk-selection-left">
              <div className="bulk-selection-badge">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span className="bulk-selection-count-text">
                  <strong>{selectedSymbols.size}</strong> selected
                </span>
              </div>

              <button
                type="button"
                onClick={() => setSelectedSymbols(new Set())}
                className="bulk-selection-clear-pill"
                title="Deselect all"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
                <span>Clear</span>
              </button>
            </div>

            {/* Right: Actions Group */}
            <div className="bulk-selection-actions">
              {/* Add to Watchlist */}
              <div className="bulk-dropdown-group" ref={bulkAddMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setBulkAddMenuOpen((prev) => !prev);
                  }}
                  className={`bulk-action-btn ${bulkAddMenuOpen ? "active" : ""}`}
                  title="Add selected stocks to another watchlist"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  <span>Add to</span>
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="bulk-chevron">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>

                {bulkAddMenuOpen && (
                  <ul className="bulk-action-menu animate-fadeIn">
                    <li className="bulk-menu-header">ADD TO WATCHLIST</li>
                    {(data.watchlists || []).length === 0 ? (
                      <li className="bulk-menu-empty">No watchlists found</li>
                    ) : (
                      (data.watchlists || []).map((w) => (
                        <li
                          key={w.id}
                          onClick={() => {
                            handleBulkAddToWatchlist(w.id);
                            setBulkAddMenuOpen(false);
                          }}
                          className="bulk-menu-item"
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                          </svg>
                          <span>{w.name}</span>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </div>

              <div className="bulk-actions-divider" />

              {/* Bulk Delete Button */}
              <button
                type="button"
                onClick={handleBulkDeleteSelected}
                className="bulk-delete-action-btn"
                title={
                  selectedWatchlistId && selectedWatchlistId !== "all" && activeWatchlist
                    ? `Remove ${selectedSymbols.size} stocks from this watchlist`
                    : `Delete ${selectedSymbols.size} stocks permanently`
                }
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  <line x1="10" y1="11" x2="10" y2="17" />
                  <line x1="14" y1="11" x2="14" y2="17" />
                </svg>
                <span>
                  {selectedWatchlistId && selectedWatchlistId !== "all" && activeWatchlist
                    ? `Remove (${selectedSymbols.size})`
                    : `Delete (${selectedSymbols.size})`}
                </span>
              </button>
            </div>
          </div>
        )}

        <table className="grid-table">
          <thead>
            <tr>
              <th
                className="sticky-col stock-col resizable-th cw-symbol"
                onClick={() => toggleSort("symbol")}
              >
                <div className="copy-stocks-wrapper">
                  {!isReadOnly && (
                    <input
                      type="checkbox"
                      checked={stocks.length > 0 && stocks.every((s) => selectedSymbols.has(s.symbol))}
                      onChange={(e) => {
                        e.stopPropagation();
                        handleSelectAll(e.target.checked, stocks.map((s) => s.symbol));
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="rounded border-[var(--border)] text-blue-600 focus:ring-blue-500 h-3.5 w-3.5 cursor-pointer shrink-0 mr-1"
                      title={
                        stocks.every((s) => selectedSymbols.has(s.symbol))
                          ? "Deselect all visible stocks"
                          : "Select all visible stocks"
                      }
                    />
                  )}
                  <span>Stock{renderSortIndicator("symbol")}</span>
                  <button
                    className="copy-stocks-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      const symbols = sortedStocks
                        .map((s) => s.symbol)
                        .join(", ");
                      navigator.clipboard.writeText(symbols).then(() => {
                        setCopiedStocks(true);
                        setTimeout(() => setCopiedStocks(false), 2000);
                      });
                    }}
                    title="Copy all visible stock symbols"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="square"
                    >
                      <rect x="9" y="9" width="10" height="10" />
                      <path d="M5 15V5h10" />
                    </svg>
                  </button>
                  {copiedStocks && (
                    <span className="copy-inline-toast">
                      Copied {sortedStocks.length} stocks!
                    </span>
                  )}
                </div>
                <div
                  className="col-resizer"
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => resetColWidth(e, "symbol")}
                  onMouseDown={(e) => handleMouseDown(e, "symbol")}
                />
              </th>
              {showLivePrice && (
                <th
                  className="resizable-th cw-livePrice"
                  onClick={() => toggleSort("__livePrice__")}
                  style={{ cursor: "pointer" }}
                >
                  Live Price {renderSortIndicator("__livePrice__")}
                  <div
                    className="col-resizer"
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => resetColWidth(e, "__livePrice__")}
                    onMouseDown={(e) => handleMouseDown(e, "__livePrice__")}
                  />
                </th>
              )}
              <th
                className="sector-col resizable-th cw-sector"
              >
                Sector
                <div
                  className="col-resizer"
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => resetColWidth(e, "sector")}
                  onMouseDown={(e) => handleMouseDown(e, "sector")}
                />
              </th>
              {visibleParams.map(([key, p]) => {
                const isSortable =
                  p.type === "number" ||
                  p.type === "date" ||
                  p.type === "select" ||
                  p.type === "checkbox";
                return (
                  <th
                    key={key}
                    className={`resizable-th ${isSortable ? "cursor-pointer" : "cursor-default"} cw-${key}`}
                    onClick={isSortable ? () => toggleSort(key) : undefined}
                  >
                    {p.label}
                    {isSortable && renderSortIndicator(key)}
                    <div
                      className="col-resizer"
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => resetColWidth(e, key)}
                      onMouseDown={(e) => handleMouseDown(e, key)}
                    />
                  </th>
                );
              })}


              <th
                className="resizable-th cw-checks"
                onClick={() => toggleSort("__checks__")}
              >
                Checks Passed{renderSortIndicator("__checks__")}
                <div
                  className="col-resizer"
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => resetColWidth(e, "__checks__")}
                  onMouseDown={(e) => handleMouseDown(e, "__checks__")}
                />
              </th>
              <th
                className="resizable-th cw-tradable"
                onClick={() => toggleSort("tradable")}
              >
                Tradable {renderSortIndicator("tradable")}
                <div
                  className="col-resizer"
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => resetColWidth(e, "tradable")}
                  onMouseDown={(e) => handleMouseDown(e, "tradable")}
                />
              </th>
              {showBusinessScope && (
                <th className="resizable-th cw-businessScope">
                  Business Scope
                  <div
                    className="col-resizer"
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => resetColWidth(e, "__businessScope__")}
                    onMouseDown={(e) => handleMouseDown(e, "__businessScope__")}
                  />
                </th>
              )}
              {showDependentIndustries && (
                <th className="resizable-th cw-dependentIndustries">
                  Dependent Themes
                  <div
                    className="col-resizer"
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => resetColWidth(e, "__dependentIndustries__")}
                    onMouseDown={(e) => handleMouseDown(e, "__dependentIndustries__")}
                  />
                </th>
              )}
              {showMacroTheme && (
                <th
                  className="resizable-th cw-macroTheme"
                  onClick={() => toggleSort("__macroTheme__")}
                >
                  Macro Theme {renderSortIndicator("__macroTheme__")}
                  <div
                    className="col-resizer"
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => resetColWidth(e, "__macroTheme__")}
                    onMouseDown={(e) => handleMouseDown(e, "__macroTheme__")}
                  />
                </th>
              )}
              {showNotes && (
                <th
                  className="resizable-th notes-col cw-notes"
                >
                  Notes
                  <div
                    className="col-resizer"
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => resetColWidth(e, "__notes__")}
                    onMouseDown={(e) => handleMouseDown(e, "__notes__")}
                  />
                </th>
              )}
              <th />
            </tr>
          </thead>

          <tbody>
            {stocks.map((stock, rowIndex) => (
              <StockRow
                key={stock.symbol}
                stock={stock}
                rowIndex={rowIndex}
                totalStocks={stocks.length}
                quote={quotes[stock.symbol] || (stock.currentPrice !== undefined ? { currentPrice: stock.currentPrice, dailyChangePct: stock.dailyChangePct, isAdvancing: stock.isAdvancing } : undefined)}
                country={country}
                isReadOnly={isReadOnly}
                isSelected={selectedSymbols.has(stock.symbol)}
                onToggleSelect={handleToggleSelect}
                sectors={sectors}
                visibleParams={visibleParams}
                availableTags={availableTags}
                showLivePrice={showLivePrice}
                showTags={showTags}
                showBusinessScope={showBusinessScope}
                showDependentIndustries={showDependentIndustries}
                showMacroTheme={showMacroTheme}
                showNotes={showNotes}
                isTagDropdownActive={activeTagDropdown === stock.symbol}
                isFlagMenuActive={activeFlagMenuSymbol === stock.symbol}
                onToggleTagDropdown={handleToggleTagDropdown}
                onToggleFlagMenu={handleToggleFlagMenu}
                onSelectFlagColor={handleSelectFlagColor}
                onEditStock={setEditingStock}
                onQuickLog={onQuickLog}
                onAddTag={addTag}
                onRemoveTag={removeTag}
                onUpdateField={updateStockField}
                onUpdateParam={updateStockParam}
                onDeleteStock={deleteStock}
                onContextMenu={handleOpenContextMenu}
                onMouseEnter={setHoveredStock}
                onMouseLeave={() => setHoveredStock(null)}
              />
            ))}
            {stocks.length === 0 && (
              <tr>
                <td colSpan={colCount} className="empty-grid-row">
                  {isFiltering ? "No stocks found matching your filters" : "No stocks added to this week yet"}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        <div className="pagination-bar">
          <div className="pagination-left">
            <div className="page-size">
              <span>Rows:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>

            {totalPages > 1 && (
              <div className="pagination">
                <button
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => p - 1)}
                >
                  ◀
                </button>

                <span className="pagination-info">
                  Page {currentPage} of {totalPages}
                </span>

                <button
                  disabled={currentPage === totalPages}
                  onClick={() => setCurrentPage((p) => p + 1)}
                >
                  ▶
                </button>
              </div>
            )}
            <span className="total-count">
              <strong>Total Stocks: {filteredStocks.length}</strong>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
