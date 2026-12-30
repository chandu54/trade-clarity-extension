import { useState, useRef, useEffect } from "react";
import { isMarketOpenForCountry } from "../utils/yahooFinanceMap";
import { subscribeAutomationState, getActiveRunningAutomation } from "../services/automation/automationStateStore";
import { getNotificationHistory, NOTIFICATION_HISTORY_KEY } from "../services/notificationService";

const MENU_ITEMS = [
  {
    label: "Parameters",
    title: "Define stock metrics, input types, and ideal values used for analysis",
    key: "params",
  },
  {
    label: "Filters",
    title: "Choose which parameters, sectors, and flags can be used to filter stocks",
    key: "filter",
  },
  {
    label: "Columns",
    title: "Control which columns appear in the grid and their order",
    key: "columns",
  },
  {
    label: "Watchlists",
    title: "Create and manage custom watchlists",
    key: "watchlists",
  },
  {
    label: "Sectors",
    title: "Add, edit, or organize stock sectors used across the app",
    key: "sectors",
  },
  {
    label: "Tags",
    title: "Manage global tags for stocks",
    key: "tags",
  },
  {
    label: "Rules",
    title: "Set rules for editing data across weeks and lock previous entries",
    key: "rules",
  },
  {
    label: "Automations",
    title: "Run automated scanning, hydration, and watchlist preparation workflows",
    key: "automation",
  },
  {
    label: "Data management",
    title: "Delete active weeks and completely purge associated country data",
    key: "data_management",
  },
];

const USFlag = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480" className="flag-icon">
    <path fill="#bd3d44" d="M0 0h640v480H0" />
    <path stroke="#fff" strokeWidth="37" d="M0 55h640M0 129h640M0 203h640M0 277h640M0 351h640M0 425h640" />
    <path fill="#192f5d" d="M0 0h364.8v258.5H0" />
    <path fill="#fff" d="M65 35l13 42-35-26h44L52 77z" />
  </svg>
);

const INFlag = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600" className="flag-icon">
    <path fill="#f93" d="M0 0h900v200H0z" />
    <path fill="#fff" d="M0 200h900v200H0z" />
    <path fill="#138808" d="M0 400h900v200H0z" />
    <circle cx="450" cy="300" r="80" fill="none" stroke="#000080" strokeWidth="20" />
  </svg>
);

const FLAGS = {
  US: USFlag,
  IN: INFlag,
};

const SunIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="sun-icon">
    <circle cx="12" cy="12" r="5"></circle>
    <line x1="12" y1="1" x2="12" y2="3"></line>
    <line x1="12" y1="21" x2="12" y2="23"></line>
    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
    <line x1="1" y1="12" x2="3" y2="12"></line>
    <line x1="21" y1="12" x2="23" y2="12"></line>
    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
  </svg>
);

const MoonIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="moon-icon"
  >
    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path>
  </svg>
);

const FullscreenExpandIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="header-icon">
    <polyline points="15 3 21 3 21 9" />
    <polyline points="9 21 3 21 3 15" />
    <line x1="21" y1="3" x2="14" y2="10" />
    <line x1="3" y1="21" x2="10" y2="14" />
  </svg>
);

const FullscreenCompressIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="header-icon">
    <polyline points="4 14 10 14 10 20" />
    <polyline points="20 10 14 10 14 4" />
    <line x1="14" y1="10" x2="21" y2="3" />
    <line x1="10" y1="14" x2="3" y2="21" />
  </svg>
);

const BookIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="header-icon">
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
  </svg>
);

const BellIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="header-icon">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </svg>
);

const BellOffIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="header-icon" style={{ opacity: 0.6 }}>
    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
    <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
    <path d="M18 8a6 6 0 0 0-9.33-5" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);

