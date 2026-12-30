# TradeClarity User Guide: Mastering Your Swing Trading Routine

**Welcome to TradeClarity!**

TradeClarity is more than just a stock list; it is a **process enforcer**. It is designed to help swing traders move from chaotic, emotional decisions to a structured, data-driven routine. By organizing your watchlists weekly and quantifying your strategy into "Checks," TradeClarity helps you focus only on the highest-quality setups.

---

## 1. Quick Start & Onboarding Steps

Follow this 7-step sequence to set up TradeClarity.market for your trading workflow:

1. **Step 1: Region & Watchlist Setup**
   - Click the region indicator in the header to switch between **US** and **Indian** markets.
   - Go to _Settings > Watchlists_ to create custom watchlists (e.g., "Focus 50", "High Tight Flags") with custom column visibility.

2. **Step 2: Define Criteria & Scoring Parameters**
   - Go to _Settings > Parameters_ to define setup criteria (e.g. RSI, Pattern, Volume Surge). Toggle **"Consider as Check"** and set target ideal values to generate an objective score (e.g. 4/5).
   - Configure _Sectors_, _Tags_, and _Rules_ (RS timeframe, benchmark index).

3. **Step 3: Add & Import Stocks**
   - Click **+ Add Stock** to bulk-paste tickers (e.g. `AAPL, NVDA, MSFT`).
   - Use **TradingView Watchlist Import** with section headers (e.g. `###Technology`) to automatically assign sectors.

4. **Step 4: Evaluate Setups in the Interactive Grid**
   - Sort grid by **Checks Passed** to rank top setups.
   - Monitor auto-fetched metrics (ADR %, Liquidity, Moving Averages, Relative Strength ratings), **Earnings Countdown (<5d)**, and daily trend badges (Advances/Declines).
   - Check **Tradable** on high conviction setups.

5. **Step 5: Set Up Gemini AI Keys & Custom Strategies**
   - Go to _Settings > AI Integration_, enter your Google Gemini API Key (stored 100% locally), and test connection.
   - Customize strategy templates in the **Proprietary Strategy Library** using dynamic variables (`{stocks}`, `{sectors}`).
   - Click the **AI Insights** button for macro watchlist bias summaries, phenomena sector analysis, or single stock deep dives.

6. **Step 6: Execute & Log Trades in the Trading Journal**
   - Record open/closed trades, calculate position risk with the **Position Sizing Calculator**, and auto-import Zerodha/broker executions (.csv/.xlsx).
   - Audit Win Rates, Profit Factors, and R-Multiple performance edge curves.

7. **Step 7: Live TradingView Overlay & Hands-Free Dictation**
   - Use the injected TradeClarity widget directly on TradingView charts.
   - Dictate setups hands-free using `Ctrl+Shift+S`.

8. **Step 8: Zerodha Kite Seamless Watchlist Integration**
   - Open any chart window on Zerodha Kite (`kite.zerodha.com`).
   - Automatically dock your TradeClarity watchlist right beside Kite's chart with full canvas compression (no overlap).
   - View live ADR %, Turnover / Liquidity (💧), Relative Strength ratings (RS 🔥), 10/21/50/200 SMA moving average ribbon, and smart earnings countdown pills (`⚡ TODAY`, `⚡ 2d`, `📅 14d`) in the draggable top header dock.
   - Cycle through setups rapidly using the `↑` / `↓` arrow keys for instant chart switching.

---

## 2. Environment & General Settings

Before adding stocks, you must define _what_ you are looking for. This is how you enforce discipline.

1.  Click **Settings (⚙️)** > **Parameters**.
2.  **Add New Parameter**: Create fields for your technical criteria.
    - _Example 1_: **"Relative Strength"** (Type: Dropdown [A+, A, B, C]).
    - _Example 2_: **"Price > 50SMA"** (Type: Checkbox).
    - _Example 3_: **"Pattern"** (Type: Text).
3.  **The Power of "Checks"**:
    - Check the box **"Consider as Check"**.
    - **Ideal Value**: Define what "Good" looks like (e.g., for a Checkbox, the ideal value is `true`; for Relative Strength, it might be `A+, A`).
    - _Result_: The app will calculate a **"Checks Passed"** score (e.g., 4/5) for every stock, giving you an objective quality score.

---

## 3. The Weekly Workflow

TradeClarity organizes data by **Week**. This prevents stale watchlists and allows you to review past performance.

### 📅 Managing Weeks

- **Week Selector**: Use the dropdown in the top-left to navigate history.
- **New Week**: If you select a future date or click **"Create Current Week"** (when empty), a new watchlist is initialized.
- **Locking History**: Go to **Settings > Editing Rules** to enable "Read-only Previous Weeks". This prevents you from accidentally changing historical data, preserving your trading journal.

### ➕ Adding Stocks

1.  Click **+ Add Stock** in the top right.
2.  **Bulk Add**: Paste a list of comma-separated tickers (e.g., `AAPL, MSFT, TSLA, NVDA`).
3.  Click **Add**.

---

## 4. Custom Watchlists

TradeClarity allows you to organize your stocks into custom watchlists for better focus and segmentation.

### 📋 Creating and Managing Watchlists

- Go to **Settings (⚙️) > Watchlists**.
- **Create**: Enter a name and click "Add" to create a new watchlist.
- **Default Watchlist**: Select the radio button next to a watchlist to make it the default view when you open the app.
- **Edit/Delete**: Rename or delete existing watchlists. _(Note: Deleting a watchlist does not delete the stocks within it, it only removes the grouping)._

### ➕ Assigning Stocks to Watchlists

- **Adding/Importing**: When using **+ Add Stock** (either manually or via TradingView import), you can check the boxes for the specific watchlists you want the stocks added to.
- **Editing**: Click on a stock's symbol in the grid to open the Edit Modal and update its assigned watchlists.

### 🔍 Viewing and Customizing Watchlists

- **Switching Views**: Use the Watchlist dropdown next to the Week Selector (top-left) to toggle between "All Stocks" and your custom watchlists.
- **Per-Watchlist Configuration**: Go to **Settings > Columns** or **Settings > Filters** and change the "Configuration Scope" dropdown at the top. You can define unique visible columns and filters for _each specific watchlist_!

---

## 5. Analyzing & Filtering

