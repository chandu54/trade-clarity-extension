import React, { useState, useEffect } from 'react';
import { triggerKiteJournalSync } from '../../services/kiteSyncAction';

/**
 * Lightweight floating Sync pill mounted on Kite portfolio pages (/holdings, /positions, /orders)
 * so users can sync Open Positions, Holdings, and GTT Stop Losses to TradeClarity in one click.
 */
export default function ZerodhaQuickSyncPill() {
  const [isSyncing, setIsSyncing] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error', text: string }

  // Optional silent auto-sync once every 3 hours while a Kite tab is open
  // (non-interactive: skips cleanly if not yet connected today, never pops up login)
  useEffect(() => {
    const AUTO_SYNC_INTERVAL_MS = 3 * 60 * 60 * 1000;
    const LAST_AUTO_SYNC_KEY = 'tc_kite_last_auto_sync_at';

    const maybeAutoSync = async () => {
      try {
        const res = await new Promise((resolve) => {
          if (typeof chrome === 'undefined' || !chrome.storage?.local) {
            resolve(null);
            return;
          }
          chrome.storage.local.get([LAST_AUTO_SYNC_KEY], (items) => resolve(items?.[LAST_AUTO_SYNC_KEY] || 0));
        });
        const lastRun = Number(res || 0);
        if (Date.now() - lastRun < AUTO_SYNC_INTERVAL_MS) return;

        const syncRes = await triggerKiteJournalSync({
          country: 'IN',
          defaultRiskPct: 0.05,
          excludeEtfs: false,
          interactiveConnect: false,
        });
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          chrome.storage.local.set({ [LAST_AUTO_SYNC_KEY]: Date.now() });
        }
        if (syncRes?.stats && (syncRes.stats.createdOpen > 0 || syncRes.stats.createdClosed > 0 || syncRes.stats.mergedIntoOpen > 0 || syncRes.stats.updatedStopLosses > 0)) {
          setFeedback({ type: 'success', text: `Auto-sync: ${syncRes.summaryText}` });
        }
      } catch (_err) {
        // Silent when unauthenticated or session expired
      }
    };

    const timer = setTimeout(maybeAutoSync, 4000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!feedback) return;
    // Keep errors/warnings visible until manually dismissed; auto-clear clean success messages after 15s
    if (feedback.type === 'error' || /warning|no new/i.test(feedback.text)) return;
    const timer = setTimeout(() => setFeedback(null), 15000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const handleSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setFeedback(null);
    try {
      const res = await triggerKiteJournalSync({ country: 'IN', defaultRiskPct: 0.05, excludeEtfs: false });
      setFeedback({ type: 'success', text: res.summaryText });
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Kite sync failed' });
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        bottom: '20px',
        right: '24px',
        zIndex: 2147483646,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: '8px',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
      }}
    >
      {feedback && (
        <div
          style={{
            padding: '8px 12px',
            borderRadius: '10px',
            fontSize: '12px',
            fontWeight: 600,
            color: feedback.type === 'error' ? '#fecaca' : '#d1fae5',
            background: feedback.type === 'error' ? 'rgba(127, 29, 29, 0.95)' : 'rgba(6, 78, 59, 0.95)',
            border: feedback.type === 'error' ? '1px solid rgba(248, 113, 113, 0.45)' : '1px solid rgba(52, 211, 153, 0.45)',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
            maxWidth: '420px',
            wordBreak: 'break-word',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
          }}
        >
          <span style={{ flex: 1 }}>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'inherit',
              opacity: 0.75,
              cursor: 'pointer',
              fontSize: '14px',
              lineHeight: 1,
              padding: 0,
              flexShrink: 0,
            }}
          >
            ×
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={handleSync}
        disabled={isSyncing}
        title="Sync Kite Open Positions, Holdings, Today Trades & GTT Stop Losses to TradeClarity Journal"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          padding: '9px 14px',
          borderRadius: '9999px',
          background: 'linear-gradient(135deg, #0f172a, #1e293b)',
          border: isSyncing ? '1px solid #38bdf8' : '1px solid rgba(56, 189, 248, 0.45)',
          color: '#f8fafc',
          fontSize: '12px',
          fontWeight: 700,
          cursor: isSyncing ? 'wait' : 'pointer',
          boxShadow: '0 8px 24px rgba(2, 6, 23, 0.45)',
          transition: 'all 0.15s ease',
        }}
      >
        <span
          style={{
            width: '8px',
            height: '8px',
            borderRadius: '9999px',
            background: isSyncing ? '#38bdf8' : '#10b981',
            boxShadow: isSyncing ? '0 0 8px #38bdf8' : '0 0 8px #10b981',
            flexShrink: 0,
          }}
        />
        <span>{isSyncing ? 'Syncing Kite...' : 'Sync to TradeClarity'}</span>
      </button>
    </div>
  );
}
