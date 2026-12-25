import { parseInstitutionalDate } from './dateUtils';

/**
 * Formats a Date as local YYYY-MM-DD.
 * @param {Date} d
 * @returns {string}
 */
export function formatLocalYmd(d) {
  if (!(d instanceof Date) || isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Normalizes any supported date string/Date into YYYY-MM-DD.
 * @param {string|Date} val
 * @returns {string}
 */
function toYmd(val) {
  const parsed = parseInstitutionalDate(val);
  return parsed ? formatLocalYmd(parsed) : '';
}

/**
 * Resolves a preset or custom date selection into { startStr, endStr, label }.
 * @param {'week'|'month'|'3m'|'year'|'all'|'custom'} preset
 * @param {string} customStart
 * @param {string} customEnd
 * @param {Date} [now]
 * @returns {{ startStr: string, endStr: string, label: string }}
 */
export function getAiDateRange(preset, customStart = '', customEnd = '', now = new Date()) {
  const todayStr = formatLocalYmd(now);

  if (preset === 'week') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
    const startStr = formatLocalYmd(start);
    return { startStr, endStr: todayStr, label: `This Week (${startStr} to ${todayStr})` };
  }

  if (preset === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const startStr = formatLocalYmd(start);
    return { startStr, endStr: todayStr, label: `This Month (${startStr} to ${todayStr})` };
  }

  if (preset === '3m') {
    const start = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());
    const startStr = formatLocalYmd(start);
    return { startStr, endStr: todayStr, label: `Last 3 Months (${startStr} to ${todayStr})` };
  }

  if (preset === 'year') {
    const startStr = `${now.getFullYear()}-01-01`;
    return { startStr, endStr: todayStr, label: `This Year (${startStr} to ${todayStr})` };
  }

  if (preset === 'custom') {
    const startStr = toYmd(customStart);
    const endStr = toYmd(customEnd);
    if (startStr && endStr) return { startStr, endStr, label: `Custom (${startStr} to ${endStr})` };
    if (startStr) return { startStr, endStr: '', label: `From ${startStr}` };
    if (endStr) return { startStr: '', endStr, label: `Up to ${endStr}` };
    return { startStr: '', endStr: '', label: 'Custom Range' };
  }

  return { startStr: '', endStr: '', label: 'All Time' };
}

/**
 * Filters positions to those active/overlapping within [startStr, endStr]:
 * includes trades entered in the window, closed in the window, or held open from earlier.
 * @param {Array} positions
 * @param {{ startStr: string, endStr: string }} range
 * @returns {Array}
 */
export function filterPositionsForAiRange(positions, range) {
  const list = Array.isArray(positions) ? positions : [];
  const { startStr, endStr } = range || {};
  if (!startStr && !endStr) return list;

  const isInRange = (ymd) => {
    if (!ymd) return false;
    if (startStr && ymd < startStr) return false;
    if (endStr && ymd > endStr) return false;
    return true;
  };

  return list.filter((p) => {
    if (!p) return false;
    const txs = Array.isArray(p.transactions) ? p.transactions : [];
    const txDates = txs.map((t) => toYmd(t?.date)).filter(Boolean);

    // 1. Any buy/sell transaction occurred inside the selected range
    if (txDates.some(isInRange)) return true;

    // 2. Holding overlap: entered on/before endStr AND (still open OR exited on/after startStr)
    const entryYmd = txDates[0] || toYmd(p.entryDate);
    if (!entryYmd) return false;

    if (endStr && entryYmd > endStr) return false;
    if (!p.isClosed) return true;

    const sellDates = txs.filter((t) => t?.type === 'Sell').map((t) => toYmd(t?.date)).filter(Boolean);
    const exitYmd = sellDates[sellDates.length - 1] || txDates[txDates.length - 1] || toYmd(p.exitDate);
    if (!exitYmd) return true;

    return !startStr || exitYmd >= startStr;
  });
}

/**
 * Computes period-scoped metrics for AI Insights over the filtered positions.
 * @param {Array} positions
 * @param {number} accountCapital
 */
