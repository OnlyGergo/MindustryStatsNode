import React, { useCallback, useState } from "react";
import { Link, useMatches } from "@tanstack/react-router";
import { MoreIcon, ServersIcon, useOnAnyOf, useVisibleNavItems } from "./navItems.tsx";
import BottomSheet from "./BottomSheet.tsx";

const SERVER_ROUTES = new Set(["/_browse/", "/_browse/server/$serverId", "/_browse/network/$networkId"]);

/** Mobile tab bar, last flex child of the shell. Hidden at `split` and wider. */
const BottomDock: React.FC = () => {
  const { main: items, more } = useVisibleNavItems();
  const onMore = useOnAnyOf(more);
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const onServers = useMatches({ select: (m) => SERVER_ROUTES.has(m[m.length - 1]?.routeId ?? "") });

  const base = "flex-1 flex flex-col items-center gap-[3px] pt-2 pb-3 text-[11px] font-semibold transition-colors [&_svg]:w-[22px] [&_svg]:h-[22px]";
  const cls = (active: boolean) => `${base} ${active ? "text-acc" : "text-dim"}`;

  return (
    <nav
      aria-label="Primary"
      className="split:hidden shrink-0 flex bg-topbg border-t border-bd pb-[env(safe-area-inset-bottom)]"
    >
      <Link to="/" className={cls(onServers)} aria-current={onServers ? "page" : undefined}>
        <ServersIcon />
        Servers
      </Link>
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          className={base}
          activeProps={{ className: "text-acc", "aria-current": "page" }}
          inactiveProps={{ className: "text-dim" }}
        >
          {item.icon}
          {item.dockLabel ?? item.label}
        </Link>
      ))}
      {more.length > 0 && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label="More pages"
          onClick={() => setMoreOpen(true)}
          className={cls(onMore)}
        >
          <MoreIcon />
          More
        </button>
      )}
      <BottomSheet open={moreOpen} onClose={closeMore} label="More pages">
        {more.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            onClick={closeMore}
            className="flex items-center gap-3 min-h-11 px-3 rounded-lg text-sm transition-colors hover:bg-acc/18 hover:text-tx [&_svg]:w-5 [&_svg]:h-5"
            activeProps={{ className: "text-acc", "aria-current": "page" }}
            inactiveProps={{ className: "text-dim" }}
          >
            {item.icon}
            {item.label}
          </Link>
        ))}
      </BottomSheet>
    </nav>
  );
};

export default BottomDock;
