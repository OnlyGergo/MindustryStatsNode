import React from "react";
import { useRouterState } from "@tanstack/react-router";
import { useAuth } from "../../context/AuthContext.tsx";
import { AuthMe } from "../../../../common/models/auth";

export interface NavItem {
  to: "/inactive" | "/history" | "/locations" | "/global" | "/maps" | "/leaderboard" | "/admin";
  label: string;
  /** Shorter label for the mobile dock. */
  dockLabel?: string;
  icon?: React.ReactNode;
  /** Tucked into the "More" menu (desktop dropdown, mobile "..." sheet) instead of a top-level link. */
  more?: boolean;
  /** Hidden when this returns false. Always shown when omitted. */
  visible?: (me: AuthMe | null) => boolean;
}

/** Line icons from the theme preview: 24px grid, 1.8 stroke, currentColor. */
const Ico: React.FC<{ d: React.ReactNode }> = ({ d }) => (
  <svg
    className="w-4 h-4 shrink-0"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {d}
  </svg>
);

export const ServersIcon: React.FC = () => (
  <Ico
    d={
      <>
        <rect x="3" y="4" width="18" height="6" rx="1.5" />
        <rect x="3" y="14" width="18" height="6" rx="1.5" />
        <path d="M7 7h.01M7 17h.01" />
      </>
    }
  />
);

export const MoreIcon: React.FC = () => (
  <Ico d={<path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />} />
);

export const navItems: NavItem[] = [
  {
    to: "/global",
    label: "Global",
    icon: <Ico d={<path d="M5 20v-8M12 20V4M19 20v-5" />} />,
  },
  {
    to: "/maps",
    label: "Maps",
    icon: <Ico d={<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14" />} />,
  },
  {
    to: "/leaderboard",
    label: "Leaderboard",
    dockLabel: "Top",
    icon: <Ico d={<path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M9 20h6" />} />,
  },
  {
    to: "/history",
    label: "Serverlist Updates",
    more: true,
    icon: <Ico d={<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>} />,
  },
  {
    to: "/locations",
    label: "Locations",
    more: true,
    icon: <Ico d={<><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z" /><circle cx="12" cy="10" r="2.5" /></>} />,
  },
  {
    to: "/inactive",
    label: "Inactive servers",
    more: true,
    icon: <Ico d={<><circle cx="12" cy="12" r="9" /><path d="M9 9l6 6M15 9l-6 6" /></>} />,
  },
  {
    to: "/admin",
    label: "Admin",
    visible: (me) => !!me?.isAdmin,
    icon: <Ico d={<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />} />,
  },
];

/** Visible nav items, split into top-level links and the "More" menu's entries. */
export const useVisibleNavItems = (): { main: NavItem[]; more: NavItem[] } => {
  const { me } = useAuth();
  const visible = navItems.filter((item) => !item.visible || item.visible(me));
  return { main: visible.filter((i) => !i.more), more: visible.filter((i) => i.more) };
};

/** Whether the current page is one of `items` (lights up the "More" trigger). */
export const useOnAnyOf = (items: NavItem[]): boolean =>
  useRouterState({ select: (s) => items.some((i) => s.location.pathname === i.to || s.location.pathname.startsWith(`${i.to}/`)) });
