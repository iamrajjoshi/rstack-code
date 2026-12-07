import { useGT } from "gt-react";

import type { TriageEntry } from "./triage.logic";

/** What an entry waits on, in a word or two, for its row. */
export function useTriageReason(): (entry: TriageEntry) => string {
  const gt = useGT();
  return (entry) => {
    if (entry.group === "needsYou") {
      switch (entry.status) {
        case "approval":
          return gt({ context: "triage row: thread waits for an approval" })`Approval`;
        case "input":
          return gt({ context: "triage row: thread asked the user a question" })`Question`;
        case "request":
          return gt({
            context: "triage row: a guest's message waits for the owner",
          })`Guest message`;
        case "limited":
          return gt({ context: "triage row: thread stopped at a usage limit" })`Usage limit`;
        case "failed":
          return gt({ context: "triage row: thread's turn failed" })`Failed`;
        default:
          return "";
      }
    }
    switch (entry.group) {
      case "review":
        return gt({ context: "triage row: thread finished and the user has not looked" })`Done`;
      case "working":
        return gt({ context: "triage row: thread is working" })`Working`;
      default:
        return "";
    }
  };
}
