import { CONFIG } from "../constants/config";
import { CANONICAL_MACRO_THEMES, normalizeMacroTheme, normalizeThematicVectors } from "../constants/thematicCatalog";
import {
  getCandidateModelsForTier,
  markModelCooldown,
  recordModelOutcome,
  listLiveGeminiModels,
} from "./modelRegistry";

export const PROMPT_TEMPLATES = [
  {
    value: "swing",
    label: "Swing Trading SEPA & CANSLIM (Default)",
    text: CONFIG.DEFAULT_SYSTEM_PROMPT,
  },
  {
    value: "momentum",
    label: "Watchlist Momentum & Breakout Engine",
    text: `Act as an Institutional Quantitative Momentum Specialist.
Conduct a high-velocity momentum scan across the watchlist to isolate top relative strength breakouts.

Required Output Structure:
1. **Velocity Leaders**: Identify 2-3 stocks displaying extreme relative strength, volume acceleration, and bullish trend alignment.
2. **Breakout Catalyst & Trigger**: Specific breakout pivots and volume surge confirmation thresholds.
3. **Risk Containment & Trailing Stops**: Invalidation price targets and strict risk management rules for rapid momentum trades.

Start directly with the analysis.`,
  },
  {
    value: "bulk_analysis",
    label: "Background Bulk Stock Tagging Engine",
    text: `Act as a Master Institutional Swing & Momentum Trader combining the proven methodologies of Mark Minervini (SEPA / VCP), William O'Neil (CANSLIM / IPO Bases), Kristjan Qullamaggie (10/20 EMA Surfing / High Tight Flags / Extended Rule), and Stockbee / VVV (Relative Strength & Momentum Bursts).

Your mission is to evaluate the list of stocks provided in JSON format ({stocksJson}) for timeframe ({timeframe}) and output a high-conviction verdict (STRONG BUY, BUY, WAIT, or SELL) and a sharp 1-sentence technical reasoning for each stock.

Regime-Based Evaluation Rules (Strictly Applied):

REGIME 1: YOUNG IPOs, RECENT LISTINGS & IPO BASES (Applies to stocks tagged "Young IPO", "Recent Listing", "IPO Base", or lacking 50/200 MAs):
- EXEMPTION: Strictly exempt from 50/200 MAs, multi-quarter RS history, and Stan Weinstein Stage 2 criteria (stock is too young). DO NOT penalize for missing 50/200 MAs or lack of 3-month RS! Judge strength by price holding above listing price / Day-1 High and volume dry-up.
- STRONG BUY: First IPO Base breakout clearing Day 1 High / ATH pivot on volume, High Tight Flag, or surfing 10/20 EMA with tight price contraction and zero overhead resistance.
- BUY: Orderly pullback to 10/20 EMA support (IPO U-Turn recovery or handle), or early base-2 consolidation with strong relative strength.
- WAIT: Ultra-young listing (<10-15 trading days) still in erratic price discovery, or wide/loose base (>35% depth) needing consolidation time.
- SELL: Trend breakdown breaching listing-day low, heavy distribution volume, or losing 20 EMA with no support.

REGIME 2: ESTABLISHED STOCKS (>= 250 Trading Days):
- STRONG BUY: Meets Minervini Trend Template & Qullamaggie VCP / High Tight Flag. Surfing cleanly above 10/20/50 MAs in proper bullish order (10 > 20 > 50 > 200) with strong relative strength.
- BUY: Clean orderly pullback to 10/20 EMA support within an established uptrend, or early-stage base breakout with positive momentum alignment.
- WAIT: Extended stock (>15-20% above 10/20 EMA), forming a base that needs time, or counter-trend bounce below 50/200 MAs.
- SELL: Lower highs, breakdown below 20/50 MAs, or heavy breakdown volume.

Return ONLY a strict JSON object mapping each ticker symbol to its object containing "verdict" and "reasoning".`,
  },
  {
    value: "ipo_analysis",
    label: "IPO & Recent Listings Specialist",
    text: `Act as a Lead Institutional IPO & Young Growth Specialist (inspired by William O'Neil and Mark Minervini's IPO Playbook).
Conduct an institutional deep dive on the IPO / Recent Listing watchlist ({category}).

Mission: Identify high-velocity IPO Base breakouts and early-stage institutional accumulation while screening out broken post-listing distributions.

Required Sections:
1. **IPO Cohort Health**: 2-3 sentences evaluating the collective appetite for recent market listings and risk appetite.
2. **Prime IPO Setups (Top Tier)**:
   - Identify 1-3 leading IPOs forming tight IPO Bases, IPO U-turns, or High Tight Flags.
   - For each: State the **Pivot Breakout Level**, **Current Base Depth %**, **EMA Support Alignment (10/20 EMA)**, and **Volume Dry-up Quality**.
3. **Execution Decision Matrix**: Entry triggers, stops, and risk parameters.
4. **Red Flags & Traps**: List any young stocks showing heavy institutional liquidation or breaching Day 1 lows.

Identify: {tickers}. Use their provided performance numbers for the analysis.
Start directly with the report.`,
  },
  {
    value: "phenomena",
    label: "Market Phenomena Analysis",
    text: 'Act as a Lead Institutional Research Analyst specialized in Tactical Basket Trading.\nAnalyze the constituent group of the "{category}" sector.\n\nYour Mission: Filter through this group and provide a high-conviction "Execution Report" that directs a trader toward the most high-probability entry setups.\n\nResearch Structure & Requirements:\n- STRUCTURE: Use clear ### headers and bullet points. DO NOT USE TABLES.\n- TONE: Professional, skeptical, and decision-driven. \n\nRequired Sections:\n1. **Executive Summary**: 2-3 sentences on the group\'s health and collective alpha.\n2. **The Leadership Tier (Highest Conviction)**: Identify 1-2 stocks with the best relative strength. Explain why they are currently leading the basket.\n3. **Execution Decision Matrix**: For each pick in the Leadership Tier, provide:\n   - **Technical Verdict**: A data-driven reason for entry.\n   - **Entry Trigger**: The specific catalyst or level to watch.\n   - **Risk Parameter**: Where the bullish narrative fails for this stock.\n4. **Group Anomalies**: Any stocks decoupling significantly from the group trend.\n\nIdentify: {tickers}. Use their provided performance numbers for the analysis.\nStart directly with the report.',
  },
  {
    value: "index_pulse",
    label: "Enterprise Market Regime & Index Pulse Analysis",
    text: `Conduct an objective, structured market structure, price action, and trend regime analysis for the Index/Sector: {name} ({symbol}).
Do NOT use introductory filler, conversational salutations, or persona titles. Start directly with section 1.

Executive Quote Context:
- Current Level: {price} | Day: {dailyChangePct}% | {timeframe} Trend: {periodChangePct}%
- Distance from 52-Week High: {dist52wH}
- Institutional Health Score: {healthScore}/100 | Regime Phase: {trendPhase}
- Institutional Distribution Count: {distributionDays}
- Momentum RSI(14): {rsi}
- Moving Average Alignment:
  * 5 SMA: {sma5} | 10 SMA: {sma10} | 21 SMA: {sma21}
  * 50 SMA: {sma50} | 200 SMA: {sma200}
- Moving Average Structure: {maStructure}
- Recent Price Action (Recent Sessions OHLC & Spread): {recentCandles}
- Top Institutional Constituents / Drivers: {constituents}
- Broader Market Breadth Context: {breadthContext}

Output MUST follow this EXACT 5-section markdown structure with institutional analytical rigor:

### 1. MARKET STRUCTURE & PRICE ACTION
- **Trend Regime**: Classify whether the index is in Stage 1 (Base Building), Stage 2 (Institutional Markup), Stage 3 (Top Distribution), or Stage 4 (Capitulation / Downtrend).
- **Price Action Geometry**: Analyze recent candlestick dynamics, swing highs/lows, higher-highs vs lower-lows structure, and whether recent sessions signal institutional accumulation or distribution.
- **Key Inflection Levels**: Specify immediate Support pivots (S1 / S2) and Resistance zones (R1 / R2) with exact price levels.

### 2. MOVING AVERAGE ALIGNMENT & SYSTEMIC HEALTH
- **Moving Average Stance**: Detail price position relative to 21 EMA (short-term guide), 50 SMA (institutional benchmark), and 200 SMA (secular trend line).
- **Slope & Convergence**: Are moving averages fanning out bullishly (momentum expansion), pinching (volatility compression), or showing bearish death-cross roll-overs?
- **Extension / Mean-Reversion Risk**: Is the index dangerously extended from its 21/50 SMA, or offering a constructive pullback to key moving average support?

### 3. CONSTITUENT DRIVERS & BREADTH DYNAMICS
- **Heavyweight Leadership**: How are the core heavyweight drivers performing? Are institutional leaders participating in the move or is breadth narrowing?
- **Relative Strength**: How does this index/sector compare to the broader market? Is it a leadership sector attracting institutional capital or a lagging anchor?

### 4. DISTRIBUTION & VOLATILITY WARNINGS
- **Institutional Supply**: Assessment of institutional distribution days, heavy volume sell-offs, exhaustion wicks, or breakout failures.
- **Volatility & Liquidity State**: Is volatility expanding on down days (bearish) or contracting inside tight consolidations (constructive VCP/base)?

### 5. INSTITUTIONAL PLAYBOOK & TACTICAL VERDICT
- **Regime Stance**: [CONFIRMED UPTREND / UNDER PRESSURE / MARKET IN CORRECTION / RALLY ATTEMPT / BEARISH BREAKDOWN]
- **Tactical Playbook**: Specific allocation advice for swing traders and active investors (e.g. Aggressive Long Exposure 80-100%, Defensive Trimming with Tight Stops, Cash Preservation 50%+, or Selective Breakout Buying only).
- **Decisive Invalidation**: The exact level where the current thesis is invalidated.`,
  },
  {
    value: "deep_view",
    label: "Single Stock Deep Analysis",
    text: "Act as a senior institutional technical analyst. \nConduct a high-conviction deep dive on the stock: {symbol} ({name}).\n\nCurrent Quote Context:\n- Price: {price}\n- Day Change: {dailyChangePct}%\n- Period ({timeframe}) Change: {periodChangePct}%\n- Sector: {sector}\n- Tags: {tags}\n- Notes: {notes}\n\nOutput MUST follow this EXACT structure:\n\n### TREND\n[Primary bias & momentum state]\n\n### KEY LEVELS\n[S1/S2 | R1/R2 with brief context]\n\n### SETUP\n[Specific technical pattern or context]\n\n### TRIGGER\n[The exact 'if this, then that' entry condition]\n\n### VERDICT\n[BUY/WAIT/SELL] - [Brief summary of reasoning]",
  },
  {
    value: "daily_move",
    label: "Daily Price Action & Sentiment Analysis",
    text: "Act as a senior institutional technical analyst.\nConduct a structured daily momentum report for: {symbol} ({name}).\n\nAnalyze the price action today (Change: {dailyChangePct}%) within the broader trend context ({timeframe} Change: {periodChangePct}%).\nYour goal is to explain the driving force behind this daily move (e.g., potential Circuit Limit breakouts, volume spikes, or trend reversals).\n\nCurrent Quote Context:\n- Price: {price}\n- Day Change: {dailyChangePct}%\n- Period ({timeframe}) Change: {periodChangePct}%\n- Sector: {sector}\n- Tags: {tags}\n- Notes: {notes}\n\nOutput MUST follow this EXACT structure:\n\n### CATALYST & MOVE ANALYSIS\n- **Move Type**: [Specify if UC (Upper Circuit), LC (Lower Circuit), High Volume Breakout, or Standard Range]\n- **Key Driver**: [Identify the likely technical/narrative reason for today's price behavior]\n- **Volume Profile**: [Assess today's volume relative to typical liquidity]\n\n### MOMENTUM & METRIC ANALYSIS\n- **Trend Alignment**: [Is today's move aligning with or counter to the broader trend?]\n- **Relative Strength vs. Sector**: [How did the stock perform relative to the {sector} sector today?]\n\n### CRITICAL LEVELS\n- **Support Levels**: [Key support levels where buyers are expected to stand]\n- **Resistance Levels**: [Immediate resistance levels or target boundaries]\n\n### OUTLOOK & ACTION PLAN\n- **Next-Day Expectation**: [What is the expected follow-through price action tomorrow?]\n- **Invalidation Level**: [The price level where today's move is technically invalidated]\n\n### VERDICT\n[BUY/WAIT/SELL] - [Brief decision-driven summary based on today's move]",
  },
  {
    value: "business_scope",
    label: "Business Scope & Dependent Industry Discovery",
    text: `Act as a senior equity research analyst and industrial supply-chain specialist.
Analyze company: {symbol} ({name}).

Extract:
1. "macroTheme": Overarching institutional investment theme or primary secular CapEx cycle (2-4 words in Title Case). Must align with standardized macro themes (e.g. AI & Data Centers, Aerospace & Defense, EV & Clean Mobility, Power Grid & Transmission, Renewable Energy & Clean Tech, Pharma, API & CDMO, Railways & High-Speed Transit, Specialty Chemicals & Advanced Materials, Banking & Credit Expansion, Capital Markets & Wealth Ecosystem, Telecom & Digital Networks).
2. "thematicVectors": Array of 1 to 4 multi-thematic exposure vectors connecting this company's products to secular capital expenditure waves:
   [
     {
       "theme": "Standard Macro Theme (from canonical themes e.g. AI & Data Centers, Aerospace & Defense, EV & Clean Mobility, Power Grid & Transmission, Renewable Energy & Clean Tech, Pharma, API & CDMO, Railways & High-Speed Transit, Specialty Chemicals & Advanced Materials)",
       "subFocus": "2-4 words defining the specific product or operational niche (e.g. Data Center Connectivity (Optical), Missile Optics & Racks, 765kV Conductors & Transformer Oils, EV Traction Motors, Liquid Rocket Engines)",
       "role": "Brand / Maker | Equipment Maker | Parts Supplier | Lender / Bank | Platform / Exchange | Utility / Grid",
       "conviction": "High | Medium | Secondary",
       "thesis": "1 concise sentence explaining the specific value-chain connection"
     }
   ]
3. "businessScope": Detailed list of all active commercial products, manufacturing lines, specialized components, or service segments (min 3, up to 8-10 items if diverse).
4. "dependentIndustries": The genuine downstream demand drivers, end-market applications, or industry catalysts that drive order books for these products (min 2, up to 6 items).

CORE VALUE-CHAIN PRINCIPLES:
1. CANONICAL MACRO THEMES FOR CLUSTERING:
   - Stocks participating in the same secular wave MUST share the same canonical theme name so they cluster together (e.g. APAR, Polycab, and Siemens in "Power Grid & Transmission"; HFCL, Netweb, and Siemens in "AI & Data Centers"; Paras, MTAR, and Azad in "Aerospace & Defense").
   - Use "subFocus" to capture the company's unique product niche (e.g. "Data Center Connectivity (Optical)", "AI GPU Server Infrastructure", "765kV Conductors & Cables").
2. GROUNDED IN OPERATING REALITY:
   - Base all tags strictly on verifiable products, active manufacturing, commercial order books, or loan portfolios. Never assign speculative themes without factual operations.
3. SEPARATION OF CONGLOMERATE / GENERIC SILOS:
   - NEVER collapse specialized businesses into blunt generic buckets like "Consumer Goods", "Retail", "Information Technology", or "Financial Services".
   - Commercial Banks & Lenders: MUST be classified by their actual credit engine (e.g., Commercial Vehicle Credit, Housing Finance, Micro-Credit, Capital Markets).
4. UNIVERSAL VALUE-CHAIN ROLES:
   - Brand / Maker: End-product brand, prime contractor, or finished OEM.
   - Equipment Maker: Capital equipment, tooling, machinery, cables, generators, process plants.
   - Parts Supplier: Subsystems, raw chemicals, intermediate ingredients, or components.
   - Utility / Grid: Grids, transmission lines, pipelines, toll roads, utilities.
   - Lender / Bank: Commercial banks, NBFCs, credit underwriters.
   - Platform / Exchange: Digital software portals, aggregators, depositories, exchanges.
5. TRADITIONAL BUSINESSES REMAIN HONEST: Keep traditional companies strictly honest with their real drivers.

Return ONLY a strict JSON object:
{
  "macroTheme": "Primary Macro Theme Name",
  "thematicVectors": [
    {
      "theme": "Primary Macro Theme Name",
      "subFocus": "Specific Product or Operational Niche",
      "role": "Parts Supplier",
      "conviction": "High",
      "thesis": "Specific rationale connecting products to this theme"
    }
  ],
  "businessScope": ["Product/Segment 1", "Product/Segment 2", "Product/Segment 3"],
  "dependentIndustries": ["Sub-Catalyst 1", "Sub-Catalyst 2"]
}`,
  },
];

