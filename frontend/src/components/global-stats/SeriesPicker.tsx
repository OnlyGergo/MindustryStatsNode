import React, { useState, useMemo } from "react";
import SeriesSwatch from "../SeriesSwatch.tsx";

// Fixed locale: the legend is server-rendered, and the browser's must not differ.
const nf = new Intl.NumberFormat("en-US");

interface SeriesPickerProps {
    /** Series names, in display order. */
    items: string[];
    /** Number shown beside each series (its peak, or its value at an instant). */
    values: Record<string, number>;
    /** Optional text after the number, e.g. a percentage. */
    suffix?: (item: string) => string | null;
    visible: Set<string>;
    onChange: (visible: Set<string>) => void;
    /** What the series are, for the search box and empty state ("gamemodes"). */
    noun: string;
}

/**
 * Searchable checklist that picks which series a chart shows, with select/clear
 * all. Shared by every global stats tab.
 */
export const SeriesPicker: React.FC<SeriesPickerProps> = ({ items, values, suffix, visible, onChange, noun }) => {
    const [searchQuery, setSearchQuery] = useState("");

    const filtered = useMemo(() => {
        const q = searchQuery.toLowerCase();
        return items.filter((item) => item.toLowerCase().includes(q));
    }, [items, searchQuery]);

    const toggle = (item: string) => {
        const next = new Set(visible);
        if (next.has(item)) next.delete(item);
        else next.add(item);
        onChange(next);
    };

    return (
        <div className="flex flex-col h-full min-w-0 text-xs sm:text-sm text-tx">
            <div className="mb-2.5">
                <input
                    type="text"
                    placeholder={`Search ${noun}...`}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="field"
                />
            </div>

            <div className="flex flex-wrap gap-2 mb-3">
                <button onClick={() => onChange(new Set(items))} className="btn flex-1 min-w-0 text-[11px] text-dim">
                    Select All
                </button>
                <button onClick={() => onChange(new Set())} className="btn flex-1 min-w-0 text-[11px] text-dim">
                    Clear All
                </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-1 max-h-65 @3xl:max-h-none">
                {filtered.length === 0 ? (
                    <div className="text-center text-xs text-dim py-6">No matching {noun} found</div>
                ) : (
                    filtered.map((item) => {
                        const isChecked = visible.has(item);
                        const extra = suffix?.(item);
                        return (
                            <label
                                key={item}
                                className={`flex items-center justify-between gap-2 px-2 sm:px-2.5 py-1.5 rounded cursor-pointer select-none transition-all border border-transparent border-t-bd ${
                                    isChecked ? "text-tx" : "text-dim opacity-60 hover:opacity-100"
                                }`}
                            >
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <input
                                        type="checkbox"
                                        checked={isChecked}
                                        onChange={() => toggle(item)}
                                        className="accent-acc h-3.5 w-3.5 shrink-0 rounded border-bd bg-surf text-acc"
                                    />
                                    <SeriesSwatch label={item} className="w-2 h-2 rounded-xs" />
                                    <span className="truncate text-xs font-medium">{item}</span>
                                </div>
                                <span className="shrink-0 flex items-baseline gap-1.5">
                                    {extra && <span className="text-[11px] text-dim">{extra}</span>}
                                    <span className="font-head font-bold text-sm text-dim">{nf.format(values[item] || 0)}</span>
                                </span>
                            </label>
                        );
                    })
                )}
            </div>
        </div>
    );
};

export default SeriesPicker;
