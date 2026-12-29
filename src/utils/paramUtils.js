import { parseInstitutionalDate } from "./dateUtils";
import { DEFAULT_DATA } from "../seed";

export function isParamRelevantForCountry(paramDef, country) {
  if (!paramDef || !paramDef.countries || paramDef.countries.length === 0) return true;
  return paramDef.countries.includes(country);
}

export function doesParamPassCheck(value, paramDef) {
  if (!paramDef || paramDef.isCheck === false) return false;

  const type = paramDef.type;
  const idealValues = paramDef.idealValues || [];

  if (type === "checkbox") {
    return value === true;
  }

  if (type === "number") {
    if (value === undefined || value === "" || value === null) return false;
    const numVal = parseFloat(value);
    if (isNaN(numVal)) return false;

    if (idealValues.length === 0) return false;

    return idealValues.some((ideal) => {
      const cond = String(ideal).trim();
      
      // 1. Comparison Operators
      if (cond.startsWith(">=")) return numVal >= parseFloat(cond.slice(2));
      if (cond.startsWith("<=")) return numVal <= parseFloat(cond.slice(2));
      if (cond.startsWith(">")) return numVal > parseFloat(cond.slice(1));
      if (cond.startsWith("<")) return numVal < parseFloat(cond.slice(1));
      
      // 2. Numerical Range (Format: "MIN - MAX")
      if (cond.includes("-")) {
        const parts = cond.split("-").map((s) => parseFloat(s.trim()));
        if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
          return numVal >= parts[0] && numVal <= parts[1];
        }
      }
      
      // 3. Exact Numeric Equality
      return numVal == parseFloat(cond);
    });
  }

  if (type === "date") {
    if (!value) return false;
    const dVal = parseInstitutionalDate(value);
    if (!dVal) return false;
    if (idealValues.length === 0) return false;

    return idealValues.some((ideal) => {
      const cond = String(ideal).trim();
      
      // Range check (using ' - ' or ' to ' to avoid conflict with date hyphens)
      const rangeParts = cond.split(/\s+(?:-|to)\s+/);
      if (rangeParts.length === 2) {
          const dMin = parseInstitutionalDate(rangeParts[0].trim());
          const dMax = parseInstitutionalDate(rangeParts[1].trim());
          if (dMin && dMax) {
              return dVal >= dMin && dVal <= dMax;
          }
      }

      if (cond.startsWith(">=")) {
        const dTarget = parseInstitutionalDate(cond.slice(2).trim());
        return dTarget ? dVal >= dTarget : false;
      }
      if (cond.startsWith("<=")) {
        const dTarget = parseInstitutionalDate(cond.slice(2).trim());
        return dTarget ? dVal <= dTarget : false;
      }
      if (cond.startsWith(">")) {
        const dTarget = parseInstitutionalDate(cond.slice(1).trim());
        return dTarget ? dVal > dTarget : false;
      }
      if (cond.startsWith("<")) {
        const dTarget = parseInstitutionalDate(cond.slice(1).trim());
        return dTarget ? dVal < dTarget : false;
      }

      const dTarget = parseInstitutionalDate(cond);
      return dTarget ? dVal.getTime() === dTarget.getTime() : false;
    });
  }

  // Fallback for select/text/other
  if (!value) return false;
  return idealValues.some((ideal) => String(ideal) == String(value));
}


export function getStockCheckSummary(stock, paramDefinitions, country) {
  const checkParams = Object.entries(paramDefinitions).filter(([, p]) => {
    if (p.isCheck === false) return false;
    return isParamRelevantForCountry(p, country);
  });
  
  const total = checkParams.length;
  if (total === 0) return { passed: 0, total: 0, ratio: 0 };
  
  let passed = 0;
  checkParams.forEach(([id, p]) => {
    const value = stock.params?.[id];
    if (doesParamPassCheck(value, p)) {
      passed++;
    }
  });

  return { passed, total, ratio: passed / total };
}

