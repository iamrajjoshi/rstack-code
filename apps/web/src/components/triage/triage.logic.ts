import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BoardItem, EnvironmentId } from "@t3tools/contracts";

import {
  hasUnseenCompletion,
  resolveSidebarRowStatus,
  type SidebarThreadStatus,
} from "../Sidebar.logic";

export type TriageGroup = "needsYou" | "review" | "tasks" | "working" | "parked";

export const TRIAGE_GROUPS: ReadonlyArray<TriageGroup> = [
  "needsYou",
  "review",
  "tasks",
  "working",
  "parked",
];

/** A board item with the environment whose board reported it. */
export interface TriageBoardItem extends BoardItem {
  readonly boardEnvironmentId: EnvironmentId;
}

export type TriageEntry =
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly group: TriageGroup;
      readonly thread: TriageThread;
      readonly status: SidebarThreadStatus;
      /** A board question this thread asked, shown with it rather than on a row of its own. */
      readonly board: TriageBoardItem | null;
      readonly since: string;
    }
  | {
      readonly kind: "board";
      readonly key: string;
      readonly group: TriageGroup;
      readonly item: TriageBoardItem;
      readonly since: string;
    };

export type TriageLists = Readonly<Record<TriageGroup, ReadonlyArray<TriageEntry>>>;

const NEEDS_YOU_STATUSES: ReadonlySet<SidebarThreadStatus> = new Set([
  "approval",
  "input",
  "request",
  "limited",
  "failed",
]);

const boardEntryKey = (item: TriageBoardItem) => `board:${item.boardEnvironmentId}:${item.id}`;

/** `lastVisitedAt` already resolved against this device's own visits. */
export type TriageThread = Omit<EnvironmentThreadShell, "lastVisitedAt"> & {
  readonly lastVisitedAt?: string | null | undefined;
};

function threadGroup(thread: TriageThread, status: SidebarThreadStatus): TriageGroup | null {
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
 * Threads and board items grouped by what they need from the person. `threads` are the ones a
 * thread list shows (top level, not archived). A board question its own thread answered since, by
 * a message the person wrote there, is stale and left out; one whose thread is listed joins that
 * thread in Needs you. `held` keeps an entry in the group it was in, so the open one stays put.
 */
export function buildTriageLists(input: {
  readonly threads: ReadonlyArray<TriageThread>;
  readonly boardItems: ReadonlyArray<TriageBoardItem>;
  readonly held?: { readonly key: string; readonly group: TriageGroup } | null;
}): TriageLists {
  const threadsByKey = new Map(
    input.threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread,
    ]),
  );
  const boardByThreadKey = new Map<string, TriageBoardItem>();
  const standalone: TriageEntry[] = [];
  for (const item of input.boardItems) {
    const threadKey =
      item.thread === null
        ? null
        : scopedThreadKey(
            scopeThreadRef(item.thread.environmentId as EnvironmentId, item.thread.threadId),
          );
    const linked = threadKey === null ? undefined : threadsByKey.get(threadKey);
    if (item.kind === "task") {
      standalone.push({
        kind: "board",
        key: boardEntryKey(item),
        group: "tasks",
        item,
        since: item.updatedAt,
      });
      continue;
    }
    if (linked !== undefined && threadKey !== null) {
      const answeredAt = linked.latestUserAuthoredMessageAt ?? null;
      if (answeredAt !== null && answeredAt > item.updatedAt) continue;
      if (!boardByThreadKey.has(threadKey)) boardByThreadKey.set(threadKey, item);
      continue;
    }
    standalone.push({
      kind: "board",
      key: boardEntryKey(item),
      group: "needsYou",
      item,
      since: item.updatedAt,
    });
  }

  const entries: TriageEntry[] = [...standalone];
  for (const [key, thread] of threadsByKey) {
    const status = resolveSidebarRowStatus(thread);
    const board = boardByThreadKey.get(key) ?? null;
    const ownGroup = threadGroup(thread, status);
    const group = board !== null ? "needsYou" : ownGroup;
    if (group === null) continue;
    // A thread waiting only on its board question waits from when it asked there.
    const since =
      group === "needsYou"
        ? ownGroup === "needsYou"
          ? [waitingSince(thread), ...(board === null ? [] : [board.updatedAt])].toSorted()[0]!
          : board!.updatedAt
        : group === "review"
          ? (thread.latestRun?.completedAt ?? thread.updatedAt)
          : thread.updatedAt;
    entries.push({ kind: "thread", key, group, thread, status, board, since });
  }

  const lists: Record<TriageGroup, TriageEntry[]> = {
    needsYou: [],
    review: [],
    tasks: [],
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
  lists.tasks.sort(byOldest);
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
