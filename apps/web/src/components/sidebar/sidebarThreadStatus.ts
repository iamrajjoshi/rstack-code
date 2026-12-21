import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { useGT, plural, part } from "gt-react";

import type { summarizeChildThreads } from "./SidebarChildThreads.logic";

/** The status words compact thread rows show, coloured as the sidebar shows them. */
export function useSidebarThreadStatusLabels(): Readonly<Record<ThreadListStatus, string>> {
  const gt = useGT();
  return {
    connecting: gt`Connecting`,
    reconnecting: gt`Reconnecting`,
    offline: gt`Offline`,
    preparing: gt`Setting up`,
    working: gt({ context: "thread status" })`Working`,
    waiting: gt({ context: "thread status" })`Waiting`,
    approval: gt({ context: "thread status: needs approval" })`Approval`,
    input: gt({ context: "thread status: needs user input" })`Input`,
    action: gt({
      context: "thread status: the agent waits until the user does something outside the thread",
    })`Needs you`,
    request: gt({ context: "thread status: guest request" })`Request`,
    limited: gt({ context: "thread status: usage limited" })`Limited`,
    failed: gt({ context: "thread status" })`Failed`,
    ready: gt({ context: "thread status" })`Done`,
  };
}

export const SIDEBAR_THREAD_STATUS_COLOR: Readonly<Record<ThreadListStatus, string>> = {
  connecting: "text-muted-foreground",
  reconnecting: "text-muted-foreground",
  offline: "text-muted-foreground",
  preparing: "text-info-foreground",
  working: "text-info-foreground",
  waiting: "text-muted-foreground",
  approval: "text-warning-foreground",
  input: "text-indigo-600 dark:text-indigo-300",
  action: "text-indigo-600 dark:text-indigo-300",
  request: "text-guest-foreground",
  limited: "text-warning-foreground",
  failed: "text-error-foreground",
  ready: "text-sidebar-muted-foreground",
};

/** "3 working · 1 needs input · 5 done" for a coordinator's workers. */
export function useChildThreadRollupSummary(
  rollup: ReturnType<typeof summarizeChildThreads>["rollup"],
): string {
  const gt = useGT();
  return [
    rollup.working > 0
      ? gt({
          context: "sidebar subagent rollup",
        })`${plural({ count: rollup.working }, { one: part`${{ count: rollup.working }} working`, other: part`${{ count: rollup.working }} working` })}`
      : null,
    rollup.input > 0
      ? gt({
          context: "sidebar subagent rollup",
        })`${plural({ count: rollup.input }, { one: part`${{ count: rollup.input }} needs input`, other: part`${{ count: rollup.input }} need input` })}`
      : null,
    rollup.failed > 0
      ? gt({
          context: "sidebar subagent rollup",
        })`${plural({ count: rollup.failed }, { one: part`${{ count: rollup.failed }} failed`, other: part`${{ count: rollup.failed }} failed` })}`
      : null,
    rollup.done > 0
      ? gt({
          context: "sidebar subagent rollup",
        })`${plural({ count: rollup.done }, { one: part`${{ count: rollup.done }} done`, other: part`${{ count: rollup.done }} done` })}`
      : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}