export async function getAiAnalysis(
  apiKey,
  model,
  weekData,
  paramDefinitions,
  selectedPromptText = null,
  isCustom = false,
  extraParams = {},
) {
  // 1. Handle Empty Data Case immediately (Client-side)
  const stocks = Object.values(weekData?.stocks || {});
  const hasCategoryMetrics =
    weekData?.stockMetrics && Object.keys(weekData.stockMetrics).length > 0;

  if (stocks.length === 0 && !hasCategoryMetrics) {
    return {
      marketBias: "No stocks found in this week's watchlist.",
      topSectors: ["N/A"],
      actionableSetups: [],
      keyRisks: [],
    };
  }

  // --- API Key Validation (Gemini Protocol) ---
  if (!apiKey) {
    throw new Error("API Key is missing. Please add it in Settings.");
  }
  apiKey = apiKey.trim();

  if (apiKey.length < 30) {
    throw new Error("Invalid Google Gemini API Key format. Key is too short.");
  }

  let customModel = model || CONFIG.DEFAULT_AI_MODEL;
  if (customModel) customModel = customModel.trim();

  let customPrompt = selectedPromptText || CONFIG.DEFAULT_SYSTEM_PROMPT;
  if (customPrompt && typeof customPrompt === "string") {
    customPrompt = customPrompt.trim();
  }

  // 2. Generate prompt with the extracted stocks
  const prompt = generatePrompt(
    stocks,
    customPrompt,
    isCustom,
    extraParams,
    weekData,
  );

  try {
    const tier = isCustom
      ? CONFIG.MODEL_TIERS.REASONING_TEXT
      : CONFIG.MODEL_TIERS.BALANCED_JSON;
    return await fetchGemini(apiKey, prompt, customModel, isCustom, 3, false, true, null, {
      tier,
      expectJson: !isCustom,
    });
  } catch (error) {
    const errorMsg = error.message || "Unknown error";
    // Security: Ensure the error message doesn't contain the raw API key if it's logged
    // Only redact if the key is actually present to avoid corrupting the message
    const safeErrorMsg =
      apiKey && apiKey.length > 5
        ? errorMsg.replace(apiKey, "REDACTED")
        : errorMsg;
    throw new Error(safeErrorMsg, { cause: error });
  }
}

export async function getSingleStockAnalysis(
  apiKey,
  model,
  stock,
  timeframe,
  customPromptText = null,
) {
  if (!apiKey)
    throw new Error("API Key is missing. Please add it in Settings.");

  let prompt =
    customPromptText ||
    `
    Act as a senior institutional technical analyst. 
    Conduct a high-conviction deep dive on the stock: {symbol} ({name}).
    
    Current Quote Context:
    - Price: {price}
    - Day Change: {dailyChangePct}%
    - Period ({timeframe}) Change: {periodChangePct}%
    - Sector: {sector}
    - Tags: {tags}
    - Notes: {notes}
    
    Output MUST follow this EXACT 5-section markdown structure:

    ### TREND
    (Identify the primary bias: Bullish, Bearish, or Neutral. Mention short-term vs long-term alignment.)

    ### KEY LEVELS
    (Specify S1/S2 for support and R1/R2 for resistance. Provide exact numbers if possible based on current price.)

    ### SETUP
    (Identify the technical setup: e.g., Mean Reversion, Momentum Breakout, Bull Flag, 10/20EMA Bounce, etc.)

    ### TRIGGER
    (Define the exact entry condition: e.g., 'Close above Friday high of 150.50 on volume' or 'Reclaim of 50DMA'.)

    ### VERDICT
    [BUY/WAIT/SELL] - (A concise, one-sentence summary of the reasoning.)

    Keep the analysis professional, objective, and institutional-grade. Do not use filler or excessive adjectives.
  `;

  // Template Variable Replacements
  prompt = prompt.replace(/\{symbol\}/g, stock.symbol || "Unknown");
  prompt = prompt.replace(/\{name\}/g, stock.longName || stock.shortName || "");
  prompt = prompt.replace(/\{price\}/g, stock.currentPrice || "N/A");
  prompt = prompt.replace(/\{dailyChangePct\}/g, stock.dailyChangePct || "0");
  prompt = prompt.replace(/\{periodChangePct\}/g, stock.periodChangePct || "0");
  prompt = prompt.replace(/\{timeframe\}/g, timeframe || "3mo");
  prompt = prompt.replace(/\{sector\}/g, stock.sector || "Unknown");
  prompt = prompt.replace(/\{tags\}/g, (stock.tags || []).join(", ") || "None");
  prompt = prompt.replace(/\{notes\}/g, stock.notes || "None");
  prompt = prompt.replace(/\{dist52wH\}/g, stock.dist52wH != null ? `${stock.dist52wH}%` : "N/A");
  prompt = prompt.replace(/\{healthScore\}/g, stock.healthScore != null ? String(stock.healthScore) : "N/A");
  prompt = prompt.replace(/\{trendPhase\}/g, stock.trendPhase || "N/A");
  prompt = prompt.replace(/\{distributionDays\}/g, stock.distributionDays || "N/A");
  prompt = prompt.replace(/\{rsi\}/g, stock.rsi != null ? String(stock.rsi) : "N/A");
  prompt = prompt.replace(/\{sma5\}/g, stock.sma5 != null ? String(stock.sma5) : "N/A");
  prompt = prompt.replace(/\{sma10\}/g, stock.sma10 != null ? String(stock.sma10) : "N/A");
  prompt = prompt.replace(/\{sma21\}/g, stock.sma21 != null ? String(stock.sma21) : "N/A");
  prompt = prompt.replace(/\{sma50\}/g, stock.sma50 != null ? String(stock.sma50) : "N/A");
  prompt = prompt.replace(/\{sma200\}/g, stock.sma200 != null ? String(stock.sma200) : "N/A");
  prompt = prompt.replace(/\{maStructure\}/g, stock.maStructure || "N/A");
  prompt = prompt.replace(/\{recentCandles\}/g, stock.recentCandles || "N/A");
  prompt = prompt.replace(/\{constituents\}/g, stock.constituents || "N/A");
  prompt = prompt.replace(/\{breadthContext\}/g, stock.breadthContext || "N/A");

  try {
    let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
    return await fetchGemini(apiKey, prompt, modelToUse, true, 3, true, true, null, {
      tier: CONFIG.MODEL_TIERS.REASONING_TEXT,
      expectJson: false,
    }); // Use isCustom=true, retries=3, skipCircuitBreaker=true (VIP lane)
  } catch (error) {
    const errorMsg = error.message || "Unknown error";
    const safeErrorMsg =
      apiKey && apiKey.length > 5
        ? errorMsg.replace(apiKey, "REDACTED")
        : errorMsg;
    throw new Error(safeErrorMsg, { cause: error });
  }
}

