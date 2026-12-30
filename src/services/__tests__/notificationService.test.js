import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  clearNotificationHistory,
  deleteNotificationHistoryItem,
  getNotificationHistory,
  hasNotificationPermission,
  isNotificationCategoryEnabled,
  markAllNotificationsRead,
  markDedupeSent,
  sendNotification,
  shouldSkipDedupe,
  toggleNotificationRead,
} from "../notificationService";

describe("notificationService", () => {
  const originalChrome = global.chrome;

  beforeEach(() => {
    const store = {};
    global.chrome = {
      runtime: {
        id: "test-extension-id",
        lastError: null,
        getURL: (p) => `chrome-extension://test/${p}`,
      },
      storage: {
        local: {
          get: (keys, cb) => {
            const out = {};
            (Array.isArray(keys) ? keys : [keys]).forEach((k) => {
              if (k in store) out[k] = store[k];
            });
            cb(out);
          },
          set: (obj, cb) => {
            Object.assign(store, obj);
            cb?.();
          },
        },
      },
      permissions: {
        contains: vi.fn((_perms, cb) => cb(true)),
        request: vi.fn((_perms, cb) => cb(true)),
      },
      notifications: {
        create: vi.fn((id, _opts, cb) => cb(id)),
      },
    };
  });

  afterEach(() => {
    global.chrome = originalChrome;
  });

  it("respects master and category toggles in uiConfig", () => {
    expect(isNotificationCategoryEnabled({}, "sl")).toBe(true);
    expect(isNotificationCategoryEnabled({ enableNotifications: false }, "sl")).toBe(false);
    expect(isNotificationCategoryEnabled({ notifyPriceAlerts: false }, "sl")).toBe(false);
    expect(isNotificationCategoryEnabled({ notifyPriceAlerts: false }, "gtt")).toBe(true);
  });

  it("dedupes notifications per category, key, signature, and day", () => {
    let state = { sl: {}, earnings: {}, gtt: {}, meta: {} };
    expect(shouldSkipDedupe(state, "sl", "IN:TCS", "approaching", "2026-12-30")).toBe(false);

    state = markDedupeSent(state, "sl", "IN:TCS", "approaching", "2026-12-30");
    expect(shouldSkipDedupe(state, "sl", "IN:TCS", "approaching", "2026-12-30")).toBe(true);
    // Escalation from approaching -> breached is NOT deduped
    expect(shouldSkipDedupe(state, "sl", "IN:TCS", "breached", "2026-12-30")).toBe(false);
    // Next day resets dedupe
    expect(shouldSkipDedupe(state, "sl", "IN:TCS", "approaching", "2026-12-31")).toBe(false);
  });

  it("logs in-app history without calling Chrome API when optional permission is not granted", async () => {
    global.chrome.permissions.contains = vi.fn((_perms, cb) => cb(false));
    expect(await hasNotificationPermission()).toBe(false);

    const res = await sendNotification({
      title: "Approaching SL: TCS",
      message: "Test",
      category: "sl",
    });
    expect(res.sent).toBe(true);
    expect(res.desktopSent).toBe(false);
    expect(res.reason).toBe("logged_in_app_only");
    expect(global.chrome.notifications.create).not.toHaveBeenCalled();

    const hist = await getNotificationHistory();
    expect(hist).toHaveLength(1);
    expect(hist[0].title).toBe("Approaching SL: TCS");
  });

  it("sends once per level per day and allows escalation", async () => {
    const first = await sendNotification({
      title: "Approaching SL: TCS",
      message: "Close to SL",
      category: "sl",
      dedupeKey: "IN:TCS",
      signature: "approaching",
      symbol: "TCS",
    });
    expect(first.sent).toBe(true);

    const dup = await sendNotification({
      title: "Approaching SL: TCS",
      message: "Still close",
      category: "sl",
      dedupeKey: "IN:TCS",
      signature: "approaching",
      symbol: "TCS",
    });
    expect(dup.sent).toBe(false);
    expect(dup.reason).toBe("deduped");

    const escalated = await sendNotification({
      title: "SL Hit: TCS",
      message: "Breached SL",
      category: "sl",
      dedupeKey: "IN:TCS",
      signature: "breached",
      symbol: "TCS",
    });
    expect(escalated.sent).toBe(true);
    expect(global.chrome.notifications.create).toHaveBeenCalledTimes(2);
  });

  it("logs sent notifications into history and supports read/delete/clear", async () => {
    const a = await sendNotification({
      title: "Approaching SL: TCS",
      message: "Close to SL",
      category: "sl",
      symbol: "TCS",
    });
    const b = await sendNotification({
      title: "Earnings Soon: INFY",
      message: "In 2 days",
      category: "earnings",
      symbol: "INFY",
    });

    let hist = await getNotificationHistory();
    expect(hist).toHaveLength(2);
    expect(hist[0].id).toBe(b.id);
    expect(hist[0].read).toBe(false);
    expect(hist[1].id).toBe(a.id);

    hist = await markAllNotificationsRead();
    expect(hist.every((item) => item.read)).toBe(true);

    hist = await toggleNotificationRead(a.id, false);
    expect(hist.find((item) => item.id === a.id).read).toBe(false);
    expect(hist.find((item) => item.id === b.id).read).toBe(true);

    hist = await deleteNotificationHistoryItem(b.id);
    expect(hist).toHaveLength(1);
    expect(hist[0].id).toBe(a.id);

    hist = await clearNotificationHistory();
    expect(hist).toHaveLength(0);
  });
});