/**
 * Data scrubbing utility to fix orphaned or incorrectly scoped parameter definitions.
 * It also retires legacy global parameters (liquidity, adr) that have been superseded by country-specific versions.
 * NEW: It synchronizes the 'order' property from DEFAULT_DATA to ensure UI column sequence updates.
 */
export function scrubParamDefinitions(currentData) {
  if (!currentData || !currentData.paramDefinitions) return currentData;

  let changed = false;
  const newParams = { ...currentData.paramDefinitions };

  // Syncing logic: Propagate 'order' from code defaults to storage
  const defaultParams = DEFAULT_DATA.paramDefinitions || {};

  // Hydrate any newly introduced system parameters from seed.js
  Object.keys(defaultParams).forEach(key => {
    if (!newParams[key]) {
      newParams[key] = { ...defaultParams[key] };
      changed = true;
    }
  });

  Object.keys(newParams).forEach(key => {
    const p = newParams[key];
    const isMissingCountries = !p.countries || p.countries.length === 0;

    // A. Sync Order and essential properties from seed.js if they changed
    if (defaultParams[key]) {
      const defOrder = defaultParams[key].order;
      if (defOrder !== undefined && p.order !== defOrder) {
        p.order = defOrder;
        changed = true;
      }
    }

    // B. Auto-scope known country-specific prefixes if they are currently "Global"
    if (isMissingCountries) {
      if (key.startsWith('in.')) {
        p.countries = ['IN'];
        changed = true;
      } else if (key.startsWith('us.')) {
        p.countries = ['US'];
        changed = true;
      }
    }

    // C. Retire legacy redundant parameters (Deep Fix for duplicates)
    const isLegacyKey = ['liquidity', 'adr'].includes(key);
    if (isLegacyKey && isMissingCountries) {
      // Hide if market-specific modern keys exist
      if (newParams[`in.${key}`] || newParams[`us.${key}`]) {
        p.countries = ['_legacy_']; 
        changed = true;
      }
    }
  });

  // D. Ensure existing watchlists have visibleParams/visibleFilters arrays (repairs Zerodha-created watchlists)
  //    and include new system params like 'vcp_tightness'.
  let newWatchlists = currentData.watchlists;
  if (Array.isArray(newWatchlists)) {
    const allParamKeys = Object.keys(newParams);
    const defaultFilterKeys = allParamKeys.filter(k => newParams[k]?.filterable);

    newWatchlists = newWatchlists.map(w => {
      if (!w || typeof w !== 'object') return w;
      let wChanged = false;
      let visibleParams = Array.isArray(w.visibleParams) ? [...w.visibleParams] : null;
      let visibleFilters = Array.isArray(w.visibleFilters) ? [...w.visibleFilters] : null;

      if (visibleParams === null) {
        visibleParams = [...allParamKeys];
        wChanged = true;
      }
      if (visibleFilters === null) {
        visibleFilters = [...defaultFilterKeys];
        wChanged = true;
      }

      if (!visibleParams.includes("vcp_tightness")) {
        visibleParams.push("vcp_tightness");
        wChanged = true;
      }
      if (!visibleFilters.includes("vcp_tightness")) {
        visibleFilters.push("vcp_tightness");
        wChanged = true;
      }

      if (wChanged) {
        changed = true;
        return {
          ...w,
          visibleParams,
          visibleFilters,
        };
      }
      return w;
    });
  }

  return changed ? { ...currentData, paramDefinitions: newParams, watchlists: newWatchlists } : currentData;
}

/**
 * Dynamically resolves the actual parameter key from the definitions.
 * It prioritizes country-specific keys (e.g. "us.adr") over generic ones.
 * 
 * @param {Object} defs - Current parameter definitions
 * @param {string} defaultKey - The base key (e.g. 'adr')
 * @param {string} labelName - The label for fallback mapping
 * @param {string} countryCode - Current stock's country
 */