Once your stocks are in the grid, it's time to process them.

### 📝 Processing the List

- **Edit Details**: Click on any cell to modify values directly, or click the **Stock Symbol** to open a detailed Edit Modal.
- **Tags**: Hover over a stock symbol and click the small `+` icon to add quick tags like "Earnings Soon" or "Leader".
- **Notes**: Use the Notes column for specific trade plans (e.g., "Buy stop @ 150.50").

### 🔍 Finding the Best Setups

- **Sort**: Click the **"Checks Passed"** column header. Focus your attention on stocks with the highest scores (e.g., 5/5).
- **Filter**:
  - Use the **Filters** bar (top of grid) to show only specific Sectors or Tags.
  - Filter by your custom parameters (e.g., Show only stocks where "Trend" is "Up").
- **Interactive Daily Trend Filters**: Click the **Advances (▲)** or **Declines (▼)** count badges in the grid header to filter the list instantly for stocks that are UP or DOWN today. The list is automatically sorted by the daily percent change, letting you spot momentum leaders immediately. Click the active badge again to clear the filter.
- **Mark as Tradable**: When a stock meets all your criteria, check the **Tradable** box. This is your final "Shortlist."
- **Live Syncing**: When you add new symbols or switch weeks, TradeClarity automatically fetches metrics like ADR and Liquidity in the background. A progress capsule in the header tracks both technical metrics sync and AI processing simultaneously — hover it to see exact progress.
- **VCP Tightness Badges**: Volatility Contraction Pattern tightness is shown inline in the grid as **Tight**, **Moderate**, or **Wide** badges, letting you evaluate base quality at a glance.
- **Multi-Select Dropdown Search**: Filter dropdowns for Sectors, Tags, Patterns, and other multi-value criteria include an embedded live search bar — type to instantly narrow long option lists.
- **Data Freshness**: Check the **"Last synced"** timestamp in the top-left of the grid header. It shows the exact time your technical data was last refreshed from the market.
- **Institutional Technicals (New)**: Both the grid and edit modal now feature a centralized **Moving Average Ribbon**.
  - **Color-Coded Trend**: Green/Emerald badges indicate price is **ABOVE** that MA level; Red/Rose badges indicate price is **BELOW**.
  - **Quick Scan**: Instantly see if a stock is in a "Full Trend" (all 5 badges green) or showing weakness.

---

## 6. Deep View Workspace & Watchlist Grouping

When you click on any stock symbol in the main grid, it opens the **Deep View Workspace** modal. This is a comprehensive workspace designed for in-depth technical analysis and watchlist management without losing your context.

### 📋 Watchlist Sidebar & Grouping Options

On the left side of the workspace, the active watchlist is displayed as a sidebar list. You can customize this list to organize your thoughts:

- **Watchlist Grouping Popover**: Click the **Layers Icon (Group & Categorize)** next to the refresh button. You can group your stocks in the sidebar by **Sector** or **Tag**, or select **None (Flat List)**.
- **Collapsible Groups**: When grouped, each sector or tag section displays a collapsible header with the stock count (e.g. `Tech (5)`). Click the header to expand or collapse the section. Stocks that do not have an assigned category are neatly grouped under an "Unassigned" header at the bottom.
- **Auto-Expansion**: Selecting a stock automatically expands its containing group, highlighting it in the list.
- **Search & Switch**: Use the **Search stock... (Ctrl+K)** input to filter the list and quickly switch tickers. Use the `ArrowUp`/`ArrowDown` or `ArrowLeft`/`ArrowRight` keys to navigate the list, and next/prev buttons in the header for seamless paging.

### ⚙️ Moving Average (MAs) Settings Popover

In the chart control toolbar, you can manage the visibility and style of technical moving averages:

- Click the **Gear Icon (MAs)** trigger to open the settings popover.
- Check/uncheck individual moving averages (e.g. `5-day SMA`, `10-day SMA`, `21-day SMA`, `50-day SMA`, `200-day SMA`) to show or hide them on the chart.
- Change the display color of each line.
- Customize the line weight using the thickness selector (1px to 4px).
- Your styling preferences are stored locally and persist across sessions.

### 📈 Relative Strength (RS) View & Automatic Rules Resolution

TradeClarity automatically evaluates market outperformance for every stock against its benchmark index:

- **Smart Benchmark Auto-Selection**:
  - **India (IN)**: Default benchmark is **Nifty Mid/Smallcap (`^CRSMID`)**.
  - **US (Tech)** (`IT`, `AI Stocks`, `Software`, `Electronics`): Benchmark is **Nasdaq 100 (`^NDX`)**.
  - **US (Non-Tech)**: Benchmark is **S&P 500 (`^GSPC`)**.
- **Rules Configuration**: Go to **Settings > Rules** to configure:
  - **Calculation Timeframe**: `1 Month`, `3 Months` [Default], `6 Months`, or `1 Year`.
  - **Benchmark Preference**: `Smart Auto`, `Main Market Index`, or `Smallcap Index`.
  - **5-Tier Thresholds**: `Very Strong` (> +25%), `Strong` (+15% to +25%), `Neutral` (-3% to +15%), `Weak` (-15% to -3%), and `Very Weak` (< -15%).
- **Interactive Chart Overlay Modes**:
  - **`% Change`**: Plots normalized percentage performance overlay of stock vs benchmark.
  - **`RS Line`**: Plots the Mansfield Relative Strength ratio line with a dashed 0% baseline in its own dedicated bottom sub-pane.

---

## 7. Visual Insights & AI

### 📊 Analytics Dashboard

Click the **Bar Chart Icon** next to the "Analyze" button to open the dashboard.

- **Distributions**: See visual breakdowns of your watchlist by Sector, Tags, and your Custom Parameters.
- **Interactive**: Click a slice of a Pie Chart or a Bar to see exactly which stocks belong to that category.
- **Customize**:
  - **Toggle Charts**: Switch individual widgets between Pie and Bar charts using the small icon in the widget header.
  - **Reorder**: Drag and drop widgets to arrange them by importance.
  - **Visibility**: Use the **Settings (⚙️)** inside the dashboard to hide less relevant metrics.