export function computeAiPeriodSummary(positions, accountCapital = 0) {
  const list = Array.isArray(positions) ? positions : [];
  const closed = list.filter((p) => p.isClosed);
  const open = list.filter((p) => !p.isClosed);

  let wins = 0;
  let losses = 0;
  let grossGains = 0;
  let grossLosses = 0;
  let totalPnL = 0;
  let openRisk = 0;
  let lockedProfit = 0;
  let winnerHoldSum = 0;
  let winnerHoldCount = 0;
  let loserHoldSum = 0;
  let loserHoldCount = 0;

  list.forEach((p) => {
    totalPnL += Number(p.totalPnL || 0);
    if (!p.isClosed) {
      openRisk += Number(p.openRisk || 0);
      lockedProfit += Number(p.lockedProfit || 0);
    }
  });

  closed.forEach((p) => {
    const pnl = Number(p.totalPnL || 0);
    const hold = typeof p.holdingDays === 'number' && !isNaN(p.holdingDays) ? p.holdingDays : null;
    if (pnl > 0.01) {
      wins++;
      grossGains += pnl;
      if (hold !== null) {
        winnerHoldSum += hold;
        winnerHoldCount++;
      }
    } else if (pnl < -0.01) {
      losses++;
      grossLosses += Math.abs(pnl);
      if (hold !== null) {
        loserHoldSum += hold;
        loserHoldCount++;
      }
    }
  });

  const winRate = closed.length > 0 ? Math.round((wins / closed.length) * 100) : 0;
  const profitFactor = grossLosses > 0 ? (grossGains / grossLosses).toFixed(2) : grossGains > 0 ? '∞' : '0.00';
  const avgWin = wins > 0 ? (grossGains / wins).toFixed(2) : '0';
  const avgLoss = losses > 0 ? (grossLosses / losses).toFixed(2) : '0';
  const returnPct = accountCapital > 0 ? (totalPnL / accountCapital) * 100 : 0;

  return {
    totalTrades: list.length,
    closedCount: closed.length,
    openCount: open.length,
    wins,
    losses,
    totalPnL,
    returnPct,
    winRate,
    profitFactor,
    avgWin,
    avgLoss,
    openRisk,
    lockedProfit,
    avgWinnerHoldDays: winnerHoldCount > 0 ? Math.round(winnerHoldSum / winnerHoldCount) : null,
    avgLoserHoldDays: loserHoldCount > 0 ? Math.round(loserHoldSum / loserHoldCount) : null
  };
}

/**
 * Normalizes a candlestick timestamp (unix seconds, ms, or date string) to YYYY-MM-DD.
 * @param {number|string} ts
 * @returns {string}
 */
function candleTimeToYmd(ts) {
  if (ts === null || ts === undefined) return '';
  if (typeof ts === 'string') return toYmd(ts);
  const num = Number(ts);
  if (isNaN(num)) return '';
  const ms = num < 1e12 ? num * 1000 : num;
  return formatLocalYmd(new Date(ms));
}

/**
 * Computes 21-period simple moving average regime and crossovers for a benchmark index,
 * plus a date-lookup helper for trade entry/exit/transaction alignment.
 * @param {Array} candlesticks
 * @param {string} symbol
 * @param {string} label
 * @param {{ startStr?: string, endStr?: string }} [range]
 */
