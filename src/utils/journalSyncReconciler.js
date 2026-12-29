/**
 * Smart Journal Sync & Deduplication Reconciler
 * Reconciles Kite MCP live payloads (get_trades, get_positions, get_holdings, get_gtts)
 * and CSV imports against existing Journal entries without creating duplicate positions.
 */

import { calculateHoldingDays, isLiquidEtf, matchExecutionsDetailed, groupExecutionsByOrderId } from './fifoPositionMatcher.js';
import { getLocalDateString } from './weekHelpers.js';

export function cleanJournalSymbol(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE|NFO|MCX):/i, '')
    .replace(/\.(NS|BO)$/i, '')
    .replace(/-(EQ|BE|SM|ST|BZ)$/i, '');
}

export function buildTxTupleKey(symbol, tx) {
  const sym = cleanJournalSymbol(symbol);
  return `${sym}-${tx.date || ''}-${tx.type || 'Buy'}-${Number(tx.qty || 0)}-${Number(tx.price || 0)}`;
}

export function getJournalOpenQty(journal) {
  if (!journal || journal.isClosed) return 0;
  let bought = 0;
  let sold = 0;
  for (const tx of journal.transactions || []) {
    if (tx.type === 'Buy') bought += Number(tx.qty || 0);
    else if (tx.type === 'Sell') sold += Number(tx.qty || 0);
  }
  return Math.max(0, bought - sold);
}

export function computeJournalEntryStats(journal) {
  const txs = Array.isArray(journal.transactions) ? journal.transactions : [];
  const buys = txs.filter((t) => t.type === 'Buy');
  const sells = txs.filter((t) => t.type === 'Sell');
  const totalBought = buys.reduce((s, b) => s + Number(b.qty || 0), 0);
  const totalSold = sells.reduce((s, x) => s + Number(x.qty || 0), 0);
  const openQty = Math.max(0, totalBought - totalSold);
  const isClosed = totalSold > 0 && openQty <= 0;

  const entryDate = buys[0]?.date || sells[0]?.date || getLocalDateString(new Date());
  const exitDate = sells.length > 0 ? sells[sells.length - 1].date : entryDate;
  const holdingDays = calculateHoldingDays(entryDate, exitDate);
  const isScaling = txs.length > 2 || buys.length > 1 || sells.length > 1;

  return { openQty, totalBought, totalSold, isClosed, holdingDays, isScaling };
}

/**
 * Extracts an active protective Stop Loss from Kite GTT orders for a long equity/F&O symbol,
 * preferring exact openQty matches, weighted-averaging split partial GTTs, and flagging qty mismatches.
 * - Two-leg (OCO) SELL GTT: lower trigger value is treated as SL; higher is target.
 * - Single-leg SELL GTT: only treated as SL when below referencePrice (LTP / entry) so targets above LTP are ignored.
 */
