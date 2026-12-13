import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";

export const RECENT_SESSIONS_PAGE_SIZE = 12;

type RecentSessionThread = Pick<
  EnvironmentThreadShell,
  | "id"
  | "environmentId"
  | "projectId"
  | "archivedAt"
  | "lineage"
  | "latestUserMessageAt"
  | "latestRun"
  | "updatedAt"
>;

/**
 * Threads the new-thread screen lists, most recently active first: the sidebar's listed threads,
 * so a subagent or delegated task shows as its parent's row. The draft's project comes first.
 */
export function selectRecentSessions<T extends RecentSessionThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  /** `environmentId:projectId` of every member of the draft's project; null without one. */
  readonly currentProjectKeys: ReadonlySet<string> | null;
  readonly limit: number;
}): {
  readonly projectThreads: ReadonlyArray<T>;
  readonly otherThreads: ReadonlyArray<T>;
  readonly hasMore: boolean;
} {
  const ranked = filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  })
    .map((thread) => {
      const timestamp = resolveThreadActivityTimestamp(thread);
      return { thread, ms: timestamp === null ? 0 : Date.parse(timestamp) };
    })
    .sort(
      (left, right) =>
        right.ms - left.ms ||
        (left.thread.id < right.thread.id ? -1 : left.thread.id > right.thread.id ? 1 : 0),
    )
    .map(({ thread }) => thread);
  const keys = input.currentProjectKeys;
  const inProject = (thread: T) => keys?.has(`${thread.environmentId}:${thread.projectId}`);
  const ordered =
    keys === null
      ? ranked
      : [...ranked.filter(inProject), ...ranked.filter((thread) => !inProject(thread))];
  const shown = ordered.slice(0, input.limit);
  return {
    projectThreads: keys === null ? [] : shown.filter(inProject),
    otherThreads: keys === null ? shown : shown.filter((thread) => !inProject(thread)),
    hasMore: ordered.length > shown.length,
  };
}
