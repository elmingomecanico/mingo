import React from 'react';

export default function ModuleStatusBar({
  items = [],
  rightText = null,
  variant = 'sticky',
  className = ''
}) {
  const isSticky = variant === 'sticky';

  return (
    <div
      data-module-status-bar={isSticky ? 'sticky' : 'embedded'}
      className={[
        'bg-slate-900/95 backdrop-blur-sm text-slate-100 px-3.5 py-2 border-slate-700/90 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] sm:text-xs no-print',
        isSticky
          ? 'sticky bottom-1 z-30 rounded-xl border shadow-lg shadow-slate-900/20 mt-4'
          : 'shrink-0 border-t',
        className
      ].filter(Boolean).join(' ')}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {items.map((item, idx) => {
          const Icon = item.icon;
          return (
            <span
              key={item.key || item.label || idx}
              className="inline-flex items-center gap-1.5 whitespace-nowrap"
              title={item.title}
            >
              {Icon && (
                <Icon
                  size={13}
                  className={item.iconClass || 'text-sky-400 shrink-0'}
                />
              )}
              <span className="text-slate-400">{item.label}:</span>
              <strong className={item.valueClass || 'font-black text-white'}>
                {item.value}
              </strong>
              {item.sub && (
                <span className="text-slate-400 text-[10px] hidden sm:inline">
                  ({item.sub})
                </span>
              )}
            </span>
          );
        })}
      </div>

      {rightText && (
        <span className="hidden xl:inline text-[10px] text-slate-400 font-mono truncate max-w-[340px]">
          {rightText}
        </span>
      )}
    </div>
  );
}
