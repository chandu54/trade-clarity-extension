import React from 'react';

/**
 * MovingAverageRibbon - Centralized technical status visualization
 * 
 * @param {string} value - The comma-separated or descriptive MA status (e.g. "Above all", "Above 5, 10")
 * @param {string} variant - 'full' (standard badges) or 'compact' (mini badges for widget)
 * @param {boolean} showLabel - Whether to show the "MA" identifier
 */
export function MovingAverageRibbon({ value, variant = 'full', showLabel = false }) {
  if (!value || typeof value !== "string") return null;

  const mas = ["5", "10", "21", "50", "200"];
  const aboveSet = new Set();
  const lowerValue = value.toLowerCase();

  if (lowerValue.includes("above")) {
    if (lowerValue.includes("all")) {
      mas.forEach(m => aboveSet.add(m));
    } else {
      mas.forEach(m => {
        const regex = new RegExp(`\\b${m}\\b`);
        if (regex.test(lowerValue)) {
          aboveSet.add(m);
        }
      });
    }
  }

  const isCompact = variant === 'compact';

  return (
    <div
      className={`ma-ribbon-v2 ${isCompact ? 'compact-ribbon' : ''}`}
      title={value}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: isCompact ? '3px' : '4px',
        verticalAlign: 'middle',
      }}
    >
      {showLabel && (
        <span
          className={isCompact ? 'ma-label-compact' : 'ma-label-full'}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            fontSize: isCompact ? '9px' : '10px',
            fontWeight: 800,
            fontFamily: "'JetBrains Mono', monospace, sans-serif",
            color: '#94a3b8',
            marginRight: isCompact ? '4px' : '6px',
            userSelect: 'none',
          }}
        >
          {isCompact ? 'MA' : 'Moving Averages'}
          <span className="ma-label-colon" style={{ fontWeight: 800, opacity: 0.85, marginLeft: '1px' }}>:</span>
        </span>
      )}
      {mas.map((ma) => {
        const isAbove = aboveSet.has(ma);
        return (
          <div
            key={ma}
            className={`ma-badge-v2 ${isAbove ? 'above' : 'below'} ${isCompact ? 'compact-badge' : ''}`}
            title={`Price is ${isAbove ? "ABOVE" : "BELOW"} the ${ma} MA`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: isCompact ? '20px' : '26px',
              height: isCompact ? '16px' : '20px',
              fontSize: isCompact ? '9px' : '10px',
              fontWeight: 800,
              fontFamily: "'JetBrains Mono', monospace, sans-serif",
              borderRadius: '3px',
              border: isAbove ? '1.2px solid #10b981' : '1.2px solid #ef4444',
              color: isAbove ? '#10b981' : '#ef4444',
              background: isAbove ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
              boxSizing: 'border-box',
              lineHeight: '1',
              userSelect: 'none',
            }}
          >
            {ma}
          </div>
        );
      })}
    </div>
  );
}

export default MovingAverageRibbon;
