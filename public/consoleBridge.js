/**
 * consoleBridge.js
 * Injected in "world": "MAIN" on console.zerodha.com at document_start.
 * Calls Console's exact same-origin CSV download endpoint directly in memory
 * (zero files saved to Downloads, all rows across all pages in 1 HTTP GET).
 */
(function () {
  if (window.__TC_CONSOLE_BRIDGE_LOADED__) return;
  window.__TC_CONSOLE_BRIDGE_LOADED__ = true;

  let lastTradebookApiUrl = null;
  let lastCsrfToken = null;

  function getCookie(name) {
    try {
      const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
      return m ? decodeURIComponent(m[1]) : null;
    } catch (_e) {
      return null;
    }
  }

  function looksLikeHtml(text) {
    const t = String(text || '').trimStart().toLowerCase();
    return t.startsWith('<!doctype') || t.startsWith('<html') || t.startsWith('<head');
  }

  function emitCapture(detail) {
    try {
      document.dispatchEvent(new CustomEvent('tc_console_tradebook_captured', { detail }));
    } catch (_e) {}
  }

  function emitError(message) {
    try {
      document.dispatchEvent(new CustomEvent('tc_console_tradebook_error', { detail: { message } }));
    } catch (_e) {}
  }

  function recordUrl(url) {
    try {
      const u = new URL(String(url), window.location.origin);
      if (u.pathname.toLowerCase().includes('tradebook')) {
        lastTradebookApiUrl = u.toString();
        const csrf = u.searchParams.get('csrf');
        if (csrf) lastCsrfToken = csrf;
      }
    } catch (_e) {}
  }

  function readQueryFromPage() {
    let segment = 'EQ';
    let tradingsymbol = '';
    let fromDate = '';
    let toDate = '';

    // 1. Prefer the exact query params from Console's own tradebook XHR/fetch call
    if (lastTradebookApiUrl) {
      try {
        const u = new URL(lastTradebookApiUrl);
        segment = u.searchParams.get('segment') || segment;
        tradingsymbol = u.searchParams.get('tradingsymbol') || '';
        fromDate = u.searchParams.get('from_date') || '';
        toDate = u.searchParams.get('to_date') || '';
      } catch (_e) {}
    }

    // 2. Fallback: read the visible Date range input (e.g. "2026-06-01 ~ 2026-12-23")
    if (!fromDate || !toDate) {
      const inputs = Array.from(document.querySelectorAll('input'));
      for (const inp of inputs) {
        const val = String(inp.value || '');
        const match = val.match(/(\d{4}-\d{2}-\d{2})\s*[~to]+\s*(\d{4}-\d{2}-\d{2})/i);
        if (match) {
          fromDate = match[1];
          toDate = match[2];
          break;
        }
      }
    }

    // 3. Fallback: read visible segment select
    if (!lastTradebookApiUrl) {
      const segSel = document.querySelector('select');
      if (segSel) {
        const rawSeg = String(segSel.value || '').toUpperCase();
        if (['EQ', 'FO', 'CDS', 'COM', 'MF'].includes(rawSeg)) {
          segment = rawSeg;
        }
      }
    }

    const csrf =
      lastCsrfToken ||
      getCookie('public_token') ||
      getCookie('csrf_token') ||
      getCookie('csrftoken') ||
      '';

    return { segment, tradingsymbol, fromDate, toDate, csrf };
  }

  async function fetchFullTradebookCsv() {
    const { segment, tradingsymbol, fromDate, toDate, csrf } = readQueryFromPage();
    if (!fromDate || !toDate) {
      emitError('Could not read the selected Date range. Pick a range on Console and click the blue arrow (→) once.');
      return;
    }

    const url = new URL('/api/download/tradebook', window.location.origin);
    url.searchParams.set('segment', segment);
    url.searchParams.set('tradingsymbol', tradingsymbol);
    url.searchParams.set('from_date', fromDate);
    url.searchParams.set('to_date', toDate);
    url.searchParams.set('format', 'csv');
    if (csrf) url.searchParams.set('csrf', csrf);

    const res = await fetch(url.toString(), {
      method: 'GET',
      credentials: 'include',
      headers: csrf ? { 'X-CSRFToken': csrf } : {},
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      emitError(`Console CSV download failed (HTTP ${res.status}): ${body.slice(0, 140)}`);
      return;
    }

    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    const text = await res.text();
    if (!text || !text.trim() || ct.includes('text/html') || looksLikeHtml(text)) {
      emitError(`Console returned non-CSV response (${ct || 'unknown'}). Please refresh Console and try again.`);
      return;
    }

    emitCapture({
      kind: 'csv',
      url: url.toString(),
      csvText: text,
      capturedAt: Date.now(),
    });
  }

  // Passively track Console's own tradebook XHR/fetch URLs to mirror exact segment/date/csrf
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
      recordUrl(reqUrl);
      return origFetch.apply(this, args);
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    recordUrl(url);
    return origOpen.call(this, method, url, ...rest);
  };

  document.addEventListener('tc_console_fetch_all_tradebook', () => {
    fetchFullTradebookCsv().catch((err) => {
      emitError(err?.message || 'Failed to fetch Tradebook CSV from Console.');
    });
  });
})();
