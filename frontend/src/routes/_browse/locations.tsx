import { createFileRoute } from "@tanstack/react-router";
import { DetailShell } from "../../components/server-list/DetailShell.tsx";
import LocationsPage from "../../components/locations/LocationsPage.tsx";
import { docTitle } from "../../util/pageTitle.ts";

export const Route = createFileRoute("/_browse/locations")({
  staticData: { title: "Locations", back: true },
  head: () => ({ meta: [{ title: docTitle("Server Locations") }] }),
  component: () => (
    <DetailShell>
      <LocationsPage />
    </DetailShell>
  ),
});