- **Trend**: View the "Stock Universe Trend" to see if your watchlist size is expanding (bullish) or contracting (bearish) over time.
- **Download Report**: Click the **Download (Arrow Down)** icon in the dashboard header to generate a professional PDF report. This opens your browser's print dialog—select **"Save as PDF"** to keep or share your analysis.

### 🔍 Category Analysis (Deep Dive)

From any chart or list, click a **Category/Sector badge** to open the specialized Category Analysis modal. This provides a professional-grade drill-down into an entire market group.

- **Snapshot Tab**:
  - View a "Bird's Eye" grid of all stocks in the category.
  - Interactive mini-candlestick charts (toggle between 1M, 3M, 6M, and 1Y views).
  - Hover to expand and inspect specific price action.
  - Click any mini-chart to open a full TradingView chart for that symbol.
- **Phenomena Tab (AI Research)**:
  - Generate a professional **Institutional Research Report** for the entire category.
  - **Leadership Tiering**: Identify high-conviction leaders vs. tactical laggards.
  - **Entry Triggers**: Get specific technical catalysts and risk parameters defined by AI.
- **Category Header**:
  - **Adv/Dec Breadth**: Instantly see how many stocks in the group are advancing vs. declining.
  - **Top Picks**: Automatically identifies the performance leaders (Relative Strength) for your selected timeframe.

### 🎯 Phenomena Strategies (Use Cases)

To get the most out of the Deep Research tab, focus on these four professional scenarios:

1. **The Leadership Filter**: When a sector moves, don't buy the whole group. Use Phenomena to identify the **Top 1-2 Leaders** showing the highest "Relative Strength." These usually provide the most profit with the least risk.
2. **The Trap Warning**: If your favorite stock looks like a breakout, but "Phenomena Research" flags the group as **"Structural Weakness,"** be careful. Individual breakouts in weak sectors are "traps" that rarely sustain.
3. **Institutional Accumulation**: Look for "Group Anomalies"—stocks that stay flat or move up while their entire sector is crashing. This "relative resilience" is a massive signal that institutions are buying the dip.
4. **Precision Execution**: Use the **Entry Triggers** in the Decision Matrix to set your alerts. Instead of buying "whenever," buy only when the technical catalyst identified by the AI is triggered.

### ✨ AI Analysis

1.  **Configure**: Go to **Settings > AI Settings** and enter your Google Gemini or OpenAI API Key.
2.  **Analyze**: Click the **✨ Button** next to the week selector.
3.  **Result**: The AI reads your watchlist data and generates a professional summary:
    - **Market Bias**: Are you finding mostly bullish or bearish setups?
    - **Top Sectors**: Where is the money flowing?
    - **Actionable Setups**: Specific stocks that look ready.

### ℹ️ Weekly Summary

Hover over the **"i" icon** next to the week dropdown.

- See a quick health check of your watchlist (e.g., "Bullish" if >50% of stocks pass high checks).
- Compare counts vs. the previous week.

---

## 8. Deep View Workspace & Modular Tools Dock

Click any stock symbol in the interactive grid to open the **Deep View Workspace**. This focused modal provides a candlestick chart, moving average overlays, watchlist grouping, and a non-blocking right-side rail dock for rapid trade analysis.

### 📊 1. Candlestick Charting & Infinity Backfill

- **Interactive Candlestick Charting**: Displays crisp candlestick price action with custom timeframe selectors (1d, 1w, 1m).
- **Moving Average Customization**: Click the **Gear (MAs)** icon to toggle 5, 10, 21, 50, and 200 SMAs/EMAs, customize hex colors, and adjust line thicknesses from 1px to 4px.
- **Infinity Data Backfill**: Continuously scroll left on any chart to dynamically backfill and load older historical price candles on demand.
- **Header Water-Drop Pills**: Displays real-time Average Daily Range (**ADR %**) and Daily Turnover (**Liquidity**) directly in the header ribbon.

### 🎛️ 2. Modular Right Rail Dock

A persistent vertical dock docked cleanly to the right side of the chart gives you instant access to three modular analytical tools without obscuring or blurring the active candlestick chart:

1. **💼 Position Ledger**:
   - Inspect transaction history, open share quantities, average entry cost basis, and current trailing stop-loss levels.
   - For closed positions, reveals locked R-multiples and win/loss performance badges.
2. **✨ AI Micro-Analysis**:
   - Executes institutional single-stock technical analysis powered by Google Gemini.
   - Features animated **Radium motion pulse** feedback around the popover border while analysis is actively processing.
3. **📰 News & Catalysts Radar**:
   - Floating, non-blocking popover overlay displaying real-time company catalysts and breaking market headlines.

### 📰 3. News & Catalysts Radar Engine

- **Strict Chronological Ranking (Newest First)**: Every headline is mathematically sorted in descending order by publication timestamp (`timestamp = pubMs || pubTimestamp`). Breaking developments (e.g. _2h ago_, _12h ago_, _Yesterday_) are guaranteed to appear at the top, preventing stale historical news from pushing breaking catalysts down.
- **Cascading Freshness Filters (`when:14d` → `when:30d`)**: Applies dynamic 14-day recency filters directly into the news query engine. If a less liquid stock has fewer than 2 headlines in 14 days, the engine automatically expands the window to 30 days.
- **Stale Archive Purging**: If recent articles (< 30 days) exist, the engine automatically filters out any article older than 45 days.
- **Word-Boundary Ticker Isolation**: Employs strict word-boundary matching (`\bSYMBOL\b`) to ensure short symbols like `ABB` never match unrelated corporate tickers like AbbVie (`ABBV`) or Abbott Laboratories (`ABT`).
- **Multi-Source Regional Depth**:
  - **Indian Stocks (NSE/BSE)**: Aggregates real-time feeds from _LiveMint, The Economic Times, Moneycontrol, BusinessLine, CNBC-TV18, Univest, and Financial Express_.
  - **US Stocks**: Aggregates top institutional financial media (_Reuters, Bloomberg, Benzinga, Stocktwits, Yahoo Finance_).
- **Instant Background Auto-Fetch**: Opening the news tool automatically fetches fresh headlines in the background with an animated shimmer loading skeleton, caching results locally for instant recall when browsing between stocks.

---

## 9. Data Management

### 💾 Backup & Restore (Full App)

- **Export Backup**: Go to **Export > JSON / Full App Backup**. This saves a single file containing **all** your weeks, settings, and parameters. Save this regularly!
- **Restore**: Go to **Import > JSON / Restore Full Backup**. _Warning: This overwrites current data._

