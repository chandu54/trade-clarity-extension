import { describe, it, expect } from "vitest";
import {
  evaluateEarningsAlerts,
  evaluateGttRiskAlerts,
  evaluateStopLossAlert,
  getEffectiveStopLoss,
  getOpenJournalPositions,
} from "../positionAlertService";

describe("positionAlertService", () => {
  it("prefers currentStopLoss over initialStopLoss", () => {
    expect(getEffectiveStopLoss({ initialStopLoss: 96, currentStopLoss: 98 })).toBe(98);
    expect(getEffectiveStopLoss({ initialStopLoss: 96, currentStopLoss: null })).toBe(96);
    expect(getEffectiveStopLoss({ initialStopLoss: null, currentStopLoss: 0 })).toBeNull();
  });

  it("extracts only open journal positions", () => {
    const journals = [
      {
        symbol: "NSE:TCS",
        isClosed: false,
        initialStopLoss: 96,
        transactions: [{ type: "Buy", qty: 10, price: 100 }],
      },
      {
        symbol: "INFY",
        isClosed: true,
        initialStopLoss: 1400,
        transactions: [
          { type: "Buy", qty: 5, price: 1500 },
          { type: "Sell", qty: 5, price: 1550 },
        ],
      },
      {
        symbol: "HDFC",
        isClosed: false,
        transactions: [
          { type: "Buy", qty: 10, price: 1600 },
          { type: "Sell", qty: 10, price: 1620 },
        ],
      },
    ];

    const open = getOpenJournalPositions(journals);
    expect(open).toHaveLength(1);
    expect(open[0].symbol).toBe("TCS");
    expect(open[0].openQty).toBe(10);
    expect(open[0].stopLoss).toBe(96);
  });

  it("detects approaching SL within bufferPct and breached SL below stopLoss", () => {
    const pos = { symbol: "TCS", stopLoss: 96 };

    // Well above SL (no alert)
    expect(evaluateStopLossAlert(pos, 99, 1)).toBeNull();

    // Within 1% above SL (96.8 -> ~0.83% above 96)
    const approaching = evaluateStopLossAlert(pos, 96.8, 1);
    expect(approaching).not.toBeNull();
    expect(approaching.level).toBe("approaching");
    expect(approaching.title).toContain("Approaching SL");

    // At or below SL
    const breached = evaluateStopLossAlert(pos, 95.8, 1);
    expect(breached).not.toBeNull();
    expect(breached.level).toBe("breached");
    expect(breached.title).toContain("SL Hit");
  });

  it("flags GTT mismatch warnings and unprotected open positions", () => {
    const journals = [
      {
        symbol: "RELIANCE",
        isClosed: false,
        transactions: [{ type: "Buy", qty: 20, price: 2800 }],
      },
      {
        symbol: "TCS",
        isClosed: false,
        initialStopLoss: 3800,
        transactions: [{ type: "Buy", qty: 10, price: 4000 }],
      },
    ];

    const alerts = evaluateGttRiskAlerts(journals, ["TCS GTT qty 5 != open qty 10"], "IN");
    expect(alerts).toHaveLength(2);
    expect(alerts[0].title).toBe("GTT Coverage Warning");
    expect(alerts[1].title).toContain("1 Open Position Without SL");
    expect(alerts[1].message).toContain("RELIANCE");
  });

  it("flags upcoming earnings within configured daysAhead window", () => {
    const open = [{ symbol: "INFY" }, { symbol: "TCS" }];
    const quotes = [
      { symbol: "INFY.NS", earningsDaysAway: 2, earningsDate: "2027-01-01" },
      { symbol: "TCS.NS", earningsDaysAway: 7, earningsDate: "2027-01-06" },
      { symbol: "WIPRO.NS", earningsDaysAway: 1, earningsDate: "2026-12-31" },
    ];

    const alerts = evaluateEarningsAlerts(open, quotes, 3, "IN");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].symbol).toBe("INFY");
    expect(alerts[0].title).toContain("Earnings Soon: INFY");
    expect(alerts[0].message).toContain("in 2 days");
  });
});