export function matchStopLossFromGtts(gtts = [], symbol, referencePrice = 0, openQty = 0) {
  const targetSym = cleanJournalSymbol(symbol);
  if (!targetSym || !Array.isArray(gtts) || gtts.length === 0) {
    return { price: null, gttQty: 0, warning: null };
  }

  const activeSellGtts = gtts.filter((g) => {
    if (!g || String(g.status || '').toLowerCase() !== 'active') return false;
    const gSym = cleanJournalSymbol(g.condition?.tradingsymbol || '');
    if (gSym !== targetSym) return false;
    const orders = Array.isArray(g.orders) ? g.orders : [];
    return orders.some((o) => String(o.transaction_type || '').toUpperCase() === 'SELL');
  });

  const candidates = [];
  for (const g of activeSellGtts) {
    const triggers = (g.condition?.trigger_values || [])
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);
    if (triggers.length === 0) continue;

    const orders = Array.isArray(g.orders) ? g.orders : [];
    const sellOrders = orders.filter((o) => String(o.transaction_type || '').toUpperCase() === 'SELL');
    const gType = String(g.type || '').toLowerCase();

    let slTrigger = null;
    if (gType === 'two-leg' && triggers.length >= 2) {
      slTrigger = Math.min(...triggers);
    } else if (triggers.length >= 1) {
      const triggerVal = triggers[0];
      const ltpOrRef = Number(g.condition?.last_price || referencePrice || 0);
      if (ltpOrRef <= 0 || triggerVal < ltpOrRef) {
        slTrigger = triggerVal;
      }
    }

    if (slTrigger === null) continue;

    // For two-leg OCO, orders[0] is the lower (SL) leg; fall back to first SELL order with quantity
    const slOrder = sellOrders[0] || orders[0] || {};
    const qty = Number(slOrder.quantity || 0);
    candidates.push({
      price: slTrigger,
      qty: Number.isFinite(qty) && qty > 0 ? qty : 0,
    });
  }

  if (candidates.length === 0) {
    return { price: null, gttQty: 0, warning: null };
  }

  const targetQty = Number(openQty || 0);
  const qtyKnown = candidates.filter((c) => c.qty > 0);

  if (targetQty > 0 && qtyKnown.length > 0) {
    // 1. Exact quantity match wins cleanly (e.g. half sold, GTT resized to remaining 50)
    const exactMatches = qtyKnown.filter((c) => c.qty === targetQty);
    if (exactMatches.length > 0) {
      return {
        price: Math.max(...exactMatches.map((c) => c.price)),
        gttQty: targetQty,
        warning: null,
      };
    }

    // 2. Multiple partial GTTs (e.g. 25 @ 490 + 25 @ 480 for 50 open) -> qty-weighted average
    const partialMatches = qtyKnown.filter((c) => c.qty < targetQty);
    if (partialMatches.length > 0) {
      const totalPartialQty = partialMatches.reduce((s, c) => s + c.qty, 0);
      const weightedSum = partialMatches.reduce((s, c) => s + c.price * c.qty, 0);
      const weightedPrice = Number((weightedSum / totalPartialQty).toFixed(2));
      const warning = totalPartialQty !== targetQty
        ? `${targetSym}: GTT qty ${totalPartialQty} != open qty ${targetQty}`
        : null;
      return {
        price: weightedPrice,
        gttQty: totalPartialQty,
        warning,
      };
    }

    // 3. Oversized/stale GTT (e.g. forgot to resize GTT 100 -> 50): apply SL but warn
    const best = qtyKnown.reduce((a, b) => (b.price > a.price ? b : a));
    return {
      price: best.price,
      gttQty: best.qty,
      warning: `${targetSym}: GTT qty ${best.qty} != open qty ${targetQty}`,
    };
  }

  // Backward-compatible fallback when openQty <= 0 or GTT orders omit quantity
  return {
    price: Math.max(...candidates.map((c) => c.price)),
    gttQty: 0,
    warning: null,
  };
}

export function extractStopLossFromGtts(gtts = [], symbol, referencePrice = 0, openQty = 0) {
  return matchStopLossFromGtts(gtts, symbol, referencePrice, openQty).price;
}

/**
 * Computes a preview plan from Kite MCP payloads against existingJournals without mutating existingJournals.
 */
