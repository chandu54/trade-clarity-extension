/**
 * Native Chrome Notification Service
 * Uses MV3 optional_permissions: ["notifications"] so install/updates are never blocked
 * and all other extension features work cleanly if permission is declined or revoked.
 */

export const ALERT_STATE_KEY = "tc_alert_state";
export const NOTIFICATION_TARGETS_KEY = "tc_notification_targets";
export const NOTIFICATION_HISTORY_KEY = "tc_notification_history";
const MAX_NOTIFICATION_HISTORY = 100;

function getTodayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isNotificationsSupported() {
  return typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);
}

/**
 * Checks whether the optional "notifications" permission is currently granted.
 * Always resolves to false if unavailable or not yet granted.
 */
export async function hasNotificationPermission() {
  if (!isNotificationsSupported()) return false;
  if (typeof chrome.permissions?.contains === "function") {
    try {
      const granted = await new Promise((resolve) => {
        chrome.permissions.contains({ permissions: ["notifications"] }, (res) => {
          if (chrome.runtime?.lastError) {
            resolve(false);
            return;
          }
          resolve(Boolean(res));
        });
      });
      return granted && Boolean(chrome.notifications?.create);
    } catch (_err) {
      return false;
    }
  }
  return Boolean(chrome.notifications?.create);
}

/**
 * Requests optional "notifications" permission. Must be called from a user gesture
 * in an extension page (e.g., Rules modal).
 */
export async function requestNotificationPermission() {
  if (!isNotificationsSupported() || typeof chrome.permissions?.request !== "function") {
    return false;
  }
  try {
    return await new Promise((resolve) => {
      chrome.permissions.request({ permissions: ["notifications"] }, (granted) => {
        if (chrome.runtime?.lastError) {
          resolve(false);
          return;
        }
        resolve(Boolean(granted));
      });
    });
  } catch (_err) {
    return false;
  }
}

export async function getAlertState() {
  if (!isNotificationsSupported() || !chrome.storage?.local) {
    return { sl: {}, earnings: {}, gtt: {}, meta: {} };
  }
  return await new Promise((resolve) => {
    chrome.storage.local.get([ALERT_STATE_KEY], (res) => {
      const raw = res?.[ALERT_STATE_KEY];
      resolve({
        sl: raw?.sl && typeof raw.sl === "object" ? raw.sl : {},
        earnings: raw?.earnings && typeof raw.earnings === "object" ? raw.earnings : {},
        gtt: raw?.gtt && typeof raw.gtt === "object" ? raw.gtt : {},
        meta: raw?.meta && typeof raw.meta === "object" ? raw.meta : {},
      });
    });
  });
}

export async function saveAlertState(state) {
  if (!isNotificationsSupported() || !chrome.storage?.local) return;
  await new Promise((resolve) => {
    chrome.storage.local.set({ [ALERT_STATE_KEY]: state }, () => resolve());
  });
}

async function saveNotificationTarget(notificationId, target) {
  if (!isNotificationsSupported() || !chrome.storage?.local || !notificationId || !target) return;
  const existing = await new Promise((resolve) => {
    chrome.storage.local.get([NOTIFICATION_TARGETS_KEY], (res) => {
      resolve(res?.[NOTIFICATION_TARGETS_KEY] || {});
    });
  });
  // Keep map compact (latest 50 notifications)
  const keys = Object.keys(existing);
  const next = keys.length > 50 ? {} : { ...existing };
  next[notificationId] = target;
  await new Promise((resolve) => {
    chrome.storage.local.set({ [NOTIFICATION_TARGETS_KEY]: next }, () => resolve());
  });
}

export async function consumeNotificationTarget(notificationId) {
  if (!isNotificationsSupported() || !chrome.storage?.local || !notificationId) return null;
  const existing = await new Promise((resolve) => {
    chrome.storage.local.get([NOTIFICATION_TARGETS_KEY], (res) => {
      resolve(res?.[NOTIFICATION_TARGETS_KEY] || {});
    });
  });
  const target = existing[notificationId] || null;
  if (target) {
    delete existing[notificationId];
    await new Promise((resolve) => {
      chrome.storage.local.set({ [NOTIFICATION_TARGETS_KEY]: existing }, () => resolve());
    });
  }
  return target;
}

export async function getNotificationHistory() {
  if (!isNotificationsSupported() || !chrome.storage?.local) return [];
  return await new Promise((resolve) => {
    chrome.storage.local.get([NOTIFICATION_HISTORY_KEY], (res) => {
      const list = res?.[NOTIFICATION_HISTORY_KEY];
      resolve(Array.isArray(list) ? list : []);
    });
  });
}

async function saveNotificationHistory(list) {
  if (!isNotificationsSupported() || !chrome.storage?.local) return;
  const trimmed = Array.isArray(list) ? list.slice(0, MAX_NOTIFICATION_HISTORY) : [];
  await new Promise((resolve) => {
    chrome.storage.local.set({ [NOTIFICATION_HISTORY_KEY]: trimmed }, () => resolve());
  });
}

