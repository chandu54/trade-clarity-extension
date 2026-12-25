import { describe, it, expect } from 'vitest';
import {
  getAiDateRange,
  filterPositionsForAiRange,
  computeAiPeriodSummary,
  computeBenchmarkRegime
} from '../aiInsightsFilter';

describe('aiInsightsFilter', () => {
  const now = new Date(2026, 11, 23); // Wed Dec 23, 2026

  it('resolves quick presets into local YYYY-MM-DD ranges', () => {
    expect(getAiDateRange('week', '', '', now)).toEqual({
      startStr: '2026-12-20',
      endStr: '2026-12-23',
      label: 'This Week (2026-12-20 to 2026-12-23)'
    });

    expect(getAiDateRange('month', '', '', now)).toEqual({
      startStr: '2026-12-01',
      endStr: '2026-12-23',
      label: 'This Month (2026-12-01 to 2026-12-23)'
    });

    expect(getAiDateRange('3m', '', '', now)).toEqual({
      startStr: '2026-09-23',
      endStr: '2026-12-23',
      label: 'Last 3 Months (2026-09-23 to 2026-12-23)'
    });

    expect(getAiDateRange('year', '', '', now)).toEqual({
      startStr: '2026-01-01',
      endStr: '2026-12-23',
      label: 'This Year (2026-01-01 to 2026-12-23)'
    });

    expect(getAiDateRange('all', '', '', now)).toEqual({
      startStr: '',
      endStr: '',
      label: 'All Time'
    });
  });

  it('includes open trades carried from earlier, closed trades overlapping the window, and excludes earlier-closed or future trades', () => {
    const positions = [
      // Open trade entered months ago -> still held in Dec
      {
        symbol: 'OPEN_OLD',
        isClosed: false,
        transactions: [{ type: 'Buy', date: '2026-08-15', price: 100, qty: 10 }]
      },
      // Closed trade entered in Nov, exited in Dec -> overlaps Dec
      {
        symbol: 'OVERLAP_CLOSED',
        isClosed: true,
        transactions: [
          { type: 'Buy', date: '2026-11-10', price: 100, qty: 10 },
          { type: 'Sell', date: '2026-12-05', price: 120, qty: 10 }
        ]
      },
      // Closed trade exited in Nov -> outside Dec
      {
        symbol: 'OLD_CLOSED',
        isClosed: true,
        transactions: [
          { type: 'Buy', date: '2026-10-01', price: 100, qty: 10 },
          { type: 'Sell', date: '2026-11-20', price: 110, qty: 10 }
        ]
      },
      // Future trade after endStr -> excluded
      {
        symbol: 'FUTURE',
        isClosed: false,
        transactions: [{ type: 'Buy', date: '2026-12-30', price: 100, qty: 10 }]
      }
    ];

    const decRange = getAiDateRange('month', '', '', now);
    const filtered = filterPositionsForAiRange(positions, decRange);
    expect(filtered.map((p) => p.symbol)).toEqual(['OPEN_OLD', 'OVERLAP_CLOSED']);
  });

  it('computes period-scoped summary metrics including winner and loser hold days', () => {
    const positions = [
      { isClosed: true, totalPnL: 200, holdingDays: 10, openRisk: 0, lockedProfit: 0 },
      { isClosed: true, totalPnL: -100, holdingDays: 4, openRisk: 0, lockedProfit: 0 },
      { isClosed: false, totalPnL: 50, holdingDays: 6, openRisk: 30, lockedProfit: 20 }
    ];

    const summary = computeAiPeriodSummary(positions, 10000);
    expect(summary.totalTrades).toBe(3);
    expect(summary.closedCount).toBe(2);
    expect(summary.openCount).toBe(1);
    expect(summary.winRate).toBe(50);
    expect(summary.profitFactor).toBe('2.00');
    expect(summary.totalPnL).toBe(150);
    expect(summary.returnPct).toBeCloseTo(1.5);
    expect(summary.openRisk).toBe(30);
    expect(summary.lockedProfit).toBe(20);
    expect(summary.avgWinnerHoldDays).toBe(10);
    expect(summary.avgLoserHoldDays).toBe(4);
  });

  it('computes 21 MA benchmark regime, crossovers, and date lookups', () => {
    // 22 uptrend bars followed by 3 sharp drop bars below 21 MA
    const candles = [];
    const baseDate = new Date(2026, 10, 1); // Nov 1, 2026
    for (let i = 0; i < 25; i++) {
      const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + i);
      const close = i < 22 ? 100 + i * 2 : 95 - (i - 22) * 5;
      candles.push({
        time: Math.floor(d.getTime() / 1000),
        close
      });
    }

    const regime = computeBenchmarkRegime(candles, '^CNXSC', 'Nifty Smallcap 100', {
      startStr: '2026-11-20',
      endStr: '2026-11-25'
    });

    expect(regime.available).toBe(true);
    expect(regime.currentRegime).toBe('Below 21 MA');
    expect(regime.daysAboveMa21).toBeGreaterThan(0);
    expect(regime.daysBelowMa21).toBeGreaterThan(0);
    expect(regime.periodHigh).toBeGreaterThan(0);
    expect(regime.periodLow).toBeGreaterThan(0);
    expect(regime.maxDrawdownPct).toBeLessThan(0);
    expect(regime.trendStructure).toBeTruthy();
    expect(Array.isArray(regime.recentBars)).toBe(true);
    expect(regime.recentBars.length).toBeGreaterThan(0);
    expect(regime.crossovers.some((c) => c.event === 'Broke Below 21 MA')).toBe(true);

    const earlyState = regime.getStateOnDate('2026-11-22');
    expect(earlyState?.regime).toBe('Above 21 MA');

    const lateState = regime.getStateOnDate('2026-11-25');
    expect(lateState?.regime).toBe('Below 21 MA');
  });
});