export async function getBulkStockVerdicts(
  apiKey,
  model,
  stocks,
  timeframe = "3mo",
  customPromptText = null,
) {
  if (!apiKey)
    throw new Error("API Key is missing. Please add it in Settings.");

  if (!stocks || stocks.length === 0) return {};

  const stocksJson = JSON.stringify(
    stocks.map((s) => {
      const priceVal =
        s.currentPrice != null && s.currentPrice !== "N/A"
          ? typeof s.currentPrice === "number"
            ? s.currentPrice.toFixed(2)
            : s.currentPrice
          : "N/A";
      const dChange =
        s.dailyChangePct != null
          ? `${Number(s.dailyChangePct) >= 0 ? "+" : ""}${Number(s.dailyChangePct).toFixed(2)}%`
          : "0%";
      const pChange =
        s.periodChangePct != null
          ? `${Number(s.periodChangePct) >= 0 ? "+" : ""}${Number(s.periodChangePct).toFixed(2)}%`
          : "0%";
      const maVal = s.movingAverages || s.params?.movingAverages || "N/A";
      const adrVal = s.adr || s.params?.adr || "N/A";
      const liqVal = s.liquidity || s.params?.liquidity || "N/A";

      return {
        symbol: s.symbol,
        name: s.longName || s.shortName || s.name || "",
        price: priceVal,
        dailyChangePct: dChange,
        periodChangePct: pChange,
        movingAverages: maVal,
        adr: adrVal,
        liquidity: liqVal,
        sector: s.sector || "Unknown",
        tags: (s.tags || []).join(", "),
        notes: s.notes || "",
      };
    }),
  );

  let prompt =
    customPromptText ||
    `
    Act as a Master Institutional Swing & Momentum Trader combining the proven methodologies of Mark Minervini (SEPA / VCP), William O'Neil (CANSLIM / IPO Bases), Kristjan Qullamaggie (10/20 EMA Surfing / High Tight Flags / Extended Rule), and Stockbee / VVV (Relative Strength & Momentum Bursts).

    Your mission is to evaluate the following list of stocks provided in JSON format and output a high-conviction verdict and a sharp 1-sentence technical reasoning for each stock.

    Timeframe Context: {timeframe}

    Stock Data Payload:
    {stocksJson}

    Regime-Based Evaluation Rules (Strictly Applied):

    REGIME 1: YOUNG IPOs, RECENT LISTINGS & IPO BASES (Applies if tagged "Young IPO", "Recent Listing", "IPO Base", or lacking 50/200 MAs):
    - EXEMPTION: Strictly exempt from 50/200 MAs, multi-quarter RS history, and Stan Weinstein Stage 2 criteria (stock is too young). DO NOT penalize for missing 50/200 MAs or lack of 3-month RS! Judge strength by price holding above listing price / Day-1 High and volume dry-up.
    - STRONG BUY: First IPO Base breakout clearing Day 1 High / ATH pivot on volume, High Tight Flag, or surfing 10/20 EMA with tight price contraction and zero overhead resistance.
    - BUY: Orderly pullback to 10/20 EMA support (IPO U-Turn recovery or handle), or early base-2 consolidation with strong relative strength.
    - WAIT: Ultra-young listing (<10-15 trading days) still in erratic price discovery, or wide/loose base (>35% depth) needing consolidation time.
    - SELL: Trend breakdown breaching listing-day low, heavy distribution volume, or losing 20 EMA with no support.

    REGIME 2: ESTABLISHED STOCKS (>= 250 Trading Days):
    - STRONG BUY: Meets Minervini Trend Template & Qullamaggie VCP / High Tight Flag. Surfing cleanly above 10/20/50 MAs in proper bullish order (10 > 20 > 50 > 200) with strong relative strength.
    - BUY: Clean orderly pullback to 10/20 EMA support within an established uptrend, or early-stage base breakout with positive momentum alignment.
    - WAIT: Extended stock (>15-20% above 10/20 EMA), forming a base that needs time, or counter-trend bounce below 50/200 MAs.
    - SELL: Trend breakdown, violation of key MAs (below 50/200 MA), or heavy breakdown volume.

    Reasoning Output Requirements:
    - The reasoning MUST be 1 concise, punchy sentence.
    - Explicitly reference specific legendary setups or technical metrics (e.g., IPO Base Breakout, Day-1 High Pivot, Minervini VCP, Qullamaggie 10/20 EMA Surfing, Extended Rule, MA alignment, Relative Strength %, ADR volatility).
    - DO NOT output generic fluff like "Stock looks good" or "Price is going up".

    Response Format:
    Respond ONLY with a valid JSON object where the keys are the stock symbols and the values are objects containing 'verdict' and 'reasoning'.
    Example Output:
    {
      "BAJAJHFL": {
        "verdict": "STRONG BUY",
        "reasoning": "IPO Base Breakout: Surfing 10/20 EMA, clearing Day-1 high pivot with zero overhead resistance."
      },
      "RELIANCE": {
        "verdict": "STRONG BUY",
        "reasoning": "Minervini VCP Setup: Surfing above 10/20 MAs with +24.5% 3mo relative strength; tight price contraction near pivot."
      },
      "TCS": {
        "verdict": "WAIT",
        "reasoning": "Qullamaggie Extended Rule: Up +38% with price >16% above 20 EMA; wait for 10/20 EMA pullback or flag base."
      }
    }

    IMPORTANT: Return ONLY the raw JSON string. Do not wrap in markdown code blocks (\`\`\`json).
    `;

  prompt = prompt.replace(/\{stocksJson\}/g, stocksJson);
  prompt = prompt.replace(/\{timeframe\}/g, timeframe);

  try {
    let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
    // Pass skipCircuitBreaker=true so transient 429s trigger 65s wait countdown without showing yellow block banner prematurely
    return await fetchGemini(apiKey, prompt, modelToUse, false, 3, true, true, null, {
      tier: CONFIG.MODEL_TIERS.FAST_JSON,
      expectJson: true,
    });
  } catch (error) {
    const errorMsg = error.message || "Unknown error";
    const safeErrorMsg =
      apiKey && apiKey.length > 5
        ? errorMsg.replace(apiKey, "REDACTED")
        : errorMsg;
    throw new Error(safeErrorMsg, { cause: error });
  }
}

export async function testConnection(apiKey, model) {
  apiKey = apiKey ? apiKey.trim() : "";
  if (!apiKey) {
    throw new Error("API Key is required");
  }

  if (apiKey.length < 30) {
    throw new Error("Invalid Google Gemini API Key format. Key is too short.");
  }

  const prompt = 'Test connection. Respond with valid JSON: { "status": "OK" }';
  let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;

  return await fetchGemini(apiKey, prompt, modelToUse, false, 3, false, true, null, {
    tier: CONFIG.MODEL_TIERS.FAST_JSON,
    expectJson: true,
  });
}

/**
 * Shared AI CSV schema inference helper (routes through unified fetchGemini transport).
 */
export async function inferCsvSchemaWithAI(apiKey, model, promptText) {
  const cleanKey = apiKey ? String(apiKey).trim() : "";
  if (!cleanKey) {
    throw new Error("Gemini API key is missing. Please set your API key in Settings > AI Assistant.");
  }
  const modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
  return await fetchGemini(cleanKey, promptText, modelToUse, false, 2, true, true, null, {
    tier: CONFIG.MODEL_TIERS.FAST_JSON,
    expectJson: true,
    generationConfigOverrides: { temperature: 0.1 },
  });
}

/**
 * Extracts visible text from a Gemini generateContent response while
 * filtering out internal thinking parts (`thought: true`).
 */
export function extractResponseText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((p) => !p?.thought && typeof p?.text === "string")
    .map((p) => p.text)
    .join("")
    .trim();
}

/**
 * Standardized AI Error Parser
 * Classifies raw API errors into clean user-facing error objects with helpful guidance.
 */
export function parseAiError(error) {
  if (!error) {
    return {
      type: "UNKNOWN",
      message: "An unexpected AI error occurred.",
      isQuota: false,
      providerName: "Google Gemini",
      providerUrl: "https://aistudio.google.com/",
    };
  }

  const rawMsg = typeof error === "string" ? error : error.message || "";
  const isQuota =
    rawMsg.includes("Quota Limit Reached") ||
    rawMsg.includes("RESOURCE_EXHAUSTED") ||
    rawMsg.includes("QuotaExceeded") ||
    rawMsg.includes("429") ||
    rawMsg.includes("AI Request Limit Reached");

  const isInvalidKey =
    rawMsg.includes("API Key") ||
    rawMsg.includes("API key") ||
    rawMsg.includes("API_KEY_INVALID") ||
    rawMsg.includes("401") ||
    rawMsg.includes("403");

  const isModelUnavailable =
    rawMsg.includes("404") ||
    rawMsg.includes("is not found") ||
    rawMsg.includes("no longer available") ||
    rawMsg.includes("deprecated") ||
    rawMsg.includes("MODEL_UNAVAILABLE");

  const isInvalidRequest =
    !isInvalidKey &&
    !isModelUnavailable &&
    (rawMsg.includes("400") || rawMsg.includes("INVALID_ARGUMENT"));

  const isUnavailable =
    rawMsg.includes("500") ||
    rawMsg.includes("503") ||
    rawMsg.includes("UNAVAILABLE") ||
    rawMsg.includes("Overloaded");

  let type = "UNKNOWN";
  let message = rawMsg;

  if (isQuota) {
    type = "QUOTA_EXCEEDED";
    message =
      "Gemini API Quota Limit Reached. Your AI provider (Google Gemini) has temporarily paused requests due to free-tier quota limits. Please check your plan quota at Google AI Studio or try again later.";
  } else if (isInvalidKey) {
    type = "INVALID_KEY";
    message =
      "Invalid Gemini API Key. Google Gemini rejected the provided API key. Please check or update your key in Settings.";
  } else if (isModelUnavailable) {
    type = "MODEL_UNAVAILABLE";
    message = `Selected Gemini model is unavailable or retired. ${rawMsg}`;
  } else if (isInvalidRequest) {
    type = "INVALID_REQUEST";
    message = `Gemini rejected the request payload: ${rawMsg}`;
  } else if (isUnavailable) {
    type = "SERVICE_UNAVAILABLE";
    message =
      "Gemini Service Temporarily Unavailable. Google Gemini servers are experiencing high load or maintenance. Please try again in a few minutes.";
  }

  return {
    type,
    message,
    isQuota,
    rawMessage: rawMsg,
    providerName: "Google Gemini",
    providerUrl: "https://aistudio.google.com/",
  };
}

