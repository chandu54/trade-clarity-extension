import React, { useEffect, useState, useRef, useMemo } from "react";

import Header from "./components/Header";
import WeekSelector from "./components/WeekSelector";
import StockGrid from "./components/StockGrid";
import EditingRulesModal from "./components/EditingRulesModal";
import ManageParamsModal from "./components/ManageParamsModal";
import FilterConfigModal from "./components/FilterConfigModal";
import ColumnConfigModal from "./components/ColumnConfigModal";
import ManageSectorsModal from "./components/ManageSectorsModal";
import ManageTagsModal from "./components/ManageTagsModal";
import AnalyzeModal from "./components/AnalyzeModal";
import ManageWatchlistsModal from "./components/ManageWatchlistsModal";
import GlobalTooltip from "./components/GlobalTooltip";
import SettingsModal from "./components/SettingsModal";
import AnalyticsDashboard from "./components/AnalyticsDashboard";
import UserGuideModal from "./components/UserGuideModal";
import DataManagementModal from "./components/DataManagementModal";
import WeeklyFeedbackModal from "./components/WeeklyFeedbackModal";
import AutomationModal from "./components/AutomationModal";
import NotificationsModal from "./components/NotificationsModal";
import { ToastProvider, useToast } from "./components/ToastContext";
import { ConfirmProvider, useConfirm } from "./components/ConfirmContext";
import "./styles.css";

import { loadData, saveData } from "./services/storage";
import { syncStockUniverse } from "./services/stockUniverseService";
import { useModalState } from "./hooks/useModalState";
import { useTheme } from "./hooks/useTheme";
import { useFullscreen } from "./hooks/useFullscreen";
import { EMPTY_DATA } from "./constants/app";
import { getLatestWeekKey, isWeekReadOnly, getLocalDateString, getSundayOfWeek } from "./utils/weekHelpers";
import { isParamRelevantForCountry, scrubParamDefinitions } from "./utils/paramUtils";

import MarketPulseView from "./components/MarketPulseView";
import JournalView from "./components/JournalView";
import ScreenerView from "./components/ScreenerView";
import AiLimitBanner from "./components/AiLimitBanner";
import { getActiveRunningAutomation } from "./services/automation/automationStateStore";