export function getActualParamKeyAndDef(defs, defaultKey, labelName, countryCode) {
    const country = countryCode?.toLowerCase() || "";
    
    // 1. Try country-prefixed exact match (e.g. "us.adr")
    const countryPrefixedKey = `${country}.${defaultKey}`;
    if (defs?.[countryPrefixedKey]) return { key: countryPrefixedKey, def: defs[countryPrefixedKey] };

    // 2. Try exact key match (e.g. "adr")
    if (defs?.[defaultKey]) return { key: defaultKey, def: defs[defaultKey] };
    
    // 3. Search by label, favoring the correct country
    let fallbackMatch = null;
    for (const [k, v] of Object.entries(defs || {})) {
        if (v.label?.toLowerCase() === labelName.toLowerCase()) {
            const isRelevant = !v.countries || v.countries.length === 0 || v.countries.includes(countryCode);
            if (isRelevant) return { key: k, def: v };
            if (!fallbackMatch) fallbackMatch = { key: k, def: v }; 
        }
    }
    return fallbackMatch || { key: defaultKey, def: null };
}

/**
 * Checks whether a numeric value matches a user-entered free-form filter condition.
 * Supports:
 * - Numerical ranges: "10-20", "50 - 60", "3-5"
 * - Comparison operators: ">50", ">=20", "<3", "<=10", "=5", "==5"
 * - Plain numeric equality: "5", "50"
 * - Forgiving on partial typing (e.g. ">" or "<")
 *
 * @param {number|string} value - The numeric value to test
 * @param {string} filterStr - The user-entered filter expression
 * @returns {boolean} - Whether the value matches the condition
 */
export function checkNumericFilterCondition(value, filterStr) {
  if (filterStr === undefined || filterStr === null) return true;
  const str = String(filterStr).trim();
  if (str === "") return true;

  const num = typeof value === 'number' ? value : parseFloat(String(value || '').replace(/[^0-9.-]/g, ''));
  if (isNaN(num)) return false;

  // 1. Numerical Range (e.g. "10-20", "50 - 60", "3 - 5")
  if (
    str.includes("-") &&
    !str.startsWith("-") &&
    !str.startsWith("<") &&
    !str.startsWith(">") &&
    !str.startsWith("=")
  ) {
    const parts = str.split("-");
    if (parts.length === 2) {
      const minStr = parts[0].trim().replace(/[^0-9.-]/g, '');
      const maxStr = parts[1].trim().replace(/[^0-9.-]/g, '');
      const min = parseFloat(minStr);
      const max = parseFloat(maxStr);
      if (!isNaN(min) && !isNaN(max)) {
        return num >= min && num <= max;
      }
    }
  }

  // 2. Comparison Operators (>=, <=, >, <, ==, =)
  const operators = [">=", "<=", ">", "<", "==", "="];
  for (const op of operators) {
    if (str.startsWith(op)) {
      const targetStr = str.slice(op.length).trim().replace(/[^0-9.-]/g, '');
      if (targetStr === "") return true; // incomplete typing like ">"
      const target = parseFloat(targetStr);
      if (isNaN(target)) return true;
      if (op === ">=") return num >= target;
      if (op === "<=") return num <= target;
      if (op === ">") return num > target;
      if (op === "<") return num < target;
      if (op === "==" || op === "=") return num === target;
    }
  }

  // 3. Plain numeric equality (or prefix match)
  const plainNum = parseFloat(str.replace(/[^0-9.-]/g, ''));
  if (!isNaN(plainNum)) {
    return num === plainNum;
  }

  return true;
}

const ACRONYMS = new Set([
  'IT', 'IPO', 'FMCG', 'NBFC', 'EV', 'PSU', 'MNC', 'SME', 'AI', 'OTB', 'VCP', 'PE', 'R&D', 'NSE', 'BSE'
]);

export function formatSectionTitle(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .split(/([\s\-_/&]+)/)
    .map((part) => {
      if (/^[\s\-_/&]+$/.test(part)) return part;
      const upper = part.toUpperCase();
      if (ACRONYMS.has(upper)) return upper;
      if (/^\d+[a-zA-Z]+$/.test(part)) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join('');
}

