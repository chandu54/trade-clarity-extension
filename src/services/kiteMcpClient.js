/**
 * Kite MCP (Model Context Protocol) OAuth 2.1 + Streamable HTTP Client
 * Connects to Zerodha's hosted https://mcp.kite.trade/mcp endpoint using
 * Dynamic Client Registration + PKCE via chrome.identity.launchWebAuthFlow.
 */

export const KITE_MCP_BASE = 'https://mcp.kite.trade';
export const KITE_MCP_ENDPOINT = `${KITE_MCP_BASE}/mcp`;
export const KITE_MCP_STORAGE_KEY = 'tc_kite_mcp_auth';
const KITE_MCP_DNR_RULE_ID = 9101;

/**
 * mcp.kite.trade/mcp rejects requests carrying `Origin: chrome-extension://...` with 403.
 * Ensures a dynamic declarativeNetRequest rule strips the `Origin` header on extension
 * requests to https://mcp.kite.trade/mcp* using our existing host_permissions.
 */
export async function ensureKiteMcpOriginRule() {
  if (typeof chrome === 'undefined' || !chrome.declarativeNetRequest?.updateDynamicRules) {
    return;
  }
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [KITE_MCP_DNR_RULE_ID],
      addRules: [
        {
          id: KITE_MCP_DNR_RULE_ID,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [{ header: 'origin', operation: 'remove' }],
          },
          condition: {
            urlFilter: `${KITE_MCP_ENDPOINT}*`,
            resourceTypes: ['xmlhttprequest', 'other'],
          },
        },
      ],
    });
  } catch (err) {
    console.warn('[KiteMCP] Failed to register Origin header rule:', err?.message || err);
  }
}

export class KiteMcpAuthError extends Error {
  constructor(message = 'Kite MCP authentication required') {
    super(message);
    this.name = 'KiteMcpAuthError';
    this.isAuthError = true;
  }
}

