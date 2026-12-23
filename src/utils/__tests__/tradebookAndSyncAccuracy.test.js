import { describe, it, expect } from 'vitest';
import { parseZerodhaTradebook, parseCSVToRows, autoDetectAndParseCSV } from '../tradeImportParser.js';
import { groupExecutionsByOrderId, matchExecutionsDetailed } from '../fifoPositionMatcher.js';
import { reconcileKiteSync, getJournalOpenQty } from '../journalSyncReconciler.js';

describe('Tradebook & Kite MCP Sync Accuracy', () => {
  it('parses both Console snake_case CSV and Title Case XLSX headers with order_id, trade_id, and full timestamp', () => {
    const csvSnake = [
      'symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time',
      'CEMPRO,INE001,2026-06-30,NSE,EQ,EQ,buy,false,12,1308.40,208246088,1100000077587437,2026-06-30T14:12:54',
      'CEMPRO,INE001,2026-06-30,NSE,EQ,EQ,buy,false,11,1308.40,208246089,1100000077587437,2026-06-30T14:12:54',
    ].join('\n');

    const resCsv = autoDetectAndParseCSV(csvSnake);
    expect(resCsv?.type).toBe('executions');
    expect(resCsv.data).toHaveLength(2);
    expect(resCsv.data[0]).toMatchObject({
      symbol: 'CEMPRO',
      type: 'Buy',
      qty: 12,
      price: 1308.4,
      date: '2026-06-30',
      timestamp: '2026-06-30 14:12:54',
      trade_id: '208246088',
      order_id: '1100000077587437',
    });

    const rowsTitle = parseCSVToRows([
      'Symbol,Trade Date,Trade Type,Quantity,Price,Order ID,Trade ID,Order Execution Time',
      'CEMPRO,2026-06-30,BUY,12,1308.40,1100000077587437,208246088,2026-06-30 14:12:54',
    ].join('\n'));
    const resXlsx = parseZerodhaTradebook(rowsTitle, 0);
    expect(resXlsx.data[0].order_id).toBe('1100000077587437');
    expect(resXlsx.data[0].trade_id).toBe('208246088');
  });

  it('groups CEMPRO split exchange fills sharing the same Order ID into 1 logical order with weighted avg price', () => {
    const grouped = groupExecutionsByOrderId([
      { symbol: 'CEMPRO', type: 'Buy', qty: 12, price: 1308.4, date: '2026-06-30', timestamp: '2026-06-30 14:12:54', order_id: '1100000077587437', trade_id: '208246088' },
      { symbol: 'CEMPRO', type: 'Buy', qty: 11, price: 1308.4, date: '2026-06-30', timestamp: '2026-06-30 14:12:55', order_id: '1100000077587437', trade_id: '208246089' },
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0].qty).toBe(23);
    expect(grouped[0].price).toBeCloseTo(1308.4, 2);
    expect(grouped[0].externalOrderId).toBe('1100000077587437');
    expect(grouped[0].externalTradeIds).toEqual(['208246088', '208246089']);

    const { positions } = matchExecutionsDetailed(grouped, { groupByOrderId: false });
    expect(positions).toHaveLength(1);
    expect(positions[0].isScaling).toBe(false); // 1 logical Buy order, NOT scaling!
    expect(positions[0].totalBought).toBe(23);
  });

  it('sorts same-day Buy and Sell accurately by order_execution_time even when rows arrive reversed', () => {
    const { positions, unmatchedSells } = matchExecutionsDetailed([
      // SELL appears first in CSV, but executed later in the day
      { symbol: 'INTRADAY', type: 'Sell', qty: 50, price: 210, date: '2026-07-10', timestamp: '2026-07-10 14:55:00', order_id: 'O-SELL', trade_id: 'T2' },
      { symbol: 'INTRADAY', type: 'Buy', qty: 50, price: 200, date: '2026-07-10', timestamp: '2026-07-10 09:20:00', order_id: 'O-BUY', trade_id: 'T1' },
    ], { skipOrphanSells: true });

    expect(unmatchedSells).toHaveLength(0);
    expect(positions).toHaveLength(1);
    expect(positions[0].isClosed).toBe(true);
    expect(positions[0].realizedPnL).toBeCloseTo(500, 2);
    expect(positions[0].isScaling).toBe(false);
  });

  it('separates multiple distinct round-trips on the same symbol across different dates and computes exact P&L', () => {
    const { positions } = matchExecutionsDetailed([
      // Round-trip 1 (June): Buy 10 @ 100 (split into 2 fills), Sell 10 @ 120 -> +200
      { symbol: 'RELIANCE', type: 'Buy', qty: 4, price: 100, date: '2026-06-01', timestamp: '2026-06-01 09:30:00', order_id: 'R1', trade_id: 'RT1' },
      { symbol: 'RELIANCE', type: 'Buy', qty: 6, price: 100, date: '2026-06-01', timestamp: '2026-06-01 09:30:01', order_id: 'R1', trade_id: 'RT2' },
      { symbol: 'RELIANCE', type: 'Sell', qty: 10, price: 120, date: '2026-06-15', timestamp: '2026-06-15 11:00:00', order_id: 'R2', trade_id: 'RT3' },
      // Round-trip 2 (Aug): Scale-in Buy 5 @ 130 + Buy 5 @ 150 (avg 140), Sell 10 @ 160 -> +200 (isScaling = true)
      { symbol: 'RELIANCE', type: 'Buy', qty: 5, price: 130, date: '2026-08-01', timestamp: '2026-08-01 10:00:00', order_id: 'R3', trade_id: 'RT4' },
      { symbol: 'RELIANCE', type: 'Buy', qty: 5, price: 150, date: '2026-08-05', timestamp: '2026-08-05 10:00:00', order_id: 'R4', trade_id: 'RT5' },
      { symbol: 'RELIANCE', type: 'Sell', qty: 10, price: 160, date: '2026-08-20', timestamp: '2026-08-20 15:00:00', order_id: 'R5', trade_id: 'RT6' },
    ], { skipOrphanSells: true });

    expect(positions).toHaveLength(2);
    expect(positions[0].realizedPnL).toBeCloseTo(200, 2);
    expect(positions[0].isScaling).toBe(false);
    expect(positions[1].realizedPnL).toBeCloseTo(200, 2);
    expect(positions[1].avgEntryPrice).toBeCloseTo(140, 2);
    expect(positions[1].isScaling).toBe(true);
  });

  it('splits partial pre-window oversells accurately without distorting P&L', () => {
    const { positions, unmatchedSells } = matchExecutionsDetailed([
      // Bought 10 in window @ 100, sold 15 @ 120 (5 were bought before window)
      { symbol: 'HSCL', type: 'Buy', qty: 10, price: 100, date: '2026-06-10', timestamp: '2026-06-10 10:00:00', order_id: 'H1', trade_id: 'HT1' },
      { symbol: 'HSCL', type: 'Sell', qty: 15, price: 120, date: '2026-07-01', timestamp: '2026-07-01 10:17:43', order_id: 'H2', trade_id: 'HT2' },
    ], { skipOrphanSells: true });

    expect(positions).toHaveLength(1);
    expect(positions[0].totalBought).toBe(10);
    expect(positions[0].totalSold).toBe(10);
    expect(positions[0].realizedPnL).toBeCloseTo(200, 2); // Only matched 10 * (120 - 100)
    expect(positions[0].isClosed).toBe(true);
    expect(unmatchedSells).toHaveLength(1);
    expect(unmatchedSells[0].qty).toBe(5);
  });

  it('prevents cross-source duplicates between Console Tradebook and Kite MCP via externalTradeIds[]', () => {
    // 1. Import grouped CEMPRO order from Console Tradebook (1 order, 2 underlying trade_ids)
    const consoleImport = reconcileKiteSync({
      existingJournals: [],
      trades: [
        { trade_id: '208246088', order_id: '1100000077587437', tradingsymbol: 'CEMPRO', transaction_type: 'BUY', quantity: 12, average_price: 1308.4, fill_timestamp: '2026-06-30 14:12:54' },
        { trade_id: '208246089', order_id: '1100000077587437', tradingsymbol: 'CEMPRO', transaction_type: 'BUY', quantity: 11, average_price: 1308.4, fill_timestamp: '2026-06-30 14:12:54' },
      ],
      syncDate: '2026-06-30',
    });

    expect(consoleImport.stats.createdOpen).toBe(1);
    expect(getJournalOpenQty(consoleImport.journals[0])).toBe(23);
    expect(consoleImport.journals[0].transactions).toHaveLength(1); // Grouped into 1 clean Buy order!
    expect(consoleImport.journals[0].transactions[0].externalTradeIds).toEqual(['208246088', '208246089']);

    // 2. Re-syncing the exact same individual fills from Kite MCP skips both cleanly!
    const kiteResync = reconcileKiteSync({
      existingJournals: consoleImport.journals,
      trades: [
        { trade_id: '208246088', order_id: '1100000077587437', tradingsymbol: 'CEMPRO', transaction_type: 'BUY', quantity: 12, average_price: 1308.4, fill_timestamp: '2026-06-30 14:12:54' },
        { trade_id: '208246089', order_id: '1100000077587437', tradingsymbol: 'CEMPRO', transaction_type: 'BUY', quantity: 11, average_price: 1308.4, fill_timestamp: '2026-06-30 14:12:54' },
      ],
      holdings: [
        { tradingsymbol: 'CEMPRO', quantity: 23, t1_quantity: 0, average_price: 1308.4, last_price: 1350.0 },
      ],
      syncDate: '2026-06-30',
    });

    expect(kiteResync.stats.createdOpen).toBe(0);
    expect(kiteResync.stats.mergedIntoOpen).toBe(0);
    expect(kiteResync.stats.skippedDuplicates).toBe(3); // 2 fills + 1 holding skipped!
    expect(getJournalOpenQty(kiteResync.journals[0])).toBe(23);
  });

  it('produces identical weighted avg cost and P&L for BSE split SELL fills from Kite MCP', () => {
    const res = reconcileKiteSync({
      existingJournals: [],
      trades: [
        { trade_id: 'B1', order_id: 'ORD-BSE', tradingsymbol: 'BSE', transaction_type: 'SELL', quantity: 5, average_price: 4283.1, fill_timestamp: '2026-12-23 09:22:31' },
        { trade_id: 'B2', order_id: 'ORD-BSE', tradingsymbol: 'BSE', transaction_type: 'SELL', quantity: 7, average_price: 4283.1, fill_timestamp: '2026-12-23 09:22:31' },
      ],
      holdings: [
        { tradingsymbol: 'BSE', quantity: 0, t1_quantity: 0, average_price: 4243.7, last_price: 4265.0 },
      ],
      syncDate: '2026-12-23',
    });

    expect(res.stats.createdClosed).toBe(1);
    const bse = res.journals[0];
    expect(bse.isScaling).toBe(false); // 1 grouped Sell order!
    expect(bse.totalBought).toBe(12);
    expect(bse.totalSold).toBe(12);
    expect(bse.realizedPnL).toBeCloseTo(472.8, 2);
    expect(bse.transactions.find((t) => t.type === 'Sell').externalTradeIds).toEqual(['B1', 'B2']);
  });

  it('never drops identical qty+price split fills when each fill has a unique trade_id (GROWW/RENTOMOJO)', () => {
    const trades = [
      // GROWW Buy 150 with duplicate qty+price fills (1, 1, 4, 4, 5, 64, 71)
      { trade_id: 'G1', order_id: 'OG1', tradingsymbol: 'GROWW', transaction_type: 'BUY', quantity: 1, average_price: 231.4, fill_timestamp: '2026-12-04 09:29:20' },
      { trade_id: 'G2', order_id: 'OG1', tradingsymbol: 'GROWW', transaction_type: 'BUY', quantity: 1, average_price: 231.4, fill_timestamp: '2026-12-04 09:29:20' },
      { trade_id: 'G3', order_id: 'OG1', tradingsymbol: 'GROWW', transaction_type: 'BUY', quantity: 4, average_price: 231.4, fill_timestamp: '2026-12-04 09:29:20' },
      { trade_id: 'G4', order_id: 'OG1', tradingsymbol: 'GROWW', transaction_type: 'BUY', quantity: 4, average_price: 231.4, fill_timestamp: '2026-12-04 09:29:20' },
      { trade_id: 'G5', order_id: 'OG1', tradingsymbol: 'GROWW', transaction_type: 'BUY', quantity: 5, average_price: 231.4, fill_timestamp: '2026-12-04 09:29:20' },
      { trade_id: 'G6', order_id: 'OG1', tradingsymbol: 'GROWW', transaction_type: 'BUY', quantity: 64, average_price: 231.4, fill_timestamp: '2026-12-04 09:29:20' },
      { trade_id: 'G7', order_id: 'OG1', tradingsymbol: 'GROWW', transaction_type: 'BUY', quantity: 71, average_price: 231.4, fill_timestamp: '2026-12-04 09:29:20' },
      // Sold all 150 later
      { trade_id: 'G8', order_id: 'OG2', tradingsymbol: 'GROWW', transaction_type: 'SELL', quantity: 150, average_price: 235.0, fill_timestamp: '2026-12-10 12:46:52' },
    ];

    const run1 = reconcileKiteSync({ existingJournals: [], trades, syncDate: '2026-12-23' });
    expect(run1.stats.skippedDuplicates).toBe(0);
    expect(run1.stats.createdOpen).toBe(0);
    expect(run1.stats.createdClosed).toBe(1);
    expect(run1.journals[0].totalBought).toBe(150);
    expect(run1.journals[0].totalSold).toBe(150);
    expect(run1.journals[0].isClosed).toBe(true);

    // Re-importing same trades is 100% idempotent
    const run2 = reconcileKiteSync({ existingJournals: run1.journals, trades, syncDate: '2026-12-23' });
    expect(run2.stats.createdOpen).toBe(0);
    expect(run2.stats.createdClosed).toBe(0);
    expect(run2.stats.mergedIntoOpen).toBe(0);
    expect(run2.stats.skippedDuplicates).toBe(8);
  });

  it('never merges a pre-window historical SELL into a newer Open position (strictly idempotent)', () => {
    const trades = [
      // Pre-window SELL in June (no Buy in window)
      { trade_id: 'PRE1', order_id: 'OPRE', tradingsymbol: 'LAURUSLABS', transaction_type: 'SELL', quantity: 22, average_price: 1367.5, fill_timestamp: '2026-06-01 09:21:55' },
      // New Open BUY in December
      { trade_id: 'NEW1', order_id: 'ONEW', tradingsymbol: 'LAURUSLABS', transaction_type: 'BUY', quantity: 10, average_price: 1500.0, fill_timestamp: '2026-12-18 10:00:00' },
    ];

    const run1 = reconcileKiteSync({ existingJournals: [], trades, syncDate: '2026-12-23' });
    expect(run1.stats.createdOpen).toBe(1);
    expect(run1.stats.skippedOrphanExits).toBe(1);

    // Second import MUST NOT merge June's orphan SELL into December's Open BUY!
    const run2 = reconcileKiteSync({ existingJournals: run1.journals, trades, syncDate: '2026-12-23' });
    expect(run2.stats.createdOpen).toBe(0);
    expect(run2.stats.mergedIntoOpen).toBe(0);
    expect(run2.stats.skippedOrphanExits).toBe(1);
    expect(getJournalOpenQty(run2.journals[0])).toBe(10);
  });

  it('never steals an older historical Buy into a newer Open position when importing a wider date range', () => {
    // Run 1: narrower window has a newer Open Buy on 2026-06-15
    const run1 = reconcileKiteSync({
      existingJournals: [],
      trades: [
        { trade_id: 'B2', order_id: 'O2', tradingsymbol: 'LIQUIDCASE', transaction_type: 'BUY', quantity: 100, average_price: 110, fill_timestamp: '2026-06-15 10:00:00' },
      ],
      excludeEtfs: false,
      syncDate: '2026-12-23',
    });

    // Run 2: wider window adds an earlier April round-trip (Buy 50 @ 100, Sell 50 @ 105 -> +250 profit)
    const run2 = reconcileKiteSync({
      existingJournals: run1.journals,
      trades: [
        { trade_id: 'B1', order_id: 'O1', tradingsymbol: 'LIQUIDCASE', transaction_type: 'BUY', quantity: 50, average_price: 100, fill_timestamp: '2026-04-10 10:00:00' },
        { trade_id: 'S1', order_id: 'O1S', tradingsymbol: 'LIQUIDCASE', transaction_type: 'SELL', quantity: 50, average_price: 105, fill_timestamp: '2026-04-20 10:00:00' },
        { trade_id: 'B2', order_id: 'O2', tradingsymbol: 'LIQUIDCASE', transaction_type: 'BUY', quantity: 100, average_price: 110, fill_timestamp: '2026-06-15 10:00:00' },
      ],
      excludeEtfs: false,
      syncDate: '2026-12-23',
    });

    expect(run2.stats.createdClosed).toBe(1);
    expect(run2.stats.mergedIntoOpen).toBe(0);
    expect(run2.stats.skippedOrphanExits).toBe(0);
    expect(run2.stats.skippedDuplicates).toBe(1);

    const closed = run2.journals.find((j) => j.isClosed);
    const open = run2.journals.find((j) => !j.isClosed);
    expect(closed.realizedPnL).toBeCloseTo(250, 2);
    expect(getJournalOpenQty(open)).toBe(100);
  });
});
