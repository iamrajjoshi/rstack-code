import { useGT } from "gt-react";

import type { TriageEntry } from "./triage.logic";

/** What an entry waits on, in a word or two, for its row. */
export function useTriageReason(): (entry: TriageEntry) => string {
  const gt = useGT();
  const board = (needs: string | null) =>
    needs === "approval"
      ? gt({ context: "triage row: a board question asking for approval" })`Approval on board`
      : needs === "decision"
        ? gt({ context: "triage row: a board question asking for a decision" })`Decision on board`
        : gt({ context: "triage row: a question asked on rstack-board" })`Question on board`;
  return (entry) => {
    if (entry.kind === "board") {
      return entry.item.kind === "task"
        ? gt({ context: "triage row: a board task ready to start" })`Ready to start`
        : board(entry.item.needs);
    }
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
          return entry.board === null ? "" : board(entry.board.needs);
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