function isChromeStorageAvailable() {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

export async function getKiteMcpAuthState() {
  if (isChromeStorageAvailable()) {
    return new Promise((resolve) => {
      chrome.storage.local.get([KITE_MCP_STORAGE_KEY], (res) => {
        resolve(res?.[KITE_MCP_STORAGE_KEY] || null);
      });
    });
  }
  try {
    const raw = localStorage.getItem(KITE_MCP_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_e) {
    return null;
  }
}

export async function setKiteMcpAuthState(nextState) {
  if (isChromeStorageAvailable()) {
    return new Promise((resolve) => {
      if (!nextState) {
        chrome.storage.local.remove([KITE_MCP_STORAGE_KEY], () => resolve());
      } else {
        chrome.storage.local.set({ [KITE_MCP_STORAGE_KEY]: nextState }, () => resolve());
      }
    });
  }
  try {
    if (!nextState) localStorage.removeItem(KITE_MCP_STORAGE_KEY);
    else localStorage.setItem(KITE_MCP_STORAGE_KEY, JSON.stringify(nextState));
  } catch (_e) {}
}

export async function clearKiteMcpToken(preserveClientRegistration = true) {
  if (!preserveClientRegistration) {
    await setKiteMcpAuthState(null);
    return;
  }
  const prev = await getKiteMcpAuthState();
  if (!prev) return;
  await setKiteMcpAuthState({
    clientId: prev.clientId || null,
    redirectUri: prev.redirectUri || null,
    lastSyncAt: prev.lastSyncAt || null,
    lastSyncSummary: prev.lastSyncSummary || null,
    accessToken: null,
    expiresAt: null,
    mcpSessionId: null,
  });
}

function base64UrlEncode(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBase64Url(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Base64Url(input) {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

async function discoverOAuthMetadata() {
  const fallback = {
    authorization_endpoint: `${KITE_MCP_BASE}/authorize`,
    token_endpoint: `${KITE_MCP_BASE}/token`,
    registration_endpoint: `${KITE_MCP_BASE}/register`,
  };
  try {
    const res = await fetch(`${KITE_MCP_BASE}/.well-known/oauth-authorization-server`);
    if (!res.ok) return fallback;
    const json = await res.json();
    return {
      authorization_endpoint: json.authorization_endpoint || fallback.authorization_endpoint,
      token_endpoint: json.token_endpoint || fallback.token_endpoint,
      registration_endpoint: json.registration_endpoint || fallback.registration_endpoint,
    };
  } catch (_e) {
    return fallback;
  }
}

async function ensureClientRegistered(redirectUri, metadata) {
  const existing = await getKiteMcpAuthState();
  if (existing?.clientId && existing?.redirectUri === redirectUri) {
    return existing.clientId;
  }

  const regRes = await fetch(metadata.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'TradeClarity.market Extension',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });

  if (!regRes.ok) {
    const errText = await regRes.text().catch(() => '');
    throw new Error(`Kite MCP client registration failed (${regRes.status}): ${errText}`);
  }

  const regData = await regRes.json();
  if (!regData?.client_id) {
    throw new Error('Kite MCP registration response missing client_id.');
  }

  await setKiteMcpAuthState({
    ...(existing || {}),
    clientId: regData.client_id,
    redirectUri,
  });

  return regData.client_id;
}

export async function getKiteMcpConnectionStatus() {
  const state = await getKiteMcpAuthState();
  const now = Date.now();
  const hasToken = Boolean(state?.accessToken);
  const isExpired = Boolean(state?.expiresAt && now >= state.expiresAt);
  return {
    connected: hasToken && !isExpired,
    expired: hasToken && isExpired,
    lastSyncAt: state?.lastSyncAt || null,
    lastSyncSummary: state?.lastSyncSummary || null,
    expiresAt: state?.expiresAt || null,
  };
}

export async function connectKiteMcp() {
  if (typeof chrome === 'undefined' || !chrome.identity?.launchWebAuthFlow) {
    throw new Error('Chrome identity API is unavailable in this environment.');
  }

  const redirectUri = chrome.identity.getRedirectURL();
  const metadata = await discoverOAuthMetadata();
  const clientId = await ensureClientRegistered(redirectUri, metadata);

  const codeVerifier = randomBase64Url(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const oauthState = randomBase64Url(16);

  const authUrl = new URL(metadata.authorization_endpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', oauthState);
  authUrl.searchParams.set('scope', 'default');
  authUrl.searchParams.set('resource', KITE_MCP_ENDPOINT);

  const callbackUrlStr = await new Promise((resolve, reject) => {
    chrome.identity.launchWebAuthFlow(
      { url: authUrl.toString(), interactive: true },
      (responseUrl) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || 'Kite authorization cancelled.'));
          return;
        }
        if (!responseUrl) {
          reject(new Error('Kite authorization did not return a callback URL.'));
          return;
        }
        resolve(responseUrl);
      }
    );
  });

  const callbackUrl = new URL(callbackUrlStr);
  const returnedError = callbackUrl.searchParams.get('error');
  if (returnedError) {
    const desc = callbackUrl.searchParams.get('error_description') || returnedError;
    throw new Error(`Kite login error: ${desc}`);
  }

  const returnedState = callbackUrl.searchParams.get('state');
  if (returnedState !== oauthState) {
    throw new Error('OAuth state mismatch during Kite MCP login.');
  }

  const code = callbackUrl.searchParams.get('code');
  if (!code) {
    throw new Error('Authorization code missing from Kite callback.');
  }

  const tokenBody = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: codeVerifier,
    resource: KITE_MCP_ENDPOINT,
  });

  const tokenRes = await fetch(metadata.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody.toString(),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`Kite token exchange failed (${tokenRes.status}): ${errText}`);
  }

  const tokenData = await tokenRes.json();
  if (!tokenData?.access_token) {
    throw new Error('Kite token response missing access_token.');
  }

  const expiresInSec = Number(tokenData.expires_in || 0);
  // Default 12h fallback if server omits expires_in; Kite tokens expire daily
  const expiresAt = Date.now() + (expiresInSec > 0 ? expiresInSec * 1000 : 12 * 60 * 60 * 1000);

  const prev = await getKiteMcpAuthState();
  const nextState = {
    ...(prev || {}),
    clientId,
    redirectUri,
    accessToken: tokenData.access_token,
    expiresAt,
    mcpSessionId: null,
  };
  await setKiteMcpAuthState(nextState);
  return getKiteMcpConnectionStatus();
}