export function buildKiteSyncPlan({
  existingJournals = [],
  trades = [],
  positions = [],
  holdings = [],
  gtts = [],
  syncDate = getLocalDateString(new Date()),
  defaultRiskPct = 0.05,
  defaultSetup = 'Kite Sync',
  excludeEtfs = true,
}) {
  const seenTradeIds = new Set();
  const seenOrderIds = new Set();
  const seenTuples = new Set();
  const openBySymbol = new Map();
  const ltpBySymbol = new Map();
  const avgCostBySymbol = new Map();

  for (const h of holdings || []) {
    const sym = cleanJournalSymbol(h?.tradingsymbol);
    if (!sym) continue;
    if (Number(h?.last_price) > 0) ltpBySymbol.set(sym, Number(h.last_price));
    if (Number(h?.average_price) > 0) avgCostBySymbol.set(sym, Number(h.average_price));
  }
  for (const p of positions || []) {
    const sym = cleanJournalSymbol(p?.tradingsymbol);
    if (!sym) continue;
    if (Number(p?.last_price) > 0) ltpBySymbol.set(sym, Number(p.last_price));
    const pCost = Number(p?.buy_price || p?.average_price || 0);
    if (pCost > 0 && !avgCostBySymbol.has(sym)) avgCostBySymbol.set(sym, pCost);
  }

  for (const j of existingJournals || []) {
    const sym = cleanJournalSymbol(j?.symbol);
    for (const tx of j?.transactions || []) {
      if (tx.externalTradeId) seenTradeIds.add(String(tx.externalTradeId));
      if (Array.isArray(tx.externalTradeIds)) {
        for (const tid of tx.externalTradeIds) {
          if (tid) seenTradeIds.add(String(tid));
        }
      }
      if (tx.externalOrderId) seenOrderIds.add(String(tx.externalOrderId));
      seenTuples.add(buildTxTupleKey(sym, tx));
    }
    if (sym && !j.isClosed && !openBySymbol.has(sym)) {
      openBySymbol.set(sym, j);
    }
  }

  const newPositions = [];
  const openUpdatesMap = new Map(); // journalId -> { targetJournalId, symbol, addedTransactions, nextIsClosed, nextIsScaling, nextHoldingDays }
  const slUpdates = [];
  const skippedDuplicates = [];
  const skippedOrphanExits = [];
  let filteredEtfs = 0;
  let skippedZeroQty = 0;

  const ensureOpenUpdate = (journal) => {
    if (!openUpdatesMap.has(journal.id)) {
      openUpdatesMap.set(journal.id, {
        id: `upd-${journal.id}`,
        targetJournalId: journal.id,
        symbol: cleanJournalSymbol(journal.symbol),
        existingJournal: journal,
        addedTransactions: [],
      });
    }
    return openUpdatesMap.get(journal.id);
  };

  // 1. Process today's executed fills (get_trades)
  const freshExecutions = [];
  const tradeSymbolsProcessed = new Set();

  for (const t of trades || []) {
    const sym = cleanJournalSymbol(t?.tradingsymbol);
    if (!sym) continue;
    if (excludeEtfs && isLiquidEtf(sym)) {
      filteredEtfs++;
      continue;
    }

    const tradeId = t.trade_id ? String(t.trade_id) : null;
    const orderId = t.order_id ? String(t.order_id) : null;
    const type = String(t.transaction_type || '').toUpperCase() === 'SELL' ? 'Sell' : 'Buy';
    const qty = Number(t.quantity || 0);
    const price = Number(t.average_price || t.price || 0);
    const rawTs = String(t.fill_timestamp || t.order_timestamp || syncDate).replace('T', ' ').slice(0, 19);
    const date = /^\d{4}-\d{2}-\d{2}/.test(rawTs) ? rawTs.slice(0, 10) : syncDate;

    if (qty <= 0 || price <= 0) continue;

    const tupleKey = buildTxTupleKey(sym, { date, type, qty, price });
    // Strict deduplication:
    // - If a fill carries a unique Zerodha trade_id, NEVER drop it via tuple matching
    //   (exchanges routinely split one order into multiple identical qty+price fills).
    // - Only fall back to pre-existing tuple matching when trade_id is absent.
    const isDupByTradeId = Boolean(tradeId && seenTradeIds.has(tradeId));
    const isDupByOrderId = Boolean(orderId && !tradeId && seenOrderIds.has(orderId));
    const isDupByTuple = Boolean(!tradeId && seenTuples.has(tupleKey));

    if (isDupByTradeId || isDupByOrderId || isDupByTuple) {
      skippedDuplicates.push({ symbol: sym, source: 'get_trades', reason: 'Execution already recorded', date, type, qty, price });
      continue;
    }

    if (tradeId) seenTradeIds.add(tradeId);
    if (!tradeId) seenTuples.add(tupleKey);
    tradeSymbolsProcessed.add(sym);

    const openJournal = openBySymbol.get(sym);
    const openEarliestBuyDate = openJournal
      ? (openJournal.transactions || [])
        .filter((tx) => tx.type === 'Buy' && tx.date)
        .map((tx) => String(tx.date))
        .sort()[0] || ''
      : '';
    // Never merge ANY historical/pre-window execution (Buy OR Sell) into a newer Open position
    // entered on a later date — otherwise historical Buys get stolen from their matching historical Sells,
    // inflating the newer Open qty and dropping realized P&L.
    const isBeforeOpenEntry = Boolean(openJournal && openEarliestBuyDate && date < openEarliestBuyDate);

    if (openJournal && !isBeforeOpenEntry) {
      const upd = ensureOpenUpdate(openJournal);
      upd.addedTransactions.push({
        id: `tx-kite-${tradeId || `${sym}-${Date.now().toString(36)}-${upd.addedTransactions.length}`}`,
        externalTradeId: tradeId,
        externalTradeIds: tradeId ? [tradeId] : [],
        externalOrderId: orderId,
        type,
        price,
        qty,
        date,
        timestamp: rawTs,
        reason: 'Kite MCP Today Execution',
      });
    } else {
      freshExecutions.push({
        symbol: sym,
        type,
        qty,
        price,
        date,
        timestamp: rawTs,
        setup: defaultSetup,
        notes: 'Synced from Kite MCP (Today)',
        externalTradeId: tradeId,
        externalOrderId: orderId,
      });
    }
  }

  // Group split fills merged into existing Open positions by order_id as well
  for (const upd of openUpdatesMap.values()) {
    if (upd.addedTransactions.length > 1) {
      const grouped = groupExecutionsByOrderId(
        upd.addedTransactions.map((tx) => ({ ...tx, symbol: upd.symbol }))
      );
      upd.addedTransactions = grouped.map((g, idx) => ({
        id: g.id || `tx-kite-grp-${upd.symbol}-${idx}-${Date.now().toString(36)}`,
        type: g.type,
        price: Number(g.price),
        qty: Number(g.qty),
        date: g.date,
        ...(g.timestamp ? { timestamp: g.timestamp } : {}),
        ...(g.externalOrderId ? { externalOrderId: g.externalOrderId } : {}),
        ...(g.externalTradeId ? { externalTradeId: g.externalTradeId } : {}),
        ...(Array.isArray(g.externalTradeIds) && g.externalTradeIds.length > 0 ? { externalTradeIds: g.externalTradeIds } : {}),
        reason: g.reason || 'Kite MCP Today Execution',
      }));
    }
  }

  if (freshExecutions.length > 0) {
    // First group split exchange fills sharing the same Order ID
    const groupedFresh = groupExecutionsByOrderId(freshExecutions);

    // Group by symbol to pair any sell-only symbols with Kite avgCost (e.g., BSE)
    // and prevent fake ₹0-entry 100% profit cards on pre-window sells.
    const bySymbol = new Map();
    for (const exec of groupedFresh) {
      const sym = cleanJournalSymbol(exec.symbol);
      if (!bySymbol.has(sym)) bySymbol.set(sym, []);
      bySymbol.get(sym).push(exec);
    }

    const matchInput = [];
    for (const [sym, execs] of bySymbol.entries()) {
      const hasBuy = execs.some((e) => e.type === 'Buy');
      const hasSell = execs.some((e) => e.type === 'Sell');
      if (hasSell && !hasBuy) {
        const totalSellQty = execs.reduce((s, e) => s + Number(e.qty || 0), 0);
        const totalSellVal = execs.reduce((s, e) => s + Number(e.qty || 0) * Number(e.price || 0), 0);
        const avgSellPrice = totalSellQty > 0 ? totalSellVal / totalSellQty : 0;
        const avgCost = avgCostBySymbol.get(sym) || 0;
        if (avgCost > 0) {
          matchInput.push({
            symbol: sym,
            type: 'Buy',
            qty: totalSellQty,
            price: avgCost,
            date: execs[0].date,
            timestamp: execs[0].timestamp || execs[0].date,
            setup: defaultSetup,
            notes: 'Closed from Kite (entry avg cost from Kite holdings; backfill original Buy date from Console if needed)',
          });
          matchInput.push(...execs);
        } else {
          skippedOrphanExits.push({
            symbol: sym,
            qty: totalSellQty,
            avgExitPrice: avgSellPrice,
            date: execs[0].date,
          });
        }
      } else {
        matchInput.push(...execs);
      }
    }

    const { positions: matched, unmatchedSells } = matchInput.length > 0
      ? matchExecutionsDetailed(matchInput, {
        defaultRiskPct,
        defaultSetup,
        excludeEtfs,
        groupByOrderId: false, // already grouped above
        skipOrphanSells: true,
      })
      : { positions: [], unmatchedSells: [] };

    for (const u of unmatchedSells) {
      skippedOrphanExits.push(u);
    }

    for (const pos of matched) {
      newPositions.push({
        ...pos,
        source: 'kite_trade_sync',
      });
    }
  }

  const hasNewOpenSymbol = (sym) => {
    const clean = cleanJournalSymbol(sym);
    if (openBySymbol.has(clean)) return true;
    return newPositions.some((p) => !p.isClosed && cleanJournalSymbol(p.symbol) === clean);
  };

  // 2. Process today's open positions (get_positions) for any open exposure not already captured by get_trades
  for (const p of positions || []) {
    const sym = cleanJournalSymbol(p?.tradingsymbol);
    if (!sym) continue;
    if (excludeEtfs && isLiquidEtf(sym)) {
      filteredEtfs++;
      continue;
    }
    const netQty = Number(p.quantity || 0);
    if (netQty <= 0) {
      if (netQty === 0) skippedZeroQty++;
      continue;
    }

    if (hasNewOpenSymbol(sym) || tradeSymbolsProcessed.has(sym)) {
      skippedDuplicates.push({ symbol: sym, source: 'get_positions', reason: 'Already tracked in Open positions' });
      continue;
    }

    const avgPrice = Number(p.average_price || p.buy_price || 0);
    if (avgPrice <= 0) continue;

    newPositions.push({
      id: `pos-kite-pos-${sym}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      symbol: sym,
      setup: defaultSetup,
      source: 'kite_position_snapshot',
      initialStopLoss: defaultRiskPct > 0 ? Number((avgPrice * (1 - defaultRiskPct)).toFixed(2)) : null,
      currentStopLoss: null,
      notes: 'Synced from Kite Open Positions',
      chartUrl: '',
      isScaling: false,
      openQty: netQty,
      totalBought: netQty,
      totalSold: 0,
      avgEntryPrice: avgPrice,
      avgExitPrice: 0,
      realizedPnL: 0,
      pnlPct: 0,
      holdingDays: 0,
      rMultiple: 0,
      isClosed: false,
      transactions: [
        {
          id: `tx-kite-pos-${sym}-${Date.now().toString(36)}`,
          type: 'Buy',
          price: avgPrice,
          qty: netQty,
          date: syncDate,
          reason: 'Kite Open Position',
        },
      ],
    });
  }

  // 3. Process demat holdings (get_holdings): unexited stocks entered prior to today
  for (const h of holdings || []) {
    const sym = cleanJournalSymbol(h?.tradingsymbol);
    if (!sym) continue;
    if (excludeEtfs && isLiquidEtf(sym)) {
      filteredEtfs++;
      continue;
    }
    const totalQty = Number(h.quantity || 0) + Number(h.t1_quantity || 0) + Number(h.collateral_quantity || 0);
    if (totalQty <= 0) {
      skippedZeroQty++;
      continue;
    }

    if (hasNewOpenSymbol(sym)) {
      skippedDuplicates.push({ symbol: sym, source: 'get_holdings', reason: 'Already tracked in Open positions' });
      continue;
    }

    const avgPrice = Number(h.average_price || 0);
    if (avgPrice <= 0) continue;

    newPositions.push({
      id: `pos-kite-hold-${sym}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      symbol: sym,
      setup: defaultSetup,
      source: 'kite_holding_snapshot',
      initialStopLoss: defaultRiskPct > 0 ? Number((avgPrice * (1 - defaultRiskPct)).toFixed(2)) : null,
      currentStopLoss: null,
      notes: 'Synced from Kite Holdings (update entry date if needed)',
      chartUrl: '',
      isScaling: false,
      openQty: totalQty,
      totalBought: totalQty,
      totalSold: 0,
      avgEntryPrice: avgPrice,
      avgExitPrice: 0,
      realizedPnL: 0,
      pnlPct: 0,
      holdingDays: 0,
      rMultiple: 0,
      isClosed: false,
      transactions: [
        {
          id: `tx-kite-hold-${sym}-${Date.now().toString(36)}`,
          type: 'Buy',
          price: avgPrice,
          qty: totalQty,
          date: syncDate,
          reason: 'Kite Demat Holding',
        },
      ],
    });
  }

  // Finalize open updates metadata
  const openUpdates = Array.from(openUpdatesMap.values()).map((upd) => {
    const mergedTxs = [...(upd.existingJournal.transactions || []), ...upd.addedTransactions];
    const computed = computeJournalEntryStats({ transactions: mergedTxs });
    return {
      ...upd,
      ...computed,
    };
  });

  // 4. Apply Active GTT Stop Losses to both newly created Open positions and existing Open positions
  const gttWarnings = [];

  for (const pos of newPositions) {
    if (pos.isClosed) continue;
    const sym = cleanJournalSymbol(pos.symbol);
    const refPrice = ltpBySymbol.get(sym) || pos.avgEntryPrice || 0;
    const { price: gttSl, warning } = matchStopLossFromGtts(gtts, sym, refPrice, pos.openQty || 0);
    if (warning) gttWarnings.push(warning);
    if (gttSl !== null) {
      pos.initialStopLoss = gttSl;
      pos.currentStopLoss = gttSl;
      pos.slSource = 'kite_gtt';
    }
  }

  for (const j of existingJournals || []) {
    if (j.isClosed) continue;
    const pendingUpdate = openUpdatesMap.get(j.id);
    if (pendingUpdate && pendingUpdate.isClosed) continue;

    const sym = cleanJournalSymbol(j.symbol);
    const buys = (j.transactions || []).filter((t) => t.type === 'Buy');
    const refPrice = ltpBySymbol.get(sym) || (buys[0]?.price || 0);
    const effectiveOpenQty = pendingUpdate ? pendingUpdate.openQty : getJournalOpenQty(j);
    const { price: gttSl, warning } = matchStopLossFromGtts(gtts, sym, refPrice, effectiveOpenQty);
    if (warning) gttWarnings.push(warning);
    if (gttSl === null) continue;

    const hasInitial = j.initialStopLoss !== null && j.initialStopLoss !== undefined && Number(j.initialStopLoss) > 0;
    const currentVal = j.currentStopLoss !== null && j.currentStopLoss !== undefined ? Number(j.currentStopLoss) : null;
    if (!hasInitial || currentVal !== gttSl) {
      slUpdates.push({
        id: `sl-${j.id}`,
        targetJournalId: j.id,
        symbol: sym,
        nextInitialStopLoss: hasInitial ? Number(j.initialStopLoss) : gttSl,
        nextCurrentStopLoss: gttSl,
        previousStopLoss: currentVal ?? (hasInitial ? Number(j.initialStopLoss) : null),
      });
    }
  }

  return {
    newPositions,
    openUpdates,
    slUpdates,
    skippedDuplicates,
    skippedOrphanExits,
    gttWarnings,
    stats: {
      createdOpen: newPositions.filter((p) => !p.isClosed).length,
      createdClosed: newPositions.filter((p) => p.isClosed).length,
      mergedIntoOpen: openUpdates.length,
      updatedStopLosses: slUpdates.length,
      skippedDuplicates: skippedDuplicates.length,
      skippedOrphanExits: skippedOrphanExits.length,
      filteredEtfs,
      skippedZeroQty,
      gttWarningsCount: gttWarnings.length,
    },
  };
}