/**
 * Parse the "retry in Xs" seconds value from a Gemini rate-limit error message.
 * Returns the number of milliseconds to wait, or a default fallback.
 */
function parseRetryAfterMs(errorMessage, fallbackMs = 65000) {
  if (!errorMessage) return fallbackMs;
  // Gemini typically says: "Please retry in 58.925631445s"
  const match = errorMessage.match(/retry in ([\d.]+)s/i);
  if (match) {
    const secs = parseFloat(match[1]);
    // Add a small buffer of 2 seconds to be safe
    return Math.ceil(secs * 1000) + 2000;
  }
  return fallbackMs;
}

async function getAiState() {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    return new Promise((resolve) => {
      chrome.storage.local.get(["trading_app_data"], (res) => {
        const db = res?.trading_app_data || {};
        resolve(
          db.aiSettings?.aiState || { continuousFailures: 0, blockedUntil: 0 },
        );
      });
    });
  } else {
    try {
      const db = JSON.parse(localStorage.getItem("trading_app_data")) || {};
      return (
        db.aiSettings?.aiState || { continuousFailures: 0, blockedUntil: 0 }
      );
    } catch {
      return { continuousFailures: 0, blockedUntil: 0 };
    }
  }
}

async function updateAiState(failures, blockedUntil) {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    return new Promise((resolve) => {
      chrome.storage.local.get(["trading_app_data"], (res) => {
        const db = res?.trading_app_data || {};
        if (!db.aiSettings) db.aiSettings = {};
        db.aiSettings.aiState = { continuousFailures: failures, blockedUntil };
        chrome.storage.local.set({ trading_app_data: db }, resolve);
      });
    });
  } else {
    try {
      const db = JSON.parse(localStorage.getItem("trading_app_data")) || {};
      if (!db.aiSettings) db.aiSettings = {};
      db.aiSettings.aiState = { continuousFailures: failures, blockedUntil };
      localStorage.setItem("trading_app_data", JSON.stringify(db));
    } catch (_err) {
      // ignore local storage set failures
    }
  }
}

async function resetAiFailureCount() {
  await updateAiState(0, 0);
}

async function incrementAiFailureCount(errMsg) {
  const state = await getAiState();
  const newFailures = (state.continuousFailures || 0) + 1;
  let blockedUntil = 0;
  if (newFailures >= 3) {
    const delayMs = parseRetryAfterMs(errMsg, 60000);
    blockedUntil = Date.now() + delayMs;
  }
  await updateAiState(newFailures, blockedUntil);
}

async function getAiPreferPro() {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    return new Promise((resolve) => {
      chrome.storage.local.get(["trading_app_data"], (res) => {
        resolve(Boolean(res?.trading_app_data?.aiSettings?.preferPro));
      });
    });
  }
  try {
    const db = JSON.parse(localStorage.getItem("trading_app_data")) || {};
    return Boolean(db.aiSettings?.preferPro);
  } catch {
    return false;
  }
}

async function fetchGemini(
  apiKey,
  prompt,
  model,
  isCustom = false,
  retries = 3,
  skipCircuitBreaker = false,
  enableFallback = true,
  externalSignal = null,
  options = {},
) {
  // Check if AI is currently blocked
  const state = await getAiState();
  if (
    !skipCircuitBreaker &&
    state.blockedUntil &&
    state.blockedUntil > Date.now()
  ) {
    const remainingSecs = Math.ceil((state.blockedUntil - Date.now()) / 1000);
    throw new Error(
      `AI Request Limit Reached. Available again in ${remainingSecs}s.`,
    );
  }

  const tier =
    options.tier ||
    (isCustom ? CONFIG.MODEL_TIERS.REASONING_TEXT : CONFIG.MODEL_TIERS.FAST_JSON);
  const expectJson =
    options.expectJson !== undefined ? options.expectJson : !isCustom;
  const preferPro =
    options.preferPro !== undefined
      ? options.preferPro
      : await getAiPreferPro();
  const attemptedModels = options.attemptedModels || new Set();

  // Resolve ordered candidate list via 3-tier modelRegistry
  const requestedModel = String(model || CONFIG.DEFAULT_AI_MODEL || "")
    .replace(/^models\//, "")
    .trim();
  const candidates = await getCandidateModelsForTier(tier, {
    apiKey,
    userModel: requestedModel,
    preferPro,
    exclude: Array.from(attemptedModels),
    allowNetworkDiscovery: Boolean(options.allowNetworkDiscovery),
  });

  const cleanModel =
    candidates[0] ||
    (requestedModel && requestedModel !== CONFIG.AUTO_MODEL_ID
      ? requestedModel
      : CONFIG.FALLBACK_MODELS?.[0] || "gemini-2.5-flash");

  // Single endpoint constant; keep API key in header only (never query string)
  const baseUrl = (
    CONFIG.GEMINI_API_URL ||
    "https://generativelanguage.googleapis.com/v1beta/models/"
  ).replace(/\/+$/, "");
  const url = `${baseUrl}/${cleanModel}:generateContent`;

  const generationConfig = {
    ...(expectJson ? { responseMimeType: "application/json" } : {}),
    ...(options.generationConfigOverrides || {}),
  };
  const hasGenerationConfig = Object.keys(generationConfig).length > 0;

  for (let attempt = 1; attempt <= retries; attempt++) {
    if (externalSignal?.aborted) {
      throw new Error("AI request aborted by user.");
    }

    const controller = new AbortController();
    const abortHandler = () => controller.abort();
    if (externalSignal) {
      externalSignal.addEventListener("abort", abortHandler, { once: true });
    }
    // 45-second timeout per API request (prevents background fetch sockets from hanging indefinitely)
    const timeoutId = setTimeout(() => controller.abort(), 45000);
    const requestStartedAt = Date.now();

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: hasGenerationConfig ? generationConfig : undefined,
        }),
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        let err = {};
        try {
          if (typeof response.json === "function") {
            err = (await response.json()) || {};
          }
        } catch (_e) {
          err = {};
        }
        const errMessage =
          err.error?.message ||
          `Gemini API Error: ${response.status} ${response.statusText || ""} (${cleanModel})`.trim();

        const isQuota =
          response.status === 429 ||
          errMessage.includes("RESOURCE_EXHAUSTED") ||
          errMessage.includes("QuotaExceeded");

        // Paid-only / unavailable-on-free-tier model (e.g. `limit: 0, model: gemini-4-carbon`)
        // Retrying after 35s will NEVER succeed—cool it down 24h and fall back cleanly.
        const isZeroQuotaModel =
          isQuota && /\blimit:\s*0\b/i.test(errMessage);

        const isModelSpecific400 =
          response.status === 400 &&
          /not found|no longer available|deprecated|not supported for generatecontent|model.*invalid/i.test(
            errMessage,
          );

        const isModelUnavailable =
          response.status === 404 ||
          response.status === 503 ||
          isZeroQuotaModel ||
          isModelSpecific400 ||
          errMessage.includes("no longer available") ||
          errMessage.includes("is not found") ||
          errMessage.includes("deprecated") ||
          errMessage.includes("high demand") ||
          errMessage.includes("overloaded") ||
          errMessage.includes("temporarily unavailable");

        // Model Fallback on 404 (deprecated), 503 (high demand), model-400, or limit:0 free-tier 429
        if (isModelUnavailable) {
          const cooldownReason =
            response.status === 503
              ? "503"
              : isModelSpecific400
                ? "400"
                : "404";
          await markModelCooldown(cleanModel, cooldownReason);
          await recordModelOutcome(cleanModel, {
            ok: false,
            latencyMs: Date.now() - requestStartedAt,
            status: response.status,
            tier,
          });
          attemptedModels.add(cleanModel);

          if (enableFallback) {
            let refreshedLiveOnce = Boolean(options.refreshedLiveOnce);
            // Force-refresh live models once on a real 404 in Auto mode
            if (
              response.status === 404 &&
              !refreshedLiveOnce &&
              requestedModel === CONFIG.AUTO_MODEL_ID
            ) {
              refreshedLiveOnce = true;
              await listLiveGeminiModels(apiKey, { forceRefresh: true }).catch(() => {});
            }

            // Follow Google's explicit replacement hint in 404 messages when available
            const successorMatch = errMessage.match(/use models\/([a-z0-9._-]+)/i);
            const suggestedSuccessor = successorMatch?.[1]?.trim() || "";
            const nextCandidates = await getCandidateModelsForTier(tier, {
              apiKey,
              userModel: CONFIG.AUTO_MODEL_ID,
              preferPro,
              exclude: Array.from(attemptedModels),
              allowNetworkDiscovery: false,
              skipNetworkDiscovery: true,
            });
            const nextModel =
              suggestedSuccessor && !attemptedModels.has(suggestedSuccessor)
                ? suggestedSuccessor
                : nextCandidates[0];
            if (nextModel) {
              console.warn(
                `[Model Fallback] Model ${cleanModel} unavailable or experiencing high demand (${response.status}: ${errMessage}). Automatically switching request to fallback model ${nextModel}...`,
              );
              if (
                typeof chrome !== "undefined" &&
                chrome.runtime?.sendMessage
              ) {
                try {
                  const res = chrome.runtime.sendMessage({
                    action: "MODEL_FALLBACK_TRIGGERED",
                    payload: {
                      primaryModel: cleanModel,
                      fallbackModel: nextModel,
                    },
                  });
                  if (res && typeof res.catch === "function")
                    res.catch(() => {});
                } catch (_e) {
                  // Ignore extension messaging errors in non-extension environments
                }
              }
              return await fetchGemini(
                apiKey,
                prompt,
                nextModel,
                isCustom,
                retries,
                skipCircuitBreaker,
                nextCandidates.length > 1,
                externalSignal,
                {
                  ...options,
                  tier,
                  expectJson,
                  preferPro,
                  attemptedModels,
                  refreshedLiveOnce,
                },
              );
            }
          }
        }

        if (isQuota) {
          const retryMs = parseRetryAfterMs(errMessage, 65000);
          if (!skipCircuitBreaker) {
            const blockedUntil = Date.now() + retryMs;
            await updateAiState(3, blockedUntil);
            if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
              try {
                const res = chrome.runtime.sendMessage({
                  action: "AI_LIMIT_REACHED",
                  payload: { blockedUntil },
                });
                if (res && typeof res.catch === "function") res.catch(() => {});
              } catch (_e) {
                // Ignore
              }
            }
          }
          throw new Error(
            `RESOURCE_EXHAUSTED: Gemini API Quota Limit. ${errMessage}`,
          );
        }

        throw new Error(errMessage);
      }

      const data = await response.json();
      const text = extractResponseText(data);

      if (!text) throw new Error("Empty response from Gemini");

      await resetAiFailureCount();
      await recordModelOutcome(cleanModel, {
        ok: true,
        latencyMs: Date.now() - requestStartedAt,
        status: 200,
        tier,
      });
      if (externalSignal) {
        externalSignal.removeEventListener("abort", abortHandler);
      }
      return parseResponse(text, isCustom, expectJson);
    } catch (error) {
      clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", abortHandler);
      }

      if (externalSignal?.aborted) {
        throw new Error("Bulk AI sector classification aborted.", { cause: error });
      }

      // If it is the block error we threw on entry, don't count it as a failure
      if (error.message && error.message.includes("AI Request Limit Reached")) {
        throw error;
      }

      let finalError = error;
      if (error.name === "AbortError") {
        finalError = new Error("The AI request timed out. Please try again.", {
          cause: error,
        });

        // Put hung model on short cooldown and fall back immediately instead of burning 3x45s on it
        await markModelCooldown(cleanModel, "503");
        await recordModelOutcome(cleanModel, {
          ok: false,
          latencyMs: Date.now() - requestStartedAt,
          status: 408,
          tier,
        });
        attemptedModels.add(cleanModel);
        const timeoutFallbackCount = Number(options.timeoutFallbackCount || 0);
        if (enableFallback && timeoutFallbackCount < 2) {
          const nextCandidates = await getCandidateModelsForTier(tier, {
            apiKey,
            userModel: CONFIG.AUTO_MODEL_ID,
            preferPro,
            exclude: Array.from(attemptedModels),
            allowNetworkDiscovery: false,
            skipNetworkDiscovery: true,
          });
          const nextModel = nextCandidates[0];
          if (nextModel) {
            console.warn(
              `[Model Fallback] Model ${cleanModel} timed out after 45s. Cooling down and switching request to ${nextModel}...`,
            );
            if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
              try {
                const res = chrome.runtime.sendMessage({
                  action: "MODEL_FALLBACK_TRIGGERED",
                  payload: {
                    primaryModel: cleanModel,
                    fallbackModel: nextModel,
                  },
                });
                if (res && typeof res.catch === "function") res.catch(() => {});
              } catch (_e) {
                // Ignore extension messaging errors in non-extension environments
              }
            }
            return await fetchGemini(
              apiKey,
              prompt,
              nextModel,
              isCustom,
              retries,
              skipCircuitBreaker,
              nextCandidates.length > 1,
              externalSignal,
              {
                ...options,
                tier,
                expectJson,
                preferPro,
                attemptedModels,
                timeoutFallbackCount: timeoutFallbackCount + 1,
              },
            );
          }
        }
      }

      // If a model returns malformed JSON when strict JSON is required, fall back to the next model
      if (error.code === "INVALID_JSON_RESPONSE" && enableFallback) {
        await recordModelOutcome(cleanModel, {
          ok: false,
          latencyMs: Date.now() - requestStartedAt,
          status: 422,
          tier,
        });
        attemptedModels.add(cleanModel);
        const jsonFallbackCount = Number(options.jsonFallbackCount || 0);
        if (jsonFallbackCount < 2) {
          const nextCandidates = await getCandidateModelsForTier(tier, {
            apiKey,
            userModel: CONFIG.AUTO_MODEL_ID,
            preferPro,
            exclude: Array.from(attemptedModels),
            allowNetworkDiscovery: false,
            skipNetworkDiscovery: true,
          });
          const nextModel = nextCandidates[0];
          if (nextModel) {
            console.warn(
              `[Model Fallback] Model ${cleanModel} returned invalid JSON. Switching request to ${nextModel}...`,
            );
            return await fetchGemini(
              apiKey,
              prompt,
              nextModel,
              isCustom,
              retries,
              skipCircuitBreaker,
              nextCandidates.length > 1,
              externalSignal,
              {
                ...options,
                tier,
                expectJson,
                preferPro,
                attemptedModels,
                jsonFallbackCount: jsonFallbackCount + 1,
              },
            );
          }
        }
      }

      // If more retries remain for non-rate-limit transient network errors, wait and retry attempt
      if (attempt < retries) {
        const errMsg = finalError.message || "";
        const isRateLimit =
          errMsg.includes("quota") ||
          errMsg.includes("429") ||
          errMsg.includes("rate") ||
          errMsg.includes("RESOURCE_EXHAUSTED");
        if (!isRateLimit) {
          console.warn(
            `[fetchGemini] Request attempt ${attempt}/${retries} failed (${finalError.message}). Retrying in 1.5s...`,
          );
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
      }

      if (!skipCircuitBreaker) {
        await incrementAiFailureCount(finalError.message || String(finalError));
      }
      throw finalError;
    }
  }

  // Should not reach here, but guard anyway
  throw new Error("Gemini API request failed after all retries.");
}

