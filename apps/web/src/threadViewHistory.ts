import type { ScopedThreadRef } from "@t3tools/contracts";

export interface ThreadVisit {
  readonly ref: ScopedThreadRef;
  readonly key: string;
}

export interface ThreadView extends ThreadVisit {
  readonly title: string;
}

const MAX_THREAD_VIEWS = 50;

// Kept in memory on this client only: a reload starts a fresh history, as browser tabs do.
let threadViews: ReadonlyArray<ThreadVisit> = [];

export function recordThreadView(view: ThreadVisit): void {
  threadViews = [view, ...threadViews.filter((entry) => entry.key !== view.key)].slice(
    0,
    MAX_THREAD_VIEWS,
  );
}

/** Most recently viewed first. */
export function readThreadViews(): ReadonlyArray<ThreadVisit> {
  return threadViews;
}

export interface ThreadCycle {
  readonly views: ReadonlyArray<ThreadView>;
  readonly index: number;
}

/**
 * The first step from the open thread lands on the one viewed before it, and backwards on
 * the oldest. With no thread open, the first step lands on the most recent one.
 */
export function startThreadCycle(
  views: ReadonlyArray<ThreadView>,
  currentKey: string | null,
  direction: "next" | "previous",
): ThreadCycle | null {
  const current = currentKey === null ? undefined : views.find((view) => view.key === currentKey);
  const ordered = current
    ? [current, ...views.filter((view) => view.key !== currentKey)]
    : views.filter((view) => view.key !== currentKey);
  const minimum = current ? 2 : 1;
  if (ordered.length < minimum) return null;
  const index = direction === "previous" ? ordered.length - 1 : current ? 1 : 0;
  return { views: ordered, index };
}

export function stepThreadCycle(cycle: ThreadCycle, direction: "next" | "previous"): ThreadCycle {
  const step = direction === "next" ? 1 : -1;
  const count = cycle.views.length;
  return { ...cycle, index: (cycle.index + step + count) % count };
}
