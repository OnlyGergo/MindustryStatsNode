import React, { useCallback, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useOnAnyOf, useVisibleNavItems, type NavItem } from "./navItems.tsx";
import { useDismiss } from "../../hooks/useDismiss.ts";

const LINK = "px-2.5 py-1 rounded-ui text-xs font-semibold transition-colors";
const ACTIVE = "text-tx bg-surf2 shadow-[inset_0_-2px_0_var(--acc)]";
const INACTIVE = "text-dim hover:text-tx";

/** "More ▾" dropdown for the less used pages, styled like the account menu. */
const MoreMenu: React.FC<{ items: NavItem[] }> = ({ items }) => {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(menuRef, open, close);
  const active = useOnAnyOf(items);

  return (
    <div
      className="relative"
      ref={menuRef}
      onKeyDown={(e) => {
        if (e.key === "Escape") triggerRef.current?.focus();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${LINK} flex items-center gap-1 ${active ? ACTIVE : INACTIVE}`}
      >
        More
        <svg
          className={`w-3 h-3 transition-transform ${open ? "rotate-180" : ""}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 mt-1 z-50 w-48 max-w-[calc(100vw-2rem)] bg-surf border border-bd rounded-ui shadow-xl overflow-hidden"
        >
          {items.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              role="menuitem"
              onClick={close}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm transition-colors hover:bg-acc/18 hover:text-tx"
              activeProps={{ className: "text-tx", "aria-current": "page" }}
              inactiveProps={{ className: "text-dim" }}
            >
              {item.icon}
              {item.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
};

/** Desktop page navigation: inline links plus a "More" dropdown, shown at `split` and wider. Mobile uses BottomDock. */
const NavMenu: React.FC = () => {
  const { main, more } = useVisibleNavItems();

  return (
    <nav aria-label="Pages" className="hidden split:flex items-center gap-0.5 mr-2 shrink-0">
      {main.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          className={LINK}
          activeProps={{ className: ACTIVE, "aria-current": "page" }}
          inactiveProps={{ className: INACTIVE }}
        >
          {item.label}
        </Link>
      ))}
      {more.length > 0 && <MoreMenu items={more} />}
    </nav>
  );
};

export default NavMenu;
