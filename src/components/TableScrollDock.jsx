import React, { useEffect, useRef, useState, useCallback } from 'react';
import { ChevronLeft, ChevronRight, MoveHorizontal } from 'lucide-react';

export default function TableScrollDock({ containerRef, pathname, sidebarCollapsed }) {
  const activeTargetRef = useRef(null);
  const [hasStickyStatusBar, setHasStickyStatusBar] = useState(false);
  const [scrollState, setScrollState] = useState({
    visible: false,
    scrollLeft: 0,
    maxScroll: 0
  });

  const countHiddenColumns = useCallback((el) => {
    if (!el || !el.isConnected) return 0;
    const ths = Array.from(el.querySelectorAll(':scope > table > thead th')).filter((th) => {
      const r = th.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (ths.length === 0) {
      return el.scrollWidth - el.clientWidth >= 140 ? 2 : 0;
    }
    const cRect = el.getBoundingClientRect();
    let hiddenCount = 0;
    for (const th of ths) {
      const r = th.getBoundingClientRect();
      const visLeft = Math.max(cRect.left, r.left);
      const visRight = Math.min(cRect.right, r.right);
      const visW = Math.max(0, visRight - visLeft);
      if (visW < r.width * 0.6) hiddenCount += 1;
    }
    return hiddenCount;
  }, []);

  const syncScrollMetrics = useCallback((el) => {
    if (!el || !el.isConnected) {
      setScrollState({ visible: false, scrollLeft: 0, maxScroll: 0 });
      return;
    }
    const maxScroll = Math.max(0, Math.round(el.scrollWidth - el.clientWidth));
    if (maxScroll < 60 || countHiddenColumns(el) <= 1) {
      setScrollState({ visible: false, scrollLeft: 0, maxScroll: 0 });
      return;
    }
    const scrollLeft = Math.min(maxScroll, Math.max(0, Math.round(el.scrollLeft)));
    setScrollState((prev) => {
      if (prev.visible && prev.scrollLeft === scrollLeft && prev.maxScroll === maxScroll) {
        return prev;
      }
      return { visible: true, scrollLeft, maxScroll };
    });
  }, [countHiddenColumns]);

  const findBestOverflowContainer = useCallback(() => {
    const root = containerRef?.current;
    if (!root) return null;

    const candidates = Array.from(root.querySelectorAll('.overflow-x-auto')).filter((el) => {
      if (!el.isConnected || el.closest('[data-no-table-dock]')) return false;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 40 || rect.width <= 80) return false;
      if (rect.bottom < 40 || rect.top > window.innerHeight - 20) return false;
      if (el.scrollWidth - el.clientWidth < 60) return false;
      return countHiddenColumns(el) > 1;
    });

    if (candidates.length === 0) return null;

    // Priorizar el contenedor que contenga una tabla y tenga mayor área visible en pantalla
    let best = null;
    let bestScore = -1;
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      const visibleTop = Math.max(0, rect.top);
      const visibleBottom = Math.min(window.innerHeight, rect.bottom);
      const visibleHeight = Math.max(0, visibleBottom - visibleTop);
      const hasTableBonus = el.querySelector(':scope > table') ? 1000 : 0;
      const score = visibleHeight + hasTableBonus;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }, [containerRef, countHiddenColumns]);

  useEffect(() => {
    const root = containerRef?.current;
    if (!root) return;

    let rafId = null;
    let currentEl = null;

    const onTargetScroll = () => {
      if (currentEl) syncScrollMetrics(currentEl);
    };

    const reevaluate = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const stickyBar = Boolean(root.querySelector('[data-module-status-bar="sticky"]'));
        setHasStickyStatusBar((prev) => (prev === stickyBar ? prev : stickyBar));
        const nextEl = findBestOverflowContainer();
        if (nextEl !== currentEl) {
          if (currentEl) currentEl.removeEventListener('scroll', onTargetScroll);
          currentEl = nextEl;
          activeTargetRef.current = nextEl;
          if (currentEl) {
            currentEl.addEventListener('scroll', onTargetScroll, { passive: true });
          }
        }
        syncScrollMetrics(currentEl);
      });
    };

    const onWheel = (e) => {
      if (!e.shiftKey) return;
      const target = e.target?.closest?.('.overflow-x-auto');
      if (!target || target.scrollWidth <= target.clientWidth + 4) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (delta !== 0) {
        e.preventDefault();
        target.scrollLeft += delta;
        syncScrollMetrics(target);
      }
    };

    reevaluate();
    root.addEventListener('scroll', reevaluate, { passive: true });
    root.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', reevaluate);

    const observer = new MutationObserver(reevaluate);
    observer.observe(root, { childList: true, subtree: true });

    const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reevaluate) : null;
    if (resizeObs) resizeObs.observe(root);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (currentEl) currentEl.removeEventListener('scroll', onTargetScroll);
      root.removeEventListener('scroll', reevaluate);
      root.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', reevaluate);
      observer.disconnect();
      if (resizeObs) resizeObs.disconnect();
    };
  }, [containerRef, pathname, sidebarCollapsed, findBestOverflowContainer, syncScrollMetrics]);

  if (!scrollState.visible || scrollState.maxScroll <= 0) return null;

  const nudge = (delta) => {
    const el = activeTargetRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const handleSliderChange = (e) => {
    const val = Number(e.target.value);
    const el = activeTargetRef.current;
    if (!el) return;
    el.scrollLeft = val;
    syncScrollMetrics(el);
  };

  const pct = scrollState.maxScroll > 0
    ? Math.round((scrollState.scrollLeft / scrollState.maxScroll) * 100)
    : 0;

  return (
    <div
      className={`fixed ${hasStickyStatusBar ? 'bottom-14' : 'bottom-3'} left-2 right-2 ${sidebarCollapsed ? 'lg:left-20' : 'lg:left-64'} lg:right-6 z-40 flex justify-center pointer-events-none no-print`}
      data-no-table-dock="true"
    >
      <div className="pointer-events-auto bg-slate-900/90 backdrop-blur-md text-white border border-slate-700/80 shadow-xl rounded-2xl px-2.5 py-1 flex items-center gap-2 max-w-xs w-full">
        <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-bold text-slate-300 whitespace-nowrap">
          <MoveHorizontal size={13} className="text-sky-400" />
          Tabla
        </span>

        <button
          type="button"
          onClick={() => nudge(-260)}
          disabled={scrollState.scrollLeft <= 1}
          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
          title="Desplazar tabla a la izquierda"
        >
          <ChevronLeft size={16} />
        </button>

        <input
          type="range"
          min={0}
          max={scrollState.maxScroll}
          value={scrollState.scrollLeft}
          onChange={handleSliderChange}
          aria-label="Desplazamiento horizontal de tabla"
          className="flex-1 h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-sky-400"
        />

        <button
          type="button"
          onClick={() => nudge(260)}
          disabled={scrollState.scrollLeft >= scrollState.maxScroll - 1}
          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
          title="Desplazar tabla a la derecha"
        >
          <ChevronRight size={16} />
        </button>

        <span className="text-[10px] font-mono text-slate-300 w-8 text-right shrink-0">
          {pct}%
        </span>
      </div>
    </div>
  );
}
