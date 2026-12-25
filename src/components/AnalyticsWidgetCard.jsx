import React, { useRef, useState } from 'react';

const COL_SPAN_CLASSES = {
  3: 'lg:col-span-3',
  4: 'lg:col-span-4',
  5: 'lg:col-span-5',
  6: 'lg:col-span-6',
  7: 'lg:col-span-7',
  8: 'lg:col-span-8',
  9: 'lg:col-span-9',
  10: 'lg:col-span-10',
  11: 'lg:col-span-11',
  12: 'lg:col-span-12',
};

const MIN_COL = 3;
const MAX_COL = 12;
const MIN_HEIGHT = 180;
const MAX_HEIGHT = 1000;

/**
 * Reusable wrapper for Journal Analytics widgets providing:
 * - Drag-to-reorder via top-border grip handle (uses div[role=button] to avoid global button CSS override)
 * - Horizontal column-span resizing (right edge handle, snapped to 12-col grid)
 * - Vertical height resizing (bottom edge & corner handle, supports both growing and shrinking)
 * - Full light/dark mode support & responsive full-width stacking below lg
 */
const AnalyticsWidgetCard = ({
  id,
  label,
  colSpan = 6,
  minHeight = null,
  isDragging = false,
  isDragOver = false,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onResizeCol,
  onResizeHeight,
  className = '',
  children,
}) => {
  const cardRef = useRef(null);
  const [resizeHint, setResizeHint] = useState(null);
  const [dragAllowed, setDragAllowed] = useState(false);

  const clampedCol = Math.min(MAX_COL, Math.max(MIN_COL, Number(colSpan) || 6));
  const spanClass = COL_SPAN_CLASSES[clampedCol] || 'lg:col-span-6';
  const hasCustomHeight = Number.isFinite(minHeight) && minHeight >= MIN_HEIGHT;

  const startHorizontalResize = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const cardEl = cardRef.current;
    const gridEl = cardEl?.parentElement;
    if (!cardEl || !gridEl) return;

    const startX = e.clientX;
    const startCol = clampedCol;
    const gridWidth = gridEl.getBoundingClientRect().width;
    if (!gridWidth || gridWidth <= 0) return;
    const colWidth = gridWidth / 12;

    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    setResizeHint(`${startCol}/12`);

    const onMove = (moveEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const deltaCols = Math.round(deltaX / colWidth);
      const nextCol = Math.min(MAX_COL, Math.max(MIN_COL, startCol + deltaCols));
      setResizeHint(`${nextCol}/12`);
      onResizeCol?.(id, nextCol);
    };

    const onUp = () => {
      document.body.style.userSelect = prevUserSelect;
      setResizeHint(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startVerticalResize = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const cardEl = cardRef.current;
    if (!cardEl) return;

    const startY = e.clientY;
    const startHeight = cardEl.getBoundingClientRect().height;

    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    setResizeHint(`${Math.round(startHeight)}px`);

    const onMove = (moveEvent) => {
      const deltaY = moveEvent.clientY - startY;
      const nextHeight = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(startHeight + deltaY)));
      setResizeHint(`${nextHeight}px`);
      onResizeHeight?.(id, nextHeight);
    };

    const onUp = () => {
      document.body.style.userSelect = prevUserSelect;
      setResizeHint(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startCornerResize = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const cardEl = cardRef.current;
    const gridEl = cardEl?.parentElement;
    if (!cardEl || !gridEl) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const startCol = clampedCol;
    const startHeight = cardEl.getBoundingClientRect().height;
    const gridWidth = gridEl.getBoundingClientRect().width;
    const colWidth = gridWidth > 0 ? gridWidth / 12 : 100;

    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    setResizeHint(`${startCol}/12 · ${Math.round(startHeight)}px`);

    const onMove = (moveEvent) => {
      const nextCol = Math.min(MAX_COL, Math.max(MIN_COL, startCol + Math.round((moveEvent.clientX - startX) / colWidth)));
      const nextHeight = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(startHeight + (moveEvent.clientY - startY))));
      setResizeHint(`${nextCol}/12 · ${nextHeight}px`);
      onResizeCol?.(id, nextCol);
      onResizeHeight?.(id, nextHeight);
    };

    const onUp = () => {
      document.body.style.userSelect = prevUserSelect;
      setResizeHint(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      ref={cardRef}
      data-widget-id={id}
      draggable={dragAllowed}
      onDragStart={(e) => {
        if (!dragAllowed) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', id);
        } catch (_e) {}
        onDragStart?.(id);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOver?.(e, id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragAllowed(false);
        onDrop?.(e, id);
      }}
      onDragEnd={() => {
        setDragAllowed(false);
        onDragEnd?.();
      }}
      style={hasCustomHeight ? { height: `${minHeight}px` } : undefined}
      className={`group/widget relative min-w-0 flex flex-col transition-shadow duration-150 ${spanClass} ${
        hasCustomHeight ? 'self-start' : ''
      } ${
        isDragging ? 'opacity-50 scale-[0.99]' : ''
      } ${
        isDragOver ? 'ring-2 ring-indigo-500 ring-offset-2 ring-offset-[var(--background)] rounded-xl' : ''
      } ${className}`}
    >
      {/* Subtle Top Drag & Alignment Bar (sits cleanly on top border, never overlaps header buttons) */}
      <div className="absolute -top-2.5 right-3 z-20 flex items-center gap-1 opacity-0 group-hover/widget:opacity-100 focus-within:opacity-100 transition-opacity pointer-events-none group-hover/widget:pointer-events-auto">
        <span className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-slate-100/95 dark:bg-slate-800/95 text-slate-500 dark:text-slate-400 border border-slate-200/80 dark:border-slate-700/70 shadow-sm select-none">
          {clampedCol}/12
        </span>
        <div
          role="button"
          tabIndex={0}
          aria-label={`Drag to reorder ${label || id}`}
          title="Drag to reorder"
          onPointerDown={() => setDragAllowed(true)}
          onPointerUp={() => setDragAllowed(false)}
          onPointerLeave={() => setDragAllowed(false)}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100/95 hover:bg-slate-200 dark:bg-slate-800/95 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/70 shadow-sm cursor-grab active:cursor-grabbing text-[9px] font-bold select-none"
        >
          <svg viewBox="0 0 16 16" fill="currentColor" className="w-3 h-3">
            <circle cx="5" cy="4" r="1.25" />
            <circle cx="11" cy="4" r="1.25" />
            <circle cx="5" cy="8" r="1.25" />
            <circle cx="11" cy="8" r="1.25" />
            <circle cx="5" cy="12" r="1.25" />
            <circle cx="11" cy="12" r="1.25" />
          </svg>
        </div>
      </div>

      {/* Live Resize Badge */}
      {resizeHint && (
        <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-30 px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-mono font-black shadow-lg">
          {resizeHint}
        </div>
      )}

      {/* Widget Content (scrolls cleanly if resized shorter than natural content) */}
      <div className={`flex-1 flex flex-col min-w-0 min-h-0 ${hasCustomHeight ? 'overflow-y-auto overflow-x-hidden themed-scroll rounded-xl' : ''}`}>
        {children}
      </div>

      {/* Right-Edge Horizontal Resize Handle (desktop lg+) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${label || id} width`}
        title="Drag left/right to resize width"
        onPointerDown={startHorizontalResize}
        className="hidden lg:flex absolute top-3 bottom-3 -right-1.5 w-3 items-center justify-center cursor-ew-resize z-20 opacity-0 group-hover/widget:opacity-100 transition-opacity"
      >
        <span className="w-1 h-8 rounded-full bg-slate-300 dark:bg-slate-600 hover:bg-indigo-500 dark:hover:bg-indigo-400 transition-colors" />
      </div>

      {/* Bottom-Edge Vertical Resize Handle (desktop lg+) */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={`Resize ${label || id} height`}
        title="Drag up/down to resize height"
        onPointerDown={startVerticalResize}
        className="hidden lg:flex absolute left-4 right-4 -bottom-1.5 h-3 items-center justify-center cursor-ns-resize z-20 opacity-0 group-hover/widget:opacity-100 transition-opacity"
      >
        <span className="h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600 hover:bg-indigo-500 dark:hover:bg-indigo-400 transition-colors" />
      </div>

      {/* Bottom-Right Corner Dual Resize Grip (desktop lg+) */}
      <div
        title="Drag to resize width & height"
        onPointerDown={startCornerResize}
        className="hidden lg:flex absolute right-0.5 bottom-0.5 w-4 h-4 items-end justify-end cursor-nwse-resize z-20 opacity-0 group-hover/widget:opacity-100 transition-opacity text-slate-400 hover:text-indigo-500 dark:text-slate-500 dark:hover:text-indigo-400"
      >
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="w-3 h-3">
          <path d="M11 5L5 11" />
          <path d="M11 8.5L8.5 11" />
        </svg>
      </div>
    </div>
  );
};

export default AnalyticsWidgetCard;