### 📤 Exporting Watchlists (For Trading)

- **TradingView Export (With Sections)**:
  1. Select any watchlist from the **Watchlist** dropdown (or use "All Stocks").
  2. Click **Export > TradingView Export**.
  3. Select your **Group By** preference:
     - **Sector**: Groups stocks under sector headers (e.g. `###AUTO`, `###BANKS`).
     - **Tag**: Groups stocks under tag headers (e.g. `###BREAKOUT`, `###LT LEAD`).
     - **None**: Generates a plain list without section headers.
  4. Click **Download .txt** to export a file ready for TradingView import, or **Copy to Clipboard** to paste directly into TradingView.
- **CSV & JSON Exports**:
  - Click **Export > CSV / All** or **CSV / Filtered** to export structured data.

### 🗑️ Data Purging (Maintenance)

As your database grows over many months, you may want to clean up old data to keep the app performing optimally.

- **Location**: **Settings (⚙️) > Data Management**.
- **Purge Specific Weeks**: Select multiple historical weeks from the list to permanently delete them from the local database.
- **Safety Lock**:
  - You cannot delete the **Current Active Week**.
  - For bulk deletions, you must type a confirmation string (e.g., `delete US data`) to finalize the action.
- **Full Reset**: Use the **Reset All** button in the main header for a complete factory reset (Irreversible).

---

## 10. Configuration Tips

- **Manage Sectors**: Go to **Settings > Sectors** to customize the dropdown list to match your preferred taxonomy.
- **Column Visibility**: Go to **Settings > Columns** to hide parameters you don't need to see in the main grid every day.
- **Tags**: Go to **Settings > Tags** to clean up old tags.

---

### 🚀 Efficiency Hack: The "Sunday Routine"

1.  **Create** the new week.
2.  **Import** your raw scan list (via Bulk Add).
3.  **Sort** by "Checks Passed" (if you imported data) or manually run through the list filling in your Parameters.
4.  **Mark** the best 5-10 stocks as **Tradable**.
5.  **Run AI Analysis** to get a macro view of your list.
6.  **Export** the "Tradable" list to your broker.

---

## 11. TradingView Widget

The TradeClarity Widget allows you to manage your weekly watchlist directly from TradingView.

### 1. Accessing the Widget

- Navigate to any chart on TradingView.
- The **TradeClarity** widget will appear automatically as a floating panel.
- **High-Density Header**: The widget uses a 3-row "Cockpit" layout to maximize your research space:
  - **Row 1**: Branding and Window Controls (Mic, Dashboard Link, Close).
  - **Row 2**: Region Selector (US/IN) and Date/Week Picker.
  - **Row 3**: Active Symbol and **Integrated Technical Ribbon** (MA Status).
- **Symbol Detection**: The widget automatically updates to match the ticker symbol of the chart you are viewing.
- **Trend at a Glance**: Check the 5 technical badges next to the symbol to verify the trend without leaving your chart.

### 2. Interface Controls

- **Minimize/Maximize**: Click the header bar (where the logo and symbol are) to toggle the widget open or closed.
- **Move**: Click and drag the header to reposition the widget anywhere on your screen. The position is saved for your session.

### 3. Managing a Setup

Once the correct symbol is detected, you can input your trade plan:

- **Custom Parameters**: If you have defined custom fields in the Dashboard (like "Entry Price", "Stop Loss", "Strategy"), they will appear here as input fields or dropdowns.
- **Tags**:
  - **Add**: Select from existing tags or type a new tag and press `Enter` (or click `+`).
  - **Remove**: Click the `×` on a tag to remove it.
- **Notes**: Enter your analysis, thesis, or execution plan in the text area.
- **Tradable**: Check the **"Mark as Tradable"** box if this stock meets your criteria for the week.

### 4. Saving

- Click the **"Save to Watchlist"** button.
- A confirmation message will appear.
- The data is instantly saved to your Chrome Storage and will be visible in the main TradeClarity Dashboard.

### Troubleshooting

- **Widget not appearing?**
  - Refresh the TradingView page.
  - Ensure the extension is enabled in Chrome.
- **Symbol not updating?**
  - The widget relies on the document title. Wait for the chart to fully load.
- **Data not saving?**
  - Ensure you have initialized the main Dashboard at least once to set up the data structure.

---

## 12. Zerodha Kite Seamless Watchlist Integration

TradeClarity delivers institutional-grade charting workflows directly inside **Zerodha Kite** (`kite.zerodha.com`). By combining an automated in-chart sidecar watchlist with a floating, draggable metrics dock, you can scan, review, and execute setups on your broker charts without context switching.

### 1. Automatic Activation & Smart Canvas Compression

- **Zero-Setup Activation**: Navigate to any chart on Zerodha Kite (e.g. `https://kite.zerodha.com/markets/ext/chart/...` or `/chart/web/...`). The TradeClarity watchlist panel automatically mounts along the right side of your browser window.
- **Side-by-Side Canvas Compression**: Rather than floating over your candles or blocking Kite's order pad, TradeClarity dynamically compresses the Kite chart container by the exact width of the sidecar. Your charts, candles, drawing tools, and technical indicators remain 100% visible side-by-side.
- **Resizable Width**: Drag the divider handle on the left edge of the sidecar to adjust its width (default: 320px). Your custom width is automatically remembered in your browser across sessions.
- **Collapsible Toggle**: Click the collapse pill (`◀` / `▶`) to slide the watchlist away into a minimal strip whenever you require a full-width chart view.

### 2. Draggable Top Header Metrics Dock & Smart Earnings

A dedicated, draggable metrics dock sits pinned right above your chart in the Kite header, putting critical technical metrics directly into your eye line:

