import React, { useState, useEffect, useRef } from 'react';

/**
 * Floating pill mounted on console.zerodha.com pages.
 * Captures Tradebook CSV/XLSX downloads (all rows across all pages) or JSON payloads
 * via consoleBridge.js and sends them directly into TradeClarity's Journal with dedupe.
 */
export default function ConsoleTradebookSyncPill() {
  const [captured, setCaptured] = useState(null); // { kind, csvText?, base64?, rows?, label, capturedAt }
  const [isSending, setIsSending] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error' | 'info', text: string }
  const jsonRowsMapRef = useRef(new Map()); // dedupe across paginated JSON views by trade_id/tuple
  const pendingAutoImportRef = useRef(false);

  const runImportPayload = (payload) => {
    setIsSending(true);
    setFeedback(null);

    const formatSendError = (msg) => {
      const s = String(msg || '');
      if (/receiving end does not exist|extension context invalidated/i.test(s)) {
        return 'Extension was updated — refresh this tab (F5) and click Send Tradebook again.';
      }
      return s || 'Failed to import Console Tradebook.';
    };

    if (typeof chrome === 'undefined' || !chrome.runtime?.id || typeof chrome.runtime?.sendMessage !== 'function') {
      setIsSending(false);
      setFeedback({
        type: 'error',
        text: 'Extension was updated — refresh this tab (F5) and click Send Tradebook again.',
      });
      return;
    }

    try {
      chrome.runtime.sendMessage(
        {
          action: 'CONSOLE_TRADEBOOK_IMPORT',
          payload: {
            kind: payload.kind,
            csvText: payload.csvText || null,
            base64: payload.base64 || null,
            rows: payload.rows || null,
            country: 'IN',
            defaultRiskPct: 0.05,
            excludeEtfs: false,
          },
        },
        (res) => {
          setIsSending(false);
          if (chrome.runtime.lastError || !res?.success) {
            setFeedback({
              type: 'error',
              text: formatSendError(chrome.runtime.lastError?.message || res?.error),
            });
            return;
          }
          const s = res.stats || {};
          const parts = [];
          if (s.createdOpen > 0) parts.push(`+${s.createdOpen} Open`);
          if (s.createdClosed > 0) parts.push(`+${s.createdClosed} Closed`);
          if (s.mergedIntoOpen > 0) parts.push(`${s.mergedIntoOpen} Updated`);
          if (s.skippedDuplicates > 0) parts.push(`${s.skippedDuplicates} duplicates skipped`);
          if (s.skippedOrphanExits > 0) parts.push(`${s.skippedOrphanExits} pre-window sells skipped`);
          setFeedback({
            type: 'success',
            text: parts.length > 0 ? `Console Import: ${parts.join(' · ')}` : 'Already up to date (all trades imported).',
          });
        }
      );
    } catch (err) {
      setIsSending(false);
      setFeedback({
        type: 'error',
        text: formatSendError(err?.message),
      });
    }
  };

  useEffect(() => {
    const onCaptured = (e) => {
      const detail = e?.detail;
      if (!detail) return;

      if (detail.kind === 'xlsx' && detail.base64) {
        const next = {
          kind: 'xlsx',
          base64: detail.base64,
          label: 'XLSX ready',
          capturedAt: detail.capturedAt || Date.now(),
        };
        setCaptured(next);
        if (pendingAutoImportRef.current) {
          pendingAutoImportRef.current = false;
          runImportPayload(next);
        } else {
          setFeedback({ type: 'info', text: 'Full Tradebook XLSX captured! Click Send to import all rows.' });
        }
        return;
      }

      if (detail.kind === 'csv' && (detail.csvText || detail.base64)) {
        const csvText = detail.csvText || '';
        const lineCount = csvText ? Math.max(0, csvText.split(/\r?\n/).filter((l) => l.trim()).length - 1) : null;
        const next = {
          kind: 'csv',
          csvText: detail.csvText || null,
          base64: detail.base64 || null,
          label: lineCount !== null ? `${lineCount} rows` : 'CSV ready',
          capturedAt: detail.capturedAt || Date.now(),
        };
        setCaptured(next);
        if (pendingAutoImportRef.current) {
          pendingAutoImportRef.current = false;
          runImportPayload(next);
        } else {
          setFeedback({
            type: 'info',
            text: lineCount !== null
              ? `Captured Tradebook CSV (${lineCount} rows across all pages). Click Send to import.`
              : 'Captured Tradebook CSV. Click Send to import.',
          });
        }
        return;
      }

      if (detail.kind === 'json' && Array.isArray(detail.rows)) {
        for (const r of detail.rows) {
          const id = r.trade_id || `${r.tradingsymbol || r.symbol}-${r.trade_date || r.order_execution_time}-${r.trade_type || r.transaction_type}-${r.quantity}-${r.price}`;
          jsonRowsMapRef.current.set(String(id), r);
        }
        const merged = Array.from(jsonRowsMapRef.current.values());
        const next = {
          kind: 'json',
          rows: merged,
          label: `${merged.length} rows`,
          capturedAt: detail.capturedAt || Date.now(),
        };
        setCaptured(next);
        if (pendingAutoImportRef.current) {
          pendingAutoImportRef.current = false;
          runImportPayload(next);
        }
      }
    };

    const onCaptureError = (e) => {
      if (pendingAutoImportRef.current) {
        pendingAutoImportRef.current = false;
        setIsSending(false);
        setFeedback({ type: 'error', text: e?.detail?.message || 'Could not auto-fetch Tradebook from Console.' });
      }
    };

    document.addEventListener('tc_console_tradebook_captured', onCaptured);
    document.addEventListener('tc_console_tradebook_error', onCaptureError);
    return () => {
      document.removeEventListener('tc_console_tradebook_captured', onCaptured);
      document.removeEventListener('tc_console_tradebook_error', onCaptureError);
    };
  }, []);

  useEffect(() => {
    if (!feedback || feedback.type !== 'success') return;
    const t = setTimeout(() => setFeedback(null), 15000);
    return () => clearTimeout(t);
  }, [feedback]);

  const handleSend = () => {
    if (isSending) return;
    // Fetch fresh full Tradebook CSV directly from Console's API in memory (~200ms, zero disk download)
    pendingAutoImportRef.current = true;
    setIsSending(true);
    setFeedback({ type: 'info', text: 'Fetching full Tradebook CSV in memory (no file saved)...' });
    document.dispatchEvent(new CustomEvent('tc_console_fetch_all_tradebook'));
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
            color: feedback.type === 'error' ? '#fecaca' : feedback.type === 'info' ? '#bae6fd' : '#d1fae5',
            background:
              feedback.type === 'error'
                ? 'rgba(127, 29, 29, 0.95)'
                : feedback.type === 'info'
                  ? 'rgba(12, 74, 110, 0.95)'
                  : 'rgba(6, 78, 59, 0.95)',
            border:
              feedback.type === 'error'
                ? '1px solid rgba(248, 113, 113, 0.45)'
                : feedback.type === 'info'
                  ? '1px solid rgba(56, 189, 248, 0.45)'
                  : '1px solid rgba(52, 211, 153, 0.45)',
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
        onClick={handleSend}
        disabled={isSending}
        title="Send captured Zerodha Console Tradebook directly into TradeClarity Journal"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          padding: '9px 14px',
          borderRadius: '9999px',
          background: 'linear-gradient(135deg, #0f172a, #1e293b)',
          border: captured ? '1px solid rgba(16, 185, 129, 0.65)' : '1px solid rgba(56, 189, 248, 0.45)',
          color: '#f8fafc',
          fontSize: '12px',
          fontWeight: 700,
          cursor: isSending ? 'wait' : 'pointer',
          boxShadow: '0 8px 24px rgba(2, 6, 23, 0.45)',
        }}
      >
        <span
          style={{
            width: '8px',
            height: '8px',
            borderRadius: '9999px',
            background: captured ? '#10b981' : '#38bdf8',
            boxShadow: captured ? '0 0 8px #10b981' : '0 0 8px #38bdf8',
            flexShrink: 0,
          }}
        />
        <span>
          {isSending
            ? 'Importing...'
            : captured
              ? `Send Tradebook (${captured.label})`
              : 'Send Tradebook to TradeClarity'}
        </span>
      </button>
    </div>
  );
}