export function parseSseOrJsonPayload(rawText, contentType = '') {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  if (!contentType.includes('text/event-stream') && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
    return JSON.parse(trimmed);
  }

  // Extract last JSON-RPC message from SSE data frames
  const lines = trimmed.split(/\r?\n/);
  let lastJson = null;
  let dataBuffer = [];

  for (const line of lines) {
    if (line.startsWith('data:')) {
      dataBuffer.push(line.slice(5).trimStart());
    } else if (line.trim() === '' && dataBuffer.length > 0) {
      const joined = dataBuffer.join('\n').trim();
      dataBuffer = [];
      if (joined && joined !== '[DONE]') {
        try {
          lastJson = JSON.parse(joined);
        } catch (_e) {}
      }
    }
  }
  if (dataBuffer.length > 0) {
    const joined = dataBuffer.join('\n').trim();
    if (joined && joined !== '[DONE]') {
      try {
        lastJson = JSON.parse(joined);
      } catch (_e) {}
    }
  }

  if (lastJson) return lastJson;
  return JSON.parse(trimmed);
}

export function unwrapMcpToolResult(rpcResponse) {
  if (!rpcResponse) return null;
  if (rpcResponse.error) {
    throw new Error(rpcResponse.error.message || 'MCP tool error');
  }
  const result = rpcResponse.result;
  if (!result) return null;
  if (result.isError) {
    const errMsg = Array.isArray(result.content)
      ? result.content.map((c) => c.text || '').join(' ').trim()
      : 'MCP tool returned an error';
    if (/log\s*in|session|unauthorized|expired/i.test(errMsg)) {
      throw new KiteMcpAuthError(errMsg);
    }
    throw new Error(errMsg || 'MCP tool returned an error');
  }

  if (result.structuredContent !== undefined) {
    const sc = result.structuredContent;
    return sc?.data !== undefined && sc?.status ? sc.data : sc;
  }

  const contentList = Array.isArray(result.content) ? result.content : [];
  for (const block of contentList) {
    if (block?.type === 'text' && typeof block.text === 'string') {
      const txt = block.text.trim();
      if (!txt) continue;
      if (/please log in first|not logged in|session expired/i.test(txt)) {
        throw new KiteMcpAuthError(txt);
      }
      try {
        const parsed = JSON.parse(txt);
        if (parsed && typeof parsed === 'object' && 'data' in parsed && ('status' in parsed || Array.isArray(parsed.data) || Object.keys(parsed).length <= 5)) {
          return parsed.data;
        }
        return parsed;
      } catch (_e) {
        return txt;
      }
    }
  }
  return null;
}

async function sendMcpRequest(accessToken, sessionId, payload) {
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream',
    'Authorization': `Bearer ${accessToken}`,
  };
  if (sessionId) {
    headers['Mcp-Session-Id'] = sessionId;
  }

  const res = await fetch(KITE_MCP_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    await clearKiteMcpToken(true);
    throw new KiteMcpAuthError('Kite MCP session expired. Please reconnect.');
  }

  const nextSessionId = res.headers.get('mcp-session-id') || res.headers.get('Mcp-Session-Id') || sessionId || null;
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text().catch(() => '');

  if (!res.ok) {
    if (res.status === 404 && sessionId) {
      // Session expired on server side
      throw new KiteMcpAuthError('Kite MCP session expired. Please reconnect.');
    }
    throw new Error(`Kite MCP HTTP ${res.status}: ${text.slice(0, 300)}`);
  }

  const parsed = text ? parseSseOrJsonPayload(text, contentType) : null;
  return { data: parsed, sessionId: nextSessionId };
}