- **Draggable & Persisted**: Drag the grip handle (`⋮⋮`) to position the dock anywhere along the Kite navigation bar. The position coordinates are automatically preserved.
- **Live Price & Change**: Shows real-time symbol name, formatted price in ₹, and color-coded percentage change (+ green / - red).
- **ADR % Volatility**: Instant Average Daily Range percentage (e.g. `ADR 6%`), helping you evaluate volatility expectations before entry.
- **Liquidity & 50-Day Turnover (💧)**: Displays 50-day average daily turnover (e.g. `💧 102.72Cr`), safeguarding you from illiquid traps.
- **Relative Strength vs Benchmark (RS)**: Live RS rating visualized with intuitive flame icons (`🔥🔥 Very Strong`, `🔥 Strong`, `⚖️ Neutral`, `👎 Weak`).
- **Moving Average Multiple Ribbon**: Color-coded 10, 21, 50, and 200 SMA status ribbon for instant multi-timeframe trend verification.
- **Smart Earnings Countdown Pill**:
  - **Imminent (<= 7 days)**: Displays a glowing orange badge with a lightning bolt: `⚡ TODAY` or `⚡ Nov 14 (2d)`.
  - **Upcoming (8 to 45 days)**: Displays cyan calendar pill with countdown: `📅 Nov 28 (16d)`.
  - **Recently Reported (-14 to -1 days)**: Displays `✓ Reported Nov 7` or `✓ Reported 5d ago`.
- **Open in TradeClarity Terminal (↗)**: Click the hyperlinked external icon to instantly open the active stock in the comprehensive TradeClarity web terminal.
- **Minimizable Floating FAB**: Click the minimize button (`—`) to condense the dock into a sleek, glowing circular FAB indicator displaying the active symbol and change %. Click it anytime to restore the full metrics bar.

### 3. Rapid Keyboard Navigation & 1-Click Chart Switching

- **1-Click Symbol Switching**: Click any stock in the sidebar watchlist to instantly change the active Kite chart. The extension resolves the symbol via an internal instrument token map, switching the chart smoothly without a jarring full-page refresh.
- **Arrow Key Flipping (↑ / ↓)**: Press `ArrowUp` or `ArrowDown` to navigate sequentially through every visible stock in your current watchlist. This turns weekend scans and end-of-day watchlist routines into a lightning-fast process.

### 4. Watchlist Filtering, Multi-Mode Grouping & Search

- **Watchlist Selector**: Use the top dropdown to switch between `All Stocks` or any specific custom watchlist created in TradeClarity (e.g. Focus 50, High Tight Flags, Swing Setups).
- **Instant Search Filter**: Filter down visible symbols in real-time by typing in the search box; matches tickers, company names, sectors, and custom tags.
- **Flexible Grouping Options**: Group your watchlist by:
  - **Sector**: Group stocks by industry category (Manufacturing, Technology, Pharma, etc.) with group member counts.
  - **Flag Color**: Group by review color flags for prioritized tiering.
  - **Tag**: Group by technical tags (e.g. IPO Base, VCP, Momentum).
  - **Flat List**: Standard alphabetical or custom-ordered list.
- **Collapsible Groups**: Click group headers to collapse or expand groups on demand.

### 5. Color Flags, Context Menu & Inline Actions

- **TradingView-Style 5-Color Flags**:
  - Click the flag ribbon icon directly on any stock row to instantly apply or toggle your most recently used flag color (Red, Blue, Green, Orange, Purple).
  - Hover over the flag icon to open the floating color palette popover and select a specific color or clear the flag.
- **Institutional Right-Click Context Menu**:
  - Right-click any stock in the list or press hotkeys to open the context menu, styled with crisp, monochrome vector SVG icons matching TradingView dark mode:
    - **Edit Setup in TradeClarity** (`Enter`): Opens the full setup edit modal.
    - **Open in TradeClarity Tab** (`↗`): Opens the stock in the extension dashboard.
    - **Set Flag Color** (`F`): Opens the 5-color palette popover.
    - **Mark as Tradable** (`T`): Toggles high-conviction setup status.
    - **Assign Watchlists** (`W`): Multi-select custom watchlists with instant checkmarks.
    - **Assign Sector** (`S`): Select an existing sector, clear sector, or type a custom sector inline.
    - **Toggle Tags**: Toggle custom technical tags.
    - **Copy Ticker** (`C`): Copies the symbol directly to your clipboard.
    - **Open in TradingView** (`↗`): Opens the chart directly on TradingView.com.
    - **Open in Screener.in** (`📊`): Opens institutional fundamentals on Screener.in.
    - **Remove from Watchlist** (`Del` / `Backspace` or Hover Bin button): Swiftly remove any stock from the watchlist. Hovering over any row reveals a sleek bin icon on the far right end, or simply press `Del` / `Backspace` during keyboard navigation to drop the symbol and advance seamlessly to the next stock.
- **Capture-Phase Keyboard Shortcuts**: All shortcuts (`W`, `S`, `F`, `T`, `C`, `Enter`, `Del`, `Esc`) are registered in the capture phase, guaranteeing they execute cleanly without interference from Kite's native order hotkeys.
- **Hover-Intent Grace Buffer & Click-to-Lock**: A 160ms diagonal hover grace window and invisible hitbox bridges prevent submenus from prematurely closing when moving your cursor to the left, with full click-to-lock support.
- **Accurate % Change Benchmark Calculation**: Intraday price changes are calculated against official exchange previous close benchmarks from Yahoo Finance, ensuring daily % changes match TradingView and NSE benchmarks without timing offsets.
- **Drag-and-Drop Reordering**: Grab the handle (`⋮⋮`) to drag and drop stocks into custom priority order.
- **Inline Quick Add**: Type a symbol into the input field at the bottom of the sidebar to add new ideas on the fly with auto-suggestions.
- **Live Quote Refresh (↻)**: Click the sync button in the panel header to refresh quotes and percentage changes across the entire watchlist.

---

## 13. Market Pulse Guide

The **Market Pulse** dashboard acts as your bird's-eye view of indices and sector performance. Rather than evaluating tickers in isolation, you should first look here to understand the broader market trend, momentum strength, and system risk levels.

### 🖼️ Snapshot (Indices Grid)

A real-time overview of the indices, sector ETFs, or breadth indicators.

- **Mini Candlestick Charts**: Small charts displaying the historical price action of each index. Hover or check the fullscreen layout for details.
- **52-Week Range Bar**: Shows the current position of the index between its yearly low (L) and yearly high (H). A fill ratio near 100% signifies it is trading at or near new yearly highs, indicating potential breakouts.
- **MAs Bar (Moving Averages)**: Five small blocks displaying whether the current price is above (Green/Bullish) or below (Red/Bearish) the **5MA, 10MA, 21MA, 50MA, and 200MA**.
- **Drag and Drop ordering**: Rearrange cards by dragging the drag handle in the upper left corner to sort them based on your monitoring needs.
- **Favorites**: Click the star icon to save indices as favorites. You can sort the screen to show favorites first.
- **Fullscreen Charting**: Click the expand icon to view an interactive chart, switch timeframes from 1d to 5y, see exact moving average values, or click _Analyze ↗_ to open it directly in TradingView.

