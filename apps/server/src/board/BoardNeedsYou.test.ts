import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSettings from "../serverSettings.ts";
import * as BoardNeedsYou from "./BoardNeedsYou.ts";
import * as BoardService from "./BoardService.ts";

const connected: BoardService.BoardCapabilities = {
  person: "raj",
  features: ["via", "tail-after"],
  database: "/b/board.db",
};

const labelsChanged = (
  threadId: string,
  cursor: number,
  set: Record<string, string>,
  unset: ReadonlyArray<string> = [],
): BoardService.BoardEvent => ({
  type: "labels.changed",
  cursor,
  threadId,
  channel: "ship/workers",
  actor: "ship-worker-1x2y3z",
  at: "t",
  via: "cli",
  set,
  unset,
  labels: set,
});

/** A reply, or with `root` the post that starts the thread, which carries its labels. */
const posted = (threadId: string, cursor: number, root = false): BoardService.BoardEvent => ({
  type: "message.posted",
  cursor,
  threadId,
  channel: "ship/workers",
  actor: "raj",
  at: "t",
  via: "web",
  message: {
    id: root ? threadId : `msg_${cursor}`,
    threadId,
    channel: "ship/workers",
    author: "raj",
    text: "On it.",
    createdAt: "t",
    via: "web",
  },
});

const summary = (id: string, task: boolean): BoardService.BoardThreadSummary => ({
  id,
  channel: "ship/workers",
  title: id,
  labels: task ? { state: "ready" } : { needs: "decision", t3: "thread-1", env: "env-1" },
  last: {
    id,
    threadId: id,
    channel: "ship/workers",
    author: id.endsWith("answered") ? "raj" : "ship-worker-1x2y3z",
    text: "Which one?",
    createdAt: "t",
  },
  replyCount: 0,
  updatedAt: "t",
});

const setup = Effect.gen(function* () {
  const events = yield* Queue.unbounded<BoardService.BoardEvent>();
  // Every event the tail hands on, so a test knows a burst has arrived before moving the clock.
  const seen = yield* Queue.unbounded<BoardService.BoardEvent>();
  const capabilities = yield* Queue.unbounded<BoardService.BoardCapabilities>();
  const tails = yield* Queue.unbounded<ReadonlyArray<string>>();
  const board = {
    questions: [] as Array<string>,
    tasks: [] as Array<string>,
    reads: 0,
  };
  const layer = BoardNeedsYou.layer.pipe(
    Layer.provide(
      Layer.mock(BoardService.BoardService)({
        capabilityChanges: Stream.fromQueue(capabilities),
        tail: (args) =>
          Stream.unwrap(
            Queue.offer(tails, args).pipe(
              Effect.as(
                Stream.fromQueue(events).pipe(Stream.tap((event) => Queue.offer(seen, event))),
              ),
            ),
          ),
        capabilities: Effect.succeed(connected),
        run: (command) =>
          Effect.sync(() => {
            if (command.args.includes("1")) return { cursor: 5 } as never;
            board.reads += 1;
            const tasks = command.args.includes("state=ready");
            return {
              threads: (tasks ? board.tasks : board.questions).map((id) => summary(id, tasks)),
            } as never;
          }),
      }),
    ),
    Layer.provide(ServerSettings.layerTest({ boardEnabled: true })),
  );
  return { events, seen, capabilities, tails, board, layer };
});

/** Follows the lists as a client does, as the ids listed. */
const watch = Effect.gen(function* () {
  const counts = yield* Queue.unbounded<ReadonlyArray<string> | null>();
  const needsYou = yield* BoardNeedsYou.BoardNeedsYou;
  yield* needsYou.changes.pipe(
    Stream.runForEach((items) =>
      Queue.offer(counts, items === null ? null : items.map((item) => `${item.kind}:${item.id}`)),
    ),
    Effect.forkScoped,
  );
  return counts;
});

describe("BoardNeedsYou", () => {
  it.effect("reads the board once per burst and lists unanswered questions and ready tasks", () =>
    Effect.gen(function* () {
      const { events, seen, capabilities, tails, board, layer } = yield* setup;
      yield* Effect.gen(function* () {
        const lists = yield* watch;
        yield* Queue.offer(capabilities, connected);
        // Tails from the board's newest event, so nothing written meanwhile is missed.
        assert.deepEqual(yield* Queue.take(tails), ["--after", "5"]);
        yield* TestClock.adjust(BoardNeedsYou.NEEDS_YOU_DEBOUNCE);
        assert.deepEqual(yield* Queue.take(lists), []);
        assert.strictEqual(board.reads, 2);

        // Replies to unlisted threads and other labels change no list, so they cost no read.
        const unrelated = [posted("msg_a", 6), labelsChanged("msg_a", 7, { branch: "main" })];
        yield* Queue.offerAll(events, unrelated);
        yield* Queue.takeN(seen, unrelated.length);
        yield* TestClock.adjust(BoardNeedsYou.NEEDS_YOU_DEBOUNCE);
        assert.strictEqual(board.reads, 2);

        // A burst: a question asked, a new thread posted with `needs`, a task made ready.
        board.questions = ["msg_a", "msg_b-answered"];
        board.tasks = ["msg_t"];
        const burst = [
          labelsChanged("msg_a", 8, { needs: "decision" }),
          posted("msg_b-answered", 9, true),
          labelsChanged("msg_t", 10, { state: "ready" }),
        ];
        yield* Queue.offerAll(events, burst);
        yield* Queue.takeN(seen, burst.length);
        yield* TestClock.adjust(BoardNeedsYou.NEEDS_YOU_DEBOUNCE);
        // The person wrote last on msg_b, so it waits on the agent, not on them.
        assert.deepEqual(yield* Queue.take(lists), ["question:msg_a", "task:msg_t"]);
        assert.strictEqual(board.reads, 4);

        // A reply to a listed thread re-reads; unchanged lists reach no client.
        yield* Queue.offer(events, posted("msg_a", 11));
        yield* Queue.take(seen);
        yield* TestClock.adjust(BoardNeedsYou.NEEDS_YOU_DEBOUNCE);
        assert.strictEqual(board.reads, 6);

        board.questions = [];
        yield* Queue.offer(events, labelsChanged("msg_a", 12, { decision: "approved" }, ["needs"]));
        yield* Queue.take(seen);
        yield* TestClock.adjust(BoardNeedsYou.NEEDS_YOU_DEBOUNCE);
        assert.deepEqual(yield* Queue.take(lists), ["task:msg_t"]);
        assert.strictEqual(board.reads, 8);
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );

  it.effect("reports no count once the board stops answering", () =>
    Effect.gen(function* () {
      const { capabilities, tails, layer } = yield* setup;
      yield* Effect.gen(function* () {
        const counts = yield* watch;
        yield* Queue.offer(capabilities, { ...connected, features: [] });
        assert.deepEqual(yield* Queue.take(tails), []);
        yield* TestClock.adjust(BoardNeedsYou.NEEDS_YOU_DEBOUNCE);
        assert.deepEqual(yield* Queue.take(counts), []);

        yield* Queue.offer(capabilities, { person: null, features: [], database: null });
        assert.isNull(yield* Queue.take(counts));
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );
});