export default function Header({ activeTab, onTabChange, onOpenModal, _onClearAll, onManageTags, onManageWatchlists, theme, onToggleTheme, isFullscreen, onToggleFullscreen, onShowSettings, onShowUserGuide, onShowNotifications, notificationsEnabled = true, country, setCountry }) {
  const [open, setOpen] = useState(false);
  const [regionOpen, setRegionOpen] = useState(false);
  const [activeAutomation, setActiveAutomation] = useState(getActiveRunningAutomation);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const menuRef = useRef(null);
  const regionRef = useRef(null);

  useEffect(() => {
    const unsubscribe = subscribeAutomationState(() => {
      setActiveAutomation(getActiveRunningAutomation());
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;
    const updateCount = (list) => {
      if (!active) return;
      const count = Array.isArray(list) ? list.filter((item) => !item?.read).length : 0;
      setUnreadAlerts(count);
    };
    getNotificationHistory().then(updateCount);

    const handleStorageChange = (changes, areaName) => {
      if (areaName === "local" && changes?.[NOTIFICATION_HISTORY_KEY]) {
        updateCount(changes[NOTIFICATION_HISTORY_KEY].newValue);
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
  }, []);

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOpen(false);
      }
      if (regionRef.current && !regionRef.current.contains(e.target)) {
        setRegionOpen(false);
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const handleMenuClick = (modalKey) => {
    setOpen(false);
    if (modalKey === "tags") {
      onManageTags();
    } else if (modalKey === "watchlists") {
      onManageWatchlists();
    } else {
      onOpenModal(modalKey);
    }
  };

  const CurrentFlag = FLAGS[country] || USFlag;

  return (
    <div className="header">
      <div className="header-title">
        <div className="brand-lockup">
          <h2 className="app-name" onClick={() => window.location.reload()}>
            <span className="brand-primary">TradeClarity</span>
            <span className="brand-dot">.</span>
            <span className="brand-secondary">market</span>
          </h2>
          <span className="app-tagline-v2">Your disciplined path to smarter trades</span>
        </div>
      </div>

      <div className="header-tabs">
        {[
          { id: 'watchlists', label: 'Watchlists' },
          { id: 'market-pulse', label: 'Market Pulse' },
          { id: 'screener', label: 'IPO Radar' },
          { id: 'journal', label: 'Journal' }
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => onTabChange(tab.id)}
            className={`header-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="header-actions">
        {activeAutomation && (
          <div
            className="header-automation-capsule"
            onClick={() => onOpenModal("automation")}
            title={`Automation in progress: ${activeAutomation.statusText || 'Running...'} - Click to view`}
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
            </span>
            <span>⚡ {activeAutomation.taskId === 'chartink_scanner' ? 'Chartink' : 'IPO Prep'}: {activeAutomation.pct}%</span>
          </div>
        )}

        <div className="header-group system-controls">
          <div className="region-selector-v2" ref={regionRef}>
            <button
              className={`region-trigger ${isMarketOpenForCountry(country) ? 'market-open' : 'market-closed'}`}
              onClick={() => setRegionOpen(!regionOpen)}
              title={
                isMarketOpenForCountry(country)
                  ? `${country === 'IN' ? 'India (NSE/BSE)' : 'United States (NYSE/NASDAQ)'} - Market Open`
                  : `${country === 'IN' ? 'India (NSE/BSE)' : 'United States (NYSE/NASDAQ)'} - Market Closed`
              }
            >
              <CurrentFlag />
              <span className="region-label">{country}</span>
              <span className={`market-status-dot-inline ${isMarketOpenForCountry(country) ? 'open' : 'closed'}`} />
              <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className={`chevron-icon ${regionOpen ? "open" : ""}`}>
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            {regionOpen && (
              <div className="action-dropdown shadow region-menu">
                <div className="dropdown-header">Select Region</div>
                {Object.entries(FLAGS).map(([code, FlagComponent]) => (
                  <button key={code} className="dropdown-item" onClick={() => { setCountry(code); setRegionOpen(false); }}>
                    <FlagComponent />
                    <span>{code === "US" ? "United States" : "India"}</span>
                    {country === code && <span className="check-mark">✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div
            className="theme-toggle"
            onClick={onToggleTheme}
            title={theme === "dark" ? "Switch to Light Theme (Alt + T)" : "Switch to Dark Theme (Alt + T)"}
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </div>

          <div
            className="theme-toggle fullscreen-toggle"
            onClick={onToggleFullscreen}
            title={isFullscreen ? "Exit Full Screen (Alt + F)" : "Full Screen Mode (Alt + F)"}
          >
            {isFullscreen ? <FullscreenCompressIcon /> : <FullscreenExpandIcon />}
          </div>
        </div>

        <div className="header-divider" />

        <div className="header-group app-tools">
          <button
            className="nav-icon-btn"
            onClick={onShowUserGuide}
            title="User Guide"
          >
            <BookIcon />
            <span>Guide</span>
          </button>

          <button
            className="nav-icon-btn"
            onClick={onShowNotifications}
            title={notificationsEnabled ? "Notifications & Alert Rules (On)" : "Notifications & Alert Rules (Off)"}
            aria-label="Notifications & Alert Rules"
            style={{ position: "relative" }}
          >
            {notificationsEnabled ? <BellIcon /> : <BellOffIcon />}
            {unreadAlerts > 0 && (
              <span
                style={{
                  position: "absolute",
                  top: "2px",
                  right: "2px",
                  minWidth: "15px",
                  height: "15px",
                  padding: "0 4px",
                  borderRadius: "999px",
                  background: "#ef4444",
                  color: "#fff",
                  fontSize: "9px",
                  fontWeight: 700,
                  lineHeight: "15px",
                  textAlign: "center",
                }}
              >
                {unreadAlerts > 99 ? "99+" : unreadAlerts}
              </span>
            )}
          </button>

          <div className="settings-wrapper" ref={menuRef}>
            <button
              className="settings-cta"
              onClick={() => setOpen((o) => !o)}
              title="Settings (Alt + S)"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="header-icon">
                <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <span>Settings</span>
            </button>

            {open && (
              <div className="action-dropdown shadow">
                {MENU_ITEMS.map(({ label, title, key }) => (
                  <button
                    key={key}
                    className="dropdown-item"
                    title={title}
                    onClick={() => handleMenuClick(key)}
                  >
                    {label}
                  </button>
                ))}
                <li className="divider" />
                <button
                  className="dropdown-item"
                  onClick={() => {
                    setOpen(false);
                    onShowSettings();
                  }}
                >
                  ⚙ AI integration
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