### 🧠 Intelligence (Market Matrix)

An institutional-grade, detailed breakdown of all index metrics.

- **RS Rating (Relative Strength)**: Measures how strongly the index is outperforming (+) or underperforming (-) the primary benchmark (Nifty 50 in India, S&P 500 in the US) on a rolling timeframe.
- **52W High %**: Distance of the current index price from its 52-week high. 0.0% means it is currently trading at a yearly high.
- **RSI (14)**: Relative Strength Index. Values above 70 indicate an overbought market (vulnerable to consolidation/pullbacks), while values below 30 indicate oversold conditions (potential reversal candidates).
- **Moving Average Deviations (21MA, 50MA, 200MA)**: Percentage distance of the current price from its short, medium, and long-term trendlines. Large deviations highlight overextended markets.
- **Market Phase / Verdict**: The color-coded badge displays the structural phase (e.g. Bullish, Consolidation, Bearish, or Distribution) determined by the alignment of the moving averages and price behavior.

### 🔥 Heatmap (Sector Relative Strength)

A visual relative strength grid of sectors to identify where institutions are rotating capital.

- **Intensity Shading**: Tiled sectors are sorted by daily percent change. Strong gainers are colored in deep green, while strong decliners are shaded deep red.
- **Sector Breadth**: If most tiles are green, it signals strong market-wide participation. If only a few defensive sectors are green, it suggests market caution.

### 📝 Technical Thesis

At the bottom of the Snapshot page, the system displays the **Technical Thesis**. This is an automated analysis summarizing the daily tape, structural trends, leading sectors, and key tactical action plans based on the current matrix data.

---

## 14. Trading Journal Guide

A professional trading journal enforces discipline. Recording your setups, risk-reward parameters, and scaling points prevents impulsive decisions, provides audit trails, and lets you calculate performance stats objectively. Treating trading as a business requires tracking every unit of risk and analyzing your performance parameters over time.

### 📝 Position Ledger (Standard Tab)

The position ledger is your central trade database. It displays all open, closed, scaled, and planned positions in a custom table view.

- **Table Customization**: Click the gear icon next to table columns to customize column visibility, adjust width, and change sorting priority. You can sort by columns to analyze specific trades.
- **Real-time P&L**: Computes floating profit/loss for open positions based on live index price ticks, and locks in realized P&L when a trade status is changed to "Closed".
- **Search & Filter**: Search for trades instantly by symbol or text in notes, and filter trades by status (Open, Closed, Scaled, Planned) or strategies (e.g. Pullback, Breakout).

### 📥 Auto-Importing & Live Syncing Trades (Kite MCP, Console Tradebook & Files)

Quickly populate your journal with zero manual entry using live broker sync or file import:

- **Kite MCP Live Sync (New in v3.5.0)**:
  - Authenticate securely via OAuth 2.1 + PKCE against Zerodha's hosted **Kite MCP** (`mcp.kite.trade`) from **Journal → Import Trades → Kite MCP Live Sync**, the floating **Sync to TradeClarity** pill on `kite.zerodha.com`, or the Watchlist sidecar header.
  - Pulls same-day executed trades (`orders.all_trades`), open positions (`portfolio.positions`), holdings (`portfolio.holdings`), and active GTT stop-loss orders (`gtt.list`).
  - Automatically collapses split exchange fills sharing the same `Order ID`, pairs sell-only/intraday exits against Kite's average cost basis so phantom `₹0`-entry profits are never created, and updates trailing Stop Losses from active GTT orders (single-leg or two-leg OCO).
  - Runs a **silent background auto-sync once every 3 hours** while Kite is open.
- **1-Click Console Tradebook Sync (New in v3.5.0)**:
  - Open `console.zerodha.com/reports/tradebook`, choose your date range, and click the floating **Send Tradebook** button.
  - Fetches every row across all pages **strictly in memory** via Console's authenticated API (zero files saved to your Downloads folder and no `downloads` permission required).
- **Drag & Drop File Upload**: Drag any Zerodha Tradebook, Zerodha Tax P&L Statement, or broker export file (`.xlsx`, `.xls`, `.csv`, `.txt`) directly onto the upload zone, or click to select from your file browser.
- **Smart Cross-Source Deduplication**: Tracks unique `trade_id` and `order_id` values across Console Tradebook and Kite MCP so re-syncing never duplicates trades or re-opens closed positions. Pre-window sells without matching buy cost are safely skipped and reported in the sync toast.
- **Liquid ETFs Header Toggle (New in v3.5.0)**: Cash liquid ETFs (`LIQUIDCASE`, `LIQUIDBEES`, `ICICILIQ`, etc.) are always imported and stored. Use the **Liquid ETFs: OFF / ON** button in the top Journal header bar to instantaneously include or exclude them from P&L, KPIs, and Analytics for your selected date range.
- **Automatic MA Backfill & Expectancy KPI (New in v3.5.0)**: Missing Moving Average ribbons (`5 / 10 / 21 / 50 / 200`) are backfilled automatically in the Journal grid from 1-year daily bars. The **Expectancy · R:R** card highlights **Avg R per trade** alongside payoff ratio, win rate, and net R-multiple.
- **Interactive Preview & Customization**: Review matched positions in a spacious 1280px grid, adjust initial stop loss levels or setup tags inline, and use _Select All_ or _Clear Selection_ controls before saving.

### 📝 Creating & Editing Trades (Form Fields)

When you add a trade or click the edit icon in the ledger, a comprehensive detail form opens:

