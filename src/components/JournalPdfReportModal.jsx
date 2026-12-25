import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fetchStockData } from '../utils/yahooFinanceMap';

const PDF_BENCHMARK_PROXY_MAP = {
  '^CNXSC': 'HDFCSML250.NS',
  '^CRSMID': 'MOM100.NS',
  'NIFTYMIDSML400.NS': 'MIDSMALL.NS',
};

const getCloseSortKey = (pos) => {
  const txs = Array.isArray(pos?.transactions) ? pos.transactions : [];
  const sellDates = txs
    .filter((t) => t && t.type === 'Sell' && t.date)
    .map((t) => String(t.timestamp || t.date))
    .sort();
  if (sellDates.length > 0) return sellDates[sellDates.length - 1];
  if (pos?.exitDate) return String(pos.exitDate);
  const anyDates = txs
    .filter((t) => t && t.date)
    .map((t) => String(t.timestamp || t.date))
    .sort();
  if (anyDates.length > 0) return anyDates[anyDates.length - 1];
  return String(pos?.entryDate || '');
};

const getEntryDate = (pos) => {
  const txs = Array.isArray(pos?.transactions) ? pos.transactions : [];
  const buyDates = txs
    .filter((t) => t && t.type === 'Buy' && t.date)
    .map((t) => String(t.date))
    .sort();
  return buyDates[0] || pos?.entryDate || '';
};

const classifyOutcome = (pos) => {
  if (!pos?.isClosed) return 'open';
  const pnl = Number(pos?.totalPnL || 0);
  if (pnl > 0.01) return 'win';
  if (pnl < -0.01) return 'loss';
  return 'be';
};

const parseTradingViewPreview = (url) => {
  if (!url) return null;
  const match = String(url).match(/tradingview\.com\/x\/([A-Za-z0-9]+)/);
  if (match && match[1]) return `https://s3.tradingview.com/x/${match[1]}.png`;
  return null;
};

