import { threadKey } from "@t3tools/client-runtime/state/entities";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { selectRecentSessions } from "./RecentSessions.logic";

type Thread = Parameters<typeof selectRecentSessions>[0]["threads"][number];

const environmentId = EnvironmentId.make("env");
const remoteEnvironmentId = EnvironmentId.make("remote");

const thread = (
  id: string,
  minute: number,
  overrides: Partial<Thread> & { readonly project?: string } = {},
): Thread => {
  const { project = "app", ...rest } = overrides;
  return {
    id: ThreadId.make(id),
    environmentId,
    projectId: ProjectId.make(project),
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    latestUserMessageAt: `2026-11-28T10:${String(minute).padStart(2, "0")}:00.000Z`,
    latestRun: null,
    updatedAt: "2026-11-28T09:00:00.000Z",
    ...rest,
  } as Thread;
};

const ids = (threads: ReadonlyArray<Thread>) => threads.map((entry) => entry.id);

describe("selectRecentSessions", () => {
  it("lists listed threads by latest activity, leaving out archived threads and nested ones", () => {
    const result = selectRecentSessions({
      threads: [
        thread("old", 1),
        thread("archived", 50, { archivedAt: "2026-11-28T11:00:00.000Z" }),
        thread("worker", 40, {
          lineage: {
            parentThreadId: ThreadId.make("coordinator"),
            relationshipToParent: "subagent",
            rootThreadId: ThreadId.make("coordinator"),
          },
        }),
        thread("delegated", 45),
        thread("coordinator", 5, {
          latestRun: { completedAt: "2026-11-28T10:30:00.000Z" } as Thread["latestRun"],
        }),
        thread("new", 20),
      ],
      delegatedUnderParent: new Set([
        threadKey({ environmentId, threadId: ThreadId.make("delegated") }),
      ]),
      currentProjectKeys: null,
      limit: 12,
    });
    expect(ids(result.otherThreads)).toEqual(["coordinator", "new", "old"]);
    expect(result.projectThreads).toEqual([]);
    expect(result.hasMore).toBe(false);
  });

  it("puts the draft's project first, across its environments, then the rest", () => {
    const result = selectRecentSessions({
      threads: [
        thread("elsewhere-new", 30, { project: "site" }),
        thread("here-old", 1),
        thread("here-remote", 10, { environmentId: remoteEnvironmentId, project: "app-remote" }),
        thread("elsewhere-old", 2, { project: "site" }),
      ],
      delegatedUnderParent: new Set(),
      currentProjectKeys: new Set([`${environmentId}:app`, `${remoteEnvironmentId}:app-remote`]),
      limit: 12,
    });
    expect(ids(result.projectThreads)).toEqual(["here-remote", "here-old"]);
    expect(ids(result.otherThreads)).toEqual(["elsewhere-new", "elsewhere-old"]);
  });

  it("caps the list and reports more, the project's threads filling the cap first", () => {
    const threads = [
      thread("a", 5),
      thread("b", 4),
      thread("c", 3, { project: "site" }),
      thread("d", 2),
    ];
    const capped = selectRecentSessions({
      threads,
      delegatedUnderParent: new Set(),
      currentProjectKeys: new Set([`${environmentId}:app`]),
      limit: 2,
    });
    expect(ids(capped.projectThreads)).toEqual(["a", "b"]);
    expect(capped.otherThreads).toEqual([]);
    expect(capped.hasMore).toBe(true);
    const more = selectRecentSessions({
      threads,
      delegatedUnderParent: new Set(),
      currentProjectKeys: new Set([`${environmentId}:app`]),
      limit: 4,
    });
    expect(ids(more.projectThreads)).toEqual(["a", "b", "d"]);
    expect(ids(more.otherThreads)).toEqual(["c"]);
    expect(more.hasMore).toBe(false);
  });

  it("is empty with no listed threads", () => {
    const result = selectRecentSessions({
      threads: [thread("archived", 1, { archivedAt: "2026-11-28T11:00:00.000Z" })],
      delegatedUnderParent: new Set(),
      currentProjectKeys: new Set([`${environmentId}:app`]),
      limit: 12,
    });
    expect(result).toEqual({ projectThreads: [], otherThreads: [], hasMore: false });
  });
});