export function computeBenchmarkRegime(candlesticks, symbol, label, range = {}) {
  const raw = Array.isArray(candlesticks) ? candlesticks : [];
  const bars = raw
    .map((c) => ({
      date: candleTimeToYmd(c?.time),
      open: Number(c?.open),
      high: Number(c?.high),
      low: Number(c?.low),
      close: Number(c?.close)
    }))
    .filter((b) => b.date && !isNaN(b.close) && b.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (bars.length === 0) {
    return {
      symbol,
      label,
      available: false,
      getStateOnDate: () => null
    };
  }

  const enriched = bars.map((b, idx) => {
    const windowStart = Math.max(0, idx - 20);
    const slice = bars.slice(windowStart, idx + 1);
    const ma21 = slice.length >= 21
      ? slice.reduce((acc, item) => acc + item.close, 0) / slice.length
      : null;
    const prevClose = idx > 0 ? bars[idx - 1].close : null;
    const chgPct = prevClose && prevClose > 0
      ? Number((((b.close - prevClose) / prevClose) * 100).toFixed(2))
      : null;
    const aboveMa21 = ma21 !== null ? b.close >= ma21 : null;
    const pctFromMa21 = ma21 !== null && ma21 > 0
      ? Number((((b.close - ma21) / ma21) * 100).toFixed(2))
      : null;
    return {
      ...b,
      chgPct,
      ma21: ma21 !== null ? Number(ma21.toFixed(2)) : null,
      aboveMa21,
      pctFromMa21
    };
  });

  const { startStr = '', endStr = '' } = range || {};
  const inPeriod = enriched.filter((b) => {
    if (startStr && b.date < startStr) return false;
    if (endStr && b.date > endStr) return false;
    return true;
  });

  const periodBars = inPeriod.length > 0 ? inPeriod : enriched;
  const firstBar = periodBars[0];
  const lastBar = periodBars[periodBars.length - 1];
  const periodReturnPct = firstBar && lastBar && firstBar.close > 0
    ? Number((((lastBar.close - firstBar.close) / firstBar.close) * 100).toFixed(2))
    : null;

  let periodHigh = -Infinity;
  let periodHighDate = '';
  let periodLow = Infinity;
  let periodLowDate = '';
  let runningPeak = -Infinity;
  let maxDrawdownPct = 0;

  periodBars.forEach((b) => {
    const hi = !isNaN(b.high) && b.high > 0 ? b.high : b.close;
    const lo = !isNaN(b.low) && b.low > 0 ? b.low : b.close;
    if (hi > periodHigh) {
      periodHigh = hi;
      periodHighDate = b.date;
    }
    if (lo < periodLow) {
      periodLow = lo;
      periodLowDate = b.date;
    }
    if (b.close > runningPeak) runningPeak = b.close;
    if (runningPeak > 0) {
      const dd = ((b.close - runningPeak) / runningPeak) * 100;
      if (dd < maxDrawdownPct) maxDrawdownPct = dd;
    }
  });

  // Simple swing-structure classification across first half vs second half of the period
  const mid = Math.max(1, Math.floor(periodBars.length / 2));
  const firstHalf = periodBars.slice(0, mid);
  const secondHalf = periodBars.slice(mid);
  const maxFirst = Math.max(...firstHalf.map((b) => (!isNaN(b.high) && b.high > 0 ? b.high : b.close)));
  const minFirst = Math.min(...firstHalf.map((b) => (!isNaN(b.low) && b.low > 0 ? b.low : b.close)));
  const maxSecond = secondHalf.length ? Math.max(...secondHalf.map((b) => (!isNaN(b.high) && b.high > 0 ? b.high : b.close))) : maxFirst;
  const minSecond = secondHalf.length ? Math.min(...secondHalf.map((b) => (!isNaN(b.low) && b.low > 0 ? b.low : b.close))) : minFirst;

  let trendStructure = 'Range-bound / Choppy';
  if (maxSecond > maxFirst && minSecond >= minFirst && (periodReturnPct ?? 0) > 1) {
    trendStructure = 'Uptrend (Higher Highs & Higher Lows)';
  } else if (maxSecond < maxFirst && minSecond < minFirst && (periodReturnPct ?? 0) < -1) {
    trendStructure = 'Downtrend / Pullback (Lower Highs & Lower Lows)';
  } else if ((periodReturnPct ?? 0) > 2) {
    trendStructure = 'Bullish / Recovering';
  } else if ((periodReturnPct ?? 0) < -2) {
    trendStructure = 'Weak / Selling Pressure';
  }

  let daysAboveMa21 = 0;
  let daysBelowMa21 = 0;
  const crossovers = [];

  for (let i = 0; i < periodBars.length; i++) {
    const curr = periodBars[i];
    if (curr.aboveMa21 === true) daysAboveMa21++;
    else if (curr.aboveMa21 === false) daysBelowMa21++;

    const globalIdx = enriched.indexOf(curr);
    const prev = globalIdx > 0 ? enriched[globalIdx - 1] : null;
    if (prev && prev.aboveMa21 !== null && curr.aboveMa21 !== null && prev.aboveMa21 !== curr.aboveMa21) {
      crossovers.push({
        date: curr.date,
        event: curr.aboveMa21 ? 'Reclaimed 21 MA' : 'Broke Below 21 MA',
        close: curr.close,
        ma21: curr.ma21
      });
    }
  }

  const recentBars = periodBars.slice(-45).map((b) => ({
    d: b.date,
    o: !isNaN(b.open) && b.open > 0 ? Number(b.open.toFixed(2)) : undefined,
    h: !isNaN(b.high) && b.high > 0 ? Number(b.high.toFixed(2)) : undefined,
    l: !isNaN(b.low) && b.low > 0 ? Number(b.low.toFixed(2)) : undefined,
    c: Number(b.close.toFixed(2)),
    chgPct: b.chgPct
  }));

  const getStateOnDate = (dateVal) => {
    const target = toYmd(dateVal);
    if (!target) return null;
    let match = null;
    for (let i = enriched.length - 1; i >= 0; i--) {
      if (enriched[i].date <= target) {
        match = enriched[i];
        break;
      }
    }
    if (!match || match.aboveMa21 === null) return null;
    return {
      date: match.date,
      regime: match.aboveMa21 ? 'Above 21 MA' : 'Below 21 MA',
      pctFromMa21: match.pctFromMa21
    };
  };

  return {
    symbol,
    label,
    available: true,
    periodReturnPct,
    trendStructure,
    periodHigh: periodHigh > -Infinity ? Number(periodHigh.toFixed(2)) : null,
    periodHighDate,
    periodLow: periodLow < Infinity ? Number(periodLow.toFixed(2)) : null,
    periodLowDate,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    currentClose: lastBar?.close ?? null,
    currentMa21: lastBar?.ma21 ?? null,
    currentRegime: lastBar?.aboveMa21 === null ? 'Unknown' : lastBar.aboveMa21 ? 'Above 21 MA' : 'Below 21 MA',
    daysAboveMa21,
    daysBelowMa21,
    crossovers: crossovers.slice(-8),
    recentBars,
    getStateOnDate
  };
}

/**
 * Picks a Yahoo Finance fetch range that provides at least ~30 trading days of 21-MA warmup
 * prior to the selected AI insights start date.
 * @param {string} preset
 * @param {string} startStr
 * @returns {'6mo'|'1y'|'2y'}
 */
export function getBenchmarkFetchRange(preset, startStr) {
  if (preset === 'all') return '2y';
  if (preset === 'year') return '1y';
  if (!startStr) return '1y';
  const rangeDays = Math.max(180, Math.ceil((Date.now() - new Date(startStr).getTime()) / (1000 * 60 * 60 * 24)) + 45);
  return rangeDays > 365 ? '2y' : rangeDays > 180 ? '1y' : '6mo';
}