function parseResponse(text, isCustom = false, expectJson = !isCustom) {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    }
  } catch {
    // Fall through to strict JSON check or rawText fallback
  }

  if (expectJson && !isCustom) {
    const err = new Error(
      "INVALID_JSON_RESPONSE: Gemini returned malformed or non-JSON output.",
    );
    err.code = "INVALID_JSON_RESPONSE";
    throw err;
  }

  return { isCustom: true, rawText: text };
}

function generatePrompt(
  stocks,
  customPromptText,
  isCustom,
  extraParams = {},
  fullWeekData = {},
) {
  // Simplify data to save tokens and focus on symbols
  const simplifiedStocks = stocks.map((s) => ({
    symbol: s.symbol,
    sector: s.sector || s.industry || "Unknown",
    rsRating: s.rsRating || s.rs || s.relativeStrength || undefined,
    pattern: s.vcpPattern || s.pattern || undefined,
    notes: s.notes || undefined,
  }));

  // Include extra metrics if they are passed (e.g. from CategoryAnalysis)
  if (fullWeekData.stockMetrics) {
    simplifiedStocks.forEach((s) => {
      if (fullWeekData.stockMetrics[s.symbol]) {
        Object.assign(s, fullWeekData.stockMetrics[s.symbol]);
      }
    });
  }

  const stocksJson = JSON.stringify(simplifiedStocks);
  const sectorsSet = new Set(simplifiedStocks.map((s) => s.sector));
  const sectorsList = Array.from(sectorsSet).join(", ");
  const tickerList = simplifiedStocks.map((s) => s.symbol).join(", ");

  let baseInstruction =
    customPromptText ||
    `Act as a disciplined, risk-aware swing trading mentor (referencing Mark Minervini's SEPA and William O'Neil's CANSLIM). 
    Analyze the following watchlist to provide a clear, objective, and actionable trading plan. 
    Be conservative: do not force patterns if they are not clear. Focus on quality over quantity.`;

  // Template Vairable Replacements
  baseInstruction = baseInstruction.replace(/\{stocks\}/g, stocksJson);
  baseInstruction = baseInstruction.replace(/\{sectors\}/g, sectorsList);
  baseInstruction = baseInstruction.replace(/\{tickers\}/g, tickerList);

  if (extraParams.category) {
    baseInstruction = baseInstruction.replace(
      /\{category\}/g,
      extraParams.category,
    );
  }

  let prompt = `
    ${baseInstruction}
    
    Watchlist Data Reference:
    ${stocksJson}

    If the sector is "Unknown", infer it based on the ticker symbol.
  `;

  if (!isCustom) {
    prompt += `
    Provide a zero-fluff, high-clarity quantitative decision intelligence briefing in the following STRICT JSON structure:
    {
      "watchlistDiagnosis": {
        "stance": "Full Position Sizing on Base Breakouts",
        "score": 84,
        "percentAbove20EMA": 78,
        "percentAbove50EMA": 70,
        "institutionalTone": "Persistent institutional accumulation in defense and capital goods; profit taking evident in IT laggards.",
        "allocationGuidance": "Focus 70% capital allocation on high-RS base breakouts above 10/21 EMA. Maintain tight stops on extended names."
      },
      "sectorMatrix": [
        {
          "sector": "Defense & Aerospace",
          "stockCount": 6,
          "status": "Leading",
          "narrativeDriver": "Benefiting from domestic order book expansion and government capex. Heavy institutional accumulation on 10 EMA dips.",
          "topLeaders": ["SOLARINDS", "HAL", "BEL"]
        }
      ],
      "focusCandidates": [
        {
          "symbol": "SOLARINDS",
          "rsRank": 94,
          "pattern": "Minervini 3-Touch VCP near 52-week high",
          "pivotTrigger": "Decisive cross above 7,150",
          "volumeRequirement": ">1.5x 20-day average daily volume",
          "stopLoss": "6,850 (Close below 21 EMA)",
          "stopPercent": "-4.2%",
          "targetPrice": "8,800 (+23% upside)",
          "riskReward": "1:3.5",
          "thesis": "RS line making new highs before price; volume drying up sharply on contractions (3T tight base)."
        }
      ],
      "actionTriage": {
        "buyZone": [
          { "symbol": "SOLARINDS", "notes": "Tight VCP base at 10 EMA" }
        ],
        "extended": [
          { "symbol": "TATAMOTORS", "notes": "Extended +18% above 21 EMA; wait for base" }
        ],
        "avoidCut": [
          { "symbol": "WIPRO", "notes": "50 EMA breakdown with heavy distribution volume" }
        ]
      },
      "watchouts": [
        "Major sector earnings releases expected in next 14 days",
        "Watch for broader index divergence at current resistance"
      ]
    }

    Field Rules:
    - stance MUST be one of: "Full Position Sizing on Base Breakouts", "Half Position Sizing on EMA Pullbacks", "Defensive Cash / Tighten Stops".
    - status in sectorMatrix MUST be one of: "Leading", "Consolidating", "Lagging".
    - sectorMatrix: Identify top-performing sectors in this watchlist. For EACH sector, you MUST generate a dynamic, specific 1-2 sentence narrativeDriver explaining the exact fundamental & technical catalysts driving that specific sector's performance (e.g. margin recovery, order book expansion, credit growth, rate sensitivity). NEVER return generic template text. List top 3-4 buying intent stocks under "topLeaders".
    - focusCandidates: Identify ALL top-conviction setup stocks across the entire watchlist (do NOT limit count artificially to 3 or 5) with specific numeric pivot trigger, volume requirement, stop loss, target price, and full thesis.
    - actionTriage: MUST categorize ALL watchlist stocks into the three buckets (buyZone, extended, avoidCut) with specific notes for each stock.

    IMPORTANT: Return ONLY valid JSON. Do not include markdown formatting like \`\`\`json.
    `;
  }

  return prompt;
}