const fmtShortMoney = (value, currency) => {
  const num = Number(value || 0);
  const abs = Math.abs(num);
  const sign = num > 0 ? '+' : num < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}${currency}${(abs / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000 && currency === '₹') return `${sign}${currency}${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `${sign}${currency}${(abs / 1000).toFixed(1)}K`;
  return `${sign}${currency}${abs.toFixed(0)}`;
};

const fmtMoney = (value, currency, withSign = false) => {
  const num = Number(value || 0);
  const abs = Math.abs(num);
  const sign = withSign ? (num > 0 ? '+' : num < 0 ? '-' : '') : (num < 0 ? '-' : '');
  return `${sign}${currency}${abs.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
};

export default function JournalPdfReportModal({
  isOpen,
  onClose,
  country = 'IN',
  allPositions = [],
  filteredPositions = [],
  accountCapital = 0,
  benchmarkPriceDataMap = {},
  benchmarkIndexReturnMap = {},
  selectedTickers = [],
  benchmarkLabels = {},
  tickerColors = {},
  activeAnalyticsStartDate = '',
  aiInsights = '',
}) {
  const currency = country === 'IN' ? '₹' : '$';
  const [pdfTheme, setPdfTheme] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  );
  const [scope, setScope] = useState('all'); // 'all' | 'filtered'
  const [showLedger, setShowLedger] = useState(true);
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [showAiBrief, setShowAiBrief] = useState(() => Boolean(aiInsights && aiInsights.trim()));
  const [localBenchmarks, setLocalBenchmarks] = useState({});
  const fetchedBenchRef = useRef(new Set());

  // Always ensure core benchmarks (Nifty 50 + Nifty Smallcap 100 for IN; S&P 500 + Russell 2000 for US) are loaded for the PDF
  const pdfBenchmarkTickers = useMemo(() => {
    const defaults = country === 'IN' ? ['^NSEI', '^CNXSC'] : ['^GSPC', '^RUT'];
    return Array.from(new Set([...defaults, ...(Array.isArray(selectedTickers) ? selectedTickers : [])]));
  }, [country, selectedTickers]);

  useEffect(() => {
    if (!isOpen) {
      fetchedBenchRef.current.clear();
      return undefined;
    }

    const missing = pdfBenchmarkTickers.filter((sym) => {
      const key = `${country}:${sym}`;
      return (
        !fetchedBenchRef.current.has(key) &&
        !benchmarkPriceDataMap?.[sym]?.candlesticks?.length &&
        !localBenchmarks?.[sym]?.candlesticks?.length
      );
    });
    if (missing.length === 0) return undefined;

    const symbolsToFetch = [...missing];
    missing.forEach((sym) => {
      fetchedBenchRef.current.add(`${country}:${sym}`);
      const proxySym = PDF_BENCHMARK_PROXY_MAP[sym];
      if (proxySym && !symbolsToFetch.includes(proxySym)) {
        symbolsToFetch.push(proxySym);
      }
    });

    let cancelled = false;
    const startRef = activeAnalyticsStartDate ? new Date(activeAnalyticsStartDate) : null;
    const diffDays = startRef && !isNaN(startRef.getTime())
      ? (Date.now() - startRef.getTime()) / (1000 * 60 * 60 * 24)
      : 180;
    const range = diffDays <= 25 ? '1mo' : diffDays <= 85 ? '3mo' : diffDays <= 175 ? '6mo' : diffDays <= 360 ? '1y' : diffDays <= 720 ? '2y' : '5y';

    fetchStockData(symbolsToFetch, country, range)
      .then((results) => {
        if (cancelled || !Array.isArray(results)) return;
        const normKey = (s) => String(s || '').toUpperCase().replace(/\.(NS|BO)$/, '').trim();
        const resultMap = {};
        results.forEach((item) => {
          if (item?.symbol && item?.candlesticks?.length) {
            resultMap[item.symbol] = item;
            resultMap[normKey(item.symbol)] = item;
          }
        });
        const fetched = {};
        missing.forEach((sym) => {
          const proxySym = PDF_BENCHMARK_PROXY_MAP[sym];
          const proxyMatch = proxySym ? (resultMap[proxySym] || resultMap[normKey(proxySym)]) : null;
          const directMatch = resultMap[sym] || resultMap[normKey(sym)];
          if (proxyMatch?.candlesticks?.length) {
            fetched[sym] = { ...proxyMatch, symbol: sym };
          } else if (directMatch?.candlesticks?.length) {
            fetched[sym] = directMatch;
          }
        });
        if (Object.keys(fetched).length > 0) {
          setLocalBenchmarks((prev) => ({ ...prev, ...fetched }));
        }
      })
      .catch(() => {});

    return () => { cancelled = true; };
  }, [isOpen, pdfBenchmarkTickers, benchmarkPriceDataMap, localBenchmarks, activeAnalyticsStartDate, country]);

  const mergedBenchmarkMap = useMemo(() => {
    const out = { ...localBenchmarks };
    Object.entries(benchmarkPriceDataMap || {}).forEach(([k, v]) => {
      if (v?.candlesticks?.length) out[k] = v;
    });
    return out;
  }, [localBenchmarks, benchmarkPriceDataMap]);

  // Compute return % for each PDF benchmark ticker from horizon start
  const pdfBenchmarkReturns = useMemo(() => {
    const out = { ...benchmarkIndexReturnMap };
    const startStr = activeAnalyticsStartDate || '';
    const targetMs = startStr ? new Date(startStr).getTime() : 0;

    pdfBenchmarkTickers.forEach((sym) => {
      const candles = mergedBenchmarkMap?.[sym]?.candlesticks || [];
      if (candles.length < 2) return;
      let startCandle = candles[0];
      if (targetMs > 0) {
        let minDiff = Infinity;
        candles.forEach((c) => {
          const diff = Math.abs(c.time * 1000 - targetMs);
          if (diff < minDiff) {
            minDiff = diff;
            startCandle = c;
          }
        });
      }
      const endCandle = candles[candles.length - 1];
      if (startCandle?.close > 0 && endCandle?.close > 0) {
        out[sym] = ((endCandle.close - startCandle.close) / startCandle.close) * 100;
      }
    });
    return out;
  }, [benchmarkIndexReturnMap, pdfBenchmarkTickers, mergedBenchmarkMap, activeAnalyticsStartDate]);

  // Toggle body class for scoped @media print rules
  useEffect(() => {
    if (!isOpen) return undefined;
    document.body.classList.add('journal-pdf-open');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.classList.remove('journal-pdf-open');
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  const positions = useMemo(() => {
    return scope === 'filtered' ? filteredPositions : allPositions;
  }, [scope, filteredPositions, allPositions]);

  const reportData = useMemo(() => {
    const orderedClosed = positions
      .filter((p) => p && p.isClosed)
      .map((p) => ({ pos: p, closeKey: getCloseSortKey(p), outcome: classifyOutcome(p) }))
      .sort((a, b) => {
        const cmp = a.closeKey.localeCompare(b.closeKey);
        if (cmp !== 0) return cmp;
        return String(a.pos.id || '').localeCompare(String(b.pos.id || ''));
      })
      .map(({ pos, closeKey, outcome }) => ({
        ...pos,
        _closeDate: closeKey ? closeKey.slice(0, 10) : '',
        _outcome: outcome,
      }));

    const total = positions.length;
    const closedCount = orderedClosed.length;
    let wins = 0;
    let losses = 0;
    let breakevens = 0;
    let grossGains = 0;
    let grossLosses = 0;
    let netR = 0;
    let realizedPnL = 0;
    let floatingPnL = 0;

    positions.forEach((p) => {
      if (!p) return;
      realizedPnL += Number(p.realizedPnL || 0);
      if (!p.isClosed) floatingPnL += Number(p.floatingPnL || 0);
      netR += Number(p.rMultiple || 0);
    });

    const totalPnL = realizedPnL + floatingPnL;
    const returnPct = accountCapital > 0 ? (totalPnL / accountCapital) * 100 : 0;

    // Streak stats & cumulative equity curve
    let bestWinStreak = 0;
    let maxLossStreak = 0;
    let runW = 0;
    let runL = 0;
    let cumPnL = 0;
    const equityPoints = [{ date: '', pnl: 0 }];
    const monthlyMap = new Map();
    const rBuckets = [
      { label: '<-1R', count: 0, color: '#f43f5e' },
      { label: '-1–0', count: 0, color: '#fb7185' },
      { label: '0–1', count: 0, color: '#34d399' },
      { label: '1–2', count: 0, color: '#10b981' },
      { label: '2–3', count: 0, color: '#059669' },
      { label: '>3R', count: 0, color: '#047857' },
    ];

    orderedClosed.forEach((p) => {
      const pnl = Number(p.totalPnL || 0);
      const r = Number(p.rMultiple || 0);
      cumPnL += pnl;
      equityPoints.push({ date: p._closeDate || '', pnl: cumPnL });

      if (p._outcome === 'win') {
        wins++;
        grossGains += pnl;
        runW++;
        runL = 0;
        if (runW > bestWinStreak) bestWinStreak = runW;
      } else if (p._outcome === 'loss') {
        losses++;
        grossLosses += Math.abs(pnl);
        runL++;
        runW = 0;
        if (runL > maxLossStreak) maxLossStreak = runL;
      } else {
        breakevens++;
      }

      if (p._closeDate && p._closeDate.length >= 7) {
        const ym = p._closeDate.slice(0, 7);
        monthlyMap.set(ym, (monthlyMap.get(ym) || 0) + pnl);
      }

      if (r < -1) rBuckets[0].count++;
      else if (r < 0) rBuckets[1].count++;
      else if (r < 1) rBuckets[2].count++;
      else if (r < 2) rBuckets[3].count++;
      else if (r < 3) rBuckets[4].count++;
      else rBuckets[5].count++;
    });

    // Current streak walking backwards from newest closed trade
    let currentStreak = { type: 'neutral', count: 0 };
    for (let i = orderedClosed.length - 1; i >= 0; i--) {
      const o = orderedClosed[i]._outcome;
      if (o === 'be') continue;
      if (currentStreak.type === 'neutral') {
        currentStreak = { type: o, count: 1 };
      } else if (currentStreak.type === o) {
        currentStreak.count++;
      } else {
        break;
      }
    }

    const winRate = closedCount > 0 ? Math.round((wins / closedCount) * 100) : 0;
    const avgWin = wins > 0 ? grossGains / wins : 0;
    const avgLoss = losses > 0 ? grossLosses / losses : 0;
    const profitFactor = grossLosses > 0 ? (grossGains / grossLosses).toFixed(2) : grossGains > 0 ? '∞' : '0.00';
    const payoffRatio = avgLoss > 0 ? (avgWin / avgLoss).toFixed(2) : avgWin > 0 ? '∞' : '0.00';
    const avgR = closedCount > 0 ? (netR / closedCount).toFixed(2) : '0.00';

    // Last 20 closed trades for streak bars
    const recent20 = orderedClosed.slice(-20);
    let r20Wins = 0;
    let r20Best = 0;
    let r20Worst = 0;
    let rW = 0;
    let rL = 0;
    recent20.forEach((p) => {
      if (p._outcome === 'win') {
        r20Wins++;
        rW++;
        rL = 0;
        if (rW > r20Best) r20Best = rW;
      } else if (p._outcome === 'loss') {
        rL++;
        rW = 0;
        if (rL > r20Worst) r20Worst = rL;
      }
    });
    const r20WR = recent20.length > 0 ? Math.round((r20Wins / recent20.length) * 100) : 0;

    // Setup performance
    const setupMap = new Map();
    positions.forEach((p) => {
      if (!p) return;
      const name = (p.setup && p.setup.trim()) || 'Unspecified';
      const entry = setupMap.get(name) || { name, trades: 0, closed: 0, wins: 0, pnl: 0 };
      entry.trades++;
      entry.pnl += Number(p.totalPnL || 0);
      if (p.isClosed) {
        entry.closed++;
        if (Number(p.totalPnL || 0) > 0.01) entry.wins++;
      }
      setupMap.set(name, entry);
    });
    const setupStats = Array.from(setupMap.values())
      .sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl))
      .slice(0, 6);

    // Stock leaderboard
    const stockMap = new Map();
    positions.forEach((p) => {
      if (!p || !p.symbol) return;
      const cur = stockMap.get(p.symbol) || { symbol: p.symbol, pnl: 0, costBasis: 0, closed: 0, wins: 0 };
      cur.pnl += Number(p.totalPnL || 0);
      cur.costBasis += Number(p.totalBought || 0) * Number(p.avgEntryPrice || 0);
      if (p.isClosed) {
        cur.closed++;
        if (Number(p.totalPnL || 0) > 0.01) cur.wins++;
      }
      stockMap.set(p.symbol, cur);
    });
    const allStocks = Array.from(stockMap.values()).map((s) => ({
      ...s,
      returnPct: s.costBasis > 0 ? (s.pnl / s.costBasis) * 100 : 0,
    }));
    const topStocks = allStocks.filter((s) => s.pnl > 0).sort((a, b) => b.pnl - a.pnl).slice(0, 4);
    const worstStocks = allStocks.filter((s) => s.pnl < 0).sort((a, b) => a.pnl - b.pnl).slice(0, 4);

    // Monthly P&L (last 12 active months)
    const monthlyStats = Array.from(monthlyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-12)
      .map(([ym, pnl]) => {
        const [, m] = ym.split('-');
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return { ym, label: months[Number(m) - 1] || ym, pnl };
      });

    // Positions sorted newest close/entry first for the Trade Ledger
    const ledgerPositions = [...positions]
      .filter(Boolean)
      .sort((a, b) => getCloseSortKey(b).localeCompare(getCloseSortKey(a)));

    // Date range label
    const allDates = positions
      .map((p) => getEntryDate(p))
      .filter(Boolean)
      .sort();
    const firstDate = activeAnalyticsStartDate || allDates[0] || '';
    const lastDate = orderedClosed[orderedClosed.length - 1]?._closeDate || allDates[allDates.length - 1] || '';

    return {
      total,
      closedCount,
      wins,
      losses,
      breakevens,
      winRate,
      profitFactor,
      payoffRatio,
      avgWin,
      avgLoss,
      avgR,
      netR,
      realizedPnL,
      floatingPnL,
      totalPnL,
      returnPct,
      currentStreak,
      bestWinStreak,
      maxLossStreak,
      equityPoints,
      recent20,
      r20Best,
      r20Worst,
      r20WR,
      setupStats,
      topStocks,
      worstStocks,
      monthlyStats,
      rBuckets,
      ledgerPositions,
      firstDate,
      lastDate,
    };
  }, [positions, accountCapital, activeAnalyticsStartDate]);

  if (!isOpen) return null;

  const isDark = pdfTheme === 'dark';
  const generatedDate = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' });
  const totalPages = showLedger ? 3 : 2;
  const snapshotsAvailable = reportData.ledgerPositions.some((p) => Boolean(parseTradingViewPreview(p.chartUrl)));

  // Build SVG equity curve path (Cumulative Return % when benchmarks available, or currency P&L)
  const eqWidth = 700;
  const eqHeight = 165;
  const eqPadL = 52;
  const eqPadR = 16;
  const eqPadT = 18;
  const eqPadB = 26;
  const horizonStartMs = reportData.firstDate ? new Date(reportData.firstDate).getTime() : 0;
  const usePctMode = accountCapital > 0;
  const portSeriesPts = reportData.equityPoints.map((pt) => ({
    date: pt.date,
    val: usePctMode ? (pt.pnl / accountCapital) * 100 : pt.pnl,
  }));

  // Build aligned benchmark SVG paths (in % return mode)
  const benchmarkLines = usePctMode
    ? pdfBenchmarkTickers
        .map((sym) => {
          const candles = mergedBenchmarkMap?.[sym]?.candlesticks || [];
          if (candles.length < 2) return null;
          const filtered = horizonStartMs > 0
            ? candles.filter((c) => c.time * 1000 >= horizonStartMs - 86400000 * 3)
            : candles;
          const activeCandles = filtered.length >= 2 ? filtered : candles;
          const base = activeCandles[0]?.close;
          if (!base || base <= 0) return null;
          const pts = activeCandles.map((c) => ((c.close - base) / base) * 100);
          return {
            sym,
            label: benchmarkLabels[sym]?.split(' (')[0] || (sym === '^CNXSC' ? 'Nifty Smallcap 100' : sym === '^NSEI' ? 'Nifty 50' : sym),
            color: tickerColors[sym] || (sym === '^CNXSC' ? '#f97316' : '#a855f7'),
            pts,
          };
        })
        .filter(Boolean)
    : [];

  const allSeriesVals = [
    ...portSeriesPts.map((p) => p.val),
    ...benchmarkLines.flatMap((l) => l.pts),
  ];
  const eqMin = Math.min(0, ...allSeriesVals);
  const eqMax = Math.max(0, ...allSeriesVals, 1);
  const eqRange = Math.max(1, eqMax - eqMin);
  const eqPlotW = eqWidth - eqPadL - eqPadR;
  const eqPlotH = eqHeight - eqPadT - eqPadB;
  const mapIdxX = (i, len) => (len <= 1 ? eqPadL : eqPadL + (i / (len - 1)) * eqPlotW);
  const mapY = (val) => eqPadT + (1 - (val - eqMin) / eqRange) * eqPlotH;
  const zeroY = mapY(0);
  const linePath = portSeriesPts
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${mapIdxX(i, portSeriesPts.length).toFixed(1)},${mapY(pt.val).toFixed(1)}`)
    .join(' ');
  const areaPath =
    portSeriesPts.length > 1
      ? `${linePath} L${mapIdxX(portSeriesPts.length - 1, portSeriesPts.length).toFixed(1)},${zeroY.toFixed(1)} L${eqPadL},${zeroY.toFixed(1)} Z`
      : '';

  // Outcome donut
  const donutC = 2 * Math.PI * 38;
  const closedSafe = Math.max(1, reportData.closedCount);
  const lossDash = (reportData.losses / closedSafe) * donutC;
  const winDash = (reportData.wins / closedSafe) * donutC;
  const beDash = (reportData.breakevens / closedSafe) * donutC;

  // R-multiple histogram scale
  const maxRBucket = Math.max(1, ...reportData.rBuckets.map((b) => b.count));

  // Monthly P&L bar scale
  const maxMonthlyAbs = Math.max(1, ...reportData.monthlyStats.map((m) => Math.abs(m.pnl)));

  // Setup max abs
  const maxSetupAbs = Math.max(1, ...reportData.setupStats.map((s) => Math.abs(s.pnl)));

  const handlePrint = () => {
    window.print();
  };

  return createPortal(
    <div
      id="journal-pdf-overlay"
      className={`fixed inset-0 z-[1200] flex flex-col ${isDark ? 'jpdf-dark' : 'jpdf-light'}`}
      style={{ backgroundColor: isDark ? '#020617' : '#e2e8f0' }}
    >
      {/* Non-Print Control Toolbar */}
      <div className="jpdf-no-print flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-slate-700/40 bg-slate-900/95 text-slate-100 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-sky-500 text-white font-black text-xs">T</span>
          <span className="text-xs font-black tracking-tight">Journal PDF Report Preview</span>
          <span className="text-[10px] font-semibold text-slate-400 hidden sm:inline">
            {reportData.total} positions · {reportData.closedCount} closed
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {/* Theme toggle */}
          <div className="inline-flex items-center bg-slate-800 border border-slate-700 rounded-lg p-0.5 gap-0.5">
            {['dark', 'light'].map((t) => (
              <div
                key={t}
                role="button"
                tabIndex={0}
                onClick={() => setPdfTheme(t)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPdfTheme(t); } }}
                className={`px-2 py-0.5 rounded font-bold cursor-pointer select-none transition-colors ${
                  pdfTheme === t ? 'bg-slate-950 text-sky-400 shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t === 'dark' ? 'Dark' : 'Light'}
              </div>
            ))}
          </div>

          {/* Scope toggle */}
          <div className="inline-flex items-center bg-slate-800 border border-slate-700 rounded-lg p-0.5 gap-0.5">
            {[
              { id: 'all', label: `All (${allPositions.length})` },
              { id: 'filtered', label: `Filtered (${filteredPositions.length})` },
            ].map((s) => (
              <div
                key={s.id}
                role="button"
                tabIndex={0}
                onClick={() => setScope(s.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setScope(s.id); } }}
                className={`px-2 py-0.5 rounded font-bold cursor-pointer select-none transition-colors whitespace-nowrap ${
                  scope === s.id ? 'bg-slate-950 text-sky-400 shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {s.label}
              </div>
            ))}
          </div>

          {/* Section pills */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setShowLedger((v) => !v)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowLedger((v) => !v); } }}
            className={`px-2 py-1 rounded-md border font-bold cursor-pointer select-none transition-colors ${
              showLedger ? 'bg-sky-500/20 border-sky-500/40 text-sky-300' : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
          >
            {showLedger ? '✓ ' : ''}Ledger
          </div>

          {snapshotsAvailable && (
            <div
              role="button"
              tabIndex={0}
              onClick={() => setShowSnapshots((v) => !v)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowSnapshots((v) => !v); } }}
              className={`px-2 py-1 rounded-md border font-bold cursor-pointer select-none transition-colors ${
                showSnapshots ? 'bg-sky-500/20 border-sky-500/40 text-sky-300' : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {showSnapshots ? '✓ ' : ''}Charts
            </div>
          )}

          {Boolean(aiInsights && aiInsights.trim()) && (
            <div
              role="button"
              tabIndex={0}
              onClick={() => setShowAiBrief((v) => !v)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowAiBrief((v) => !v); } }}
              className={`px-2 py-1 rounded-md border font-bold cursor-pointer select-none transition-colors ${
                showAiBrief ? 'bg-sky-500/20 border-sky-500/40 text-sky-300' : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {showAiBrief ? '✓ ' : ''}AI Brief
            </div>
          )}

          {/* Print / Save PDF */}
          <div
            role="button"
            tabIndex={0}
            onClick={handlePrint}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handlePrint(); } }}
            className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-gradient-to-r from-sky-500 to-indigo-500 hover:brightness-110 text-white font-extrabold cursor-pointer select-none shadow-md"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
              <path d="M6 9V2h12v7" />
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <rect width="12" height="8" x="6" y="14" />
            </svg>
            Save as PDF
          </div>

          {/* Close */}
          <div
            role="button"
            tabIndex={0}
            onClick={onClose}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClose?.(); } }}
            className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-bold cursor-pointer select-none"
          >
            Close
          </div>
        </div>
      </div>

      {/* Scrollable Report Canvas */}
      <div id="journal-pdf-scroll" className="flex-1 overflow-y-auto p-4 sm:p-6 themed-scroll">
        <div id="journal-pdf-report" className="max-w-[820px] mx-auto space-y-6">

          {/* ==================== PAGE 1: EXECUTIVE SUMMARY ==================== */}
          <article className="jpdf-page p-6 sm:p-8 space-y-5">
            <header className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b jpdf-hairline">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-sky-500 text-white font-black text-xs">T</span>
                  <span className="text-base font-black tracking-tight jpdf-ink">TradeClarity<span className="text-sky-500">.</span>market</span>
                  <span className="text-xs font-semibold jpdf-subtle">· v3.5.2</span>
                </div>
                <h1 className="text-xl font-black tracking-tight jpdf-ink">Trading Journal Performance Report</h1>
              </div>
              <div className="text-right text-xs jpdf-muted space-y-0.5 tabular-nums">
                <div className="font-bold jpdf-ink">{country === 'IN' ? 'India (IN) · INR ₹' : 'United States (US) · USD $'}</div>
                {reportData.firstDate && reportData.lastDate && (
                  <div>{reportData.firstDate} → {reportData.lastDate}</div>
                )}
                <div className="jpdf-subtle">Generated {generatedDate}</div>
              </div>
            </header>

            {/* 4 Hero KPI Callouts */}
            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="jpdf-surface rounded-xl p-3.5">
                <div className="text-[11px] font-bold jpdf-subtle uppercase tracking-wider">Net P&amp;L</div>
                <div className={`text-xl font-black font-mono tabular-nums mt-1 ${reportData.totalPnL >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                  {fmtShortMoney(reportData.totalPnL, currency)}
                </div>
                <div className={`text-xs font-semibold mt-0.5 ${reportData.returnPct >= 0 ? 'text-emerald-500/90' : 'text-rose-500/90'}`}>
                  {accountCapital > 0 ? `${reportData.returnPct >= 0 ? '+' : ''}${reportData.returnPct.toFixed(2)}% return` : `Realized ${fmtShortMoney(reportData.realizedPnL, currency)}`}
                </div>
              </div>

              <div className="jpdf-surface rounded-xl p-3.5">
                <div className="text-[11px] font-bold jpdf-subtle uppercase tracking-wider">Win Rate</div>
                <div className="text-xl font-black font-mono tabular-nums jpdf-ink mt-1">{reportData.winRate}%</div>
                <div className="text-xs font-semibold jpdf-muted mt-0.5">
                  {reportData.wins}W · {reportData.losses}L · {reportData.breakevens}BE
                </div>
              </div>

              <div className="jpdf-surface rounded-xl p-3.5">
                <div className="text-[11px] font-bold jpdf-subtle uppercase tracking-wider">Profit Factor</div>
                <div className="text-xl font-black font-mono tabular-nums text-sky-500 mt-1">{reportData.profitFactor}</div>
                <div className="text-xs font-semibold jpdf-muted mt-0.5">
                  {reportData.payoffRatio === '∞' ? '∞' : `1 : ${reportData.payoffRatio}`} avg R:R
                </div>
              </div>

              <div className="jpdf-surface rounded-xl p-3.5">
                <div className="text-[11px] font-bold jpdf-subtle uppercase tracking-wider">Net R-Multiple</div>
                <div className={`text-xl font-black font-mono tabular-nums mt-1 ${reportData.netR >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                  {reportData.netR >= 0 ? '+' : ''}{reportData.netR.toFixed(2)}R
                </div>
                <div className="text-xs font-semibold jpdf-muted mt-0.5">
                  {Number(reportData.avgR) >= 0 ? '+' : ''}{reportData.avgR}R avg / trade
                </div>
              </div>
            </section>

            {/* Secondary Stats Ribbon */}
            <section className="jpdf-surface-subtle rounded-xl px-4 py-2.5 grid grid-cols-3 sm:grid-cols-7 gap-2.5 text-center">
              <div><div className="text-[10px] jpdf-subtle font-bold uppercase">Total</div><div className="text-sm font-mono font-black jpdf-ink">{reportData.total}</div></div>
              <div><div className="text-[10px] jpdf-subtle font-bold uppercase">Closed</div><div className="text-sm font-mono font-black jpdf-ink">{reportData.closedCount}</div></div>
              <div><div className="text-[10px] jpdf-subtle font-bold uppercase">Avg Win</div><div className="text-sm font-mono font-black text-emerald-500">{fmtShortMoney(reportData.avgWin, currency).replace('+', '')}</div></div>
              <div><div className="text-[10px] jpdf-subtle font-bold uppercase">Avg Loss</div><div className="text-sm font-mono font-black text-rose-500">{fmtShortMoney(reportData.avgLoss, currency).replace('+', '')}</div></div>
              <div>
                <div className="text-[10px] jpdf-subtle font-bold uppercase">Current Streak</div>
                <div className={`text-sm font-mono font-black ${reportData.currentStreak.type === 'win' ? 'text-emerald-500' : reportData.currentStreak.type === 'loss' ? 'text-rose-500' : 'jpdf-muted'}`}>
                  {reportData.currentStreak.count > 0 ? `${reportData.currentStreak.count} ${reportData.currentStreak.type === 'win' ? 'W' : 'L'}` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] jpdf-subtle font-bold uppercase">Best Streak</div>
                <div className="text-sm font-mono font-black text-emerald-500">{reportData.bestWinStreak} W</div>
              </div>
              <div>
                <div className="text-[10px] jpdf-subtle font-bold uppercase">Worst Streak</div>
                <div className="text-sm font-mono font-black text-rose-500">{reportData.maxLossStreak} L</div>
              </div>
            </section>

            {/* Portfolio vs Benchmark Curve + Badges */}
            <section className="jpdf-surface rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-black uppercase tracking-wider jpdf-ink">Portfolio vs. Benchmark</h2>
                  <p className="text-[11px] jpdf-muted">
                    {usePctMode ? 'Cumulative return % vs. Nifty 50 & Nifty Smallcap 100' : 'Chronological closed-trade cumulative P&L'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full jpdf-surface-subtle">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    <span className="jpdf-muted">Portfolio:</span>
                    <span className={`font-mono ${reportData.returnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {usePctMode ? `${reportData.returnPct >= 0 ? '+' : ''}${reportData.returnPct.toFixed(2)}%` : fmtShortMoney(reportData.totalPnL, currency)}
                    </span>
                  </span>
                  {pdfBenchmarkTickers.map((ticker) => {
                    const val = pdfBenchmarkReturns[ticker];
                    const label = benchmarkLabels[ticker]?.split(' (')[0] || (ticker === '^CNXSC' ? 'Nifty Smallcap 100' : ticker === '^NSEI' ? 'Nifty 50' : ticker);
                    const color = tickerColors[ticker] || (ticker === '^CNXSC' ? '#f97316' : '#a855f7');
                    const diff = val !== undefined ? reportData.returnPct - val : null;
                    return (
                      <span key={ticker} className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full jpdf-surface-subtle">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                        <span className="jpdf-muted">{label}:</span>
                        <span className={`font-mono ${val === undefined ? 'jpdf-subtle' : val >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {val !== undefined ? `${val >= 0 ? '+' : ''}${val.toFixed(2)}%` : '—'}
                        </span>
                        {accountCapital > 0 && diff !== null && (
                          <span className={`font-mono ${diff >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                            ({diff >= 0 ? '+' : ''}{diff.toFixed(2)}% α)
                          </span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>

              {portSeriesPts.length > 1 ? (
                <svg viewBox={`0 0 ${eqWidth} ${eqHeight}`} className="w-full h-auto" role="img" aria-label="Portfolio vs Benchmark curve">
                  <defs>
                    <linearGradient id="jpdfEqFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.24" />
                      <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>
                  {[0, 0.33, 0.66, 1].map((t) => {
                    const val = eqMin + (1 - t) * eqRange;
                    const y = eqPadT + t * eqPlotH;
                    return (
                      <g key={t}>
                        <line x1={eqPadL} y1={y} x2={eqWidth - eqPadR} y2={y} className="jpdf-svg-grid" strokeWidth="1" strokeDasharray="3 3" />
                        <text x={eqPadL - 6} y={y + 3} fontSize="10" fontFamily="ui-monospace, monospace" textAnchor="end" className="jpdf-svg-text">
                          {usePctMode ? `${val >= 0 ? '+' : ''}${val.toFixed(1)}%` : fmtShortMoney(val, currency)}
                        </text>
                      </g>
                    );
                  })}
                  <line x1={eqPadL} y1={zeroY} x2={eqWidth - eqPadR} y2={zeroY} className="jpdf-svg-grid" strokeWidth="1.2" />
                  {/* Benchmark Index Lines (Nifty 50, Nifty Smallcap 100, etc.) */}
                  {benchmarkLines.map((b) => {
                    const d = b.pts
                      .map((v, i) => `${i === 0 ? 'M' : 'L'}${mapIdxX(i, b.pts.length).toFixed(1)},${mapY(v).toFixed(1)}`)
                      .join(' ');
                    return (
                      <path
                        key={b.sym}
                        d={d}
                        fill="none"
                        stroke={b.color}
                        strokeWidth="1.8"
                        strokeDasharray="4 3"
                        strokeOpacity="0.9"
                        strokeLinejoin="round"
                      />
                    );
                  })}
                  <path d={areaPath} fill="url(#jpdfEqFill)" />
                  <path d={linePath} fill="none" stroke="#0ea5e9" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                  <circle cx={mapIdxX(portSeriesPts.length - 1, portSeriesPts.length)} cy={mapY(portSeriesPts[portSeriesPts.length - 1].val)} r="3.5" fill="#0ea5e9" />
                  {reportData.firstDate && (
                    <text x={eqPadL} y={eqHeight - 6} fontSize="10" className="jpdf-svg-text">{reportData.firstDate}</text>
                  )}
                  {reportData.lastDate && (
                    <text x={eqWidth - eqPadR} y={eqHeight - 6} fontSize="10" textAnchor="end" className="jpdf-svg-text">{reportData.lastDate}</text>
                  )}
                </svg>
              ) : (
                <div className="py-10 text-center text-xs jpdf-subtle italic">Need at least 2 closed trades to render cumulative curve.</div>
              )}
            </section>

            {/* Recent 20 Closed Trades Magnitude Bars */}
            {reportData.recent20.length > 0 && (
              <section className="jpdf-surface rounded-xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <h2 className="font-black uppercase tracking-wider jpdf-ink">Last {reportData.recent20.length} Closed Trades</h2>
                    {reportData.currentStreak.count > 0 && (
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        reportData.currentStreak.type === 'win' ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                      }`}>
                        Current Streak: {reportData.currentStreak.count} {reportData.currentStreak.type === 'win' ? 'W' : 'L'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 font-mono font-bold text-[11px]">
                    <span className="text-emerald-500">Best Streak {reportData.r20Best}W</span>
                    <span className="jpdf-subtle">·</span>
                    <span className="text-rose-500">Worst Streak {reportData.r20Worst}L</span>
                    <span className="jpdf-subtle">·</span>
                    <span className={reportData.r20WR >= 50 ? 'text-emerald-500' : reportData.r20WR >= 40 ? 'text-amber-500' : 'text-rose-500'}>WR {reportData.r20WR}%</span>
                  </div>
                </div>
                {(() => {
                  const maxAbs = Math.max(...reportData.recent20.map((p) => Math.abs(Number(p.totalPnL || 0))), 1);
                  return (
                    <div className="relative flex items-center gap-1.5 h-12 px-1">
                      <div className="absolute inset-x-0 top-1/2 h-px jpdf-timeline-rail" />
                      {reportData.recent20.map((p) => {
                        const pct = Math.max(12, Math.round((Math.abs(Number(p.totalPnL || 0)) / maxAbs) * 46));
                        return (
                          <span key={p.id} className="relative flex-1 h-full" title={`${p.symbol} (${p._closeDate}): ${fmtMoney(p.totalPnL, currency, true)}`}>
                            {p._outcome === 'win' ? (
                              <span className="absolute bottom-1/2 inset-x-0 rounded-t-sm bg-emerald-500" style={{ height: `${pct}%` }} />
                            ) : p._outcome === 'loss' ? (
                              <span className="absolute top-1/2 inset-x-0 rounded-b-sm bg-rose-500" style={{ height: `${pct}%` }} />
                            ) : (
                              <span className="absolute top-1/2 -translate-y-1/2 inset-x-0 h-[3px] rounded-full bg-slate-400" />
                            )}
                          </span>
                        );
                      })}
                    </div>
                  );
                })()}
                <div className="flex justify-between text-[11px] jpdf-subtle">
                  <span>← Older</span>
                  <span>Latest →</span>
                </div>
              </section>
            )}

            <footer className="flex justify-between items-center pt-3 border-t jpdf-hairline text-[11px] jpdf-subtle">
              <span>TradeClarity.market · Performance Summary</span>
              <span className="font-bold jpdf-muted">Page 1 of {totalPages}</span>
            </footer>
          </article>

          {/* ==================== PAGE 2: ANALYTICS BREAKDOWN ==================== */}
          <article className="jpdf-page p-6 sm:p-8 space-y-5">
            <header className="flex items-center justify-between pb-3 border-b jpdf-hairline">
              <h2 className="text-sm font-black uppercase tracking-wider jpdf-ink">Analytics Breakdown &amp; Insights</h2>
              <span className="text-xs jpdf-subtle font-semibold">TradeClarity.market · v3.5.2</span>
            </header>

            {/* Monthly Realized P&L */}
            {reportData.monthlyStats.length > 0 && (
              <section className="jpdf-surface rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-wider jpdf-ink">Monthly Realized P&amp;L</h3>
                  <span className="text-[11px] jpdf-muted font-mono">{currency}</span>
                </div>
                <svg viewBox="0 0 680 124" className="w-full h-auto" role="img" aria-label="Monthly realized P&L">
                  <line x1="16" y1="66" x2="664" y2="66" className="jpdf-svg-grid" strokeWidth="1" />
                  {reportData.monthlyStats.map((m, i) => {
                    const slotW = 640 / reportData.monthlyStats.length;
                    const barW = Math.min(40, slotW * 0.62);
                    const cx = 20 + i * slotW + slotW / 2;
                    const barH = Math.max(4, Math.round((Math.abs(m.pnl) / maxMonthlyAbs) * 44));
                    const isPos = m.pnl >= 0;
                    const y = isPos ? 66 - barH : 66;
                    const labelY = isPos ? y - 5 : y + barH + 11;
                    return (
                      <g key={m.ym} fontSize="9.5" textAnchor="middle" fontFamily="ui-monospace, monospace">
                        <rect x={cx - barW / 2} y={y} width={barW} height={barH} rx="3" fill={isPos ? '#10b981' : '#f43f5e'} />
                        <text x={cx} y={labelY} fill={isPos ? '#10b981' : '#f43f5e'} fontWeight="700">{fmtShortMoney(m.pnl, currency)}</text>
                        <text x={cx} y="118" className="jpdf-svg-text">{m.label}</text>
                      </g>
                    );
                  })}
                </svg>
              </section>
            )}

            {/* Outcome Donut + R-Multiple Distribution */}
            <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="jpdf-surface rounded-xl p-4 flex items-center gap-5">
                <svg viewBox="0 0 110 110" className="w-24 h-24 flex-shrink-0" role="img" aria-label="Outcome mix">
                  <circle cx="55" cy="55" r="38" fill="none" stroke="#64748b" strokeOpacity="0.2" strokeWidth="15" />
                  <circle cx="55" cy="55" r="38" fill="none" stroke="#f43f5e" strokeWidth="15" strokeDasharray={`${lossDash} ${donutC}`} transform="rotate(-90 55 55)" />
                  <circle cx="55" cy="55" r="38" fill="none" stroke="#10b981" strokeWidth="15" strokeDasharray={`${winDash} ${donutC}`} strokeDashoffset={-lossDash} transform="rotate(-90 55 55)" />
                  <circle cx="55" cy="55" r="38" fill="none" stroke="#94a3b8" strokeWidth="15" strokeDasharray={`${beDash} ${donutC}`} strokeDashoffset={-(lossDash + winDash)} transform="rotate(-90 55 55)" />
                  <text x="55" y="54" textAnchor="middle" fontSize="14" fontWeight="900" className="jpdf-svg-ink">{reportData.winRate}%</text>
                  <text x="55" y="66" textAnchor="middle" fontSize="8" fontWeight="700" className="jpdf-svg-text">WIN</text>
                </svg>
                <div className="space-y-1.5 text-xs">
                  <div className="font-black jpdf-ink uppercase tracking-wider mb-1">Outcome Mix</div>
                  <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-emerald-500" /><span className="jpdf-muted">Wins <strong className="jpdf-ink font-mono">{reportData.wins}</strong></span></div>
                  <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-rose-500" /><span className="jpdf-muted">Losses <strong className="jpdf-ink font-mono">{reportData.losses}</strong></span></div>
                  <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-slate-400" /><span className="jpdf-muted">Break-Even <strong className="jpdf-ink font-mono">{reportData.breakevens}</strong></span></div>
                </div>
              </div>

              <div className="jpdf-surface rounded-xl p-4">
                <h3 className="text-xs font-black uppercase tracking-wider jpdf-ink mb-2">R-Multiple Distribution</h3>
                <svg viewBox="0 0 300 94" className="w-full h-auto" role="img" aria-label="R-multiple histogram">
                  <line x1="8" y1="74" x2="292" y2="74" className="jpdf-svg-grid" strokeWidth="1" />
                  {reportData.rBuckets.map((b, i) => {
                    const x = 14 + i * 48;
                    const h = b.count > 0 ? Math.max(6, Math.round((b.count / maxRBucket) * 54)) : 2;
                    return (
                      <g key={b.label} fontSize="9" textAnchor="middle" fontFamily="ui-monospace, monospace">
                        <rect x={x} y={74 - h} width="34" height={h} rx="2" fill={b.count > 0 ? b.color : '#64748b'} fillOpacity={b.count > 0 ? 1 : 0.25} />
                        {b.count > 0 && <text x={x + 17} y={74 - h - 4} fill={b.color} fontWeight="700">{b.count}</text>}
                        <text x={x + 17} y="88" className="jpdf-svg-text">{b.label}</text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>

            {/* Setup Performance + Stock Leaderboard */}
            <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="jpdf-surface rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-black uppercase tracking-wider jpdf-ink">Setup Performance</h3>
                <div className="space-y-2.5 text-xs">
                  {reportData.setupStats.map((s) => {
                    const wr = s.closed > 0 ? Math.round((s.wins / s.closed) * 100) : 0;
                    const pct = Math.max(8, Math.round((Math.abs(s.pnl) / maxSetupAbs) * 100));
                    return (
                      <div key={s.name}>
                        <div className="flex justify-between font-bold mb-1 gap-2">
                          <span className="jpdf-ink truncate">{s.name} <span className="jpdf-subtle font-normal">· {s.trades}T · {wr}%</span></span>
                          <span className={`font-mono flex-shrink-0 ${s.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>{fmtShortMoney(s.pnl, currency)}</span>
                        </div>
                        <div className="h-1.5 rounded-full jpdf-bar-track overflow-hidden">
                          <div className={`h-full rounded-full ${s.pnl >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="jpdf-surface rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-black uppercase tracking-wider jpdf-ink">Stock Leaderboard</h3>
                <div className="divide-y jpdf-hairline text-xs tabular-nums">
                  {reportData.topStocks.map((s) => (
                    <div key={s.symbol} className="py-1.5 flex justify-between font-bold gap-2">
                      <span className="jpdf-ink">{s.symbol} <span className="jpdf-subtle font-normal ml-1">{s.wins}W/{s.closed}T</span></span>
                      <span className="font-mono text-emerald-500">{fmtShortMoney(s.pnl, currency)} ({s.returnPct >= 0 ? '+' : ''}{s.returnPct.toFixed(1)}%)</span>
                    </div>
                  ))}
                  {reportData.worstStocks.map((s) => (
                    <div key={s.symbol} className="py-1.5 flex justify-between font-bold gap-2">
                      <span className="jpdf-ink">{s.symbol} <span className="jpdf-subtle font-normal ml-1">{s.wins}W/{s.closed}T</span></span>
                      <span className="font-mono text-rose-500">{fmtShortMoney(s.pnl, currency)} ({s.returnPct.toFixed(1)}%)</span>
                    </div>
                  ))}
                  {reportData.topStocks.length === 0 && reportData.worstStocks.length === 0 && (
                    <div className="py-4 text-center jpdf-subtle italic">No position data yet.</div>
                  )}
                </div>
              </div>
            </section>

            {/* Optional AI Insights Brief */}
            {showAiBrief && aiInsights && aiInsights.trim() && (
              <section className="jpdf-surface-subtle rounded-xl p-4 border-l-4 border-l-sky-500 space-y-1.5">
                <h3 className="text-xs font-black uppercase tracking-wider text-sky-500">AI Insights Brief</h3>
                <div className="text-xs jpdf-muted leading-relaxed whitespace-pre-wrap">
                  {aiInsights.slice(0, 1200)}
                </div>
              </section>
            )}

            <footer className="flex justify-between items-center pt-3 border-t jpdf-hairline text-[11px] jpdf-subtle">
              <span>TradeClarity.market · Analytics Breakdown</span>
              <span className="font-bold jpdf-muted">Page 2 of {totalPages}</span>
            </footer>
          </article>

          {/* ==================== PAGE 3+: DETAILED TRADE LEDGER ==================== */}
          {showLedger && (
            <article className="jpdf-page p-6 sm:p-8 space-y-4">
              <header className="flex items-center justify-between pb-3 border-b jpdf-hairline">
                <div>
                  <h2 className="text-sm font-black uppercase tracking-wider jpdf-ink">Trade Ledger &amp; Execution Timeline</h2>
                  <p className="text-xs jpdf-subtle mt-0.5">Thesis, risk levels &amp; every Scaled In / Scaled Out fill</p>
                </div>
                <span className="text-xs jpdf-subtle font-semibold">{reportData.ledgerPositions.length} positions</span>
              </header>

              <div className="space-y-4">
                {reportData.ledgerPositions.map((pos) => {
                  const outcome = classifyOutcome(pos);
                  const txs = Array.isArray(pos.transactions) ? pos.transactions : [];
                  const sortedTxs = [...txs].sort((a, b) => String(a?.date || '').localeCompare(String(b?.date || '')));
                  const entryDate = getEntryDate(pos);
                  const closeDate = pos.isClosed ? getCloseSortKey(pos).slice(0, 10) : '';
                  const totalPnL = Number(pos.totalPnL || 0);
                  const costBasis = Number(pos.totalBought || 0) * Number(pos.avgEntryPrice || 0);
                  const retPct = costBasis > 0 ? (totalPnL / costBasis) * 100 : 0;
                  const initialSL = Number(pos.initialStopLoss || 0);
                  const currentSL = Number(pos.currentStopLoss || 0);
                  const slRiskPct = pos.avgEntryPrice > 0 && initialSL > 0
                    ? (((initialSL - pos.avgEntryPrice) / pos.avgEntryPrice) * 100).toFixed(1)
                    : null;
                  const rMult = Number(pos.rMultiple || 0);
                  const previewImg = showSnapshots ? parseTradingViewPreview(pos.chartUrl) : null;

                  const outcomeLabel = outcome === 'win' ? 'Win' : outcome === 'loss' ? 'Loss' : outcome === 'be' ? 'BE' : 'Open';
                  const outcomeClass = outcome === 'win'
                    ? 'bg-emerald-500/15 text-emerald-500'
                    : outcome === 'loss'
                      ? 'bg-rose-500/15 text-rose-500'
                      : outcome === 'open'
                        ? 'bg-sky-500/15 text-sky-500'
                        : 'bg-slate-500/15 text-slate-400';

                  return (
                    <section key={pos.id} className="jpdf-trade-card jpdf-surface rounded-xl overflow-hidden">
                      {/* Card Header */}
                      <div className="px-4 py-2.5 border-b jpdf-hairline flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-black jpdf-ink">{pos.symbol}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${pos.isLong !== false ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'}`}>
                            {pos.isLong !== false ? 'LONG' : 'SHORT'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${outcomeClass}`}>{outcomeLabel}</span>
                          <span className="text-[11px] jpdf-subtle font-semibold">
                            {pos.setup || 'Unspecified'}{pos.holdingDays !== undefined && pos.holdingDays !== null ? ` · ${pos.holdingDays}d hold` : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono tabular-nums text-xs">
                          <span className="jpdf-muted">
                            R: <strong className={rMult > 0 ? 'text-emerald-500' : rMult < 0 ? 'text-rose-500' : 'jpdf-muted'}>{rMult > 0 ? '+' : ''}{rMult.toFixed(2)}R</strong>
                          </span>
                          <span className={`text-sm font-black ${totalPnL > 0 ? 'text-emerald-500' : totalPnL < 0 ? 'text-rose-500' : 'jpdf-muted'}`}>
                            {fmtMoney(totalPnL, currency, true)} ({retPct >= 0 ? '+' : ''}{retPct.toFixed(1)}%)
                          </span>
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3.5 text-xs">
                        {/* Left: 2x2 Risk/Price + Thesis */}
                        <div className="md:col-span-5 space-y-2.5">
                          <div className="grid grid-cols-2 gap-2 tabular-nums">
                            <div className="jpdf-surface-subtle rounded-lg p-2">
                              <div className="text-[10px] jpdf-subtle font-semibold">Avg Entry</div>
                              <div className="font-mono font-black jpdf-ink">{fmtMoney(pos.avgEntryPrice, currency)}</div>
                              <div className="text-[10px] jpdf-subtle">{pos.totalBought || 0} shares</div>
                            </div>
                            <div className="jpdf-surface-subtle rounded-lg p-2">
                              <div className="text-[10px] jpdf-subtle font-semibold">{pos.isClosed ? 'Avg Exit' : 'Live Price'}</div>
                              <div className={`font-mono font-black ${totalPnL >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                                {fmtMoney(pos.isClosed ? pos.avgExitPrice : pos.livePrice, currency)}
                              </div>
                              <div className="text-[10px] jpdf-subtle">{pos.openQty || 0} open</div>
                            </div>
                            <div className="jpdf-surface-subtle rounded-lg p-2">
                              <div className="text-[10px] jpdf-subtle font-semibold">Initial SL</div>
                              <div className="font-mono font-black text-rose-500">{initialSL > 0 ? fmtMoney(initialSL, currency) : '—'}</div>
                              <div className="text-[10px] jpdf-subtle">{slRiskPct ? `${slRiskPct}% risk` : 'No SL set'}</div>
                            </div>
                            <div className="jpdf-surface-subtle rounded-lg p-2">
                              <div className="text-[10px] jpdf-subtle font-semibold">Trailing SL</div>
                              <div className="font-mono jpdf-ink font-black">{currentSL > 0 ? fmtMoney(currentSL, currency) : <span className="italic font-normal jpdf-subtle">None</span>}</div>
                              <div className="text-[10px] jpdf-subtle">{sortedTxs.length} {sortedTxs.length === 1 ? 'fill' : 'fills'}</div>
                            </div>
                          </div>

                          {pos.notes && pos.notes.trim() && (
                            <div className="jpdf-surface-subtle rounded-lg p-2">
                              <div className="text-[10px] jpdf-subtle font-bold uppercase tracking-wider mb-0.5">Thesis Notes</div>
                              <p className="text-[11px] jpdf-muted leading-snug">{pos.notes}</p>
                            </div>
                          )}
                        </div>

                        {/* Right: Vertical Execution Timeline */}
                        <div className="md:col-span-7 jpdf-surface-subtle rounded-lg p-3 space-y-2.5">
                          <div className="flex items-center justify-between border-b jpdf-hairline pb-1.5 text-[11px]">
                            <span className="font-black uppercase tracking-wider text-amber-500">Execution Timeline</span>
                            <span className="jpdf-subtle font-mono">{entryDate || '—'}{closeDate ? ` → ${closeDate}` : ''}</span>
                          </div>
                          {sortedTxs.length > 0 ? (
                            <div className="relative pl-4 space-y-2.5">
                              <div className="absolute left-[4px] top-1.5 bottom-1.5 w-px jpdf-timeline-rail" />
                              {sortedTxs.map((tx, idx) => {
                                const isBuy = tx?.type === 'Buy';
                                const qty = Number(tx?.qty || 0);
                                const price = Number(tx?.price || 0);
                                return (
                                  <div key={tx?.id || idx} className="relative flex items-start justify-between gap-2 text-[11px]">
                                    <span className={`absolute -left-4 top-1 w-2.5 h-2.5 rounded-full ${isBuy ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                                    <div className="min-w-0">
                                      <div className="font-bold jpdf-ink">
                                        {isBuy ? 'Scaled In' : 'Scaled Out'} · {qty} @ {fmtMoney(price, currency)}
                                      </div>
                                      {tx?.reason && <div className="text-[10px] jpdf-subtle truncate">{tx.reason}</div>}
                                    </div>
                                    <div className="text-right font-mono tabular-nums flex-shrink-0">
                                      <div className="font-bold jpdf-ink">{tx?.date || '—'}</div>
                                      <div className="text-[10px] jpdf-subtle">{fmtMoney(qty * price, currency)}</div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="text-[11px] jpdf-subtle italic">No executions logged.</div>
                          )}
                        </div>
                      </div>

                      {/* Optional Chart Snapshot */}
                      {previewImg && (
                        <div className="px-3.5 pb-3.5">
                          <img
                            src={previewImg}
                            alt={`${pos.symbol} chart snapshot`}
                            className="w-full max-h-[260px] object-contain rounded-lg border jpdf-hairline"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>

              <footer className="flex justify-between items-center pt-3 border-t jpdf-hairline text-[11px] jpdf-subtle">
                <span>TradeClarity.market · Detailed Trade Ledger</span>
                <span className="font-bold jpdf-muted">Page 3+ of {totalPages}+</span>
              </footer>
            </article>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
