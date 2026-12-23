/**
 * FIFO Position Matcher Engine
 * Groups raw buy/sell order executions by symbol into completed (Closed) or active (Open) position objects.
 */


/**
 * Calculates holding period in days between two YYYY-MM-DD date strings
 */
export function calculateHoldingDays(startDateStr, endDateStr) {
  if (!startDateStr || !endDateStr) return 0;
  const start = new Date(startDateStr);
  const end = new Date(endDateStr);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0;
  const diffTime = end.getTime() - start.getTime();
  const diffDays = Math.max(0, Math.floor(diffTime / (1000 * 60 * 60 * 24)));
  return diffDays;
}

/**
 * Main FIFO Matcher function
 * @param {Array} executions - List of { symbol, type ('Buy'|'Sell'), qty, price, date, setup, notes }
 * @param {Object} options - { defaultRiskPct: 0.05, defaultSetup: 'Imported Trade', excludeEtfs: true }
 */
// Helper: Identify Liquid Cash Collateral ETFs (LIQUIDCASE, LIQUIDBEES, LIQUIDETF, etc.)
export function isLiquidEtf(symbol) {
  if (!symbol) return false;
  const sym = String(symbol).toUpperCase().trim();
  const liquidKeywords = [
    'LIQUIDCASE',
    'LIQUIDBEES',
    'LIQUIDETF',
    'LIQUIDNAV',
    'LIQUIDIETF',
    'LIQUID1',
    'ICICILIQ',
    'HDFCLIQUID',
    'AXISLIQUID',
    'SETF10GILT',
    'GILT5YBEES'
  ];
  return liquidKeywords.some(kw => sym.includes(kw)) || (sym.startsWith('LIQUID') && !sym.includes('LIQUIDATION'));
}

function parseExecutionSortMs(exec) {
  const raw = String(exec?.timestamp || exec?.date || '').trim();
  if (!raw) return 0;
  // Normalize "YYYY-MM-DD HH:mm:ss" to ISO-like string for consistent parsing across browsers
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw) ? raw.replace(' ', 'T') : raw;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Groups split exchange fills sharing the same (symbol, order_id, type) into a single
 * logical order with summed quantity, quantity-weighted average price, earliest timestamp,
 * and preserved externalOrderId + externalTradeIds[] for cross-source deduplication.
 */
export function groupExecutionsByOrderId(executions = []) {
  const grouped = [];
  const orderMap = new Map();

  for (const exec of executions) {
    if (!exec || !exec.symbol) continue;
    const sym = String(exec.symbol).toUpperCase().trim();
    const orderId = exec.externalOrderId || exec.order_id ? String(exec.externalOrderId || exec.order_id).trim() : null;
    const tradeId = exec.externalTradeId || exec.trade_id ? String(exec.externalTradeId || exec.trade_id).trim() : null;
    const initialTradeIds = Array.isArray(exec.externalTradeIds)
      ? exec.externalTradeIds.map(String).filter(Boolean)
      : (tradeId ? [tradeId] : []);

    if (!orderId) {
      grouped.push({
        ...exec,
        symbol: sym,
        externalOrderId: null,
        externalTradeId: tradeId || initialTradeIds[0] || null,
        externalTradeIds: initialTradeIds,
      });
      continue;
    }

    const key = `${sym}|${orderId}|${exec.type}`;
    const qty = Number(exec.qty || 0);
    const price = Number(exec.price || 0);
    const ts = exec.timestamp || exec.date || '';

    if (!orderMap.has(key)) {
      const record = {
        ...exec,
        symbol: sym,
        qty,
        price,
        timestamp: ts,
        externalOrderId: orderId,
        externalTradeId: tradeId || initialTradeIds[0] || null,
        externalTradeIds: [...new Set(initialTradeIds)],
        _totalCost: qty * price,
      };
      orderMap.set(key, record);
      grouped.push(record);
    } else {
      const existing = orderMap.get(key);
      existing.qty += qty;
      existing._totalCost += qty * price;
      existing.price = existing.qty > 0 ? Number((existing._totalCost / existing.qty).toFixed(4)) : existing.price;

      // Keep earliest execution timestamp/date
      const existingMs = parseExecutionSortMs(existing);
      const nextMs = parseExecutionSortMs({ timestamp: ts, date: exec.date });
      if (nextMs > 0 && (existingMs === 0 || nextMs < existingMs)) {
        existing.timestamp = ts;
        existing.date = exec.date || existing.date;
      }

      for (const tid of initialTradeIds) {
        if (!existing.externalTradeIds.includes(tid)) {
          existing.externalTradeIds.push(tid);
        }
      }
      if (!existing.externalTradeId && existing.externalTradeIds.length > 0) {
        existing.externalTradeId = existing.externalTradeIds[0];
      }
    }
  }

  return grouped.map((item) => {
    if ('_totalCost' in item) {
      const { _totalCost, ...clean } = item;
      return clean;
    }
    return item;
  });
}