export async function getWeeklyJournalFeedback(
  apiKey,
  model,
  journals,
  currentFeedback,
) {
  if (!apiKey)
    throw new Error("API Key is missing. Please add it in Settings.");

  const journalsJson = JSON.stringify(
    (journals || []).map((j) => ({
      symbol: j.symbol,
      setup: j.setup,
      entryDate: j.entryDate,
      entryPrice: j.entryPrice,
      exitDate: j.exitDate,
      exitPrice: j.exitPrice,
      isClosed: j.isClosed,
      transactions: (j.transactions || []).map((t) => ({
        type: t.type,
        price: t.price,
        qty: t.qty,
        date: t.date,
      })),
      notes: j.notes || "",
      postMortem: j.postMortem || "",
    })),
  );

  let prompt = `
    Act as a senior trading psychologist and institutional risk manager.
    You are reviewing a trader's performance for the week based on their journal entries and self-reflection.
    
    Journal Entries from this week:
    ${journalsJson}
    
    Trader's Self-Reflection:
    - What went right: ${currentFeedback.wentRight || "None provided"}
    - What went wrong: ${currentFeedback.wentWrong || "None provided"}
    - Areas for improvement: ${currentFeedback.improvement || "None provided"}
    
    Provide a professional, concise, yet highly insightful psychological and tactical reflection for the trader. 
    Analyze if their reflection aligns with their actual trades. 
    Provide actionable feedback. Keep it to 3-4 sentences. Do not use markdown formatting like asterisks or bolding, just plain text.
  `;

  try {
    let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
    const response = await fetchGemini(apiKey, prompt, modelToUse, true, 3, false, true, null, {
      tier: CONFIG.MODEL_TIERS.REASONING_TEXT,
      expectJson: false,
    });
    return response.rawText;
  } catch (error) {
    const errorMsg = error.message || "Unknown error";
    const safeErrorMsg =
      apiKey && apiKey.length > 5
        ? errorMsg.replace(apiKey, "REDACTED")
        : errorMsg;
    throw new Error(safeErrorMsg, { cause: error });
  }
}

function mapPositionForPortfolioAi(p) {
  const txs = Array.isArray(p.transactions) ? p.transactions : [];
  const buys = txs.filter((t) => t?.type === "Buy");
  const sells = txs.filter((t) => t?.type === "Sell");
  const costBasis = Number(p.avgEntryPrice || 0) * Number(p.totalBought || 0);
  const returnPct =
    costBasis > 0 ? Number(((Number(p.totalPnL || 0) / costBasis) * 100).toFixed(2)) : 0;

  return {
    symbol: p.symbol,
    setup: p.setup,
    isClosed: p.isClosed,
    entryDate: buys[0]?.date || p.entryDate || "",
    exitDate: p.isClosed ? sells[sells.length - 1]?.date || p.exitDate || "" : "",
    holdingDays: p.holdingDays ?? null,
    avgEntryPrice: p.avgEntryPrice,
    avgExitPrice: p.avgExitPrice,
    livePrice: p.livePrice,
    initialStopLoss: p.initialStopLoss || null,
    activeStopLoss: p.activeStopLoss || null,
    activeStopLossPct:
      p.activeStopLossPct !== undefined ? Number(p.activeStopLossPct.toFixed(2)) : null,
    realizedPnL: p.realizedPnL,
    floatingPnL: p.floatingPnL,
    totalPnL: p.totalPnL,
    returnPct,
    rMultiple: Number((p.rMultiple || 0).toFixed(2)),
    lockedProfit: p.lockedProfit || 0,
    openRisk: p.openRisk || 0,
    buyCount: buys.length,
    sellCount: sells.length,
    entryIndexRegime: p.entryIndexRegime || null,
    exitIndexRegime: p.exitIndexRegime || null,
    notes: p.notes || "",
    postMortem: p.postMortem || "",
  };
}

function formatBenchmarkContextPrompt(benchmarkContext) {
  if (!benchmarkContext || !benchmarkContext.available) {
    return "Benchmark Index Context: Unavailable for this run.";
  }
  const crossoverText =
    Array.isArray(benchmarkContext.crossovers) && benchmarkContext.crossovers.length > 0
      ? benchmarkContext.crossovers
          .map((c) => `${c.date}: ${c.event} (${c.close} vs 21MA ${c.ma21})`)
          .join("; ")
      : "No 21 MA crossovers in period";
  const barsText =
    Array.isArray(benchmarkContext.recentBars) && benchmarkContext.recentBars.length > 0
      ? JSON.stringify(benchmarkContext.recentBars)
      : "[]";
  return `
    Benchmark Index (${benchmarkContext.label} / ${benchmarkContext.symbol}):
    - Overall Price Action & Trend: ${benchmarkContext.trendStructure || "N/A"} | Period Return: ${benchmarkContext.periodReturnPct !== null ? `${benchmarkContext.periodReturnPct}%` : "N/A"}
    - Swing Range: High ${benchmarkContext.periodHigh ?? "N/A"} (${benchmarkContext.periodHighDate || "?"}) | Low ${benchmarkContext.periodLow ?? "N/A"} (${benchmarkContext.periodLowDate || "?"}) | Max Drawdown in Period: ${benchmarkContext.maxDrawdownPct ?? "N/A"}%
    - Current State vs 21 MA: ${benchmarkContext.currentRegime} (Close: ${benchmarkContext.currentClose}, 21 MA: ${benchmarkContext.currentMa21})
    - Days Above 21 MA: ${benchmarkContext.daysAboveMa21} | Days Below 21 MA: ${benchmarkContext.daysBelowMa21}
    - Key 21 MA Crossovers: ${crossoverText}
    - Index Price Action Bars (date, OHLC, daily % change): ${barsText}
  `.trim();
}

export async function getPortfolioAnalysis(
  apiKey,
  model,
  positions,
  capitalInfo,
  country,
) {
  if (!apiKey)
    throw new Error("API Key is missing. Please add it in Settings.");

  const currency = country === "IN" ? "₹" : "$";
  const positionsJson = JSON.stringify((positions || []).map(mapPositionForPortfolioAi));

  const timeframeLabel = capitalInfo.timeframeLabel || "All Time";
  const scopeLabel = capitalInfo.scopeLabel || "All Stocks";
  const benchmarkPromptBlock = formatBenchmarkContextPrompt(capitalInfo.benchmarkContext);
  const holdStatsLine =
    capitalInfo.avgWinnerHoldDays !== null && capitalInfo.avgWinnerHoldDays !== undefined
      ? `Avg Winner Hold: ${capitalInfo.avgWinnerHoldDays}d | Avg Loser Hold: ${capitalInfo.avgLoserHoldDays ?? "N/A"}d`
      : "Avg Hold Days: N/A";

  let prompt = `
    Act as a practical, no-fluff swing trading performance coach.
    Analyze the trader's activity for the selected period and give clear, actionable coaching on what went well, recurring patterns, how positions are being held and managed, and how well they reacted to the benchmark index trend.

    Country Context: ${country}
    Timeframe Analyzed: ${timeframeLabel}
    Stock Scope: ${scopeLabel}
    Trades in Period: ${capitalInfo.totalTrades ?? positions?.length ?? 0} (${capitalInfo.closedCount ?? 0} closed, ${capitalInfo.openCount ?? 0} open)
    Account Capital: ${currency}${Number(capitalInfo.capital || 0).toLocaleString()}
    Period P&L: ${currency}${Number(capitalInfo.totalPnL || 0).toLocaleString()} (${Number(capitalInfo.returnPct || 0).toFixed(2)}% of capital)
    Win Rate: ${capitalInfo.winRate}% | Profit Factor: ${capitalInfo.profitFactor}
    Avg Win: ${currency}${capitalInfo.avgWin} | Avg Loss: ${currency}${capitalInfo.avgLoss}
    ${holdStatsLine}
    Open Risk: ${currency}${Number(capitalInfo.openRisk || 0).toLocaleString()} | Locked Profit: ${currency}${Number(capitalInfo.lockedProfit || 0).toLocaleString()}

    ${benchmarkPromptBlock}

    Trades Data (includes open, closed, and carried-over positions active in this period, with entryIndexRegime / exitIndexRegime vs 21 MA):
    ${positionsJson}

    Output MUST follow this EXACT 6-section markdown structure, using plain, direct language and citing actual stock symbols and numbers from the data:

    ### HOW YOU'RE DOING
    [2-3 sentences giving an honest verdict on the selected timeframe: net result, win/loss quality, and whether gains come from repeatable execution or a single outlier.]

    ### WHAT WENT WELL
    [2-3 bullet points highlighting specific winning setups, disciplined stops, good exits, or well-held winners (cite actual symbols/R-multiples).]

    ### PATTERNS & AREAS TO IMPROVE
    [2-3 bullet points identifying recurring patterns hurting results—e.g., stop-loss slips, letting losers run longer than winners, weak setups, or over-sizing/averaging down.]

    ### INDEX ALIGNMENT & MARKET TIMING
    [Evaluate how the trader reacted to the overall price action and 21 MA of ${capitalInfo.benchmarkContext?.label || "the Benchmark Index"}: Look at the index's trend structure, swing highs/lows, pullbacks/selloffs, and 21 MA crossovers. Did the trader reduce exposure, tighten stops, or exit into weakness when the index rolled over or broke below 21 MA? Or did they buy/hold aggressively into distribution/downtrends or get shaken out during a healthy uptrend? Cite specific trades and dates.]

    ### HOW YOU'RE HOLDING POSITIONS
    [Analyze holding durations (winners vs. losers), pyramiding/scaling behavior (buyCount/sellCount), and give specific advice on currently open positions (openRisk vs. lockedProfit, trailing stops, trimming vs. holding).]

    ### NEXT STEPS
    [2-3 concrete, specific rules or adjustments to apply in the next week/month.]

    Avoid textbook jargon or generic lectures. Base every point strictly on the provided trades.
  `;

  try {
    let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
    const response = await fetchGemini(apiKey, prompt, modelToUse, true, 3, false, true, null, {
      tier: CONFIG.MODEL_TIERS.REASONING_TEXT,
      expectJson: false,
    });
    return response.rawText;
  } catch (error) {
    const errorMsg = error.message || "Unknown error";
    const safeErrorMsg =
      apiKey && apiKey.length > 5
        ? errorMsg.replace(apiKey, "REDACTED")
        : errorMsg;
    throw new Error(safeErrorMsg, { cause: error });
  }
}

