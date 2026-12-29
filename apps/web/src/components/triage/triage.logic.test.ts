import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTriageLists,
  needsYouBadgeText,
  nextTriageKey,
  type TriageThread,
} from "./triage.logic";

const env = EnvironmentId.make("env");

const thread = (id: string, overrides: Partial<TriageThread> = {}): TriageThread =>
  ({
    environmentId: env,
    id: ThreadId.make(id),
    title: id,
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    pendingBackgroundTasks: [],
    blockedOnThreadWait: false,
    settledOverride: null,
    archivedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    lastVisitedAt: "2026-12-01T00:00:00.000Z",
    latestUserAuthoredMessageAt: null,
    ...overrides,
  }) as unknown as TriageThread;

const run = (completedAt: string) =>
  ({ status: "completed", completedAt }) as unknown as TriageThread["latestRun"];
const runtime = (status: string) => ({ status, lastErrorClass: null }) as TriageThread["runtime"];

const keys = (lists: ReturnType<typeof buildTriageLists>) =>
  Object.fromEntries(Object.entries(lists).map(([group, list]) => [group, list.map((e) => e.key)]));

describe("buildTriageLists", () => {
  it("groups threads by what they need from the person, oldest wait first", () => {
    const lists = buildTriageLists({
      threads: [
        thread("approval-new", {
          hasPendingApprovals: true,
          pendingUserInputAt: "2026-12-02T05:00:00.000Z",
        }),
        thread("question-old", {
          hasPendingUserInput: true,
          pendingUserInputAt: "2026-12-02T01:00:00.000Z",
        }),
        thread("unread", {
          latestRun: run("2026-12-02T03:00:00.000Z"),
          lastVisitedAt: "2026-12-02T02:00:00.000Z",
        }),
        thread("seen", {
          latestRun: run("2026-12-02T03:00:00.000Z"),
          lastVisitedAt: "2026-12-02T04:00:00.000Z",
        }),
        thread("running", { runtime: runtime("running") }),
        thread("settled", { settledOverride: "settled" }),
        thread("settled-asking", { settledOverride: "settled", hasPendingApprovals: true }),
      ],
    });
    expect(keys(lists)).toEqual({
      needsYou: ["env:settled-asking", "env:question-old", "env:approval-new"],
      review: ["env:unread"],
      working: ["env:running"],
      parked: ["env:seen"],
    });
  });

  it("keeps the held entry in the group it was opened in", () => {
    const lists = buildTriageLists({
      threads: [thread("done")],
      held: { key: "env:done", group: "needsYou" },
    });
    expect(keys(lists).needsYou).toEqual(["env:done"]);
    expect(keys(lists).parked).toEqual([]);
  });
});

describe("nextTriageKey", () => {
  it("moves on, and starts at the top when the key is gone", () => {
    expect(nextTriageKey(["a", "b", "c"], "b")).toBe("c");
    expect(nextTriageKey(["a", "b", "c"], "b", -1)).toBe("a");
    expect(nextTriageKey(["a", "b", "c"], "c")).toBeNull();
    expect(nextTriageKey(["a", "b"], "gone")).toBe("a");
  });
});

describe("needsYouBadgeText", () => {
  it("shows nothing at zero and caps at 99+", () => {
    expect(needsYouBadgeText(0)).toBeNull();
    expect(needsYouBadgeText(3)).toBe("3");
    expect(needsYouBadgeText(120)).toBe("99+");
  });
});