function AppContent() {
  /* =========================
     HOOKS (Must be at the TOP)
  ========================= */
  const [data, setData] = useState(null);
  const [country, setCountry] = useState("IN");
  const [weekKey, setWeekKey] = useState(null);
  const [selectedWatchlistId, setSelectedWatchlistId] = useState("all");
  const [activeTab, setActiveTab] = useState("watchlists");
  const [quickLogSymbol, setQuickLogSymbol] = useState(null);
  const [externalFilter, setExternalFilter] = useState(null);
  const [showNotifications, setShowNotifications] = useState(false);

  const { theme, toggleTheme } = useTheme(data?.theme, (newTheme) => {
    setData(prev => ({ ...prev, theme: newTheme }));
  });
  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const modals = useModalState();
  const hasLoaded = useRef(false);
  const isSyncingFromStorageRef = useRef(false);
  const { confirm } = useConfirm();
  const { showToast } = useToast();

  // Country-aware sector filtering (safe-guarded for null data)
  const filteredSectors = useMemo(() => {
    const rawSectors = data?.uiConfig?.sectors || [];
    return rawSectors
      .filter(s => {
        if (typeof s === 'string') return true;
        if (!s.countries || s.countries.length === 0) return true;
        return s.countries.includes(country);
      })
      .map(s => typeof s === 'string' ? s : s.name)
      .sort((a, b) => a.localeCompare(b));
  }, [data?.uiConfig?.sectors, country]);

  useEffect(() => {
    async function init() {
      const stored = await loadData();
      let finalData = { ...stored };

      const defaultList = stored.watchlists?.find((w) => w.isDefault);
      if (defaultList) {
        setSelectedWatchlistId(defaultList.id);
      }

      const initialCountry = "IN";
      let latestWeek = getLatestWeekKey(finalData.weeks?.[initialCountry] || {});

      if (!latestWeek) {
        const todayStr = getLocalDateString(new Date());
        latestWeek = getSundayOfWeek(todayStr);

        if (!finalData.weeks) finalData.weeks = {};
        if (!finalData.weeks[initialCountry]) finalData.weeks[initialCountry] = {};
        finalData.weeks[initialCountry][latestWeek] = { stocks: {} };
      }

      finalData = scrubParamDefinitions(finalData);
      syncStockUniverse(finalData);

      setData(finalData);
      setWeekKey(latestWeek);

      hasLoaded.current = true;
    }

    init();
  }, []);

  useEffect(() => {
    if (!hasLoaded.current || !data) return;
    syncStockUniverse(data);
    if (isSyncingFromStorageRef.current) {
      isSyncingFromStorageRef.current = false;
      return;
    }
    // Prevent debounced save from overwriting chrome.storage while automation is hydrating
    if (getActiveRunningAutomation()) {
      return;
    }
    const timer = setTimeout(() => {
      saveData(data);
    }, 250);

    return () => clearTimeout(timer);
  }, [data]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (hasLoaded.current && data) {
        saveData(data);
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [data]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return;

    const handleStorageChange = (changes, namespace) => {
      if (namespace === "local" && changes["trading_app_data"]) {
        const newData = changes["trading_app_data"].newValue;
        if (newData && hasLoaded.current) {
          setData((currentData) => {
            if (!currentData) {
              isSyncingFromStorageRef.current = true;
              return newData;
            }

            // O(1) Check: Skip if timestamps/revisions match (prevents freezing the main thread)
            if (
              newData._lastModified &&
              currentData._lastModified &&
              newData._lastModified === currentData._lastModified
            ) {
              return currentData;
            }

            if (currentData === newData) {
              return currentData;
            }

            // Fallback for legacy payloads without _lastModified
            if (
              !newData._lastModified &&
              JSON.stringify(currentData) === JSON.stringify(newData)
            ) {
              return currentData;
            }

            isSyncingFromStorageRef.current = true;

            const mergedWeeks = { ...(currentData.weeks || {}) };
            if (newData.weeks) {
              Object.keys(newData.weeks).forEach((cKey) => {
                mergedWeeks[cKey] = { ...(newData.weeks[cKey] || {}) };
                Object.keys(newData.weeks[cKey]).forEach((wKey) => {
                  const currWeek = currentData.weeks?.[cKey]?.[wKey] || { stocks: {} };
                  const newWeek = newData.weeks[cKey][wKey] || { stocks: {} };
                  const mergedStocks = {};

                  if (newWeek.stocks) {
                    Object.keys(newWeek.stocks).forEach((sKey) => {
                      const currStock = currWeek.stocks?.[sKey] || {};
                      const newStock = newWeek.stocks[sKey] || {};
                      mergedStocks[sKey] = {
                        ...currStock,
                        ...newStock,
                        params: {
                          ...(currStock.params || {}),
                          ...(newStock.params || {}),
                        },
                      };
                    });
                  }

                  mergedWeeks[cKey][wKey] = {
                    ...currWeek,
                    ...newWeek,
                    stocks: mergedStocks,
                  };
                });
              });
            }

            return {
              ...currentData,
              ...newData,
              aiSettings: newData.aiSettings || currentData.aiSettings,
              theme: currentData.theme || newData.theme || "light",
              weeks: mergedWeeks,
            };
          });
        }
      }
    };

    const handleRuntimeMessage = (msg) => {
      if (msg && msg.action === "AI_LIMIT_REACHED" && msg.payload?.blockedUntil) {
        setData(prev => {
          if (!prev) return prev;
          const nextSettings = {
            ...(prev.aiSettings || {}),
            aiState: {
              ...(prev.aiSettings?.aiState || {}),
              blockedUntil: msg.payload.blockedUntil
            }
          };
          return { ...prev, aiSettings: nextSettings };
        });
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    if (chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    }
    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChange);
      if (chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
      }
    };
  }, []);

  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        modals.setShowSettings(true);
      }
      if (e.altKey && e.key.toLowerCase() === 'u') {
        e.preventDefault();
        modals.setShowAutomation(true);
      }
      if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        modals.setShowAnalytics(true);
      }
      if (e.altKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        modals.setShowAnalyze(true);
      }
      if (e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        toggleTheme();
      }
      if (e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [modals, toggleTheme, toggleFullscreen]);

  /* =========================
     HANDLERS
  ========================= */

  const handleCountryChange = (newCountry) => {
    setCountry(newCountry);
    const countryWeeks = data?.weeks?.[newCountry] || {};
    
    let targetWeek = weekKey;
    if (!countryWeeks[weekKey]) {
      const latestWeek = getLatestWeekKey(countryWeeks);
      if (latestWeek) {
        targetWeek = latestWeek;
      } else {
        const todayStr = getLocalDateString(new Date());
        targetWeek = getSundayOfWeek(todayStr);
        
        setData(prev => {
          const newData = structuredClone(prev);
          if (!newData.weeks) newData.weeks = {};
          if (!newData.weeks[newCountry]) newData.weeks[newCountry] = {};
          newData.weeks[newCountry][targetWeek] = { stocks: {} };
          return newData;
        });
      }
      setWeekKey(targetWeek);
    }
  };

  const clearWeekData = async () => {
    if (!weekKey) return;
    if (!(await confirm("Clear all stocks for this week?"))) return;

    const newData = structuredClone(data);
    if (newData.weeks?.[country]?.[weekKey]) {
      newData.weeks[country][weekKey].stocks = {};
      setData(newData);
    }
  };

  const clearAllData = async () => {
    const todayStr = getLocalDateString(new Date());
    const currentWk = getSundayOfWeek(todayStr);
    
    const initialData = structuredClone(EMPTY_DATA);
    if (!initialData.weeks) initialData.weeks = {};
    if (!initialData.weeks[country]) initialData.weeks[country] = {};
    initialData.weeks[country][currentWk] = { stocks: {} };
    
    setData(initialData);
    setWeekKey(currentWk);
  };

  const exportAllData = () => {
    if (!data || !data.weeks || !data.paramDefinitions) {
      showToast("Cannot export: Application data is incomplete or corrupted.", "error");
      return;
    }

    const exportData = structuredClone(data);
    if (exportData.aiSettings?.apiKey) {
      exportData.aiSettings.apiKey = ""; // Scrub API key before export
    }

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const date = new Date().toISOString().split("T")[0];
    link.setAttribute("download", `trade_clarity_backup_${date}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("Full backup exported successfully", "success");
  };

  const importAllData = async (importedData) => {
    const isValid = importedData && typeof importedData === "object" && importedData.weeks && importedData.paramDefinitions;

    if (!isValid) {
      const exampleFormat = {
        weeks: { US: { "2024-01-01": { stocks: {} } }, IN: { "2024-01-01": { stocks: {} } } },
        paramDefinitions: { exampleParam: { label: "Example", type: "text" } },
        uiConfig: {},
      };
      alert(`Invalid Backup File.\n\nThe file is missing required 'weeks' or 'paramDefinitions' structures.\n\nExpected Format:\n${JSON.stringify(exampleFormat, null, 2)}`);
      return;
    }

    if (await confirm("⚠️ Restoring a backup will replace ALL current data. This cannot be undone. Are you sure?")) {
      let finalData = importedData;
      let latestWeek = getLatestWeekKey(finalData.weeks?.[country] || {});
      
      if (!latestWeek) {
        const todayStr = getLocalDateString(new Date());
        latestWeek = getSundayOfWeek(todayStr);
        
        finalData = structuredClone(importedData);
        if (!finalData.weeks) finalData.weeks = {};
        if (!finalData.weeks[country]) finalData.weeks[country] = {};
        finalData.weeks[country][latestWeek] = { stocks: {} };
      }
      
      setData(finalData);
      setWeekKey(latestWeek);
      showToast("Full backup restored successfully", "success");
    }
  };

  const handleUpdateStock = (updatedStock) => {
    if (!weekKey || !updatedStock) return;

    setData(prev => {
      if (!prev) return prev;
      const prevWeek = prev.weeks?.[country]?.[weekKey];
      if (!prevWeek || !prevWeek.stocks || !prevWeek.stocks[updatedStock.symbol]) {
        return prev;
      }

      const symUpper = updatedStock.symbol.toUpperCase();
      let nextSectorCache = prev.stockSectorCache;
      if (updatedStock.sector) {
        nextSectorCache = {
          ...(prev.stockSectorCache || {}),
          [symUpper]: updatedStock.sector,
        };
      }

      let nextThematicCache = prev.stockThematicCache;
      if (
        updatedStock.macroTheme ||
        (updatedStock.thematicVectors && updatedStock.thematicVectors.length > 0) ||
        (updatedStock.businessScope && updatedStock.businessScope.length > 0)
      ) {
        nextThematicCache = {
          ...(prev.stockThematicCache || {}),
          [symUpper]: {
            sector: updatedStock.sector || (nextSectorCache && nextSectorCache[symUpper]) || "",
            macroTheme: updatedStock.macroTheme || "",
            thematicVectors: updatedStock.thematicVectors || [],
            businessScope: updatedStock.businessScope || [],
            dependentIndustries: updatedStock.dependentIndustries || [],
            updatedAt: Date.now(),
          },
        };
      }

      const nextStocks = {
        ...prevWeek.stocks,
        [updatedStock.symbol]: updatedStock,
      };

      showToast(`Updated ${updatedStock.symbol}`, "success");

      return {
        ...prev,
        stockSectorCache: nextSectorCache || prev.stockSectorCache,
        stockThematicCache: nextThematicCache || prev.stockThematicCache,
        weeks: {
          ...(prev.weeks || {}),
          [country]: {
            ...(prev.weeks?.[country] || {}),
            [weekKey]: {
              ...prevWeek,
              stocks: nextStocks,
            },
          },
        },
      };
    });
  };

  function isStockAnalyzedToday(stock) {
    if (!stock) return false;
    if (stock.aiTaggedAt) {
      const taggedDate = new Date(stock.aiTaggedAt);
      if (!isNaN(taggedDate.getTime())) {
        return taggedDate.toDateString() === new Date().toDateString();
      }
    }
    if (stock.aiAnalysisDate) {
      const analysisDate = new Date(stock.aiAnalysisDate);
      if (!isNaN(analysisDate.getTime())) {
        return analysisDate.toDateString() === new Date().toDateString();
      }
    }
    const hasAiTag = Array.isArray(stock.tags) && stock.tags.some(t => typeof t === 'string' && t.startsWith("AI: "));
    return hasAiTag && !!stock.aiAnalysis;
  }

  const handleBulkAnalyze = (forceAll = false) => {
    const isBlocked = data?.aiSettings?.aiState?.blockedUntil && data.aiSettings.aiState.blockedUntil > Date.now();
    if (isBlocked) {
      const remainingSecs = Math.ceil((data.aiSettings.aiState.blockedUntil - Date.now()) / 1000);
      showToast(`AI Limit Reached. Available again in ${remainingSecs}s.`, "error");
      return;
    }

    const currentWeekData = data.weeks?.[country]?.[weekKey] || { stocks: {} };
    let stocksToAnalyze = currentWeekData.stocks || {};
    
    if (selectedWatchlistId && selectedWatchlistId !== "all") {
      const filteredStocks = {};
      Object.values(stocksToAnalyze).forEach(stock => {
          if (stock.watchlists?.includes(selectedWatchlistId)) {
            filteredStocks[stock.symbol] = stock;
          }
      });
      stocksToAnalyze = filteredStocks;
    }

    const stockArray = Object.values(stocksToAnalyze);
    if (stockArray.length === 0) {
      showToast("No stocks to analyze.", "warning");
      return;
    }

    if (!data?.aiSettings?.apiKey) {
      showToast("API Key missing. Please configure AI settings.", "error");
      return;
    }

    // Smart Skip Logic: Filter out stocks analyzed today unless forceAll is explicitly set
    const unanalyzedStocks = stockArray.filter(s => !isStockAnalyzedToday(s));
    const alreadyAnalyzedCount = stockArray.length - unanalyzedStocks.length;

    if (!forceAll && unanalyzedStocks.length === 0) {
      showToast(`All ${stockArray.length} stocks in this list were already analyzed today.`, "info");
      return;
    }

    const targetStocks = forceAll ? stockArray : unanalyzedStocks;

    if (alreadyAnalyzedCount > 0 && !forceAll) {
      showToast(`Resuming Bulk AI: Skipping ${alreadyAnalyzedCount} stocks analyzed today, analyzing remaining ${targetStocks.length} stocks.`, "info");
    } else {
      showToast(`Background Analysis started for ${targetStocks.length} stocks. This may take a while. You can close this window.`, "info");
    }

    chrome.runtime.sendMessage({
      action: "RUN_BULK_AI_ANALYSIS",
      payload: {
        stocks: targetStocks,
        apiKey: data.aiSettings.apiKey,
        model: data.aiSettings.model,
        country,
        weekKey,
        watchlistName: selectedWatchlistId === "all" ? "All Stocks" : (data.watchlists?.find(w => w.id === selectedWatchlistId)?.name || "Watchlist")
      }
    });
  };

  const handleImportIpoStocks = (selectedIpoStocks) => {
    if (!selectedIpoStocks || selectedIpoStocks.length === 0) return;

    let targetWeek = weekKey;
    if (!targetWeek) {
      const todayStr = getLocalDateString(new Date());
      targetWeek = getSundayOfWeek(todayStr);
    }

    setData((prev) => {
      const currentData = structuredClone(prev);
      if (!currentData.watchlists) currentData.watchlists = [];

      // Ensure system IPO watchlist exists
      let ipoWatchlist = currentData.watchlists.find(
        (w) => w.id === "wl_ipo" || (w.name && w.name.toLowerCase() === "ipo")
      );

      if (!ipoWatchlist) {
        ipoWatchlist = {
          id: "wl_ipo",
          name: "IPO",
          isDefault: false,
          visibleParams: Object.keys(currentData.paramDefinitions || {}),
          visibleFilters: Object.keys(currentData.paramDefinitions || {}).filter(
            (k) => currentData.paramDefinitions[k]?.filterable
          ),
        };
        currentData.watchlists.push(ipoWatchlist);
      }

      if (!currentData.weeks) currentData.weeks = {};
      if (!currentData.weeks[country]) currentData.weeks[country] = {};
      if (!currentData.weeks[country][targetWeek]) {
        currentData.weeks[country][targetWeek] = { stocks: {} };
      }

      const weekStocks = { ...(currentData.weeks[country][targetWeek].stocks || {}) };

      selectedIpoStocks.forEach((item) => {
        const symUpper = item.symbol.toUpperCase();
        const existing = weekStocks[symUpper];

        // Collect tags
        const tagsToAdd = [item.defaultTag || "Young IPO"];
        if (item.isIpoBase) tagsToAdd.push("IPO Base");
        if (item.vcpTight) tagsToAdd.push("VCP Tight");

        const mergedTags = Array.from(
          new Set([...(existing?.tags || []), ...tagsToAdd])
        );

        const mergedWatchlists = Array.from(
          new Set([...(existing?.watchlists || []), ipoWatchlist.id])
        );

        const baseParams = existing?.params || {};
        const updatedParams = {
          ...baseParams,
          ...(item.priceVal ? { close: item.priceVal } : {}),
          ...(item.dailyChangeNum !== undefined ? { changePercent: item.dailyChangeNum } : {}),
          ...(item.adrNum !== undefined ? { adrPercent: item.adrNum } : {}),
          ...(item.liquidity ? { liquidity: item.liquidity } : {}),
          ...(item.listingDateStr ? { listingDate: item.listingDateStr } : {}),
          ...(item.movingAverages ? { movingAverages: item.movingAverages } : {}),
        };

        weekStocks[symUpper] = {
          symbol: symUpper,
          name: item.name || existing?.name || "",
          sector: item.sector || existing?.sector || (item.isSme ? "SME" : ""),
          macroTheme: existing?.macroTheme || "",
          thematicVectors: existing?.thematicVectors || [],
          businessScope: existing?.businessScope || [],
          dependentIndustries: existing?.dependentIndustries || [],
          tradable: existing?.tradable || false,
          notes: existing?.notes || `Listing Date: ${item.listingDateStr} (${item.daysAgo}d ago)${item.ipoBaseResult?.pattern ? ` | ${item.ipoBaseResult.pattern}` : ''}`,
          tags: mergedTags,
          watchlists: mergedWatchlists,
          params: updatedParams,
        };
      });

      currentData.weeks[country][targetWeek].stocks = weekStocks;
      return currentData;
    });

    showToast(
      `Successfully tagged & imported ${selectedIpoStocks.length} stock(s) to IPO Watchlist.`,
      "success"
    );

    // Trigger background price & metrics hydration
    if (chrome?.runtime?.sendMessage) {
      chrome.runtime.sendMessage({
        action: "FETCH_STOCK_METRICS",
        payload: {
          symbols: selectedIpoStocks.map((s) => s.symbol),
          country,
          weekKey: targetWeek,
          paramDefs: data?.paramDefinitions,
          adrDays: data?.uiConfig?.adrDays || 20,
          liquidityDays: data?.uiConfig?.liquidityDays || 20,
        },
      });
    }
  };

  /* =========================
     CONDITIONAL RENDERING (Late Exit)
  ========================= */
  if (!data) return null;

  const currentWeekStocks = Object.values(data.weeks?.[country]?.[weekKey]?.stocks || {});
  const tagsSet = new Set(data.uiConfig?.tags || []);
  currentWeekStocks.forEach((s) => {
    if (Array.isArray(s.tags)) s.tags.forEach((t) => tagsSet.add(t));
  });
  const availableTags = Array.from(tagsSet).sort();

  // Calculate read-only status
  const todayStr = getLocalDateString(new Date());
  const currentWeekKey = getSundayOfWeek(todayStr);
  const isReadOnly = isWeekReadOnly(weekKey, currentWeekKey, data?.uiConfig);

  const handleConfirmSettingsChange = (key, value) => {
    setData(prev => {
      const newData = structuredClone(prev);
      if (!newData.uiConfig) newData.uiConfig = {};
      if (!newData.uiConfig.confirmations) newData.uiConfig.confirmations = {};
      newData.uiConfig.confirmations[key] = value;
      return newData;
    });
  };

  return (
    <ConfirmProvider 
      settings={data.uiConfig?.confirmations} 
      onUpdateSettings={handleConfirmSettingsChange}
    >
      <GlobalTooltip />

      <Header
        onOpenModal={modals.openModal}
        onClearAll={clearAllData}
        onManageTags={() => modals.setShowManageTags(true)}
        onShowSettings={() => modals.setShowSettings(true)}
        onShowUserGuide={() => modals.setShowUserGuide(true)}
        onShowNotifications={() => setShowNotifications(true)}
        notificationsEnabled={data?.uiConfig?.enableNotifications !== false}
        onManageWatchlists={() => modals.setShowManageWatchlists(true)}
        theme={theme}
        onToggleTheme={toggleTheme}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        country={country}
        setCountry={handleCountryChange}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      <AiLimitBanner
        aiSettings={data?.aiSettings}
        setData={setData}
      />

      {activeTab === 'watchlists' ? (
        <>
          <WeekSelector
            data={data}
            setData={setData}
            country={country}
            weekKey={weekKey}
            setWeekKey={setWeekKey}
            selectedWatchlistId={selectedWatchlistId}
            setSelectedWatchlistId={setSelectedWatchlistId}
            onClearWeek={clearWeekData}
            onAnalyze={() => modals.setShowAnalyze(true)}
            onBulkAnalyze={handleBulkAnalyze}
            onShowAnalytics={() => modals.setShowAnalytics(true)}
          />

          <StockGrid
            data={data}
            setData={setData}
            country={country}
            weekKey={weekKey}
            setWeekKey={setWeekKey}
            selectedWatchlistId={selectedWatchlistId}
            setSelectedWatchlistId={setSelectedWatchlistId}
            isReadOnly={isReadOnly}
            onExportAll={exportAllData}
            onImportAll={importAllData}
            availableTags={availableTags}
            aiSettings={data.aiSettings}
            externalFilter={externalFilter}
            onQuickLog={(symbol) => {
              setQuickLogSymbol(symbol);
              setActiveTab("journal");
            }}
          />
        </>
      ) : activeTab === 'market-pulse' ? (
        <MarketPulseView country={country} aiSettings={data.aiSettings} />
      ) : activeTab === 'screener' ? (
        <ScreenerView
          country={country}
          onSwitchCountry={handleCountryChange}
          currentWeekKey={weekKey}
          currentWeekStocks={data.weeks?.[country]?.[weekKey]?.stocks || {}}
          onImportStocks={handleImportIpoStocks}
          onNavigateToWatchlist={() => {
            const ipoWl = data.watchlists?.find(
              (w) => w.id === 'wl_ipo' || (w.name && w.name.toLowerCase() === 'ipo')
            );
            if (ipoWl) {
              setSelectedWatchlistId(ipoWl.id);
            }
            setActiveTab('watchlists');
          }}
          data={data}
        />
      ) : (
        <JournalView 
          country={country} 
          data={data} 
          setData={setData} 
          quickLogSymbol={quickLogSymbol} 
          onClearQuickLog={() => setQuickLogSymbol(null)} 
          onShowWeeklyFeedback={() => modals.setShowWeeklyFeedback(true)}
        />
      )}

      <footer className="py-6 text-center text-[11px] text-slate-500 opacity-60">
        © {new Date().getFullYear()} TradeClarity.market. All rights reserved.
      </footer>

      {modals.showManageParams && (
        <ManageParamsModal
          isOpen={modals.showManageParams}
          data={data}
          setData={setData}
          onClose={() => modals.setShowManageParams(false)}
        />
      )}

      {modals.showFilterConfig && (
        <FilterConfigModal
          isOpen={modals.showFilterConfig}
          data={data}
          setData={setData}
          country={country}
          selectedWatchlistId={selectedWatchlistId}
          onClose={() => modals.setShowFilterConfig(false)}
        />
      )}

      {modals.showColumnConfig && (
        <ColumnConfigModal
          isOpen={modals.showColumnConfig}
          data={data}
          setData={setData}
          country={country}
          selectedWatchlistId={selectedWatchlistId}
          onClose={() => modals.setShowColumnConfig(false)}
        />
      )}

      {modals.showManageSectors && (
        <ManageSectorsModal
          isOpen={modals.showManageSectors}
          data={data}
          setData={setData}
          onClose={() => modals.setShowManageSectors(false)}
        />
      )}

      {modals.showEditingRules && (
        <EditingRulesModal
          isOpen={modals.showEditingRules}
          data={data}
          setData={setData}
          onClose={() => modals.setShowEditingRules(false)}
        />
      )}

      {showNotifications && (
        <NotificationsModal
          isOpen={showNotifications}
          data={data}
          setData={setData}
          onClose={() => setShowNotifications(false)}
        />
      )}

      {modals.showManageTags && (
        <ManageTagsModal
          isOpen={modals.showManageTags}
          data={data}
          setData={setData}
          onClose={() => modals.setShowManageTags(false)}
        />
      )}

      {modals.showManageWatchlists && (
        <ManageWatchlistsModal
          isOpen={modals.showManageWatchlists}
          data={data}
          setData={setData}
          selectedWatchlistId={selectedWatchlistId}
          setSelectedWatchlistId={setSelectedWatchlistId}
          onClose={() => modals.setShowManageWatchlists(false)}
        />
      )}

      {modals.showAnalyze && (
        <AnalyzeModal
          isOpen={modals.showAnalyze}
          data={data}
          setData={setData}
          country={country}
          weekKey={weekKey}
          selectedWatchlistId={selectedWatchlistId}
          onApplyFilter={(filter) => {
            setExternalFilter(filter);
            modals.setShowAnalyze(false);
          }}
          onClose={() => modals.setShowAnalyze(false)}
        />
      )}

      {modals.showSettings && (
        <SettingsModal
          key={`${country}_${weekKey}`}
          isOpen={modals.showSettings}
          data={data}
          setData={setData}
          country={country}
          weekKey={weekKey}
          setWeekKey={setWeekKey}
          onClose={() => modals.setShowSettings(false)}
          onOpenModal={modals.openModal}
        />
      )}

      {modals.showAutomation && (
        <AutomationModal
          key={`auto_${country}`}
          isOpen={modals.showAutomation}
          data={data}
          setData={setData}
          country={country}
          weekKey={weekKey}
          setWeekKey={setWeekKey}
          selectedWatchlistId={selectedWatchlistId}
          setSelectedWatchlistId={setSelectedWatchlistId}
          onClose={() => modals.setShowAutomation(false)}
          showToast={showToast}
        />
      )}

      {modals.showDataManagement && (
        <DataManagementModal
          key={`${country}_${weekKey}`}
          isOpen={modals.showDataManagement}
          data={data}
          setData={setData}
          country={country}
          weekKey={weekKey}
          setWeekKey={setWeekKey}
          onClose={() => modals.setShowDataManagement(false)}
          onClearAll={clearAllData}
        />
      )}

      {modals.showWeeklyFeedback && (
        <WeeklyFeedbackModal
          key={`${country}_${weekKey}`}
          isOpen={modals.showWeeklyFeedback}
          data={data}
          setData={setData}
          country={country}
          weekKey={weekKey}
          onClose={() => modals.setShowWeeklyFeedback(false)}
        />
      )}

      {modals.showAnalytics && (
        <AnalyticsDashboard
          country={country}
          stocks={Object.values(data.weeks?.[country]?.[weekKey]?.stocks || {})}
          allWeeksData={data.weeks?.[country] || {}}
          aiSettings={data.aiSettings}
          parameters={Object.entries(data.paramDefinitions)
            .filter(([, def]) => isParamRelevantForCountry(def, country))
            .map(([key, def]) => ({
              ...def,
              id: key,
            }))}
          weekKey={weekKey}
          selectedWatchlistId={selectedWatchlistId}
          watchlists={data.watchlists || []}
          analyticsLayout={data.analyticsLayout || {}}
          onLayoutChange={(newLayout) => setData(prev => ({ ...prev, analyticsLayout: newLayout }))}
          onClose={() => modals.setShowAnalytics(false)}
          sectors={filteredSectors}
          availableTags={availableTags}
          paramDefinitions={Object.fromEntries(
            Object.entries(data.paramDefinitions || {}).filter(([, def]) => isParamRelevantForCountry(def, country))
          )}
          onUpdateStock={handleUpdateStock}
        />
      )}

      {modals.showUserGuide && (
        <UserGuideModal
          key={modals.modalParams?.initialTab || 'guide'}
          isOpen={modals.showUserGuide}
          onClose={() => modals.setShowUserGuide(false)}
          onOpenModal={modals.openModal}
          initialTab={modals.modalParams?.initialTab}
        />
      )}
    </ConfirmProvider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppContent />
    </ToastProvider>
  );
}