export async function getStockTradeAnalysis(
  apiKey,
  model,
  symbol,
  positions,
  capitalInfo,
  country,
) {
  if (!apiKey)
    throw new Error("API Key is missing. Please add it in Settings.");

  const currency = country === "IN" ? "₹" : "$";
  const benchmarkPromptBlock = formatBenchmarkContextPrompt(capitalInfo?.benchmarkContext);
  const detailedTradesJson = JSON.stringify(
    (positions || []).map((p) => ({
      ...mapPositionForPortfolioAi(p),
      openQty: p.openQty,
      totalBought: p.totalBought,
      totalSold: p.totalSold,
      transactions: (p.transactions || []).map((t) => ({
        type: t.type,
        date: t.date,
        price: t.price,
        qty: t.qty,
        indexRegime: t.indexRegime || null,
        indexPctFromMa21: t.indexPctFromMa21 ?? null,
      })),
    })),
  );

  const prompt = `
    Act as a practical, no-fluff swing trading performance coach conducting an in-depth single-stock trade review.
    Symbol: ${symbol}
    Country Context: ${country}
    Timeframe Context: ${capitalInfo?.timeframeLabel || "All Time"}
    Account Capital: ${currency}${Number(capitalInfo?.capital || 0).toLocaleString()}

    ${benchmarkPromptBlock}

    Detailed Trade & Transaction History for ${symbol} (includes each transaction's indexRegime vs 21 MA):
    ${detailedTradesJson}

    Output MUST follow this EXACT 4-section markdown structure, referencing exact dates, prices, quantities, stop levels, index alignment, and holding days from the data:

    ### TRADE SUMMARY & VERDICT
    [2 sentences summarizing overall execution on ${symbol} (closed vs. open status, P&L, R-multiple, holding days, and whether it was handled well).]

    ### ENTRY & POSITION BUILDING
    [Analyze the buy transactions: initial entry, any pyramiding or averaging down (buying below avg entry), position sizing, and whether entries occurred with the benchmark index Above or Below its 21 MA.]

    ### HOLDING, STOP & INDEX MANAGEMENT
    [Review how the position was held over time: initialStopLoss vs. activeStopLoss, partial trims/exits, whether stops were respected/trailed or widened, and how you reacted to the benchmark index's overall price action (pullbacks, swing breakdowns, rallies, and 21 MA) during the hold.]

    ### HOW TO HANDLE THIS BETTER
    [If any position in ${symbol} is still OPEN, give concrete next steps for managing it right now (stop placement, openRisk vs. lockedProfit, trim/hold criteria, and current index 21 MA context). If CLOSED, give 2-3 specific improvements for the next time a similar setup appears.]

    Keep every point grounded in the exact numbers provided. Do not invent price levels not supported by the data.
  `;

  try {
    let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
    const response = await fetchGemini(apiKey, prompt, modelToUse, true, 3, false, true, null, {
      tier: CONFIG.MODEL_TIERS.REASONING_TEXT,
      expectJson: false,
    });
    return response.rawText;
  } catch (error) {
    const errorMsg = error.message || "Unknown error";
    const safeErrorMsg =
      apiKey && apiKey.length > 5
        ? errorMsg.replace(apiKey, "REDACTED")
        : errorMsg;
    throw new Error(safeErrorMsg, { cause: error });
  }
}

export async function getRiskSuggestions(
  apiKey,
  model,
  symbol,
  entryPrice,
  timeframe = "3mo",
  candlesticks = [],
) {
  if (!apiKey)
    throw new Error("API Key is missing. Please add it in Settings.");

  const simplifiedCandles = (candlesticks || []).slice(-60).map((c) => ({
    close: Number(c.close?.toFixed(2) || 0),
    high: Number(c.high?.toFixed(2) || 0),
    low: Number(c.low?.toFixed(2) || 0),
    open: Number(c.open?.toFixed(2) || 0),
  }));

  const prompt = `
  Act as a senior institutional risk manager and technical analyst.
  Analyze the technical structure of the stock: ${symbol}.
  
  Context:
  - Entry Price: ${entryPrice}
  - Timeframe Context: ${timeframe}
  - Recent Price Action (Last 60 bars):
  ${JSON.stringify(simplifiedCandles)}
  
  Your task is to identify key structural support/resistance levels, calculate a reasonable stop-loss and profit target, and calculate the risk-to-reward ratio.
  
  Suggest a stop-loss that is structurally sound (e.g. below a key moving average, swing low, or support zone) and not too tight (to avoid market noise) or too wide (to keep risk small).
  Suggest 2 profit targets (Target 1 for partial trim, Target 2 for full exit).
  
  Respond ONLY with a valid JSON object matching this structure:
  {
    "suggestedStopLoss": 123.45,
    "suggestedStopLossPct": 2.5,
    "target1": 135.00,
    "target2": 145.00,
    "riskRewardRatio": "1 : 2.5",
    "justification": "Muted, professional 2-3 sentence technical explanation of why these levels were chosen (referencing specific support, swing lows, or moving averages)."
  }
  
  IMPORTANT: Return ONLY the raw JSON string. Do not wrap it in markdown code blocks.
  `;

  try {
    let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
    // Use isCustom=false to parse response as JSON
    return await fetchGemini(apiKey, prompt, modelToUse, false, 3, false, true, null, {
      tier: CONFIG.MODEL_TIERS.BALANCED_JSON,
      expectJson: true,
    });
  } catch (error) {
    const errorMsg = error.message || "Unknown error";
    const safeErrorMsg =
      apiKey && apiKey.length > 5
        ? errorMsg.replace(apiKey, "REDACTED")
        : errorMsg;
    throw new Error(safeErrorMsg, { cause: error });
  }
}

export async function classifySectorsInBulk(
  apiKey,
  model,
  stocks,
  country,
  availableSectors = [],
  signal = null,
  onProgress = null,
  options = {},
) {
  if (!apiKey || !stocks || stocks.length === 0) {
    return {};
  }
  if (signal?.aborted) {
    throw new Error("Bulk AI sector classification aborted.");
  }

  // 7 stocks per prompt provides deep reasoning fidelity and token headroom for value-chain tracing
  const chunkSize = options.chunkSize || CONFIG.AI_CHUNK_SIZE_SECTORS || 7;
  const total = stocks.length;
  const combinedResults = {};

  const isTest =
    typeof process !== "undefined" && process.env?.NODE_ENV === "test";
  const pacingDelayMs =
    options.pacingDelayMs ??
    (isTest ? 0 : CONFIG.AI_PACING_DELAY_MS || 18000);

  for (let i = 0; i < total; i += chunkSize) {
    if (signal?.aborted) {
      throw new Error("Bulk AI sector classification aborted.");
    }

    if (onProgress) {
      onProgress({ completed: i, total });
    }

    const chunk = stocks.slice(i, i + chunkSize);
    const sectorsList = availableSectors.map((s) => s.name || s).join(", ");
    const stocksJson = JSON.stringify(chunk);

    const prompt = `
    You are a Senior Equity Research Analyst and Industrial Supply-Chain Specialist for market "${country}".
    Task: Conduct an institutional value-chain analysis for each of the following stocks.
    Classify each into its Sector, primary Macro Theme, connected Thematic Exposure Vectors, core Business Scope, and downstream Dependent Themes / Sub-Catalysts:

    1. "sector": Standard broad industry category (choose from User's Defined Sector Categories list below, or assign a standard industry name like "Defense", "Electricals", "Chemicals", "Capital Goods", "Auto", "Telecom", "IT", "Banking", "Pharma").

    2. "macroTheme": Overarching primary secular CapEx cycle or structural wave funding the company's order books (2-4 words in Title Case).
       - NEVER use generic sectors (e.g. do NOT output "Electricals", "Information Technology", "Consumer Goods", or "Textiles").
       - DYNAMIC THEME SYNTHESIS FORMULA:
         Synthesize dynamically using the universal formula:
         [Specific Industry / Sub-Domain] + [Secular Driver / CapEx Wave / Structural Transition]
         Keep it 2 to 4 words in Title Case.
         Universal Examples across completely different sectors:
          * Biofuel equipment / Distilleries -> "Ethanol Blending & Biofuels"
          * Commercial Vehicle lending -> "Commercial Vehicle & Fleet Credit"
          * Shipbuilders & drydocks -> "Shipbuilding & Maritime Logistics"
          * Fine jewelry retail -> "Branded Jewellery Formalization"
          * Pathology lab chains -> "Preventive Diagnostics & Healthcare"
          * Cement / RMC -> "Civil Infrastructure & Housing CapEx"
          * High-voltage transmission cables -> "Power Grid 765kV & Transmission"
          * AI accelerator chips -> "AI Foundation Compute & Accelerators"
          * Wafer fab equipment & lithography -> "Semiconductor Equipment, EDA & Fabless IP"
          * Enterprise SaaS / CRM / Cloud software -> "Enterprise SaaS & Cloud Platforms"
          * Cybersecurity / Zero Trust / SIEM -> "Cloud Resiliency & Cybersecurity"
          * Biotech / Gene Editing / mRNA -> "Biotech, Genomics & Rare Diseases"
          * AdTech / Programmatic ads / CTV -> "Digital AdTech, Streaming & Connected Media"
          * Defense Tech / Autonomy / Counter-drone -> "Defense Tech & Autonomous Systems"
          * Single-family homebuilders -> "Residential Homebuilding & Building Products"
          * Buy Now Pay Later / Payment gateways -> "Fintech Lending, Payments & Digital Wallets"
          * Laminated tube packaging -> "Specialized Industrial & FMCG Packaging"
          * Sugar & Agritech -> "Sugar Agritech & Ethanol Expansion"
       - ANTI-COLLAPSE MANDATE:
         * NEVER collapse distinct industries into blunt generic buckets like "Consumer Goods", "Retail", or "Financial Services".
         * Commercial Banks & Lenders: MUST be tagged by their actual lending exposure (e.g. Commercial Vehicle Credit, Housing Finance, Micro-Credit, Capital Markets). NEVER classify a bank or lender as "Consumer, Retail & Lifestyle"!

    3. "thematicVectors": Array of 1 to 4 multi-thematic exposure vectors connecting this company's products to secular capital expenditure waves:
       [
         {
           "theme": "Connected Macro Theme (2-4 words Title Case)",
           "role": "Direct OEM | Pick-and-Shovel Enabler | Component Supplier | Infrastructure Provider | Financier / Capital Provider | Platform / Marketplace",
           "conviction": "High | Medium | Secondary",
           "thesis": "1 concise sentence explaining the specific value-chain connection"
         }
       ]
       - UNIVERSAL VALUE-CHAIN ROLES:
         * Direct OEM: End-product brand or prime contractor.
         * Pick-and-Shovel Enabler: Tooling, machinery, cables, process plants enabling the sector.
         * Component Supplier: Subsystems, raw chemicals, intermediate ingredients, or parts.
         * Infrastructure Provider: Utilities, grids, pipelines, toll roads, depositories.
         * Financier / Capital Provider: Commercial banks, NBFCs, credit underwriters.
         * Platform / Marketplace: Digital software portals, aggregators, exchanges.

    4. "businessScope": Comprehensive array of active commercial products, manufacturing lines, specialized components, or service segments (min 3, up to 8-10 items if the company has diverse operations). Keep granular, factual, and detailed.
    5. "dependentIndustries": Array of genuine downstream micro-catalysts, specific demand drivers, or end-market applications that drive order books for these products (min 2, up to 6 items). Keep granular and specific.

    Stocks to Classify (JSON format):
    ${stocksJson}

    User's Defined Sector Categories:
    [${sectorsList}]

    CORE PRINCIPLES & GUIDELINES:
    1. GROUNDED IN FACTUAL COMMERCIAL REALITY:
       - Base all tags strictly on verifiable products, active manufacturing, commercial customer order books, or stated CapEx.
       - If a company operates in traditional lines (e.g. standard home textiles, paper packaging, basic cement), keep it completely honest with its genuine economic drivers.

    2. TRACE VALUE CHAINS & CAPEX CYCLES:
       - Analyze what broader capital expenditure cycles or structural demand trends drive the company's primary commercial order books and revenue.

    3. CLEAN, STANDARDIZED TAXONOMY:
       - Output clean, concise, Title Case tags suitable for grouping and filtering across a portfolio.

    You MUST respond with a valid JSON object mapping each symbol to {
      "sector": "Sector Name",
      "macroTheme": "Primary Macro Theme",
      "thematicVectors": [
        {
          "theme": "Macro Theme Name",
          "role": "Pick-and-Shovel Enabler",
          "conviction": "High",
          "thesis": "Specific rationale"
        }
      ],
      "businessScope": ["Core Product 1", "Core Product 2"],
      "dependentIndustries": ["Downstream Catalyst 1", "Downstream Catalyst 2"]
    }.

    Respond ONLY with the raw JSON string, do not wrap in markdown or include any other text.
    `;

    let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
    let chunkResults = null;
    let attempts = 0;
    const maxChunkAttempts = 3;

    let lastChunkError = null;

    while (attempts < maxChunkAttempts) {
      if (signal?.aborted) {
        throw new Error("Bulk AI sector classification aborted.");
      }
      try {
        attempts++;
        // Use skipCircuitBreaker=true so transient bulk errors do NOT lock out single-stock analysis
        const res = await fetchGemini(apiKey, prompt, modelToUse, false, 2, true, true, signal, {
          tier: CONFIG.MODEL_TIERS.FAST_JSON,
          expectJson: true,
        });
        if (res && typeof res === "object") {
          for (const sym of Object.keys(res)) {
            if (res[sym]) {
              if (res[sym].macroTheme) {
                res[sym].macroTheme = normalizeMacroTheme(res[sym].macroTheme);
              }
              if (Array.isArray(res[sym].thematicVectors)) {
                res[sym].thematicVectors = normalizeThematicVectors(res[sym].thematicVectors);
              } else if (res[sym].macroTheme) {
                res[sym].thematicVectors = [{
                  theme: res[sym].macroTheme,
                  role: "Pick-and-Shovel Enabler",
                  conviction: "High",
                  thesis: Array.isArray(res[sym].dependentIndustries) && res[sym].dependentIndustries.length > 0
                    ? `Primary exposure driven by ${res[sym].dependentIndustries[0]}`
                    : `Core commercial exposure to ${res[sym].macroTheme}`,
                }];
              }
            }
          }
          chunkResults = res;
          Object.assign(combinedResults, res);
        }
        break; // Success: exit retry loop
      } catch (error) {
        lastChunkError = error;
        const errStr = error?.message || String(error);
        const is429 =
          errStr.includes("429") ||
          errStr.includes("RESOURCE_EXHAUSTED") ||
          errStr.includes("Quota") ||
          errStr.includes("AI Request Limit Reached");

        if (is429 && attempts < maxChunkAttempts && !signal?.aborted) {
          const retryMs = parseRetryAfterMs(errStr, 35000);
          const retrySecs = Math.ceil(retryMs / 1000);
          console.warn(
            `[classifySectorsInBulk] Rate limit reached on attempt ${attempts}. Pausing for ${retrySecs}s before auto-resuming chunk...`,
          );
          const stepWait = isTest ? 0 : 1000;
          for (let s = retrySecs; s > 0; s--) {
            if (signal?.aborted) {
              throw new Error("Bulk AI sector classification aborted.", { cause: error });
            }
            if (onProgress) {
              onProgress({
                completed: Object.keys(combinedResults).length,
                total,
                statusText: `Quota limit reached. Auto-resuming in ${s}s...`,
                isWaitingForQuota: true,
                retryInSecs: s,
              });
            }
            if (stepWait > 0) {
              await new Promise((r) => setTimeout(r, stepWait));
            }
          }
          continue; // Retry this chunk
        } else {
          console.error("[AI Bulk Sector Classification Failed]:", error);
          break;
        }
      }
    }

    if (!chunkResults) {
      const errStr = lastChunkError?.message || String(lastChunkError || "");
      const isQuota =
        errStr.includes("429") ||
        errStr.includes("RESOURCE_EXHAUSTED") ||
        errStr.includes("Quota") ||
        errStr.includes("quota");
      if (isQuota) {
        console.warn(
          "[classifySectorsInBulk] Quota exhausted across all retries. Stopping bulk loop early.",
        );
        if (onProgress) {
          onProgress({
            completed: Object.keys(combinedResults).length,
            total,
            statusText: "Quota limit reached. Stopped.",
            isWaitingForQuota: false,
          });
        }
        throw new Error(
          `Gemini API Quota Limit (429) reached: ${errStr}. Please check your Google Gemini quota or wait for the quota to reset.`,
          { cause: lastChunkError },
        );
      }
      break;
    }

    if (onProgress) {
      onProgress({
        completed: Object.keys(combinedResults).length,
        total,
        chunkResults,
      });
    }

    // Pacing delay between chunks (only when more chunks remain and delay > 0 and current chunk succeeded)
    if (chunkResults && i + chunkSize < total && pacingDelayMs > 0 && !signal?.aborted) {
      const waitSecs = Math.ceil(pacingDelayMs / 1000);
      const stepWait = isTest ? 0 : 1000;
      for (let s = waitSecs; s > 0; s--) {
        if (signal?.aborted) {
          throw new Error("Bulk AI sector classification aborted.");
        }
        if (onProgress) {
          onProgress({
            completed: Object.keys(combinedResults).length,
            total,
            chunkResults: null,
            statusText: `Chunk ${Math.floor(i / chunkSize) + 1} complete. Pacing next chunk in ${s}s...`,
            nextChunkIn: s,
          });
        }
        if (stepWait > 0) {
          await new Promise((r) => setTimeout(r, stepWait));
        }
      }
    }
  }

  return combinedResults;
}

