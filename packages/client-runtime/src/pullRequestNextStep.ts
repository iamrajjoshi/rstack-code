import type { PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";

import { threadPullRequestKeyOf, visibleThreadPullRequests } from "./threadPullRequests.ts";

export type PullRequestNextStep =
  | "ready-to-merge"
  | "review-requested"
  | "conflicts"
  | "changes-requested"
  | "failing-checks"
  | "agent-watching"
  | "checks-running"
  | "waiting-on-review";

/** Listed in the order "Needs you" ranks them: work for the viewer first, then work for others. */
const PULL_REQUEST_NEXT_STEPS = [
  "ready-to-merge",
  "review-requested",
  "conflicts",
  "changes-requested",
  "failing-checks",
  "agent-watching",
  "checks-running",
  "waiting-on-review",
] as const satisfies ReadonlyArray<PullRequestNextStep>;

type NextStepEntry = Pick<
  PullRequestListEntry,
  "state" | "isDraft" | "mergeability" | "reviewDecision" | "checksState" | "viewerReviewRequested"
>;

/**
 * What a listed pull request waits on. A watching agent takes over its author's blockers, so
 * those read as the agent's until the pull request is ready to merge.
 */
export function pullRequestNextStep(
  entry: NextStepEntry,
  viewer: { readonly authored: boolean; readonly agentWatching: boolean },
): PullRequestNextStep | null {
  if (entry.state !== "open") return null;
  if (!viewer.authored) return entry.viewerReviewRequested ? "review-requested" : null;
  const conflicting = entry.mergeability === "conflicting";
  if (
    !entry.isDraft &&
    !conflicting &&
    entry.reviewDecision === "approved" &&
    entry.checksState !== "failing" &&
    entry.checksState !== "pending"
  ) {
    return "ready-to-merge";
  }
  if (viewer.agentWatching) return "agent-watching";
  if (entry.isDraft) return null;
  if (conflicting) return "conflicts";
  if (entry.reviewDecision === "changes-requested") return "changes-requested";
  if (entry.checksState === "failing") return "failing-checks";
  if (entry.checksState === "pending") return "checks-running";
  return "waiting-on-review";
}

export function pullRequestNextStepRank(step: PullRequestNextStep | null): number {
  return step === null ? PULL_REQUEST_NEXT_STEPS.length : PULL_REQUEST_NEXT_STEPS.indexOf(step);
}

/** Keys, as `threadPullRequestKeyOf` spells them, of pull requests an agent thread watches. */
export function watchedPullRequestKeys(
  threads: ReadonlyArray<{ readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink> }>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const thread of threads) {
    for (const link of visibleThreadPullRequests(thread.pullRequests ?? [])) {
      if (link.watch !== undefined) keys.add(threadPullRequestKeyOf(link));
    }
  }
  return keys;
}

export function sameWatchedPullRequestKeys(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  if (left.size !== right.size) return false;
  for (const key of left) if (!right.has(key)) return false;
  return true;
}