async function ensureMcpSession(accessToken) {
  const initRes = await sendMcpRequest(accessToken, null, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'tradeclarity-market', version: '3.5.2' },
    },
  });

  const sessionId = initRes.sessionId;
  // Best-effort initialized notification
  try {
    await sendMcpRequest(accessToken, sessionId, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
  } catch (_e) {}

  return sessionId;
}

export function normalizePositionsPayload(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'object') {
    if (Array.isArray(raw.data)) return raw.data;
    if (raw.data && typeof raw.data === 'object') {
      return normalizePositionsPayload(raw.data);
    }
    const net = Array.isArray(raw.net) ? raw.net : [];
    const day = Array.isArray(raw.day) ? raw.day : [];
    // Prefer net positions; fall back to day if net is empty
    return net.length > 0 ? net : day;
  }
  return [];
}

function extractArray(raw, candidateKeys = []) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'object') {
    if (Array.isArray(raw.data)) return raw.data;
    for (const key of candidateKeys) {
      if (Array.isArray(raw[key])) return raw[key];
    }
    if (raw.data && typeof raw.data === 'object') {
      return extractArray(raw.data, candidateKeys);
    }
  }
  return [];
}

/**
 * Resolves the argument object to invoke a grouped MCP tool (e.g. `portfolio`, `orders`, `gtt`)
 * by inspecting its JSON `inputSchema` from `tools/list`.
 */
function buildGroupedToolArgs(toolDef, candidateActions = []) {
  const props = toolDef?.inputSchema?.properties;
  if (!props || typeof props !== 'object') {
    return { action: candidateActions[0] };
  }

  // Prefer `mode` first (used by Zerodha's hosted mcp.kite.trade grouped tools)
  const propNames = Object.keys(props);
  const preferredKeys = ['mode', 'action', 'operation', 'op', 'command', 'method', 'type'];
  const discriminatorKey =
    preferredKeys.find((k) => propNames.includes(k)) ||
    propNames.find((k) => Array.isArray(props[k]?.enum) && props[k].enum.length > 0) ||
    propNames[0];

  if (!discriminatorKey) return {};
  const enumVals = props[discriminatorKey]?.enum;
  if (Array.isArray(enumVals) && enumVals.length > 0) {
    const lowerMap = new Map(enumVals.map((v) => [String(v).toLowerCase(), v]));
    for (const cand of candidateActions) {
      const exact = lowerMap.get(cand.toLowerCase());
      if (exact !== undefined) return { [discriminatorKey]: exact };
    }
    // Fallback substring match (e.g., "get_holdings" or "list_gtts")
    for (const cand of candidateActions) {
      const hit = enumVals.find((v) => String(v).toLowerCase().includes(cand.toLowerCase()));
      if (hit !== undefined) return { [discriminatorKey]: hit };
    }
    return null;
  }

  return { [discriminatorKey]: candidateActions[0] };
}

/**
 * Fetches today's trades, open positions, demat holdings, and active GTTs from Kite MCP.
 * Supports both the newer grouped tools (`orders`, `portfolio`, `gtt`) on mcp.kite.trade
 * and the legacy flat tools (`get_trades`, `get_positions`, `get_holdings`, `get_gtts`).
 */