- **Ticker Symbol**: The stock ticker code representing your trade (e.g. AAPL or RELIANCE).
- **Strategy / Setup**: Select the technical setup or strategy used. Select "Other" to input a custom strategy name.
- **Entry Price & Quantity**: The initial execution price and number of shares/units purchased.
- **Entry Date**: The execution date and time.
- **Stop Loss & Target Price**: Define your defensive exit point (Stop Loss Price or %) and profit goal (Target Price or %).
- **Current / Trailing Stop Loss**: Adjust this field to trace a trailing stop as the stock price moves in your direction, ensuring you lock in profits and protect capital.
- **Position Status**: Define the current state of the trade (Planned, Open, Scaled, Closed).
- **Exit Price & Date**: Input the average exit price and date when closing the position to calculate finalized returns.
- **Entry Thesis & Chart Snapshot**: Document your setup rationale and paste a TradingView chart screenshot URL to log visual technical entry points.
- **Post-Mortem & Reflections**: For closed trades, record key psychological lessons, execution notes, or mistakes to improve future decisions.

### ⚖️ Advanced Position Sizing Calculator

Enforces risk discipline before you click buy. The form contains an automatic sizing calculator:

- **Account Capital & Risk %**: Enter your total trading capital and select the capital risk percentage you want to allocate to this trade (e.g., 0.5%, 1%, 2%, or a custom amount).
- **Quantity & Max Risk Calculation**: Based on the distance between your Entry Price and Stop Loss, the calculator automatically suggests the optimal share quantity to buy, ensuring that if you get stopped out, your loss is strictly limited to your risk percentage (Max Cash Risk).

### ➕ Scale-In & Pyramiding (Multi-Transaction Support)

Professional traders scale their trades. The journal supports managing multiple entries or partial exits under a single position:

- **Scaling Log**: Under the scaling form, log each subsequent addition (scale-in buy) or partial exit (scale-out sell).
- **Average Cost Basis**: The system automatically computes the weighted average entry price and updates the total quantity of active shares in real-time, preventing messy duplicate logs.

### 🖼️ Visual Candlesticks (Snapshot Tab)

A visual overview gallery of open and closed positions.

- **Price Chart Overlays**: Displays positions as mini candlestick charts.
- **Technical Reference Levels**: Plots horizontal reference lines for **Entry Price (Blue)**, **Stop Loss (Red)**, and **Target / Exit Price (Green / Yellow)**.
- **Position Size & Value**: Displays capital deployed and `%` of account capital accurately for both active (open qty × live price) and closed trades (traded qty × entry price).
- **Distance Stats**: Displays real-time percentages indicating how far the current price is from your stop-loss or target, giving you a clear visual of trade progression.

### 📈 Auditing Performance Edge (Analytics Tab)

An analytical dashboard to audit your system edge.

- **Win Rate & Profit Factor**: Win Rate calculates the percentage of closed positions that resulted in profits. Profit Factor is the ratio of gross gains to gross losses. A value above 1.5 indicates a highly profitable strategy.
- **R-Multiple Metrics**: Measures your returns in units of risk (R). A trade that returns 2R means your gain was 2 times your initial dollar risk. The analytics tab aggregates total R-Multiple returns to measure the efficiency of your risk management.
- **Performance Curve**: A line graph charting your account equity over time.
- **Benchmark Comparison**: Plots your equity curve directly against indices (Nifty 50 or S&P 500) to confirm if you are outperforming the market index.

---

## 15. AI Settings & Prompt Library

TradeClarity.market lets you integrate institutional-grade AI analysis (powered securely by the Google Gemini API) directly into your trading workflow. Instead of relying on generic prompts, you can create and manage a proprietary strategy library to dictate exactly how the AI evaluates your watchlists, sectors, and individual setups.

### 🤖 1. General AI Configuration

- **Access**: Open **Settings (⚙️) > AI integration** (at the bottom of the dropdown).
- **Secure API Key**: Enter your Google Gemini API key. For maximum privacy, this key is saved exclusively in your local browser's storage and is never sent to external servers.
- **Connection Testing**: Click **Test Connection** to perform a live diagnostic check. A success status banner will confirm if the API is configured correctly.
- **Model Selection**: Choose between available models:
  - _Gemini 1.5 Flash_: Best for fast, cost-efficient, everyday analysis.
  - _Gemini 1.5 Pro_: Best for premium features, complex logic, and deep reasoning.
  - _Custom Model ID_: You can type in any specific model ID from Google AI Studio.
- **Pro Mode**: Check "Enable Premium Features (Pro Mode)" to activate premium strategy models.

### 📚 2. Proprietary Strategy Library Tabs

The Prompt Library tab organizes your custom AI instructions into three distinct scopes:

1. **Watchlist**: Used when analyzing the weekly watchlist (macro bias, sector flow, SEPA setups).
2. **Phenomena**: Used in the Category Analysis modal to analyze entire sectors (leadership tiering, relative strength decoupling anomalies).
3. **Single Stock**: Used in the Journal Detail view to conduct deep technical and setup research on a single symbol.

### ✍️ 3. Variable Placeholders & Mini Editor

The mini editor allows you to type custom analysis instructions. To inject real-time data from your database, click the variable badges below the text area to insert placeholders:

- **Watchlist Variables**:
  - `{stocks}`: Clean JSON of all active stocks, checks, notes, and tags in the grid.
  - `{sectors}`: A list of sectors present in the current grid.
  - `{tickers}`: A comma-separated list of symbols.
- **Phenomena Variables**:
  - `{category}`: The active sector or category name.
  - `{tickers}`: Comma-separated list of symbols in that category.
- **Single Stock Variables**:
  - `{symbol}` / `{name}`: The stock symbol and company name.
  - `{price}`: The last-traded price.
  - `{sector}`: The assigned sector.
  - `{notes}`: Your manual journal notes or speech-dictated remarks.

### ⚡ 4. Library Operations & Actions

- **Set as Default (🎯)**: Mark any custom or system strategy as the default analyzer for that tab. The system will automatically use the default template when triggering AI actions.
- **Clone / Duplicate (📋)**: Copy any strategy, including system templates, to create a customizable copy without losing the original.
- **Edit / Update (📝)**: Modify prompt names and text inline, with a character counter to monitor length.
- **Delete (🗑️)**: Safely delete custom strategies. Active defaults are protected to prevent accidental deletion.

---

## 16. IPO Master Radar (1-Year Master Record & Discovery)

The **IPO Master Radar** is a specialized institutional discovery terminal dedicated to tracking newly listed public companies over their critical first year of trading history. It bridges official exchange listing calendars with real-time candle hydration to help swing traders identify early Stage 2 breakouts, tight volatility contractions, and emerging institutional market leaders.