/**
 * Detailed FIFO Matcher returning both matched positions and any unmatched pre-window SELL quantity.
 * - Groups split fills by order_id so single exchange orders never inflate scaling or ledger rows.
 * - Sorts per symbol by full execution timestamp (tie-breaker: Buy before Sell).
 * - Handles partial oversells cleanly when skipOrphanSells is enabled.
 */
export function matchExecutionsDetailed(executions, options = {}) {
  const {
    defaultRiskPct = 0.05,
    defaultSetup = 'Imported Trade',
    excludeEtfs = true,
    groupByOrderId = true,
    skipOrphanSells = false,
  } = options;

  if (!Array.isArray(executions) || executions.length === 0) {
    return { positions: [], unmatchedSells: [] };
  }

  // Filter non-stock/liquid cash ETFs if enabled
  const filteredExecutions = executions.filter((exec) => {
    if (!exec || !exec.symbol) return false;
    if (excludeEtfs && isLiquidEtf(exec.symbol)) {
      return false;
    }
    return true;
  });

  const normalizedExecs = groupByOrderId
    ? groupExecutionsByOrderId(filteredExecutions)
    : filteredExecutions;

  // Group by symbol
  const symbolMap = {};
  normalizedExecs.forEach((exec) => {
    const sym = exec.symbol.toUpperCase();
    if (!symbolMap[sym]) symbolMap[sym] = [];
    symbolMap[sym].push(exec);
  });

  const positions = [];
  const unmatchedSells = [];

  const emitPosition = (symbol, activeBuys, activeSells, posCount) => {
    const totalBought = activeBuys.reduce((sum, b) => sum + Number(b.qty || 0), 0);
    const totalSold = activeSells.reduce((sum, s) => sum + Number(s.qty || 0), 0);
    const openQty = totalBought - totalSold;

    const totalBuyCost = activeBuys.reduce((sum, b) => sum + Number(b.price) * Number(b.qty), 0);
    const avgEntryPrice = totalBought > 0 ? totalBuyCost / totalBought : (activeSells[0]?.price || 0);

    const totalSellProceeds = activeSells.reduce((sum, s) => sum + Number(s.price) * Number(s.qty), 0);
    const avgExitPrice = totalSold > 0 ? totalSellProceeds / totalSold : 0;

    const realizedPnL = totalSold > 0 ? totalSellProceeds - avgEntryPrice * totalSold : 0;
    const denomQty = totalSold > 0 ? totalSold : totalBought;
    const pnlPct = avgEntryPrice > 0 && denomQty > 0 ? (realizedPnL / (avgEntryPrice * denomQty)) * 100 : 0;

    const entryDate = activeBuys[0]?.date || activeSells[0]?.date || new Date().toISOString().split('T')[0];
    const exitDate = activeSells.length > 0 ? activeSells[activeSells.length - 1].date : entryDate;
    const holdingDays = calculateHoldingDays(entryDate, exitDate);

    let initialStopLoss = null;
    if (defaultRiskPct > 0 && avgEntryPrice > 0) {
      initialStopLoss = Number((avgEntryPrice * (1 - defaultRiskPct)).toFixed(2));
    }

    let rMultiple = 0;
    if (initialStopLoss !== null && avgEntryPrice > initialStopLoss) {
      const riskPerShare = avgEntryPrice - initialStopLoss;
      const totalRisk = riskPerShare * denomQty;
      if (totalRisk > 0) {
        rMultiple = Number((realizedPnL / totalRisk).toFixed(2));
      }
    }

    const transactions = [
      ...activeBuys.map((b, idx) => ({
        id: `tx-imp-buy-${symbol}-${posCount}-${idx}-${Date.now().toString(36)}`,
        type: 'Buy',
        price: Number(b.price),
        qty: Number(b.qty),
        date: b.date,
        ...(b.timestamp ? { timestamp: b.timestamp } : {}),
        ...(b.externalOrderId ? { externalOrderId: b.externalOrderId } : {}),
        ...(b.externalTradeId ? { externalTradeId: b.externalTradeId } : {}),
        ...(Array.isArray(b.externalTradeIds) && b.externalTradeIds.length > 0 ? { externalTradeIds: b.externalTradeIds } : {}),
        reason: b.notes || 'Imported Buy Execution',
      })),
      ...activeSells.map((s, idx) => ({
        id: `tx-imp-sell-${symbol}-${posCount}-${idx}-${Date.now().toString(36)}`,
        type: 'Sell',
        price: Number(s.price),
        qty: Number(s.qty),
        date: s.date,
        ...(s.timestamp ? { timestamp: s.timestamp } : {}),
        ...(s.externalOrderId ? { externalOrderId: s.externalOrderId } : {}),
        ...(s.externalTradeId ? { externalTradeId: s.externalTradeId } : {}),
        ...(Array.isArray(s.externalTradeIds) && s.externalTradeIds.length > 0 ? { externalTradeIds: s.externalTradeIds } : {}),
        reason: s.notes || 'Imported Sell Execution',
      })),
    ];

    // True scaling only when multiple distinct logical orders exist on entry or exit
    const isScaling = activeBuys.length > 1 || activeSells.length > 1;

    positions.push({
      id: `pos-imp-${symbol}-${posCount}-${Date.now().toString(36)}`,
      symbol,
      setup: activeBuys[0]?.setup || defaultSetup,
      initialStopLoss,
      currentStopLoss: null,
      notes: activeBuys[0]?.notes || `Imported ${openQty <= 0 ? 'Closed' : 'Open'} Position`,
      chartUrl: '',
      isScaling,
      openQty: Math.max(0, openQty),
      totalBought,
      totalSold,
      avgEntryPrice,
      avgExitPrice,
      realizedPnL,
      pnlPct,
      holdingDays,
      rMultiple,
      isClosed: openQty <= 0,
      transactions,
    });
  };

  for (const [symbol, execList] of Object.entries(symbolMap)) {
    // Sort chronologically by full timestamp; tie-breaker puts Buy before Sell
    execList.sort((a, b) => {
      const diff = parseExecutionSortMs(a) - parseExecutionSortMs(b);
      if (diff !== 0) return diff;
      if (a.type !== b.type) return a.type === 'Buy' ? -1 : 1;
      return 0;
    });

    let activeBuys = [];
    let activeSells = [];
    let posCount = 1;

    for (let i = 0; i < execList.length; i++) {
      const exec = execList[i];
      const totalBoughtBefore = activeBuys.reduce((sum, b) => sum + Number(b.qty || 0), 0);
      const totalSoldBefore = activeSells.reduce((sum, s) => sum + Number(s.qty || 0), 0);
      const openBefore = totalBoughtBefore - totalSoldBefore;

      if (exec.type === 'Buy') {
        activeBuys.push(exec);
      } else if (exec.type === 'Sell') {
        const sellQty = Number(exec.qty || 0);
        if (skipOrphanSells) {
          if (openBefore <= 0) {
            // Entire sell is pre-window (no open Buy lot in this window)
            unmatchedSells.push({
              symbol,
              qty: sellQty,
              price: Number(exec.price || 0),
              date: exec.date,
              externalOrderId: exec.externalOrderId || null,
              externalTradeIds: exec.externalTradeIds || [],
            });
            continue;
          }
          if (sellQty > openBefore) {
            // Split partial oversell: close exact openBefore qty, flag excess as pre-window
            activeSells.push({ ...exec, qty: openBefore });
            unmatchedSells.push({
              symbol,
              qty: sellQty - openBefore,
              price: Number(exec.price || 0),
              date: exec.date,
              externalOrderId: exec.externalOrderId || null,
              externalTradeIds: exec.externalTradeIds || [],
            });
          } else {
            activeSells.push(exec);
          }
        } else {
          activeSells.push(exec);
        }
      }

      const totalBought = activeBuys.reduce((sum, b) => sum + Number(b.qty || 0), 0);
      const totalSold = activeSells.reduce((sum, s) => sum + Number(s.qty || 0), 0);
      const openQty = totalBought - totalSold;

      const isPositionClosed = openQty <= 0 && totalSold > 0;
      if (isPositionClosed) {
        emitPosition(symbol, activeBuys, activeSells, posCount);
        activeBuys = [];
        activeSells = [];
        posCount++;
      }
    }

    // Flush any remaining open position at end of symbol history
    if (activeBuys.length > 0 || activeSells.length > 0) {
      emitPosition(symbol, activeBuys, activeSells, posCount);
    }
  }

  return { positions, unmatchedSells };
}

export function matchExecutionsToPositions(executions, options = {}) {
  return matchExecutionsDetailed(executions, options).positions;
}
