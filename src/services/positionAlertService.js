/**
 * Pure Position & Risk Alert Evaluators
 * Computes approaching/breached stop-loss alerts, unprotected/GTT mismatch alerts,
 * and upcoming earnings warnings for open journal positions.
 */

import { cleanJournalSymbol, getJournalOpenQty } from "../utils/journalSyncReconciler.js";

/**
 * Resolves the active protective stop-loss price on a journal entry.
 * Prefers currentStopLoss (e.g. trailed / active GTT) over initialStopLoss.
 */
export function getEffectiveStopLoss(journal) {
  if (!journal) return null;
  const currentSl = Number(journal.currentStopLoss);
  if (Number.isFinite(currentSl) && currentSl > 0) return currentSl;
  const initialSl = Number(journal.initialStopLoss);
  if (Number.isFinite(initialSl) && initialSl > 0) return initialSl;
  return null;
}

/**
 * Returns open journal positions normalized with symbol, openQty, and effectiveSL.
 */
export function getOpenJournalPositions(journals = []) {
  if (!Array.isArray(journals)) return [];
  return journals
    .filter((j) => j && !j.isClosed && getJournalOpenQty(j) > 0)
    .map((j) => ({
      journal: j,
      symbol: cleanJournalSymbol(j.symbol || j.ticker || ""),
      openQty: getJournalOpenQty(j),
      stopLoss: getEffectiveStopLoss(j),
      avgEntryPrice: Number(j.avgEntryPrice || 0) || null,
    }))
    .filter((p) => Boolean(p.symbol));
}

/**
 * Evaluates a single open position's current price against its stop-loss.
 *
 * Example: Entry 100, SL 96 (4%), bufferPct 1%
 *  - price 95.8 -> breached
 *  - price 96.8 -> distanceToSlPct = ((96.8 - 96) / 96.8) * 100 = 0.83% <= 1% -> approaching
 *  - price 98.5 -> null
 */
export function evaluateStopLossAlert(position, currentPrice, bufferPct = 1) {
  const px = Number(currentPrice);
  const sl = Number(position?.stopLoss ?? getEffectiveStopLoss(position));
  const buf = Math.max(0.1, Number(bufferPct) || 1);

  if (!Number.isFinite(px) || px <= 0) return null;
  if (!Number.isFinite(sl) || sl <= 0) return null;

  const symbol = position?.symbol || cleanJournalSymbol(position?.ticker || "");
  if (!symbol) return null;

  const distanceToSlPct = ((px - sl) / px) * 100;

  if (px <= sl) {
    return {
      symbol,
      level: "breached",
      currentPrice: Number(px.toFixed(2)),
      stopLoss: Number(sl.toFixed(2)),
      distanceToSlPct: Number(distanceToSlPct.toFixed(2)),
      title: `SL Hit: ${symbol}`,
      message: `Needs attention — ${symbol} is at ${px.toFixed(2)}, at/below SL ${sl.toFixed(2)}.`,
    };
  }

  if (distanceToSlPct <= buf) {
    return {
      symbol,
      level: "approaching",
      currentPrice: Number(px.toFixed(2)),
      stopLoss: Number(sl.toFixed(2)),
      distanceToSlPct: Number(distanceToSlPct.toFixed(2)),
      title: `Approaching SL: ${symbol}`,
      message: `Needs attention — ${symbol} (${px.toFixed(2)}) is ${distanceToSlPct.toFixed(2)}% above SL ${sl.toFixed(2)}.`,
    };
  }

  return null;
}

/**
 * Evaluates unprotected positions (no active SL) and GTT quantity mismatches after a sync.
 */
export function evaluateGttRiskAlerts(journals = [], gttWarnings = [], country = "IN") {
  const alerts = [];
  const warningTextList = Array.isArray(gttWarnings) ? gttWarnings.filter(Boolean) : [];
  const openPositions = getOpenJournalPositions(journals);

  // 1. Explicit GTT warnings from reconcileKiteSync (e.g. partial GTT qty mismatch)
  if (warningTextList.length > 0) {
    const preview = warningTextList[0];
    const extra = warningTextList.length > 1 ? ` (+${warningTextList.length - 1} more)` : "";
    alerts.push({
      category: "gtt",
      dedupeKey: `${country}:gtt_warnings`,
      signature: warningTextList.slice().sort().join("|"),
      title: "GTT Coverage Warning",
      message: `${preview}${extra}`,
    });
  }

  // 2. Open positions missing any stop-loss at all
  const unprotected = openPositions.filter((p) => !p.stopLoss);
  if (unprotected.length > 0) {
    const syms = unprotected.map((p) => p.symbol);
    const preview = syms.slice(0, 3).join(", ");
    const extra = syms.length > 3 ? ` +${syms.length - 3} more` : "";
    alerts.push({
      category: "gtt",
      dedupeKey: `${country}:no_sl`,
      signature: syms.slice().sort().join(","),
      title: `${unprotected.length} Open Position${unprotected.length === 1 ? "" : "s"} Without SL`,
      message: `No stop-loss set for ${preview}${extra}. Review your risk protection.`,
    });
  }

  return alerts;
}

/**
 * Evaluates upcoming earnings alerts for open positions within [0, daysAhead] days.
 */
export function evaluateEarningsAlerts(openPositions = [], quotes = [], daysAhead = 3, country = "IN") {
  const maxDays = Math.max(0, Number(daysAhead) || 3);
  const openSet = new Set(openPositions.map((p) => cleanJournalSymbol(p.symbol)));
  const alerts = [];

  for (const q of Array.isArray(quotes) ? quotes : []) {
    if (!q || !q.symbol) continue;
    const sym = cleanJournalSymbol(q.symbol);
    if (!openSet.has(sym)) continue;
    if (typeof q.earningsDaysAway !== "number" || !Number.isFinite(q.earningsDaysAway)) continue;
    if (q.earningsDaysAway < 0 || q.earningsDaysAway > maxDays) continue;

    const whenText =
      q.earningsDaysAway === 0
        ? "today"
        : q.earningsDaysAway === 1
          ? "tomorrow"
          : `in ${q.earningsDaysAway} days`;

    alerts.push({
      symbol: sym,
      category: "earnings",
      dedupeKey: `${country}:${sym}`,
      signature: `${q.earningsDate || q.earningsDaysAway}`,
      title: `Earnings Soon: ${sym}`,
      message: `${sym} reports earnings ${whenText}${q.earningsDate ? ` (${q.earningsDate})` : ""}. Review your open position.`,
    });
  }

  return alerts;
}
