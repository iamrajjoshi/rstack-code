import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTriageLists,
  nextTriageKey,
  type TriageBoardItem,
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

const question = (id: string, overrides: Partial<TriageBoardItem> = {}): TriageBoardItem => ({
  id,
  channel: "ship/workers",
  title: id,
  kind: "question",
  needs: "decision",
  author: "worker",
  preview: "Which one?",
  updatedAt: "2026-12-02T00:00:00.000Z",
  thread: null,
  boardEnvironmentId: env,
  ...overrides,
});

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
      boardItems: [],
    });
    expect(keys(lists)).toEqual({
      needsYou: ["env:settled-asking", "env:question-old", "env:approval-new"],
      review: ["env:unread"],
      tasks: [],
      working: ["env:running"],
      parked: ["env:seen"],
    });
  });

  it("puts a board question with its thread, drops one answered since, and lists the rest", () => {
    const lists = buildTriageLists({
      threads: [
        thread("asking", { runtime: runtime("running") }),
        thread("answered", { latestUserAuthoredMessageAt: "2026-12-03T00:00:00.000Z" }),
      ],
      boardItems: [
        question("msg_asking", {
          thread: { threadId: ThreadId.make("asking"), environmentId: env },
        }),
        question("msg_answered", {
          thread: { threadId: ThreadId.make("answered"), environmentId: env },
        }),
        question("msg_loose", { updatedAt: "2026-12-01T12:00:00.000Z" }),
        question("msg_task", { kind: "task", needs: null }),
      ],
    });
    expect(keys(lists)).toEqual({
      needsYou: ["board:env:msg_loose", "env:asking"],
      review: [],
      tasks: ["board:env:msg_task"],
      working: [],
      parked: ["env:answered"],
    });
    const asking = lists.needsYou[1]!;
    expect(asking.kind === "thread" ? asking.board?.id : null).toBe("msg_asking");
  });

  it("keeps the held entry in the group it was opened in", () => {
    const lists = buildTriageLists({
      threads: [thread("done")],
      boardItems: [],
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
