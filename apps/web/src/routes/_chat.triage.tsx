import { createFileRoute } from "@tanstack/react-router";

import { triageSearchFromUrl } from "../components/triage/triage.logic";
import { TriagePage } from "../components/triage/TriagePage";

export const Route = createFileRoute("/_chat/triage")({
  validateSearch: triageSearchFromUrl,
  component: TriagePage,
});
