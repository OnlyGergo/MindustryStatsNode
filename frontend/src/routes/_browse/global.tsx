import { createFileRoute, Outlet } from "@tanstack/react-router";
import { DetailShell } from "../../components/server-list/DetailShell.tsx";
import { TabNav, type TabNavItem } from "../../components/layout/TabNav.tsx";
import PageHead from "../../components/ui/PageHead.tsx";

const GLOBAL_TABS: TabNavItem[] = [
  { to: "/global", label: "Gamemodes", exact: true },
  { to: "/global/networks", label: "Networks" },
];

/**
 * Global stats layout: the shared heading and tab bar (the same TabNav as the
 * admin section). Each tab is a child route under `routes/_browse/global/`.
 */
export const Route = createFileRoute("/_browse/global")({
  staticData: { title: "Global Stats", back: true },
  component: GlobalLayout,
});

function GlobalLayout() {
  return (
    <DetailShell>
      <div className="h-full flex flex-col">
        <TabNav tabs={GLOBAL_TABS} />
        <div className="flex-1 min-h-0 page-scroll">
          <div className="page">
            <PageHead title="Global stats" sub="Player counts across every tracked server" />
            <Outlet />
          </div>
        </div>
      </div>
    </DetailShell>
  );
}
