import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { transientRetryCommand } from "./transientFailureRetry.ts";

const endsRunInFailure = (event: OrchestrationV2DomainEvent) =>
  (event.type === "run.updated" && event.payload.status === "failed") ||
  (event.type === "turn-item.updated" &&
    event.payload.type === "error" &&
    event.payload.status === "failed");

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const scope = yield* Effect.scope;
    const waiting = new Set<RunId>();

    const plan = Effect.fnUntraced(function* (threadId: ThreadId) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
      const run = latestExecutedRun(runs);
      if (run?.status !== "failed" || (yield* projections.hasRunInterruptRequest(threadId, run.id)))
        return null;
      const records = yield* projections.getThreadRecords(
        threadId,
        [
          "turnItems",
          "messages",
          "attempts",
          "providerTurns",
          "providerThreads",
          "providerSessions",
          "runtimeRequests",
        ],
        {
          turnItemRunIds: [run.id],
          turnItemTypes: ["error"],
          messageIds: [run.userMessageId],
          runtimeRequestStatuses: ["pending"],
        },
      );
      const retry = transientRetryCommand({ ...records, runs });
      return retry === null ? null : { ...retry, runId: run.id };
    });

    const retryAfterDelay = Effect.fnUntraced(function* (
      threadId: ThreadId,
      runId: RunId,
      delayMs: number,
    ) {
      yield* Effect.sleep(delayMs);
      // The thread may have moved on while waiting; the dispatch itself refuses a stale run too.
      const retry = yield* plan(threadId);
      if (retry === null || retry.runId !== runId) return;
      yield* threads.dispatch(retry.command);
    });

    const handle = Effect.fnUntraced(function* (event: OrchestrationV2DomainEvent) {
      if (!endsRunInFailure(event)) return;
      const retry = yield* plan(event.threadId);
      if (retry === null || waiting.has(retry.runId)) return;
      waiting.add(retry.runId);
      yield* retryAfterDelay(event.threadId, retry.runId, retry.delayMs).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.transient-retry.dispatch-failed", {
            threadId: event.threadId,
            runId: retry.runId,
            cause,
          }),
        ),
        Effect.ensuring(Effect.sync(() => waiting.delete(retry.runId))),
        Effect.forkIn(scope),
      );
    });

    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        handle(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("orchestration-v2.transient-retry.plan-failed", { cause }),
          ),
        ),
      ),
    );
  }),
);
