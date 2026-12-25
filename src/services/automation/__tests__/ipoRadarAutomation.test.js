import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ipoRadarAutomation } from '../ipoRadarAutomation';

vi.mock('../../nseIpoService', () => ({
  fetchNseIpoDirectory: vi.fn().mockResolvedValue([
    { symbol: 'NEWIPO', name: 'New IPO Ltd', listingDateStr: '2026-12-10', daysAgo: 13 }
  ]),
  hydrateIpoMetricsList: vi.fn().mockResolvedValue([
    {
      symbol: 'NEWIPO',
      name: 'New IPO Ltd',
      listingDateStr: '2026-12-10',
      daysAgo: 13,
      isYoungIpo: true,
      isIpoBase: true,
      vcpTight: false,
      priceVal: 250,
      dailyChangeNum: 3.5,
      adrNum: 4.2,
      turnoverCr: 85,
      liquidity: '85.0Cr',
      movingAverages: 'Above',
      defaultTag: 'Young IPO'
    }
  ])
}));

vi.mock('../../usIpoService', () => ({
  fetchUsIpoDirectory: vi.fn().mockResolvedValue([]),
  hydrateUsIpoMetricsList: vi.fn().mockResolvedValue([])
}));

describe('ipoRadarAutomation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('merges IPO candidates into the latest prev week state without clobbering existing stocks', async () => {
    let state = {
      watchlists: [
        { id: 'wl_default', name: 'Default Watchlist', isDefault: true },
        { id: 'wl_ipo', name: 'IPO Watchlist', isDefault: false }
      ],
      paramDefinitions: {},
      weeks: {
        IN: {
          '2026-12-20': {
            stocks: {
              EXISTING_CHARTINK: {
                symbol: 'EXISTING_CHARTINK',
                watchlists: ['wl_default'],
                tags: [],
                params: {}
              }
            }
          }
        }
      }
    };

    const staleInitialData = {
      ...state,
      weeks: { IN: { '2026-12-20': { stocks: {} } } }
    };

    const setData = (updater) => {
      state = typeof updater === 'function' ? updater(state) : updater;
    };
    const setSelectedWatchlistId = vi.fn();
    const onProgress = vi.fn();

    const result = await ipoRadarAutomation.execute(
      {
        country: 'IN',
        weekKey: '2026-12-20',
        data: staleInitialData,
        setData,
        setSelectedWatchlistId,
        criteria: { minLiquidity: 50 }
      },
      onProgress
    );

    expect(result.success).toBe(true);
    expect(result.passingCount).toBe(1);
    expect(result.targetWatchlistId).toBe('wl_ipo');
    expect(setSelectedWatchlistId).toHaveBeenCalledWith('wl_ipo');

    const weekStocks = state.weeks.IN['2026-12-20'].stocks;
    // Existing Chartink stock preserved
    expect(weekStocks.EXISTING_CHARTINK).toBeDefined();
    // New IPO stock added and tagged with wl_ipo
    expect(weekStocks.NEWIPO).toBeDefined();
    expect(weekStocks.NEWIPO.watchlists).toContain('wl_ipo');
    expect(weekStocks.NEWIPO.tags).toEqual(expect.arrayContaining(['Young IPO', 'IPO Base']));
  });
});