export async function fetchKiteMcpPortfolioData() {
  const state = await getKiteMcpAuthState();
  if (!state?.accessToken || (state.expiresAt && Date.now() >= state.expiresAt)) {
    throw new KiteMcpAuthError('Kite MCP is not connected. Click Connect Kite to sign in.');
  }

  await ensureKiteMcpOriginRule();

  const accessToken = state.accessToken;
  const sessionId = await ensureMcpSession(accessToken);

  let availableToolsMap = null;
  const warnings = [];
  try {
    const listRes = await sendMcpRequest(accessToken, sessionId, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    });
    const tools = listRes?.data?.result?.tools;
    if (Array.isArray(tools)) {
      availableToolsMap = new Map(tools.map((t) => [t.name, t]));
    }
  } catch (err) {
    warnings.push(`tools/list: ${err?.message || err}`);
  }

  let nextRpcId = 10;
  const shapes = {};

  const callTool = async (metricKey, toolName, args = {}) => {
    try {
      const res = await sendMcpRequest(accessToken, sessionId, {
        jsonrpc: '2.0',
        id: nextRpcId++,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      });
      const unwrapped = unwrapMcpToolResult(res.data);
      const shape = unwrapped === null
        ? 'null'
        : Array.isArray(unwrapped)
          ? `Array(${unwrapped.length})`
          : typeof unwrapped === 'string'
            ? `str(${unwrapped.slice(0, 80).replace(/\s+/g, ' ')})`
            : `Obj(${Object.keys(unwrapped).join(',')})`;
      shapes[metricKey] = `${toolName}(${JSON.stringify(args)})->${shape}`;
      return unwrapped;
    } catch (err) {
      if (err?.isAuthError) throw err;
      const msg = err?.message || String(err);
      warnings.push(`${toolName}(${metricKey}): ${msg}`);
      shapes[metricKey] = `err(${msg.slice(0, 60)})`;
      console.warn(`[KiteMCP] Tool ${toolName} (${metricKey}) warning:`, msg);
      return null;
    }
  };

  const invokeMetric = async (metricKey, flatName, groupedName, candidateActions, extraArgs = {}) => {
    if (!availableToolsMap) {
      return callTool(metricKey, flatName, {});
    }
    if (availableToolsMap.has(flatName)) {
      return callTool(metricKey, flatName, {});
    }
    const groupedDef = availableToolsMap.get(groupedName);
    if (groupedDef) {
      const args = buildGroupedToolArgs(groupedDef, candidateActions);
      if (args !== null) {
        return callTool(metricKey, groupedName, { ...args, ...extraArgs });
      }
      warnings.push(`${groupedName}: no matching action for ${metricKey}`);
      shapes[metricKey] = `no-action(${groupedName})`;
      return null;
    }
    warnings.push(`${flatName}/${groupedName}: not listed by server`);
    shapes[metricKey] = 'missing';
    return null;
  };

  // Run sequentially to avoid concurrent state races on Mcp-Session-Id
  // Exact modes confirmed on mcp.kite.trade: orders.all_trades, portfolio.positions, portfolio.holdings (type=full), gtt.list
  const tradesRaw = await invokeMetric('get_trades', 'get_trades', 'orders', ['all_trades', 'trades', 'get_trades', 'list_trades'], { from: 0, limit: 500 });
  const positionsRaw = await invokeMetric('get_positions', 'get_positions', 'portfolio', ['positions', 'get_positions', 'list_positions'], { from: 0, limit: 500 });
  const holdingsRaw = await invokeMetric('get_holdings', 'get_holdings', 'portfolio', ['holdings', 'get_holdings', 'list_holdings'], { type: 'full', from: 0, limit: 500 });
  const gttsRaw = await invokeMetric('get_gtts', 'get_gtts', 'gtt', ['list', 'get', 'get_gtts', 'list_gtts', 'all'], { from: 0, limit: 500 });

  const trades = extractArray(tradesRaw, ['trades', 'items', 'results']);
  const positions = normalizePositionsPayload(positionsRaw);
  const holdings = extractArray(holdingsRaw, ['holdings', 'items', 'results']);
  const gtts = extractArray(gttsRaw, ['triggers', 'gtts', 'items', 'results']);

  const fetchedAt = Date.now();
  await setKiteMcpAuthState({
    ...state,
    mcpSessionId: sessionId,
    lastSyncAt: fetchedAt,
  });

  const debug = {
    toolCount: availableToolsMap ? availableToolsMap.size : null,
    tools: availableToolsMap ? Array.from(availableToolsMap.keys()) : null,
    counts: {
      trades: trades.length,
      positions: positions.length,
      holdings: holdings.length,
      gtts: gtts.length,
    },
    shapes,
    warnings,
  };
  return { trades, positions, holdings, gtts, fetchedAt, debug };
}