/**
 * Applies a sync plan (or a user-selected subset of items) immutably to existingJournals.
 */
export function applyKiteSyncPlan(existingJournals = [], plan, options = {}) {
  const {
    selectedNewIds = null,
    selectedUpdateIds = null,
    selectedSlIds = null,
  } = options;

  const newToApply = (plan?.newPositions || []).filter((p) => !selectedNewIds || selectedNewIds.has(p.id));
  const updatesToApply = (plan?.openUpdates || []).filter((u) => !selectedUpdateIds || selectedUpdateIds.has(u.id));
  const slsToApply = (plan?.slUpdates || []).filter((s) => !selectedSlIds || selectedSlIds.has(s.id));

  const updateById = new Map(updatesToApply.map((u) => [u.targetJournalId, u]));
  const slById = new Map(slsToApply.map((s) => [s.targetJournalId, s]));

  const updatedExisting = (existingJournals || []).map((j) => {
    const upd = updateById.get(j.id);
    const sl = slById.get(j.id);
    if (!upd && !sl) return j;

    const mergedTxs = upd
      ? [...(j.transactions || []), ...upd.addedTransactions]
      : [...(j.transactions || [])];
    const computed = computeJournalEntryStats({ transactions: mergedTxs });

    return {
      ...j,
      transactions: mergedTxs,
      isClosed: upd ? computed.isClosed : j.isClosed,
      isScaling: upd ? computed.isScaling : j.isScaling,
      holdingDays: upd ? computed.holdingDays : j.holdingDays,
      initialStopLoss: sl ? sl.nextInitialStopLoss : j.initialStopLoss,
      currentStopLoss: sl ? sl.nextCurrentStopLoss : j.currentStopLoss,
    };
  });

  return [...newToApply, ...updatedExisting];
}

/**
 * Convenience wrapper that builds and immediately applies a full Kite MCP sync plan.
 */
export function reconcileKiteSync(params) {
  const plan = buildKiteSyncPlan(params);
  const journals = applyKiteSyncPlan(params.existingJournals || [], plan);
  return { journals, plan, stats: plan.stats };
}