export async function addNotificationToHistory(entry) {
  if (!entry) return;
  const current = await getNotificationHistory();
  const item = {
    id: entry.id || `hist_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: entry.title || "TradeClarity.market",
    message: entry.message || "",
    category: entry.category || "general",
    symbol: entry.symbol || null,
    url: entry.url || null,
    createdAt: entry.createdAt || Date.now(),
    read: false,
  };
  await saveNotificationHistory([item, ...current]);
  return item;
}

export async function markAllNotificationsRead() {
  const current = await getNotificationHistory();
  if (current.length === 0) return [];
  const next = current.map((item) => (item.read ? item : { ...item, read: true }));
  await saveNotificationHistory(next);
  return next;
}

export async function toggleNotificationRead(id, read = true) {
  if (!id) return [];
  const current = await getNotificationHistory();
  const next = current.map((item) => (item.id === id ? { ...item, read: Boolean(read) } : item));
  await saveNotificationHistory(next);
  return next;
}

export async function deleteNotificationHistoryItem(id) {
  if (!id) return [];
  const current = await getNotificationHistory();
  const next = current.filter((item) => item.id !== id);
  await saveNotificationHistory(next);
  return next;
}

export async function clearNotificationHistory() {
  await saveNotificationHistory([]);
  return [];
}

/**
 * Checks whether a notification is enabled in Rules uiConfig.
 */
export function isNotificationCategoryEnabled(uiConfig = {}, category = null) {
  if (uiConfig?.enableNotifications === false) return false;
  if (!category) return true;
  switch (category) {
    case "sl":
      return uiConfig?.notifyPriceAlerts !== false;
    case "gtt":
      return uiConfig?.notifyGttMismatch !== false;
    case "earnings":
      return uiConfig?.notifyEarningsAlerts !== false;
    case "bulkAi":
      return uiConfig?.notifyBulkAiComplete !== false;
    default:
      return true;
  }
}

/**
 * Determines whether a dedupe entry already fired today for the same signature/level.
 */
export function shouldSkipDedupe(state, category, dedupeKey, signature = "default", todayKey = getTodayKey()) {
  if (!category || !dedupeKey) return false;
  const bucket = state?.[category];
  if (!bucket || typeof bucket !== "object") return false;
  const prev = bucket[dedupeKey];
  if (!prev) return false;
  return prev.date === todayKey && prev.sig === signature;
}

export function markDedupeSent(state, category, dedupeKey, signature = "default", todayKey = getTodayKey()) {
  if (!category || !dedupeKey) return state;
  const next = {
    sl: { ...(state?.sl || {}) },
    earnings: { ...(state?.earnings || {}) },
    gtt: { ...(state?.gtt || {}) },
    meta: { ...(state?.meta || {}) },
  };
  if (!next[category]) next[category] = {};
  next[category][dedupeKey] = {
    sig: signature,
    date: todayKey,
    lastAt: Date.now(),
  };
  return next;
}

/**
 * Logs an alert to the in-app Alerts history (deduped per category/key/signature/day)
 * and also shows a native Chrome desktop notification if optional permission is granted.
 */
export async function sendNotification({
  id,
  title,
  message,
  uiConfig = {},
  category = null,
  dedupeKey = null,
  signature = "default",
  symbol = null,
  url = null,
  bypassRules = false,
}) {
  if (!bypassRules && !isNotificationCategoryEnabled(uiConfig, category)) {
    return { sent: false, desktopSent: false, reason: "disabled_by_rule" };
  }

  let alertState = null;
  const todayKey = getTodayKey();
  if (category && dedupeKey) {
    alertState = await getAlertState();
    if (shouldSkipDedupe(alertState, category, dedupeKey, signature, todayKey)) {
      return { sent: false, desktopSent: false, reason: "deduped" };
    }
  }

  const notificationId = id || `tc_${category || "general"}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // Always log to in-app Alerts history when enabled by Rules (even without desktop permission)
  await addNotificationToHistory({
    id: notificationId,
    title: title || "TradeClarity.market",
    message: message || "",
    category: category || "general",
    symbol,
    url,
  });

  if (category && dedupeKey && alertState) {
    const nextState = markDedupeSent(alertState, category, dedupeKey, signature, todayKey);
    await saveAlertState(nextState);
  }

  const permitted = await hasNotificationPermission();
  if (!permitted || typeof chrome?.notifications?.create !== "function") {
    return { sent: true, id: notificationId, desktopSent: false, reason: "logged_in_app_only" };
  }

  const iconUrl =
    typeof chrome.runtime?.getURL === "function"
      ? chrome.runtime.getURL("app_logo.png")
      : "app_logo.png";

  const created = await new Promise((resolve) => {
    try {
      chrome.notifications.create(
        notificationId,
        {
          type: "basic",
          iconUrl,
          title: title || "TradeClarity.market",
          message: message || "",
          priority: category === "sl" && signature === "breached" ? 2 : 1,
        },
        (createdId) => {
          if (chrome.runtime?.lastError) {
            resolve(null);
            return;
          }
          resolve(createdId || notificationId);
        }
      );
    } catch (_err) {
      resolve(null);
    }
  });

  if (created && (symbol || url)) {
    await saveNotificationTarget(created, { symbol, url });
  }

  return {
    sent: true,
    id: created || notificationId,
    desktopSent: Boolean(created),
    reason: created ? undefined : "desktop_create_failed",
  };
}
