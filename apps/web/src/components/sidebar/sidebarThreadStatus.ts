import { useGT } from "gt-react";

import type { SidebarThreadStatus } from "../Sidebar.logic";
import type { summarizeChildThreads } from "./SidebarChildThreads.logic";

/** The status words compact thread rows show, coloured as the sidebar shows them. */
export function useSidebarThreadStatusLabels(): Readonly<Record<SidebarThreadStatus, string>> {
  const gt = useGT();
  return {
    connecting: gt("Connecting"),
    reconnecting: gt("Reconnecting"),
    offline: gt("Offline"),
    preparing: gt("Setting up"),
    working: gt("Working", { $context: "thread status" }),
    waiting: gt("Waiting", { $context: "thread status" }),
    approval: gt("Approval", { $context: "thread status: needs approval" }),
    input: gt("Input", { $context: "thread status: needs user input" }),
    request: gt("Request", { $context: "thread status: guest request" }),
    limited: gt("Limited", { $context: "thread status: usage limited" }),
    failed: gt("Failed", { $context: "thread status" }),
    ready: gt("Done", { $context: "thread status" }),
  };
}

export const SIDEBAR_THREAD_STATUS_COLOR: Readonly<Record<SidebarThreadStatus, string>> = {
  connecting: "text-muted-foreground",
  reconnecting: "text-muted-foreground",
  offline: "text-muted-foreground",
  preparing: "text-info-foreground",
  working: "text-info-foreground",
  waiting: "text-muted-foreground",
  approval: "text-warning-foreground",
  input: "text-indigo-600 dark:text-indigo-300",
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
      ? gt("{count, plural, one {{count} working} other {{count} working}}", {
          count: rollup.working,
          $context: "sidebar subagent rollup",
        })
      : null,
    rollup.input > 0
      ? gt("{count, plural, one {{count} needs input} other {{count} need input}}", {
          count: rollup.input,
          $context: "sidebar subagent rollup",
        })
      : null,
    rollup.failed > 0
      ? gt("{count, plural, one {{count} failed} other {{count} failed}}", {
          count: rollup.failed,
          $context: "sidebar subagent rollup",
        })
      : null,
    rollup.done > 0
      ? gt("{count, plural, one {{count} done} other {{count} done}}", {
          count: rollup.done,
          $context: "sidebar subagent rollup",
        })
      : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}
