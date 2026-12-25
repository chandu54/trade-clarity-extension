import React from 'react';
import { render, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  extractKiteSymbol,
  switchKiteSymbol,
  resetNavigatedSymbol,
  clearDynamicInstrumentCache,
  getKiteInstrumentToken,
  resolveKiteInstrumentSync,
  resolveKiteInstrumentFromIndexedDB,
  parseSymbolAndExchange,
} from '../kiteSymbolNavigator';
import ZerodhaIntegration from '../ZerodhaIntegration';

describe('New IPO & Future Stock Navigation in Zerodha Chart Mode', () => {
  const originalLocation = window.location;
  const originalIndexedDB = window.indexedDB;
  const originalFetch = window.fetch;

  beforeEach(() => {
    window.__TC_ZERODHA_BRIDGE_UNLOAD__?.();
    localStorage.clear();
    clearDynamicInstrumentCache();
    resetNavigatedSymbol();
    delete window.location;
    window.location = new URL('https://kite.zerodha.com/markets/ext/chart/web/tvc/NSE/SONACOMS/1199105');
    vi.spyOn(window.history, 'replaceState').mockImplementation((_state, _title, url) => {
      if (url) {
        const parsed = new URL(String(url), 'https://kite.zerodha.com');
        window.location.pathname = parsed.pathname;
      }
    });
    delete window.tvWidget;
    delete window.kiteAPI;
  });

  afterEach(async () => {
    // Flush any queued window.postMessage tasks before tearing down test mocks
    await new Promise((r) => setTimeout(r, 10));
    window.__TC_ZERODHA_BRIDGE_UNLOAD__?.();
    window.location = originalLocation;
    Object.defineProperty(window, 'indexedDB', {
      value: originalIndexedDB,
      configurable: true,
      writable: true,
    });
    window.fetch = originalFetch;
    delete window.tvWidget;
    delete window.kiteAPI;
    vi.restoreAllMocks();
  });

  it('normalizes exchange prefixes and .NS/.BO suffixes cleanly', () => {
    expect(parseSymbolAndExchange('NSE:FUTUREIPO')).toEqual({
      cleanSymbol: 'FUTUREIPO',
      preferredExchange: 'NSE',
    });
    expect(parseSymbolAndExchange('FUTUREIPO.BO')).toEqual({
      cleanSymbol: 'FUTUREIPO',
      preferredExchange: 'BSE',
    });
    expect(parseSymbolAndExchange('BSE:SMEIPO.BO')).toEqual({
      cleanSymbol: 'SMEIPO',
      preferredExchange: 'BSE',
    });
  });

  it('resolves SME/BE suffixed symbols from zerodhaInstrumentsMap (e.g. AISL -> AISL-SM)', () => {
    const resolved = resolveKiteInstrumentSync('AISL', 'NSE');
    expect(resolved).not.toBeNull();
    expect(resolved.tradingsymbol).toBe('AISL-SM');
    expect(resolved.exchange).toBe('NSE');
    expect(resolved.token).toBeTruthy();
  });

  it('extractKiteSymbol decodes URL-encoded symbols and supports /ciq/ routes', () => {
    window.location = new URL('https://kite.zerodha.com/markets/ext/chart/web/tvc/NSE/M%26M/519937');
    expect(extractKiteSymbol()).toBe('M&M');

    resetNavigatedSymbol();
    window.location = new URL('https://kite.zerodha.com/markets/ext/chart/web/ciq/BSE/NEWIPO/199887766');
    expect(extractKiteSymbol()).toBe('NEWIPO');
  });

  it('resolves a brand-new IPO stored inside nested localforage IndexedDB structures and caches it', async () => {
    const mockDb = {
      objectStoreNames: ['keyvaluepairs'],
      close: vi.fn(),
      transaction: () => ({
        objectStore: () => ({
          indexNames: [],
          getAll: () => {
            const req = {};
            queueMicrotask(() => {
              req.result = [
                {
                  key: 'instruments',
                  value: [
                    { tradingsymbol: 'FUTUREIPO2027', instrument_token: 298765401, exchange: 'NSE' },
                    { tradingsymbol: 'BSEONLYIPO', instrument_token: 198765402, exchange: 'BSE' },
                  ],
                },
              ];
              req.onsuccess?.();
            });
            return req;
          },
        }),
      }),
    };

    Object.defineProperty(window, 'indexedDB', {
      value: {
        databases: vi.fn().mockResolvedValue([{ name: 'localforage' }]),
        open: vi.fn(() => {
          const req = {};
          queueMicrotask(() => {
            req.result = mockDb;
            req.onsuccess?.();
          });
          return req;
        }),
      },
      configurable: true,
      writable: true,
    });

    const nseRes = await resolveKiteInstrumentFromIndexedDB('FUTUREIPO2027', 'NSE');
    expect(nseRes).toEqual({
      token: '298765401',
      tradingsymbol: 'FUTUREIPO2027',
      exchange: 'NSE',
    });

    // BSE-only IPO should also resolve via NSE -> BSE fallback
    const bseRes = await resolveKiteInstrumentFromIndexedDB('BSEONLYIPO', 'NSE');
    expect(bseRes).toEqual({
      token: '198765402',
      tradingsymbol: 'BSEONLYIPO',
      exchange: 'BSE',
    });

    // Subsequent lookup must be synchronous 0ms via cache + localStorage
    expect(getKiteInstrumentToken('FUTUREIPO2027', 'NSE')).toBe('298765401');
    expect(getKiteInstrumentToken('BSEONLYIPO', 'NSE')).toBe('198765402');
  });

  it('prevents stale async IndexedDB resolution from hijacking rapid arrow-key navigation', async () => {
    let resolveSlowIpo;
    const getAllStarted = new Promise((res) => {
      const mockDb = {
        objectStoreNames: ['keyvaluepairs'],
        close: vi.fn(),
        transaction: () => ({
          objectStore: () => ({
            indexNames: [],
            getAll: () => {
              const req = {};
              resolveSlowIpo = () => {
                req.result = [
                  { tradingsymbol: 'SLOW_IPO_1', instrument_token: 211111111, exchange: 'NSE' },
                ];
                req.onsuccess?.();
              };
              res();
              return req;
            },
          }),
        }),
      };

      Object.defineProperty(window, 'indexedDB', {
        value: {
          databases: vi.fn().mockResolvedValue([{ name: 'kite' }]),
          open: vi.fn(() => {
            const req = {};
            queueMicrotask(() => {
              req.result = mockDb;
              req.onsuccess?.();
            });
            return req;
          }),
        },
        configurable: true,
        writable: true,
      });
    });

    const switchedTokens = [];
    const listener = (e) => {
      if (e.detail?.token) switchedTokens.push(e.detail);
    };
    document.addEventListener('open_symbol_chart', listener);

    // 1. User presses Down arrow onto SLOW_IPO_1 (async lookup starts)
    switchKiteSymbol('SLOW_IPO_1');
    // 2. Before SLOW_IPO_1 resolves, user presses Down arrow again onto PAYTM (known stock)
    switchKiteSymbol('PAYTM');

    expect(window.location.pathname).toBe('/markets/ext/chart/web/tvc/NSE/PAYTM/1716481');

    // 3. Wait until IndexedDB store.getAll() is actually invoked, then resolve SLOW_IPO_1
    await act(async () => {
      await getAllStarted;
      resolveSlowIpo();
      await new Promise((r) => setTimeout(r, 20));
    });

    // URL and chart MUST remain on PAYTM, NOT jump back to SLOW_IPO_1
    expect(window.location.pathname).toBe('/markets/ext/chart/web/tvc/NSE/PAYTM/1716481');
    expect(switchedTokens.some((d) => d.tradingsymbol === 'SLOW_IPO_1')).toBe(false);
    // Token should still be cached for future visits
    expect(getKiteInstrumentToken('SLOW_IPO_1')).toBe('211111111');

    document.removeEventListener('open_symbol_chart', listener);
  });

  it('updates URL and persists dynamic cache when zerodhaBridge dispatches tc_zerodha_token_resolved', () => {
    switchKiteSymbol('BRANDNEWIPO');

    document.dispatchEvent(new CustomEvent('tc_zerodha_token_resolved', {
      detail: {
        requestedSymbol: 'BRANDNEWIPO',
        token: '299888777',
        tradingsymbol: 'BRANDNEWIPO',
        exchange: 'NSE',
      },
    }));

    expect(window.location.pathname).toBe('/markets/ext/chart/web/tvc/NSE/BRANDNEWIPO/299888777');
    expect(getKiteInstrumentToken('BRANDNEWIPO')).toBe('299888777');
  });

  describe('zerodhaBridge.js MAIN world resolver', () => {
    const bridgeCode = fs.readFileSync(path.resolve(__dirname, '../../../../public/zerodhaBridge.js'), 'utf8');

    it('never calls kiteAPI.onChangeSymbol with token: null and resolves new IPO via TradingView datafeed', async () => {
      const onChangeSymbol = vi.fn();
      window.kiteAPI = { onChangeSymbol };
      window.tvWidget = {
        _options: {
          datafeed: {
            resolveSymbol: vi.fn((symName, onResolve, onError) => {
              if (symName === 'NSE:FUTUREIPO2027') {
                onResolve({
                  name: 'FUTUREIPO2027',
                  ticker: '295551111',
                  exchange: 'NSE',
                });
              } else {
                onError('not found');
              }
            }),
          },
        },
        activeChart: () => ({ setSymbol: vi.fn() }),
      };

      new Function(bridgeCode)();

      const resolvedEvents = [];
      const onResolved = (e) => resolvedEvents.push(e.detail);
      document.addEventListener('tc_zerodha_token_resolved', onResolved);

      // Simulate switchKiteSymbol dispatching with token: null
      document.dispatchEvent(new CustomEvent('open_symbol_chart', {
        detail: {
          token: null,
          tradingsymbol: 'FUTUREIPO2027',
          segment: 'NSE',
          requestSeq: 101,
        },
      }));

      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      document.removeEventListener('tc_zerodha_token_resolved', onResolved);

      // Must only call onChangeSymbol AFTER resolving valid numeric token
      expect(onChangeSymbol).toHaveBeenCalledTimes(1);
      expect(onChangeSymbol).toHaveBeenCalledWith({
        token: 295551111,
        tradingsymbol: 'FUTUREIPO2027',
        segment: 'NSE',
      });
      expect(resolvedEvents[0]).toMatchObject({
        token: '295551111',
        tradingsymbol: 'FUTUREIPO2027',
        exchange: 'NSE',
      });
    });

    it('makes zero speculative 404 requests and does not hook fetch/XHR on kite.zerodha.com', async () => {
      const onChangeSymbol = vi.fn();
      window.kiteAPI = { onChangeSymbol };

      const fetchSpy = vi.fn();
      window.fetch = fetchSpy;
      const origXhrOpen = window.XMLHttpRequest.prototype.open;

      new Function(bridgeCode)();

      expect(window.fetch).toBe(fetchSpy);
      expect(window.XMLHttpRequest.prototype.open).toBe(origXhrOpen);

      // Dispatch symbol switch without token -> bridge must NOT make any speculative /oms/ or /api/ 404 calls
      document.dispatchEvent(new CustomEvent('open_symbol_chart', {
        detail: {
          token: null,
          tradingsymbol: 'CRYSTALCP',
          segment: 'NSE',
          requestSeq: 202,
        },
      }));

      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(onChangeSymbol).not.toHaveBeenCalled();
    });

    it('resolves new IPO from Vue store Object/Map when not in array form', () => {
      const onChangeSymbol = vi.fn();
      window.kiteAPI = { onChangeSymbol };

      const appDiv = document.createElement('div');
      appDiv.id = 'app';
      appDiv.__vue__ = {
        $store: {
          state: {
            instruments: {
              'NSE:STOREIPO': { instrument_token: 277777888, tradingsymbol: 'STOREIPO', exchange: 'NSE' },
            },
          },
        },
      };
      document.body.appendChild(appDiv);

      new Function(bridgeCode)();

      document.dispatchEvent(new CustomEvent('open_symbol_chart', {
        detail: {
          token: null,
          tradingsymbol: 'STOREIPO',
          segment: 'NSE',
          requestSeq: 303,
        },
      }));

      expect(onChangeSymbol).toHaveBeenCalledWith({
        token: 277777888,
        tradingsymbol: 'STOREIPO',
        segment: 'NSE',
      });

      appDiv.remove();
    });

    it('resolves renamed SHUKRAMED via stringified IndexedDB and CRYSTALCP via background api.kite.trade CSV resolver', async () => {
      const onChangeSymbol = vi.fn();
      window.kiteAPI = { onChangeSymbol };

      // 1. Mock stringified localforage IndexedDB entry containing renamed SHUKRAMED
      const mockDb = {
        objectStoreNames: ['keyvaluepairs'],
        close: vi.fn(),
        transaction: () => ({
          objectStore: () => ({
            indexNames: [],
            getAll: () => {
              const req = {};
              queueMicrotask(() => {
                req.result = [
                  JSON.stringify([
                    { tradingsymbol: 'SHUKRAMED', instrument_token: 296333444, exchange: 'NSE' },
                  ]),
                ];
                req.onsuccess?.();
              });
              return req;
            },
          }),
        }),
      };

      Object.defineProperty(window, 'indexedDB', {
        value: {
          databases: vi.fn().mockResolvedValue([{ name: 'localforage' }]),
          open: vi.fn(() => {
            const req = {};
            queueMicrotask(() => {
              req.result = mockDb;
              req.onsuccess?.();
            });
            return req;
          }),
        },
        configurable: true,
        writable: true,
      });

      new Function(bridgeCode)();

      // Switch to SHUKRAMED (resolved via stringified IndexedDB)
      document.dispatchEvent(new CustomEvent('open_symbol_chart', {
        detail: { token: null, tradingsymbol: 'SHUKRAMED', segment: 'NSE', requestSeq: 401 },
      }));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(onChangeSymbol).toHaveBeenCalledWith({
        token: 296333444,
        tradingsymbol: 'SHUKRAMED',
        segment: 'NSE',
      });

      // 2. Now test CRYSTALCP resolved via background service worker (when not in IndexedDB)
      Object.defineProperty(window, 'indexedDB', {
        value: { databases: vi.fn().mockResolvedValue([]) },
        configurable: true,
        writable: true,
      });
      const prevRuntimeId = global.chrome.runtime.id;
      const prevSendMessage = global.chrome.runtime.sendMessage;
      global.chrome.runtime.id = 'test-ext-id';
      global.chrome.runtime.sendMessage = vi.fn((msg, cb) => {
        if (msg?.action === 'RESOLVE_KITE_TOKEN' && msg?.payload?.symbol === 'CRYSTALCP') {
          cb({ success: true, token: '296111222', tradingsymbol: 'CRYSTALCP', exchange: 'NSE' });
          return;
        }
        cb({ success: false });
      });

      try {
        switchKiteSymbol('CRYSTALCP');
        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });

        expect(onChangeSymbol).toHaveBeenLastCalledWith({
          token: 296111222,
          tradingsymbol: 'CRYSTALCP',
          segment: 'NSE',
        });
        expect(window.location.pathname).toBe('/markets/ext/chart/web/tvc/NSE/CRYSTALCP/296111222');
        expect(getKiteInstrumentToken('CRYSTALCP')).toBe('296111222');
      } finally {
        global.chrome.runtime.id = prevRuntimeId;
        global.chrome.runtime.sendMessage = prevSendMessage;
      }
    });
  });

  it('navigates to new IPO on watchlist click and ArrowDown/ArrowUp in ZerodhaIntegration', async () => {
    const todaySunday = '2026-11-29';
    const dataWithNewIpo = {
      weeks: {
        IN: {
          [todaySunday]: {
            customOrder: ['SONACOMS', 'FUTUREIPO2027'],
            stocks: {
              SONACOMS: {
                symbol: 'SONACOMS',
                sector: 'Auto',
                currentPrice: 929,
                dailyChangePct: 0.5,
              },
              FUTUREIPO2027: {
                symbol: 'FUTUREIPO2027',
                sector: 'Tech',
                currentPrice: 450,
                dailyChangePct: 5.2,
                tags: ['Young IPO'],
              },
            },
          },
        },
      },
      watchlists: [],
    };
    localStorage.setItem('trading_app_data', JSON.stringify(dataWithNewIpo));
    localStorage.setItem('tc_zerodha_selected_date', todaySunday);

    const onChangeSymbol = vi.fn();
    window.kiteAPI = { onChangeSymbol };
    window.tvWidget = {
      _options: {
        datafeed: {
          resolveSymbol: vi.fn((symName, onResolve, onError) => {
            if (symName === 'NSE:FUTUREIPO2027') {
              onResolve({ name: 'FUTUREIPO2027', ticker: '299123456', exchange: 'NSE' });
            } else {
              onError('not found');
            }
          }),
        },
      },
      activeChart: () => ({ setSymbol: vi.fn() }),
    };

    const bridgeCode = fs.readFileSync(path.resolve(__dirname, '../../../../public/zerodhaBridge.js'), 'utf8');
    new Function(bridgeCode)();

    render(<ZerodhaIntegration />);

    // 1. Navigate via ArrowDown from SONACOMS -> FUTUREIPO2027
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(onChangeSymbol).toHaveBeenCalledWith({
      token: 299123456,
      tradingsymbol: 'FUTUREIPO2027',
      segment: 'NSE',
    });
    expect(window.location.pathname).toBe('/markets/ext/chart/web/tvc/NSE/FUTUREIPO2027/299123456');

    // 2. Navigate via ArrowUp back to SONACOMS
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowUp' });
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(window.location.pathname).toBe('/markets/ext/chart/web/tvc/NSE/SONACOMS/1199105');

    // 3. Click FUTUREIPO2027 row directly in watchlist (now cached at 0ms!)
    onChangeSymbol.mockClear();
    const ipoRow = document.getElementById('tc-stock-row-FUTUREIPO2027');
    expect(ipoRow).not.toBeNull();
    await act(async () => {
      fireEvent.click(ipoRow);
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(onChangeSymbol).toHaveBeenCalledWith({
      token: 299123456,
      tradingsymbol: 'FUTUREIPO2027',
      segment: 'NSE',
    });
    expect(window.location.pathname).toBe('/markets/ext/chart/web/tvc/NSE/FUTUREIPO2027/299123456');
  });

  it('background.js RESOLVE_KITE_TOKEN fetches api.kite.trade NSE/BSE CSVs and resolves CRYSTALCP, SHUKRAMED, and BSE IPOs', async () => {
    const prevAction = global.chrome.action;
    const prevAddListener = global.chrome.runtime.onMessage.addListener;
    const prevFetch = global.fetch;
    let messageHandler = null;
    global.chrome.action = { onClicked: { addListener: vi.fn() } };
    global.chrome.runtime.onMessage.addListener = vi.fn((fn) => {
      messageHandler = fn;
    });

    const nseCsv = [
      'instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange',
      '296111222,99001,CRYSTALCP,"CRYSTAL CROP PROTECTION",0,,0,0.05,1,EQ,NSE,NSE',
      '296333444,99002,SHUKRAMED,"SHUKRA MEDTECH LTD",0,,0,0.05,1,EQ,NSE,NSE',
    ].join('\n');
    const bseCsv = [
      'instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange',
      '139527940,545031,CRYSTALCP,"CRYSTAL CROP PROTECTION",0,,0,0.05,1,EQ,BSE,BSE',
      '188005678,544999,BSEIPO2027,"BSE ONLY IPO LTD",0,,0,0.05,1,EQ,BSE,BSE',
    ].join('\n');

    global.fetch = vi.fn(async (url) => {
      if (String(url) === 'https://api.kite.trade/instruments/NSE') {
        return new Response(nseCsv, { status: 200, headers: { 'content-type': 'text/csv' } });
      }
      if (String(url) === 'https://api.kite.trade/instruments/BSE') {
        return new Response(bseCsv, { status: 200, headers: { 'content-type': 'text/csv' } });
      }
      return new Response('', { status: 404 });
    });

    try {
      await import('../../../background.js');
      expect(typeof messageHandler).toBe('function');

      const sendToBg = (symbol, exchange = 'NSE') =>
        new Promise((resolve) => {
          messageHandler({ action: 'RESOLVE_KITE_TOKEN', payload: { symbol, exchange } }, {}, resolve);
        });

      const crystalRes = await sendToBg('CRYSTALCP', 'NSE');
      expect(crystalRes).toEqual({
        success: true,
        token: '296111222',
        tradingsymbol: 'CRYSTALCP',
        exchange: 'NSE',
      });

      const shukraRes = await sendToBg('SHUKRAMED', 'NSE');
      expect(shukraRes).toEqual({
        success: true,
        token: '296333444',
        tradingsymbol: 'SHUKRAMED',
        exchange: 'NSE',
      });

      const bseRes = await sendToBg('BSEIPO2027', 'NSE');
      expect(bseRes).toEqual({
        success: true,
        token: '188005678',
        tradingsymbol: 'BSEIPO2027',
        exchange: 'BSE',
      });
    } finally {
      global.chrome.action = prevAction;
      global.chrome.runtime.onMessage.addListener = prevAddListener;
      global.fetch = prevFetch;
    }
  }, 30000);
});
