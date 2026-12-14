import { createFileRoute } from "@tanstack/react-router";
import { DetailShell } from "../../components/server-list/DetailShell";
import RecentChangesPanel from "../../components/timeline/RecentChangesPanel";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { docTitle } from "../../util/pageTitle.ts";

export const Route = createFileRoute("/_browse/")({
  staticData: { title: "Servers" },
  head: () => ({ meta: [{ title: docTitle("Servers") }] }),
  component: IndexComponent,
  pendingComponent: () => (
      <DetailShell>
        <LoadingSpinner showText={false} />
      </DetailShell>
  ),
});

function IndexComponent() {
  return (
    <DetailShell>
      <div className="page-scroll">
        <div className="page">
          <p className="text-dim text-sm">Choose a server or network from the list to view detailed information.</p>
          {/* Home page widgets: more slot into this row. */}
          <div className="panel-row">
            <RecentChangesPanel />
          </div>
        </div>
      </div>
    </DetailShell>
  );
}
