import { createFileRoute } from "@tanstack/react-router";

import { boardSearchFromUrl } from "../components/board/boardEntry.logic";
import { TriagePage } from "../components/triage/TriagePage";

export const Route = createFileRoute("/_chat/board")({
  validateSearch: boardSearchFromUrl,
  component: TriagePage,
});
