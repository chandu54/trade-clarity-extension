import { useEffect, useMemo, useState } from "react";
import Modal from "./Modal";
import {
  clearNotificationHistory,
  deleteNotificationHistoryItem,
  getNotificationHistory,
  hasNotificationPermission,
  markAllNotificationsRead,
  NOTIFICATION_HISTORY_KEY,
  requestNotificationPermission,
  sendNotification,
  toggleNotificationRead,
} from "../services/notificationService";

function formatRelativeTime(timestamp) {
  if (!timestamp) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function getDayKey(timestamp) {
  const d = new Date(timestamp || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDayLabel(dayKey) {
  const todayKey = getDayKey(Date.now());
  const yesterdayKey = getDayKey(Date.now() - 24 * 60 * 60 * 1000);
  if (dayKey === todayKey) return "Today";
  if (dayKey === yesterdayKey) return "Yesterday";
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

const CATEGORY_META = {
  sl: { label: "SL Alert", bg: "rgba(239,68,68,0.14)", darkColor: "#f87171", lightColor: "#dc2626", border: "rgba(239,68,68,0.35)" },
  gtt: { label: "Risk / GTT", bg: "rgba(245,158,11,0.14)", darkColor: "#fbbf24", lightColor: "#b45309", border: "rgba(245,158,11,0.35)" },
  earnings: { label: "Earnings", bg: "rgba(168,85,247,0.14)", darkColor: "#c084fc", lightColor: "#7e22ce", border: "rgba(168,85,247,0.35)" },
  bulkAi: { label: "Bulk AI", bg: "rgba(16,185,129,0.14)", darkColor: "#34d399", lightColor: "#047857", border: "rgba(16,185,129,0.35)" },
  general: { label: "Alert", bg: "rgba(59,130,246,0.12)", darkColor: "#93c5fd", lightColor: "#2563eb", border: "rgba(59,130,246,0.32)" },
};

const TrashMiniIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
  </svg>
);

const CheckIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const ChevronIcon = ({ collapsed }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{
      transform: collapsed ? "rotate(-90deg)" : "rotate(0deg)",
      transition: "transform 0.15s ease",
    }}
  >
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

export default function NotificationsModal({ data, setData, onClose, isOpen }) {
  const enableNotifications = data?.uiConfig?.enableNotifications !== false;
  const notifyPriceAlerts = data?.uiConfig?.notifyPriceAlerts !== false;
  const notifyPriceIntervalMin = Number(data?.uiConfig?.notifyPriceIntervalMin) || 5;
  const notifySlBufferPct = Number(data?.uiConfig?.notifySlBufferPct) || 1;
  const notifyGttMismatch = data?.uiConfig?.notifyGttMismatch !== false;
  const notifyEarningsAlerts = data?.uiConfig?.notifyEarningsAlerts !== false;
  const notifyEarningsDaysAhead =
    typeof data?.uiConfig?.notifyEarningsDaysAhead === "number"
      ? data.uiConfig.notifyEarningsDaysAhead
      : 3;
  const notifyBulkAiComplete = data?.uiConfig?.notifyBulkAiComplete !== false;

  const [activeTab, setActiveTab] = useState("alerts");
  const [filterMode, setFilterMode] = useState("all"); // all | unread | sl | gtt | earnings | bulkAi | general
  const [collapsedDays, setCollapsedDays] = useState({});
  const [history, setHistory] = useState([]);
  const [notifPermGranted, setNotifPermGranted] = useState(true);
  const [notifStatusMsg, setNotifStatusMsg] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    hasNotificationPermission().then((granted) => {
      if (active) setNotifPermGranted(granted);
    });
    getNotificationHistory().then((items) => {
      if (active) setHistory(items);
    });

    const handleStorageChange = (changes, areaName) => {
      if (areaName === "local" && changes?.[NOTIFICATION_HISTORY_KEY]) {
        const nextList = changes[NOTIFICATION_HISTORY_KEY].newValue;
        setHistory(Array.isArray(nextList) ? nextList : []);
      }
    };
    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(handleStorageChange);
    }

    return () => {
      active = false;
      if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(handleStorageChange);
      }
    };
  }, [isOpen]);

  const unreadCount = useMemo(
    () => history.filter((item) => !item.read).length,
    [history]
  );

  const presentCategories = useMemo(() => {
    const set = new Set();
    history.forEach((item) => set.add(item.category || "general"));
    return Array.from(set);
  }, [history]);

  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      if (filterMode === "all") return true;
      if (filterMode === "unread") return !item.read;
      return (item.category || "general") === filterMode;
    });
  }, [history, filterMode]);

  const groupedByDay = useMemo(() => {
    const map = new Map();
    for (const item of filteredHistory) {
      const key = getDayKey(item.createdAt);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    return Array.from(map.entries()).map(([dayKey, items]) => ({
      dayKey,
      label: formatDayLabel(dayKey),
      items,
      unread: items.filter((i) => !i.read).length,
    }));
  }, [filteredHistory]);

  function syncBackgroundNotificationAlarms() {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ action: "SYNC_NOTIFICATION_ALARMS" }).catch(() => {});
    }
  }

  function updateNotificationConfig(key, value) {
    setData({
      ...data,
      uiConfig: {
        ...(data?.uiConfig || {}),
        [key]: value,
      },
    });
    setTimeout(syncBackgroundNotificationAlarms, 50);
  }

  async function handleToggleNotifications(enabled) {
    updateNotificationConfig("enableNotifications", enabled);
    setNotifStatusMsg("");
    if (enabled && !notifPermGranted) {
      const granted = await requestNotificationPermission();
      setNotifPermGranted(granted);
      if (!granted) {
        setNotifStatusMsg("Browser notification permission not granted. Other features continue working normally.");
      }
    }
  }

  async function handleGrantNotificationPermission() {
    setNotifStatusMsg("");
    const granted = await requestNotificationPermission();
    setNotifPermGranted(granted);
    if (granted) {
      setNotifStatusMsg("Notification permission enabled.");
      syncBackgroundNotificationAlarms();
    } else {
      setNotifStatusMsg("Permission declined. You can enable it anytime here.");
    }
  }

  async function handleSendTestNotification() {
    setNotifStatusMsg("");
    let granted = notifPermGranted;
    if (!granted) {
      granted = await requestNotificationPermission();
      setNotifPermGranted(granted);
    }
    if (!granted) {
      setNotifStatusMsg("Permission declined. Allow notifications to send a test alert.");
      return;
    }
    const res = await sendNotification({
      title: "TradeClarity Alert Test",
      message: "Notifications are working! You will get alerts based on your Rules.",
      bypassRules: true,
    });
    if (res.sent) {
      const items = await getNotificationHistory();
      setHistory(items);
      setNotifStatusMsg("Test alert sent and logged in Alerts!");
    } else {
      setNotifStatusMsg("Could not send notification.");
    }
  }

  async function handleMarkAllRead() {
    const next = await markAllNotificationsRead();
    setHistory(next);
  }

  async function handleToggleItemRead(item) {
    const next = await toggleNotificationRead(item.id, !item.read);
    setHistory(next);
  }

  async function handleDeleteItem(id) {
    const next = await deleteNotificationHistoryItem(id);
    setHistory(next);
  }

  async function handleClearAll() {
    const next = await clearNotificationHistory();
    setHistory(next);
    setFilterMode("all");
  }

  function toggleDayCollapse(dayKey) {
    setCollapsedDays((prev) => ({
      ...prev,
      [dayKey]: !prev[dayKey],
    }));
  }

  const isDark =
    data?.theme === "dark" ||
    (typeof document !== "undefined" && document.documentElement?.getAttribute("data-theme") === "dark");

  const secondaryBtnStyle = {
    padding: "5px 11px",
    fontSize: "12px",
    fontWeight: 600,
    borderRadius: "6px",
    border: isDark ? "1px solid rgba(148,163,184,0.32)" : "1px solid #cbd5e1",
    background: isDark ? "rgba(30,41,59,0.55)" : "#f8fafc",
    color: isDark ? "#e2e8f0" : "#1e293b",
    cursor: "pointer",
    boxShadow: "none",
    outline: "none",
  };

  const pillStyle = (active) => ({
    padding: "4px 11px",
    fontSize: "11px",
    fontWeight: 600,
    borderRadius: "999px",
    border: active
      ? isDark
        ? "1px solid rgba(96,165,250,0.55)"
        : "1px solid rgba(37,99,235,0.45)"
      : isDark
        ? "1px solid rgba(148,163,184,0.24)"
        : "1px solid #cbd5e1",
    background: active
      ? isDark
        ? "rgba(59,130,246,0.2)"
        : "rgba(59,130,246,0.12)"
      : isDark
        ? "rgba(30,41,59,0.45)"
        : "#f1f5f9",
    color: active ? (isDark ? "#60a5fa" : "#2563eb") : isDark ? "#e2e8f0" : "#334155",
    cursor: "pointer",
    opacity: active ? 1 : 0.92,
    boxShadow: "none",
    outline: "none",
  });

  const actionIconBtnStyle = {
    border: "none",
    background: "transparent",
    color: isDark ? "#e2e8f0" : "#475569",
    opacity: 0.78,
    cursor: "pointer",
    padding: "5px",
    borderRadius: "6px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    boxShadow: "none",
    outline: "none",
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Notifications & Alert Rules"
      subtitle="View recent Chrome notifications grouped by day or configure alert rules and timing"
      className="rules-modal-large"
    >
      {/* Tabs */}
      <div
        style={{
          display: "flex",
          gap: "8px",
          marginBottom: "10px",
          borderBottom: "1px solid rgba(148,163,184,0.18)",
          paddingBottom: "8px",
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab("alerts")}
          style={{
            padding: "5px 14px",
            fontSize: "13px",
            fontWeight: 600,
            borderRadius: "6px",
            border: "none",
            cursor: "pointer",
            background: activeTab === "alerts" ? (isDark ? "rgba(59,130,246,0.2)" : "rgba(59,130,246,0.12)") : "transparent",
            color: activeTab === "alerts" ? (isDark ? "#60a5fa" : "#2563eb") : isDark ? "#e2e8f0" : "#334155",
            boxShadow: "none",
            outline: "none",
          }}
        >
          Alerts {unreadCount > 0 ? `(${unreadCount})` : history.length > 0 ? `(${history.length})` : ""}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("rules")}
          style={{
            padding: "5px 14px",
            fontSize: "13px",
            fontWeight: 600,
            borderRadius: "6px",
            border: "none",
            cursor: "pointer",
            background: activeTab === "rules" ? (isDark ? "rgba(59,130,246,0.2)" : "rgba(59,130,246,0.12)") : "transparent",
            color: activeTab === "rules" ? (isDark ? "#60a5fa" : "#2563eb") : isDark ? "#e2e8f0" : "#334155",
            boxShadow: "none",
            outline: "none",
          }}
        >
          Rules
        </button>
      </div>

      {activeTab === "alerts" ? (
        <div>
          {history.length > 0 && (
            <>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "10px",
                  gap: "8px",
                  flexWrap: "wrap",
                }}
              >
                <span className="muted small">
                  {history.length} notification{history.length === 1 ? "" : "s"} logged
                  {unreadCount > 0 ? ` · ${unreadCount} unread` : " · All caught up"}
                </span>
                <div style={{ display: "flex", gap: "8px" }}>
                  {unreadCount > 0 && (
                    <button type="button" onClick={handleMarkAllRead} style={secondaryBtnStyle}>
                      Mark all read
                    </button>
                  )}
                  <button type="button" onClick={handleClearAll} style={secondaryBtnStyle}>
                    Clear all
                  </button>
                </div>
              </div>

              {/* Filter Pills */}
              <div
                style={{
                  display: "flex",
                  gap: "6px",
                  flexWrap: "wrap",
                  marginBottom: "12px",
                }}
              >
                <button type="button" onClick={() => setFilterMode("all")} style={pillStyle(filterMode === "all")}>
                  All ({history.length})
                </button>
                <button type="button" onClick={() => setFilterMode("unread")} style={pillStyle(filterMode === "unread")}>
                  Unread ({unreadCount})
                </button>
                {presentCategories.length > 1 &&
                  presentCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setFilterMode(cat)}
                      style={pillStyle(filterMode === cat)}
                    >
                      {CATEGORY_META[cat]?.label || "Alert"}
                    </button>
                  ))}
              </div>
            </>
          )}

          {groupedByDay.length === 0 ? (
            <div
              className="param-row-group rules-group-border"
              style={{ padding: "28px 16px", textAlign: "center" }}
            >
              <div style={{ fontWeight: 600, marginBottom: "4px" }}>
                {history.length === 0 ? "No notifications yet" : "No matching notifications"}
              </div>
              <div className="muted small">
                {history.length === 0
                  ? "Chrome notifications sent by TradeClarity will appear here grouped by day."
                  : "Try switching back to All to see earlier alerts."}
              </div>
            </div>
          ) : (
            <div
              style={{
                maxHeight: "min(330px, 46vh)",
                overflowY: "auto",
                paddingRight: "6px",
              }}
            >
              {groupedByDay.map((group) => {
                const isCollapsed = Boolean(collapsedDays[group.dayKey]);
                return (
                  <div key={group.dayKey} style={{ marginBottom: "10px" }}>
                    {/* Day header */}
                    <button
                      type="button"
                      onClick={() => toggleDayCollapse(group.dayKey)}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "8px 12px",
                        background: isCollapsed
                          ? isDark
                            ? "rgba(30,41,59,0.72)"
                            : "#f1f5f9"
                          : isDark
                            ? "rgba(15,23,42,0.92)"
                            : "rgba(248,250,252,0.96)",
                        border: isDark ? "1px solid rgba(148,163,184,0.2)" : "1px solid #e2e8f0",
                        borderRadius: "8px",
                        marginBottom: isCollapsed ? "0" : "8px",
                        color: isDark ? "#f1f5f9" : "#0f172a",
                        cursor: "pointer",
                        fontSize: "12px",
                        fontWeight: 700,
                        boxShadow: "none",
                        outline: "none",
                        position: "sticky",
                        top: 0,
                        zIndex: 2,
                        backdropFilter: "blur(6px)",
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                        <ChevronIcon collapsed={isCollapsed} />
                        <span>{group.label}</span>
                        {isCollapsed && (
                          <span className="muted small" style={{ fontWeight: 400 }}>
                            (Click to expand)
                          </span>
                        )}
                      </span>
                      <span className="muted small" style={{ fontWeight: 500 }}>
                        {group.items.length} alert{group.items.length === 1 ? "" : "s"}
                        {group.unread > 0 ? ` · ${group.unread} unread` : ""}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div>
                        {group.items.map((item) => {
                          const cat = CATEGORY_META[item.category] || CATEGORY_META.general;
                          return (
                            <div
                              key={item.id}
                              style={{
                                padding: "10px 12px",
                                marginBottom: "8px",
                                borderRadius: "8px",
                                border: isDark ? "1px solid rgba(148,163,184,0.18)" : "1px solid #e2e8f0",
                                display: "flex",
                                alignItems: "flex-start",
                                justifyContent: "space-between",
                                gap: "12px",
                                flexShrink: 0,
                                background: item.read
                                  ? isDark
                                    ? "rgba(15,23,42,0.35)"
                                    : "#f8fafc"
                                  : isDark
                                    ? "rgba(59,130,246,0.09)"
                                    : "rgba(59,130,246,0.06)",
                                borderLeft: item.read
                                  ? isDark
                                    ? "1px solid rgba(148,163,184,0.18)"
                                    : "1px solid #e2e8f0"
                                  : "3px solid #3b82f6",
                                opacity: item.read ? 0.8 : 1,
                              }}
                            >
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                                  <strong style={{ fontSize: "13px" }}>{item.title}</strong>
                                  <span
                                    style={{
                                      fontSize: "10px",
                                      fontWeight: 600,
                                      padding: "1px 7px",
                                      borderRadius: "999px",
                                      background: cat.bg,
                                      color: isDark ? cat.darkColor : cat.lightColor,
                                      border: `1px solid ${cat.border}`,
                                    }}
                                  >
                                    {cat.label}
                                  </span>
                                  <span className="muted small" style={{ marginLeft: "auto" }}>
                                    {formatRelativeTime(item.createdAt)}
                                  </span>
                                </div>
                                {item.message && (
                                  <div className="muted small" style={{ marginTop: "4px", lineHeight: 1.45, wordBreak: "break-word" }}>
                                    {item.message}
                                  </div>
                                )}
                              </div>

                              <div style={{ display: "inline-flex", alignItems: "center", gap: "2px", flexShrink: 0 }}>
                                <button
                                  type="button"
                                  onClick={() => handleToggleItemRead(item)}
                                  title={item.read ? "Mark as unread" : "Mark as read"}
                                  aria-label={item.read ? `Mark ${item.title} as unread` : `Mark ${item.title} as read`}
                                  style={{
                                    ...actionIconBtnStyle,
                                    color: item.read ? "#60a5fa" : "inherit",
                                  }}
                                >
                                  <CheckIcon />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteItem(item.id)}
                                  title="Delete notification"
                                  aria-label={`Delete ${item.title}`}
                                  style={actionIconBtnStyle}
                                >
                                  <TrashMiniIcon />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="param-row-group rules-group-border">
          <div className="param-row no-border no-radius">
            <div>
              <strong>Enable Browser Notifications & Alerts</strong>
              <div className="muted small">
                Show native desktop alerts based on the rules configured below.
              </div>
            </div>

            <label className="switch">
              <input
                type="checkbox"
                checked={enableNotifications}
                onChange={(e) => handleToggleNotifications(e.target.checked)}
              />
              <span className="slider" />
            </label>
          </div>

          {enableNotifications && (
            <div className="rs-rules-panel">
              {!notifPermGranted && (
                <div className="flex-row-center-gap-2" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
                  <span className="label-small-muted">
                    Notification access is optional. Allow it to receive native Chrome alerts.
                  </span>
                  <button
                    type="button"
                    onClick={handleGrantNotificationPermission}
                    style={secondaryBtnStyle}
                  >
                    Allow Notifications
                  </button>
                </div>
              )}

              <div className="param-row no-border no-radius" style={{ padding: "6px 0" }}>
                <div>
                  <strong>Open Position SL Alerts</strong>
                  <div className="muted small">
                    Check open positions with a stop-loss during market hours (once per level per day).
                  </div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={notifyPriceAlerts}
                    onChange={(e) => updateNotificationConfig("notifyPriceAlerts", e.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>

              {notifyPriceAlerts && (
                <div className="rs-rules-row-2col">
                  <div className="rs-rules-field">
                    <label className="rs-rules-label">Refresh Interval</label>
                    <select
                      value={notifyPriceIntervalMin}
                      onChange={(e) => updateNotificationConfig("notifyPriceIntervalMin", parseInt(e.target.value, 10) || 5)}
                      className="rs-rules-select"
                    >
                      <option value={1}>Every 1 minute</option>
                      <option value={5}>Every 5 minutes (Recommended)</option>
                      <option value={15}>Every 15 minutes</option>
                    </select>
                  </div>

                  <div className="rs-rules-field">
                    <label className="rs-rules-label">Warning Buffer (% above SL)</label>
                    <input
                      type="number"
                      min="0.1"
                      max="10"
                      step="0.1"
                      value={notifySlBufferPct}
                      onChange={(e) => updateNotificationConfig("notifySlBufferPct", Math.max(0.1, parseFloat(e.target.value) || 1))}
                      className="compact-number-input"
                    />
                  </div>
                </div>
              )}

              <div className="param-row no-border no-radius" style={{ padding: "6px 0" }}>
                <div>
                  <strong>Unprotected Position / GTT Mismatch</strong>
                  <div className="muted small">
                    Alert after sync if an open position has no SL or a GTT quantity mismatch.
                  </div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={notifyGttMismatch}
                    onChange={(e) => updateNotificationConfig("notifyGttMismatch", e.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>

              <div className="param-row no-border no-radius" style={{ padding: "6px 0" }}>
                <div>
                  <strong>Upcoming Earnings on Open Positions</strong>
                  <div className="muted small">
                    Daily heads-up when an open position reports earnings soon.
                  </div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={notifyEarningsAlerts}
                    onChange={(e) => updateNotificationConfig("notifyEarningsAlerts", e.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>

              {notifyEarningsAlerts && (
                <div className="flex-row-center-gap-2">
                  <span className="label-small-muted">Notify days ahead:</span>
                  <input
                    type="number"
                    min="1"
                    max="14"
                    value={notifyEarningsDaysAhead}
                    onChange={(e) => updateNotificationConfig("notifyEarningsDaysAhead", Math.max(1, parseInt(e.target.value, 10) || 3))}
                    className="compact-number-input"
                  />
                </div>
              )}

              <div className="param-row no-border no-radius" style={{ padding: "6px 0" }}>
                <div>
                  <strong>Bulk AI Analysis Complete</strong>
                  <div className="muted small">
                    Notify when a background Bulk AI run finishes or fails.
                  </div>
                </div>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={notifyBulkAiComplete}
                    onChange={(e) => updateNotificationConfig("notifyBulkAiComplete", e.target.checked)}
                  />
                  <span className="slider" />
                </label>
              </div>

              <div className="flex-row-center-gap-2" style={{ justifyContent: "space-between", flexWrap: "wrap", paddingTop: "6px" }}>
                <span className="muted small">{notifStatusMsg}</span>
                <button
                  type="button"
                  onClick={handleSendTestNotification}
                  style={secondaryBtnStyle}
                >
                  Send Test Alert
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="modal-footer">
        <button className="btn-outline" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