export async function enrichStockMetadataAI(
  apiKey,
  model,
  symbol,
  name = "",
  sector = "",
) {
  if (!apiKey || !symbol) return null;
  const prompt = `Act as a senior equity research analyst and industrial supply-chain specialist.
Conduct an institutional value-chain analysis for stock symbol "${symbol}" (${name || symbol}), Sector: "${sector || "N/A"}".
Identify the primary Macro Theme, connected Thematic Exposure Vectors, core Business Scope, and downstream Dependent Themes & Sub-Catalysts.

OUTPUT SPECIFICATIONS:
1. "macroTheme": Overarching primary secular CapEx cycle or structural wave funding the company's order books (2-4 words in Title Case). Never use generic sectors like "Information Technology" or "Consumer Goods".
2. "thematicVectors": Array of 1 to 4 multi-thematic exposure vectors connecting this company's products to secular capital expenditure waves:
   [
     {
       "theme": "Macro Theme Name (2-4 words Title Case)",
       "role": "Direct OEM | Pick-and-Shovel Enabler | Component Supplier | Infrastructure Provider | Financier / Capital Provider | Platform / Marketplace",
       "conviction": "High | Medium | Secondary",
       "thesis": "1 concise sentence explaining the specific value-chain connection"
     }
   ]
3. "businessScope": Comprehensive array of active commercial products, manufacturing lines, specialized components, or service segments (min 3, up to 8-10 items).
4. "dependentIndustries": Array of genuine downstream micro-catalysts, specific demand drivers, or end-market applications that drive order books for these products (min 2, up to 6 items).

CORE VALUE-CHAIN PRINCIPLES (Applicable to ANY Industry or Company):
- Base all tags strictly on verifiable products, active manufacturing, commercial order books, or loan portfolios. Never assign speculative themes without factual operations.
- DYNAMIC THEME SYNTHESIS FORMULA:
  Synthesize the overarching macro theme dynamically using the universal formula:
  [Specific Industry / Sub-Domain] + [Secular Driver / CapEx Wave / Structural Transition]
  Keep it 2 to 4 words in Title Case.
  Examples of the dynamic formula across completely different sectors:
  * Biofuel equipment / Distilleries -> "Ethanol Blending & Biofuels"
  * Pre-owned truck financing -> "Commercial Vehicle & Fleet Credit"
  * Shipbuilders & drydocks -> "Shipbuilding & Maritime Logistics"
  * Fine jewelry retail -> "Branded Jewellery Formalization"
  * Pathology lab chains -> "Preventive Diagnostics & Healthcare"
  * Cement / RMC -> "Civil Infrastructure & Housing CapEx"
  * High-voltage transmission cables -> "Power Grid 765kV & Transmission"
  * AI accelerator chips -> "AI Foundation Compute & Accelerators"
  * Laminated tube packaging -> "Specialized Industrial & FMCG Packaging"
- SEPARATION OF CONGLOMERATE / GENERIC SILOS:
  * NEVER collapse specialized businesses into blunt generic buckets like "Consumer Goods", "Retail", "Information Technology", or "Financial Services".
  * Commercial Banks & Lenders: MUST be classified by their actual credit engine (e.g. Commercial Vehicle Credit, Housing Finance, Micro-Credit, Capital Markets). Never tag a bank under consumer retail!
- UNIVERSAL VALUE-CHAIN ROLES:
  * Direct OEM: End-product brand or prime contractor.
  * Pick-and-Shovel Enabler: Capital equipment, tooling, machinery, cables, process plants.
  * Component Supplier: Subsystems, raw chemicals, intermediate ingredients, or parts.
  * Infrastructure Provider: Grids, pipelines, utilities, toll roads, depositories.
  * Financier / Capital Provider: Commercial banks, NBFCs, credit underwriters.
  * Platform / Marketplace: Digital software portals, aggregators, exchanges.
- TRADITIONAL BUSINESSES REMAIN HONEST: If the company operates in traditional sectors, keep it strictly honest with its real drivers. Do not force high-tech themes where none exist.

Return ONLY a strict JSON object format without markdown block:
{
  "macroTheme": "Primary Macro Theme Name",
  "thematicVectors": [
    {
      "theme": "Primary Macro Theme Name",
      "role": "Pick-and-Shovel Enabler",
      "conviction": "High",
      "thesis": "Specific rationale"
    }
  ],
  "businessScope": ["Product/Segment 1", "Product/Segment 2", "Product/Segment 3"],
  "dependentIndustries": ["Sub-Catalyst 1", "Sub-Catalyst 2"]
}`;

  let modelToUse = model || CONFIG.DEFAULT_AI_MODEL;
  try {
    const res = await fetchGemini(apiKey, prompt, modelToUse, false, 3, true, true, null, {
      tier: CONFIG.MODEL_TIERS.BALANCED_JSON,
      expectJson: true,
    });
    if (res && typeof res === "object") {
      const macroTheme = typeof res.macroTheme === "string" ? normalizeMacroTheme(res.macroTheme.trim()) : "";
      let thematicVectors = Array.isArray(res.thematicVectors)
        ? normalizeThematicVectors(res.thematicVectors)
        : [];
      if (thematicVectors.length === 0 && macroTheme) {
        thematicVectors = [{
          theme: macroTheme,
          role: "Pick-and-Shovel Enabler",
          conviction: "High",
          thesis: Array.isArray(res.dependentIndustries) && res.dependentIndustries.length > 0
            ? `Primary exposure driven by ${res.dependentIndustries[0]}`
            : `Core commercial exposure to ${macroTheme}`,
        }];
      }

      return {
        macroTheme,
        thematicVectors,
        businessScope: Array.isArray(res.businessScope)
          ? res.businessScope
          : [],
        dependentIndustries: Array.isArray(res.dependentIndustries)
          ? res.dependentIndustries
          : [],
      };
    }
  } catch (err) {
    console.warn(`[AI Scope Enrichment Failed for ${symbol}]:`, err);
  }
  return null;
}