### 🎯 1. Overview & 1-Year Horizon

- **Rolling 365-Day Window**: Continuously scans, archives, and tracks every stock listed within the past 365 days.
- **Clean Pipeline**: Filters out legacy listings while keeping high-growth newly public companies on your active radar.
- **Non-Blocking Streaming Hydration**: Automatically fetches and computes technical indicators via background candle hydration with an elegant top progress indicator that leaves the terminal completely responsive.

### 🌐 2. Multi-Region Exchange Support

TradeClarity's IPO Radar operates with separate, country-aware exchange pipelines:

- **India (NSE)**: Direct integration with official National Stock Exchange archives.
  - **Mainboard (EQ)**: Large, established corporate offerings.
  - **SME (SM)**: High-beta small & medium enterprise IPOs, distinguished with color-coded amber badges.
- **United States (NASDAQ & NYSE)**: Direct aggregation across **NASDAQ**, **NYSE**, and **AMEX** exchanges via NASDAQ's unified IPO calendar.
  - **Equity Isolation**: Automatically filters out SPAC warrants (`W`, `WS`), units (`U`, `UN`), and rights, ensuring only tradable common equities appear.
- **Regional Toggle**: Switch between Indian and US markets directly from the top header; data caches and filter sets adapt instantly.

### ⚡ 3. Country-Aware Metrics & Adaptive Sizing

All valuation, price, and turnover metrics automatically render in canonical market standards:

- **Pricing & Daily % Change**: Displayed in **₹** (India) or **$** (US), with emerald/rose daily percent change badges.
- **Listing Day Gain %**: Measures performance on the initial listing day (Day 1 Open vs Day 1 Close). Hovering reveals exact auction opening and closing prices.
- **Return Since Listing %**: Tracks cumulative performance from listing day close to current price.
- **ADR Volatility %**: Average Daily Range percentage over the configured window (default 20 days), measuring typical intraday expansion for position sizing.
- **Daily Turnover / Liquidity**: Multiplies average volume by price to evaluate institutional tradability. Displayed in **₹ Cr / day** (or Lakhs) for India and **$ Millions / day** (or Billions) for US.
- **Adaptive Young IPO Handling**: If a company listed only 4 days ago, ADR and Liquidity automatically calculate across its exact available trading days (e.g. 4d average) rather than distorting figures with zero-padded averages. Tooltips clearly report the exact history window.

### 📊 4. Setup & Pattern Detectors

- **IPO Base**: Identifies stocks forming a compact consolidation base within 15% to 25% of their post-listing highs.
- **Tight VCP**: Volatility Contraction Pattern detector identifying narrowing price swings with volume dry-ups preceding breakouts.
- **Moving Average Ribbon**: Compact visual indicator checking price posture relative to the 10 EMA, 21 EMA, and 50 SMA.

### 🔍 5. Filter Drawer & Free-Form Filtering

- **Free-Form Numeric Inputs**: Type flexible numeric expressions into the ADR Volatility and Liquidity boxes (e.g. `>50`, `20-50`, `<=4`, `>=10`).
- **Series & Exchange Filters**: Toggle between Mainboard and SME for India, or NASDAQ, NYSE, and AMEX for US.
- **Listing Horizon**: Quickly filter by listing age: 30 days (Recent IPOs), 60 days, 180 days, or 365 days.
- **Active Filter Badges**: Every applied filter is visible as an interactive pill at the top of the radar with single-click dismissal (`✕`).

### 📋 6. Pipeline Integration: Tag & Import to Watchlist

- **High-Contrast Selection**: Select individual rows or use the header _Select All_ checkbox.
- **Tag & Import**: Click **+ Tag & Import to Current Week** to immediately copy selected IPOs into your active week's Watchlist tagged as **IPO**.
- **Unified Routine**: Once imported, evaluate setup checklist scores, run custom Gemini AI prompts, and track execution in the Trading Journal.

---

## 🔔 Notifications & Alert Center (v3.6.0)

TradeClarity includes a built-in **Notification Center** accessible from the **bell icon** in the top-right header. It works in the background even when the Journal or dashboard tab is closed (as long as Chrome is open).

### 1. Permissions & Consent
- Notifications use Chrome's **optional permission** (`optional_permissions: ["notifications"]`), so installing or updating the extension never forces notification access.
- Open **Bell Icon → Rules** and click **Allow Notifications** if you want native desktop banners. If declined or toggled off, all other TradeClarity features continue working normally.

### 2. Alert Types You Can Enable
- **Open Position SL Alerts**: Checks open journal positions with an active stop-loss during market hours (**1 / 5 / 15 min** interval; default **5 min**).
  - **Warning Buffer (% above SL)**: Defaults to **1%** (e.g., for a `-5%` SL, alerts around `-4%` drawdown). Increase it to **2%–3%** for earlier heads-up warnings.
  - **Smart Dedupe**: Alerts once per symbol per level per day (`Approaching SL`), and escalates cleanly to **`SL Hit`** if the price crosses your stop-loss.
- **Unprotected Position / GTT Mismatch**: Alerts after Kite MCP or Console Tradebook sync if an open position has no stop-loss set or a GTT quantity mismatch.
- **Upcoming Earnings on Open Positions**: Daily heads-up when an open position reports earnings within your configured **Notify days ahead** window (default **3 days**).
- **Bulk AI Analysis Complete**: Notifies when a long-running background Bulk AI analysis finishes or fails.

### 3. Using the Alerts Feed
- Switch to the **Alerts** tab inside the bell icon modal to review every Chrome notification logged by TradeClarity.
- Alerts are **grouped by day** (`Today`, `Yesterday`, or date) with collapsible headers, **filter pills** (`All`, `Unread`, and category filters), and color-coded category badges.
- Use the **checkmark icon** on each card to toggle **Mark as read / unread**, the **trash icon** to delete a single notification, or **Mark all read** / **Clear all** at the top.
- Deleting an alert card removes it from your visual history without resetting the daily dedupe guard (so tidying your inbox won't re-trigger the same alert 5 minutes later).

### 4. Testing Your Setup
Inside **Bell Icon → Rules**, click **Send Test Alert** to verify your OS/Chrome notification banner immediately.

