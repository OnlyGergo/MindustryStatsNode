import React, {useEffect, useRef, useState} from 'react';
import type {SortDirection} from '../hooks/useServerList';

export interface SortChoice<K extends string> {
  key: K;
  /** Short label for the trigger button and the menu row. */
  label: string;
  /** One line on what the value is. */
  hint: string;
  /** Wording for each direction. Omit for a sort that only goes one way. */
  directionLabels?: Record<SortDirection, string>;
}

interface SortDropdownProps<K extends string> {
  options: SortChoice<K>[];
  current: K;
  /** Omit when no option has a direction. */
  direction?: SortDirection;
  /** `direction` is only passed when the user picked one. */
  onSortChange: (key: K, direction?: SortDirection) => void;
  /** Title of the menu, e.g. "Sort servers by". */
  heading: string;
  footnote?: string;
}

function SortDropdown<K extends string>({
  options,
  current,
  direction,
  onSortChange,
  heading,
  footnote,
}: SortDropdownProps<K>) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const handleEscape = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      setIsOpen(false);
      triggerRef.current?.focus();
    }
  };

  const currentOption = options.find(option => option.key === current);

  const directionLabels = currentOption?.directionLabels;
  const description = `Sort by ${currentOption?.label}${directionLabels && direction ? ` — ${directionLabels[direction]}` : ''}`;

  const selectOption = (key: K) => {
    onSortChange(key);
    setIsOpen(false);
  };

  const selectDirection = (next: SortDirection) => {
    onSortChange(current, next);
    setIsOpen(false);
  };

  return (
    <div className="relative" ref={dropdownRef} onKeyDown={handleEscape}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={description}
        aria-label={description}
        onClick={() => setIsOpen(!isOpen)}
        className="btn w-full px-3 py-2 text-sm split:px-1 split:py-[3px] split:text-[11px] min-w-0"
      >
        <svg
          className="w-3.5 h-3.5 shrink-0"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 7h10M3 12h6M3 17h3M17 3v14m0 0l-4-4m4 4l4-4" />
        </svg>
        <span className="truncate">{currentOption?.label}</span>
        {directionLabels && (
          <svg
            className={`w-3 h-3 shrink-0 text-acc transition-transform ${
              direction === 'asc' ? 'rotate-180' : ''
            }`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute top-full right-0 mt-1 z-50 w-64 max-w-[calc(100vw-2rem)] bg-surf border border-bd rounded-ui shadow-xl"
        >
          <div className="text-xs text-dim uppercase tracking-wide px-3 pt-2 pb-1">
            {heading}
          </div>

          {options.map((option) => {
            const isSelected = option.key === current;
            return (
              <button
                key={option.key}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => selectOption(option.key)}
                className="w-full text-left px-3 py-2 hover:bg-acc/18 transition-colors"
              >
                <div className="flex justify-between items-center gap-2">
                  <span className={`text-sm ${isSelected ? 'text-acc font-medium' : 'text-dim'}`}>
                    {option.label}
                  </span>
                  {isSelected && (
                    <svg className="w-4 h-4 text-acc shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </div>
                <div className="text-xs text-dim mt-0.5">
                  {option.hint}
                </div>
              </button>
            );
          })}

          {directionLabels && (
            <div className="flex gap-2 p-2 border-t border-bd">
              <button
                type="button"
                onClick={() => selectDirection('asc')}
                className={`flex-1 text-xs px-2 py-1.5 rounded transition-colors ${
                  direction === 'asc' ? 'btn-acc' : 'btn'
                }`}
              >
                {directionLabels.asc}
              </button>
              <button
                type="button"
                onClick={() => selectDirection('desc')}
                className={`flex-1 text-xs px-2 py-1.5 rounded transition-colors ${
                  direction === 'desc' ? 'btn-acc' : 'btn'
                }`}
              >
                {directionLabels.desc}
              </button>
            </div>
          )}

          {footnote && (
            <div className="text-xs text-dim px-3 py-2 border-t border-bd">{footnote}</div>
          )}
        </div>
      )}
    </div>
  );
}

export default SortDropdown;
