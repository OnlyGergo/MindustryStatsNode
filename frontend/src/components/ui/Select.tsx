import React from "react";

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  "aria-label": string;
  /** Sizing of the select itself, e.g. a compact one in the sidebar. */
  className?: string;
  /** Sizing of the wrapper. */
  wrapperClassName?: string;
  /** `<option>`s. */
  children: React.ReactNode;
}

/** Native select styled like a button, with the theme's chevron. */
export const Select: React.FC<SelectProps> = ({ value, onChange, className = "", wrapperClassName = "", children, ...rest }) => (
  <div className={`relative max-w-full min-w-0 ${wrapperClassName}`}>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={rest["aria-label"]}
      className={`btn appearance-none truncate max-w-full pl-3 pr-8 bg-surf2 focus:border-acc ${className}`}
    >
      {children}
    </select>
    <div className="absolute inset-y-0 right-0 flex items-center pr-2.5 pointer-events-none text-dim">
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
      </svg>
    </div>
  </div>
);

export default Select;
