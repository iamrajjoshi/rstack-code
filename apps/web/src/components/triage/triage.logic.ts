import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";

export type TriageGroup = "needsYou" | "review" | "working" | "parked";

export const TRIAGE_GROUPS: ReadonlyArray<TriageGroup> = [
  "needsYou",
  "review",
  "working",
  "parked",
];

export interface TriageEntry {
  readonly key: string;
  readonly group: TriageGroup;
  readonly thread: TriageThread;
  readonly status: ThreadListStatus;
  readonly since: string;
}

export type TriageLists = Readonly<Record<TriageGroup, ReadonlyArray<TriageEntry>>>;

const NEEDS_YOU_STATUSES: ReadonlySet<ThreadListStatus> = new Set([
  "approval",
  "input",
  "request",
  "limited",
  "failed",
]);

/** `lastVisitedAt` already resolved against this device's own visits. */
export type TriageThread = Omit<EnvironmentThreadShell, "lastVisitedAt"> & {
  readonly lastVisitedAt?: string | null | undefined;
};

function threadGroup(thread: TriageThread, status: ThreadListStatus): TriageGroup | null {
  if (NEEDS_YOU_STATUSES.has(status)) return "needsYou";
  if (thread.settledOverride === "settled") return null;
  if (status === "working" || status === "preparing") return "working";
  // Waiting on its own subagents is still the turn at work; an idle runtime is parked.
  if (status === "waiting" && thread.runtime?.status === "running") return "working";
  if (status === "ready" && hasUnseenCompletion(thread)) return "review";
  return "parked";
}

/** When the thread started waiting on the person, as near as its shell tells. */
function waitingSince(thread: TriageThread): string {
  return (
    thread.pendingUserInputAt ??
    thread.latestRun?.completedAt ??
    thread.updatedAt ??
    thread.createdAt
  );
}

const byOldest = (left: TriageEntry, right: TriageEntry) =>
  left.since.localeCompare(right.since) || left.key.localeCompare(right.key);
const byNewest = (left: TriageEntry, right: TriageEntry) =>
  right.since.localeCompare(left.since) || left.key.localeCompare(right.key);

/**
 * Threads grouped by what they need from the person. `threads` are the ones a thread list shows
 * (top level, not archived). `held` keeps an entry in the group it was in, so the open one stays
 * put.
 */
export function buildTriageLists(input: {
  readonly threads: ReadonlyArray<TriageThread>;
  readonly held?: { readonly key: string; readonly group: TriageGroup } | null;
}): TriageLists {
  const entries: TriageEntry[] = [];
  for (const thread of input.threads) {
    const status = resolveThreadListRowStatus(thread);
    const group = threadGroup(thread, status);
    if (group === null) continue;
    const since =
      group === "needsYou"
        ? waitingSince(thread)
        : group === "review"
          ? (thread.latestRun?.completedAt ?? thread.updatedAt)
          : thread.updatedAt;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    entries.push({ key, group, thread, status, since });
  }

  const lists: Record<TriageGroup, TriageEntry[]> = {
    needsYou: [],
    review: [],
    working: [],
    parked: [],
  };
  for (const entry of entries) {
    const group =
      input.held !== undefined && input.held !== null && input.held.key === entry.key
        ? input.held.group
        : entry.group;
    lists[group].push(entry);
  }
  lists.needsYou.sort(byOldest);
  lists.review.sort(byNewest);
  lists.working.sort(byNewest);
  lists.parked.sort(byNewest);
  return lists;
}

/** The entry after `key` in list order, else the one before it; for moving on after acting. */
export function nextTriageKey(
  order: ReadonlyArray<string>,
  key: string,
  step: 1 | -1 = 1,
): string | null {
  const index = order.indexOf(key);
  if (index === -1) return order[0] ?? null;
  return order[index + step] ?? null;
}

/** The footer badge's text: none at 0, capped at 99+. */
export function needsYouBadgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 99 ? "99+" : String(count);
}

export interface TriageSearch {
  /** The Triage entry to open, by its key. */
  readonly triageItem?: string | undefined;
}

// An own key even when undefined: the router lays this over the parent route's unvalidated
// search, where a key left out would keep its raw value.
export const triageSearchFromUrl = (raw: Record<string, unknown>): TriageSearch => ({
  triageItem:
    typeof raw.triageItem === "string" && raw.triageItem.trim()
      ? raw.triageItem.trim().slice(0, 200)
      : undefined,
});
