/**
 * Shared client helper to trigger Kite MCP Journal sync from any extension UI surface
 * (Watchlist sidebar, Holdings/Positions pill, etc.) and format user-friendly summary text.
 */

export function formatKiteSyncSummary(stats, debug = null) {
  if (!stats) return 'Kite sync complete.';
  const parts = [];
  if (stats.createdOpen > 0) parts.push(`+${stats.createdOpen} Open`);
  if (stats.createdClosed > 0) parts.push(`+${stats.createdClosed} Closed`);
  if (stats.mergedIntoOpen > 0) parts.push(`${stats.mergedIntoOpen} Updated`);
  if (stats.updatedStopLosses > 0) parts.push(`${stats.updatedStopLosses} GTT SL`);
  if (parts.length === 0) {
    if (stats.skippedDuplicates > 0) {
      return `Already up to date (${stats.skippedDuplicates} checked)`;
    }
    const rawCounts = debug?.counts;
    if (rawCounts) {
      const warn = debug?.warnings?.length ? ` · Warning: ${debug.warnings[0]}` : '';
      const hShape = debug?.shapes?.get_holdings ? ` · H-shape: ${debug.shapes.get_holdings}` : '';
      const toolsStr = Array.isArray(debug?.tools) ? ` · Tools: [${debug.tools.join(', ')}]` : '';
      return `No new trades (fetched T:${rawCounts.trades} P:${rawCounts.positions} H:${rawCounts.holdings} G:${rawCounts.gtts})${hShape}${toolsStr}${warn}`;
    }
    return 'No new Kite trades or holdings found';
  }
  if (stats.skippedDuplicates > 0) {
    parts.push(`${stats.skippedDuplicates} skipped`);
  }
  if (stats.skippedOrphanExits > 0) {
    parts.push(`${stats.skippedOrphanExits} sell-only skipped (missing Buy cost)`);
  }
  if (stats.gttWarningsCount > 0) {
    parts.push(`${stats.gttWarningsCount} GTT qty mismatch`);
  }
  return `Synced: ${parts.join(' · ')}`;
}

export function triggerKiteJournalSync(options = {}) {
  const { country = 'IN', defaultRiskPct = 0.05, excludeEtfs = true, interactiveConnect = true } = options;
  return new Promise((resolve, reject) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      reject(new Error('Extension messaging unavailable.'));
      return;
    }
    chrome.runtime.sendMessage(
      {
        action: 'KITE_MCP_SYNC_TO_JOURNAL',
        payload: { country, defaultRiskPct, excludeEtfs, interactiveConnect },
      },
      (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Kite sync failed.'));
          return;
        }
        if (!response?.success) {
          reject(new Error(response?.error || 'Kite sync failed.'));
          return;
        }
        resolve({
          ...response,
          summaryText: formatKiteSyncSummary(response.stats, response.debug),
        });
      }
    );
  });
}
