import { describe, it, expect } from 'vitest';
import {
  buildKiteSyncPlan,
  applyKiteSyncPlan,
  reconcileKiteSync,
  extractStopLossFromGtts,
  getJournalOpenQty,
} from '../journalSyncReconciler.js';

describe('journalSyncReconciler', () => {
  const sampleHoldings = [
    { tradingsymbol: 'GROWW', quantity: 125, t1_quantity: 0, average_price: 231.4, last_price: 233.36 },
    { tradingsymbol: 'HINDOILEXP', quantity: 0, t1_quantity: 0, average_price: 223.19, last_price: 227.41 },
    { tradingsymbol: 'LIQUIDCASE', quantity: 3000, t1_quantity: 0, average_price: 116.83, last_price: 117.4 },
    { tradingsymbol: 'MARINE', quantity: 100, t1_quantity: 0, average_price: 469.35, last_price: 456.9 },
    { tradingsymbol: 'MOTILALOFS', quantity: 40, t1_quantity: 0, average_price: 1250.1, last_price: 1260.2 },
    { tradingsymbol: 'STYLEBAAZA', quantity: 80, t1_quantity: 0, average_price: 584.8, last_price: 617.4 },
  ];

  const sampleGtts = [
    {
      status: 'active',
      type: 'two-leg',
      condition: { tradingsymbol: 'STYLEBAAZA', last_price: 617.4, trigger_values: [560.0, 690.0] },
      orders: [{ transaction_type: 'SELL' }, { transaction_type: 'SELL' }],
    },
    {
      status: 'active',
      type: 'single',
      condition: { tradingsymbol: 'GROWW', last_price: 233.36, trigger_values: [275.0] },
      orders: [{ transaction_type: 'SELL' }],
    },
    {
      status: 'active',
      type: 'single',
      condition: { tradingsymbol: 'MARINE', last_price: 456.9, trigger_values: [440.0] },
      orders: [{ transaction_type: 'SELL' }],
    },
  ];

  it('extracts SL from two-leg OCO and single-leg SL GTTs while ignoring target-only GTTs', () => {
    expect(extractStopLossFromGtts(sampleGtts, 'STYLEBAAZA', 584.8)).toBe(560.0);
    expect(extractStopLossFromGtts(sampleGtts, 'MARINE', 469.35)).toBe(440.0);
    // Single-leg trigger 275 > LTP 233.36 is a profit target, NOT a stop loss
    expect(extractStopLossFromGtts(sampleGtts, 'GROWW', 231.4)).toBeNull();
  });

  it('filters liquid ETFs, skips zero-qty holdings, deduplicates existing Open positions, and applies GTT SLs', () => {
    const existing = [
      {
        id: 'existing-motilal',
        symbol: 'MOTILALOFS',
        isClosed: false,
        initialStopLoss: 1180,
        currentStopLoss: null,
        transactions: [{ id: 'tx-1', type: 'Buy', qty: 40, price: 1250.1, date: '2026-12-01' }],
      },
    ];

    const res1 = reconcileKiteSync({
      existingJournals: existing,
      holdings: sampleHoldings,
      gtts: sampleGtts,
      syncDate: '2026-12-11',
    });

    expect(res1.stats.createdOpen).toBe(3); // GROWW, MARINE, STYLEBAAZA
    expect(res1.stats.filteredEtfs).toBe(1); // LIQUIDCASE
    expect(res1.stats.skippedZeroQty).toBe(1); // HINDOILEXP
    expect(res1.stats.skippedDuplicates).toBe(1); // MOTILALOFS

    const stylebaaza = res1.journals.find((j) => j.symbol === 'STYLEBAAZA');
    expect(stylebaaza.initialStopLoss).toBe(560.0);
    expect(stylebaaza.currentStopLoss).toBe(560.0);

    const marine = res1.journals.find((j) => j.symbol === 'MARINE');
    expect(marine.currentStopLoss).toBe(440.0);

    const groww = res1.journals.find((j) => j.symbol === 'GROWW');
    expect(groww.currentStopLoss).toBeNull();

    // Idempotent second sync
    const res2 = reconcileKiteSync({
      existingJournals: res1.journals,
      holdings: sampleHoldings,
      gtts: sampleGtts,
      syncDate: '2026-12-11',
    });
    expect(res2.stats.createdOpen).toBe(0);
    expect(res2.stats.updatedStopLosses).toBe(0);
    expect(res2.stats.mergedIntoOpen).toBe(0);
  });

  it('merges today scale-ins and full exits into existing Open positions and updates trailing SL without erasing initialStopLoss', () => {
    const existing = [
      {
        id: 'j-marine',
        symbol: 'MARINE',
        isClosed: false,
        isScaling: false,
        initialStopLoss: 430,
        currentStopLoss: 430,
        transactions: [{ id: 'tx-m1', type: 'Buy', qty: 100, price: 469.35, date: '2026-12-05' }],
      },
    ];

    // Trail SL to 440 via GTT and add 50 shares via get_trades
    const scaled = reconcileKiteSync({
      existingJournals: existing,
      trades: [
        {
          trade_id: 'TRD-101',
          tradingsymbol: 'MARINE',
          transaction_type: 'BUY',
          quantity: 50,
          average_price: 458.0,
          fill_timestamp: '2026-12-11 10:05:00',
        },
      ],
      gtts: sampleGtts,
      syncDate: '2026-12-11',
    });

    expect(scaled.stats.mergedIntoOpen).toBe(1);
    expect(scaled.stats.updatedStopLosses).toBe(1);

    const marineAfterScale = scaled.journals.find((j) => j.id === 'j-marine');
    expect(getJournalOpenQty(marineAfterScale)).toBe(150);
    expect(marineAfterScale.isScaling).toBe(true);
    expect(marineAfterScale.isClosed).toBe(false);
    expect(marineAfterScale.initialStopLoss).toBe(430);
    expect(marineAfterScale.currentStopLoss).toBe(440);

    // Same trade_id again -> skipped!
    const dupRun = reconcileKiteSync({
      existingJournals: scaled.journals,
      trades: [
        {
          trade_id: 'TRD-101',
          tradingsymbol: 'MARINE',
          transaction_type: 'BUY',
          quantity: 50,
          average_price: 458.0,
          fill_timestamp: '2026-12-11 10:05:00',
        },
      ],
      gtts: sampleGtts,
      syncDate: '2026-12-11',
    });
    expect(dupRun.stats.mergedIntoOpen).toBe(0);
    expect(dupRun.stats.skippedDuplicates).toBe(1);

    // Full exit of 150 shares -> closes position
    const closedRun = reconcileKiteSync({
      existingJournals: dupRun.journals,
      trades: [
        {
          trade_id: 'TRD-102',
          tradingsymbol: 'MARINE',
          transaction_type: 'SELL',
          quantity: 150,
          average_price: 485.0,
          fill_timestamp: '2026-12-11 14:30:00',
        },
      ],
      syncDate: '2026-12-11',
    });
    const marineClosed = closedRun.journals.find((j) => j.id === 'j-marine');
    expect(marineClosed.isClosed).toBe(true);
    expect(getJournalOpenQty(marineClosed)).toBe(0);
  });

  it('supports selective application in ImportTradesModal preview via buildKiteSyncPlan + applyKiteSyncPlan', () => {
    const plan = buildKiteSyncPlan({
      existingJournals: [],
      positions: [
        { tradingsymbol: 'TCS', quantity: 10, average_price: 4100, last_price: 4150 },
        { tradingsymbol: 'INFY', quantity: 20, average_price: 1850, last_price: 1870 },
      ],
      syncDate: '2026-12-11',
    });

    expect(plan.newPositions).toHaveLength(2);
    const onlyTcs = new Set([plan.newPositions.find((p) => p.symbol === 'TCS').id]);
    const applied = applyKiteSyncPlan([], plan, { selectedNewIds: onlyTcs });
    expect(applied).toHaveLength(1);
    expect(applied[0].symbol).toBe('TCS');
  });

  it('consolidates orphan partial SELL fills using Kite avg cost instead of fake 100% profit cards', () => {
    const res = reconcileKiteSync({
      existingJournals: [],
      trades: [
        { trade_id: 'B1', tradingsymbol: 'BSE', transaction_type: 'SELL', quantity: 5, average_price: 4283.1, fill_timestamp: '2026-12-23 09:22:31' },
        { trade_id: 'B2', tradingsymbol: 'BSE', transaction_type: 'SELL', quantity: 7, average_price: 4283.1, fill_timestamp: '2026-12-23 09:22:31' },
      ],
      holdings: [
        { tradingsymbol: 'BSE', quantity: 0, t1_quantity: 0, average_price: 4243.7, last_price: 4265.0 },
      ],
      syncDate: '2026-12-23',
    });

    expect(res.stats.createdClosed).toBe(1);
    const bse = res.journals.find((j) => j.symbol === 'BSE');
    expect(bse.totalBought).toBe(12);
    expect(bse.totalSold).toBe(12);
    expect(bse.avgEntryPrice).toBeCloseTo(4243.7, 2);
    expect(bse.realizedPnL).toBeCloseTo(12 * (4283.1 - 4243.7), 2);
    expect(bse.isClosed).toBe(true);

    // Re-syncing the exact same partial fills is idempotent
    const res2 = reconcileKiteSync({
      existingJournals: res.journals,
      trades: [
        { trade_id: 'B1', tradingsymbol: 'BSE', transaction_type: 'SELL', quantity: 5, average_price: 4283.1, fill_timestamp: '2026-12-23 09:22:31' },
        { trade_id: 'B2', tradingsymbol: 'BSE', transaction_type: 'SELL', quantity: 7, average_price: 4283.1, fill_timestamp: '2026-12-23 09:22:31' },
      ],
      holdings: [
        { tradingsymbol: 'BSE', quantity: 0, t1_quantity: 0, average_price: 4243.7, last_price: 4265.0 },
      ],
      syncDate: '2026-12-23',
    });
    expect(res2.stats.createdClosed).toBe(0);
    expect(res2.stats.skippedDuplicates).toBe(2);
  });

  it('skips orphan sell-only trades when no Buy or Kite avg cost exists', () => {
    const res = reconcileKiteSync({
      existingJournals: [],
      trades: [
        { trade_id: 'X1', tradingsymbol: 'ORPHAN', transaction_type: 'SELL', quantity: 5, average_price: 500, fill_timestamp: '2026-12-23 10:00:00' },
      ],
      syncDate: '2026-12-23',
    });
    expect(res.stats.createdClosed).toBe(0);
    expect(res.stats.skippedOrphanExits).toBe(1);
    expect(res.journals).toHaveLength(0);
  });

  it('matches GTT stop loss by remaining openQty after partial manual sell and flags qty mismatches', () => {
    const existing = [
      {
        id: 'j-half',
        symbol: 'MARINE',
        isClosed: false,
        initialStopLoss: 430,
        currentStopLoss: 430,
        transactions: [{ id: 'tx-1', type: 'Buy', qty: 100, price: 469.35, date: '2026-12-05' }],
      },
    ];

    // User manually sells 50 shares and resizes GTT to 50 @ 450 (while an older 100-qty GTT @ 440 might still exist)
    const halfSold = reconcileKiteSync({
      existingJournals: existing,
      trades: [
        { trade_id: 'S-HALF', tradingsymbol: 'MARINE', transaction_type: 'SELL', quantity: 50, average_price: 480.0, fill_timestamp: '2026-12-29 10:00:00' },
      ],
      gtts: [
        {
          status: 'active',
          type: 'single',
          condition: { tradingsymbol: 'MARINE', last_price: 482.0, trigger_values: [440.0] },
          orders: [{ transaction_type: 'SELL', quantity: 100 }],
        },
        {
          status: 'active',
          type: 'single',
          condition: { tradingsymbol: 'MARINE', last_price: 482.0, trigger_values: [450.0] },
          orders: [{ transaction_type: 'SELL', quantity: 50 }],
        },
      ],
      syncDate: '2026-12-29',
    });

    const marine = halfSold.journals.find((j) => j.symbol === 'MARINE');
    expect(getJournalOpenQty(marine)).toBe(50);
    expect(marine.isClosed).toBe(false);
    expect(marine.initialStopLoss).toBe(430);
    expect(marine.currentStopLoss).toBe(450); // exact 50-qty GTT selected
    expect(halfSold.stats.gttWarningsCount).toBe(0);

    // Split partial GTTs (25 @ 460 + 25 @ 450) -> qty-weighted avg 455 with 0 mismatch
    const splitGtts = reconcileKiteSync({
      existingJournals: halfSold.journals,
      gtts: [
        {
          status: 'active',
          type: 'single',
          condition: { tradingsymbol: 'MARINE', last_price: 482.0, trigger_values: [460.0] },
          orders: [{ transaction_type: 'SELL', quantity: 25 }],
        },
        {
          status: 'active',
          type: 'single',
          condition: { tradingsymbol: 'MARINE', last_price: 482.0, trigger_values: [450.0] },
          orders: [{ transaction_type: 'SELL', quantity: 25 }],
        },
      ],
      syncDate: '2026-12-29',
    });
    expect(splitGtts.journals[0].currentStopLoss).toBe(455);
    expect(splitGtts.stats.gttWarningsCount).toBe(0);

    // Forgot to resize GTT (still 100 qty for 50 open) -> still applies SL, flags mismatch warning
    const staleGtt = reconcileKiteSync({
      existingJournals: splitGtts.journals,
      gtts: [
        {
          status: 'active',
          type: 'single',
          condition: { tradingsymbol: 'MARINE', last_price: 482.0, trigger_values: [458.0] },
          orders: [{ transaction_type: 'SELL', quantity: 100 }],
        },
      ],
      syncDate: '2026-12-29',
    });
    expect(staleGtt.journals[0].currentStopLoss).toBe(458);
    expect(staleGtt.stats.gttWarningsCount).toBe(1);
    expect(staleGtt.plan.gttWarnings[0]).toContain('MARINE: GTT qty 100 != open qty 50');
  });
});
