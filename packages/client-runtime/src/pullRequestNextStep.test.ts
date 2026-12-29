import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { describe, expect, it } from "vite-plus/test";

import {
  pullRequestNextStep,
  pullRequestNextStepRank,
  watchedPullRequestKeys,
} from "./pullRequestNextStep.ts";

const open = {
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  viewerReviewRequested: false,
} as const;
const mine = { authored: true, agentWatching: false };
const watched = { authored: true, agentWatching: true };
const theirs = { authored: false, agentWatching: false };

describe("what a listed pull request waits on", () => {
  it("is ready to merge once approved with green checks and no conflicts", () => {
    expect(
      pullRequestNextStep({ ...open, reviewDecision: "approved", checksState: "passing" }, mine),
    ).toBe("ready-to-merge");
    // A repository without checks reports none; an approval is then all it waits on.
    expect(pullRequestNextStep({ ...open, reviewDecision: "approved" }, mine)).toBe(
      "ready-to-merge",
    );
  });

  it("stays ready to merge while an agent watches, since only the author merges", () => {
    expect(
      pullRequestNextStep({ ...open, reviewDecision: "approved", checksState: "passing" }, watched),
    ).toBe("ready-to-merge");
  });

  it("names the author's blocker, conflicts first", () => {
    expect(
      pullRequestNextStep(
        {
          ...open,
          mergeability: "conflicting",
          reviewDecision: "approved",
          checksState: "passing",
        },
        mine,
      ),
    ).toBe("conflicts");
    expect(
      pullRequestNextStep(
        { ...open, reviewDecision: "changes-requested", checksState: "failing" },
        mine,
      ),
    ).toBe("changes-requested");
    expect(pullRequestNextStep({ ...open, checksState: "failing" }, mine)).toBe("failing-checks");
  });

  it("hands the author's blockers to a watching agent", () => {
    expect(pullRequestNextStep({ ...open, checksState: "failing" }, watched)).toBe(
      "agent-watching",
    );
    expect(pullRequestNextStep({ ...open, mergeability: "conflicting" }, watched)).toBe(
      "agent-watching",
    );
  });

  it("waits on others while checks run or reviews are outstanding", () => {
    expect(
      pullRequestNextStep({ ...open, reviewDecision: "approved", checksState: "pending" }, mine),
    ).toBe("checks-running");
    expect(
      pullRequestNextStep(
        { ...open, reviewDecision: "review-required", checksState: "passing" },
        mine,
      ),
    ).toBe("waiting-on-review");
    expect(pullRequestNextStep(open, mine)).toBe("waiting-on-review");
  });

  it("leaves drafts and ended pull requests unlabelled", () => {
    expect(pullRequestNextStep({ ...open, isDraft: true, checksState: "failing" }, mine)).toBe(
      null,
    );
    expect(
      pullRequestNextStep(
        { ...open, state: "merged", reviewDecision: "approved", checksState: "passing" },
        mine,
      ),
    ).toBe(null);
  });

  it("asks for the viewer's review only on others' pull requests", () => {
    expect(pullRequestNextStep({ ...open, viewerReviewRequested: true }, theirs)).toBe(
      "review-requested",
    );
    expect(pullRequestNextStep({ ...open, checksState: "failing" }, theirs)).toBe(null);
    expect(
      pullRequestNextStep({ ...open, state: "closed", viewerReviewRequested: true }, theirs),
    ).toBe(null);
  });

  it("ranks the viewer's own work ahead of work waiting on others", () => {
    const ranked = (
      ["waiting-on-review", null, "agent-watching", "failing-checks", "ready-to-merge"] as const
    ).toSorted((left, right) => pullRequestNextStepRank(left) - pullRequestNextStepRank(right));
    expect(ranked).toEqual([
      "ready-to-merge",
      "failing-checks",
      "agent-watching",
      "waiting-on-review",
      null,
    ]);
  });
});

describe("pull requests an agent thread watches", () => {
  const link = (number: number, watching: boolean, source: ThreadPullRequestLink["source"]) =>
    ({
      host: "github.com",
      repository: "Acme/App",
      number,
      url: `https://github.com/acme/app/pull/${number}`,
      source,
      linkedAt: "2026-11-01T00:00:00.000Z",
      snapshot: null,
      stack: null,
      ...(watching
        ? {
            watch: {
              startedAt: "2026-11-01T00:00:00.000Z",
              headSha: null,
              failedChecks: [],
              passed: false,
              passedChecks: [],
              remarksThrough: "2026-11-01T00:00:00.000Z",
              remarkIds: [],
              conflicting: false,
              wakes: 0,
            },
          }
        : {}),
    }) as ThreadPullRequestLink;

  it("keys watched links the way list rows key, ignoring dismissed stack members", () => {
    const keys = watchedPullRequestKeys([
      { pullRequests: [link(1, true, "agent"), link(2, false, "agent")] },
      { pullRequests: [link(3, true, "stack-dismissed")] },
      {},
    ]);
    expect([...keys]).toEqual(["github.com/acme/app#1"]);
  });
});
