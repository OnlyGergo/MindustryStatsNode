import { createFileRoute } from "@tanstack/react-router";
import { DetailShell } from "../../components/server-list/DetailShell.tsx";
import RecentChangesPanel from "../../components/timeline/RecentChangesPanel.tsx";
import PageHead from "../../components/ui/PageHead.tsx";
import { LoadingSpinner } from "../../components/LoadingSpinner.tsx";
import { docTitle } from "../../util/pageTitle.ts";

export const Route = createFileRoute("/_browse/history")({
  staticData: { title: "Serverlist Updates", back: true },
  head: () => ({ meta: [{ title: docTitle("Serverlist Updates") }] }),
  component: HistoryComponent,
  pendingComponent: () => (
      <DetailShell>
        <LoadingSpinner showText={false} />
      </DetailShell>
  ),
});

function HistoryComponent() {
  return (
    <DetailShell>
      <div className="page-scroll">
        <div className="page">
          <PageHead title="Serverlist Updates" sub="Servers added to, removed from and moved within the server lists" />
          <div className="panel-row">
            <RecentChangesPanel size="full" shown={50} />
          </div>
        </div>
      </div>
    </DetailShell>
  );
}
