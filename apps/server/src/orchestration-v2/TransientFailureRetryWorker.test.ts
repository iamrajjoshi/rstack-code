import { assert, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ServerCommand,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as TransientFailureRetryWorker from "./TransientFailureRetryWorker.ts";

const threadId = ThreadId.make("thread:transient");
const runId = RunId.make("run:transient");
const at = DateTime.makeUnsafe(Date.parse("2026-11-01T09:00:00.000Z"));

const records = {
  thread: {
    id: threadId,
    worktreePath: null,
    archivedAt: null,
    deletedAt: null,
    lineage: { relationshipToParent: null },
  },
  runs: [
    {
      id: runId,
      threadId,
      ordinal: 1,
      status: "failed",
      startedAt: at,
      completedAt: at,
      rootNodeId: NodeId.make("node:root"),
      providerThreadId: ProviderThreadId.make("provider-thread:transient"),
      userMessageId: MessageId.make("message:user"),
    },
  ],
  turnItems: [
    {
      id: TurnItemId.make("item:error"),
      type: "error",
      status: "failed",
      runId,
      nodeId: NodeId.make("node:root"),
      ordinal: 1,
      updatedAt: at,
      failure: {
        class: "provider_error",
        message: "Claude API is overloaded (529). Try again shortly.",
        code: "api_error_529",
        retryable: true,
      },
    },
  ],
  messages: [],
  attempts: [],
  providerTurns: [],
  providerThreads: [
    {
      id: ProviderThreadId.make("provider-thread:transient"),
      providerSessionId: ProviderSessionId.make("session:transient"),
    },
  ],
  providerSessions: [
    {
      id: ProviderSessionId.make("session:transient"),
      capabilities: { turns: { supportsNativeResume: true } },
    },
  ],
  runtimeRequests: [],
};

const failedRunEvent = {
  type: "run.updated",
  threadId,
  payload: { id: runId, status: "failed" },
} as unknown as OrchestrationV2DomainEvent;

const harness = (interrupted: boolean) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const dispatched = yield* Queue.unbounded<OrchestrationV2ServerCommand>();
    const layer = TransientFailureRetryWorker.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () => Effect.succeed(records as never),
            hasRunInterruptRequest: () => Effect.succeed(interrupted),
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            dispatch: (command) => Queue.offer(dispatched, command).pipe(Effect.as({} as never)),
          }),
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromQueue(events),
          }),
        ),
      ),
    );
    return { events, dispatched, layer };
  });

it.effect("continues an overloaded run once after its backoff", () =>
  Effect.gen(function* () {
    const { events, dispatched, layer } = yield* harness(false);
    yield* Effect.gen(function* () {
      // The failure item and the run update both report the same failed run.
      yield* Queue.offer(events, failedRunEvent);
      yield* Queue.offer(events, {
        type: "turn-item.updated",
        threadId,
        payload: records.turnItems[0],
      } as unknown as OrchestrationV2DomainEvent);
      yield* TestClock.adjust("9 seconds");
      assert.equal(yield* Queue.size(dispatched), 0);
      yield* TestClock.adjust("1 second");
      const command = yield* Queue.take(dispatched);
      assert.equal(command.type, "message.dispatch");
      if (command.type !== "message.dispatch") return;
      assert.equal(command.manualContinuationOfRunId, runId);
      assert.equal(command.messageId, `transient-retry:1:${runId}`);
      yield* TestClock.adjust("1 minute");
      assert.equal(yield* Queue.size(dispatched), 0);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("does not retry a run the user stopped", () =>
  Effect.gen(function* () {
    const { events, dispatched, layer } = yield* harness(true);
    yield* Effect.gen(function* () {
      yield* Queue.offer(events, failedRunEvent);
      yield* TestClock.adjust("2 minutes");
      assert.equal(yield* Queue.size(dispatched), 0);
    }).pipe(Effect.provide(layer));
  }),
);
