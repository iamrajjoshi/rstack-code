import { type BoardItem, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerSettings from "../serverSettings.ts";
import * as BoardService from "./BoardService.ts";

/** A check-in writes its message and labels together; one read covers the whole burst. */
export const NEEDS_YOU_DEBOUNCE = Duration.millis(300);

const NEEDS_LABEL = "needs";
const STATE_LABEL = "state";
const MAX_QUESTIONS = 200;
const MAX_TASKS = 100;
const MAX_PREVIEW_CHARS = 280;

const backoff = Schedule.exponential("2 seconds").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.minutes(5))),
  ),
);

const Cursor = Schema.Struct({ cursor: Schema.Number });

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

const item = (thread: BoardService.BoardThreadSummary, kind: BoardItem["kind"]): BoardItem => {
  const threadId = thread.labels.t3;
  const environmentId = thread.labels.env;
  return {
    id: thread.id,
    channel: thread.channel,
    title: cut(thread.title, 200),
    kind,
    needs: kind === "question" ? (thread.labels[NEEDS_LABEL] ?? null) : null,
    author: thread.last.author,
    preview: cut(thread.last.text, MAX_PREVIEW_CHARS),
    updatedAt: thread.updatedAt,
    thread:
      threadId === undefined ||
      threadId === "" ||
      environmentId === undefined ||
      environmentId === ""
        ? null
        : { threadId: ThreadId.make(threadId), environmentId },
  };
};

/**
 * Questions the person has not answered yet, then ready tasks. A question whose latest message is
 * the person's waits on the agent, as the board treats an answered `needs`.
 */
const boardItems = (input: {
  readonly questions: ReadonlyArray<BoardService.BoardThreadSummary>;
  readonly tasks: ReadonlyArray<BoardService.BoardThreadSummary>;
  readonly person: string | null;
}): ReadonlyArray<BoardItem> => [
  ...input.questions
    .filter((thread) => input.person === null || thread.last.author !== input.person)
    .map((thread) => item(thread, "question")),
  ...input.tasks
    .filter((thread) => thread.labels[NEEDS_LABEL] === undefined)
    .map((thread) => item(thread, "task")),
];

/**
 * What changes the lists: a new thread, `needs` or `state` set or cleared, and a reply to a listed
 * thread, which can answer it or change its preview. A new thread's labels arrive with its post.
 */
const changesItems = (event: BoardService.BoardEvent, listed: ReadonlySet<string>) =>
  event.type === "message.posted"
    ? event.message.id === event.threadId || listed.has(event.threadId)
    : [NEEDS_LABEL, STATE_LABEL].some((key) => key in event.set || event.unset.includes(key));

/** Board threads waiting on the person and ready tasks, live from the board's event stream. */
export class BoardNeedsYou extends Context.Service<
  BoardNeedsYou,
  {
    /** The latest lists first, then each change; `null` while the board is not connected. */
    readonly changes: Stream.Stream<ReadonlyArray<BoardItem> | null>;
  }
>()("t3/board/BoardNeedsYou") {}

const make = Effect.gen(function* () {
  const board = yield* BoardService.BoardService;
  const settingsService = yield* ServerSettings.ServerSettingsService;

  const listed = yield* Ref.make<ReadonlySet<string>>(new Set());
  // The board page's own "needs you" is every thread carrying a `needs` label.
  const read = Effect.gen(function* () {
    const { person } = yield* board.capabilities;
    const questions = yield* board.run(
      { args: ["read", "-n", String(MAX_QUESTIONS), "--label", NEEDS_LABEL] },
      BoardService.BoardThreadList,
    );
    const tasks = yield* board.run(
      { args: ["read", "-n", String(MAX_TASKS), "--label", `${STATE_LABEL}=ready`] },
      BoardService.BoardThreadList,
    );
    const items = boardItems({ questions: questions.threads, tasks: tasks.threads, person });
    yield* Ref.set(listed, new Set(items.map((entry) => entry.id)));
    return items;
  });

  const countFrom = (resumable: boolean) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Tails from the newest event, so a change made while the tail starts is not missed.
        const after = resumable
          ? (yield* board.run({ args: ["read", "-n", "1"] }, Cursor)).cursor
          : null;
        return Stream.concat(
          Stream.succeed("initial" as const),
          board
            .tail(after === null ? [] : ["--after", String(after)])
            .pipe(
              Stream.filterEffect((event) =>
                Ref.get(listed).pipe(Effect.map((ids) => changesItems(event, ids))),
              ),
            ),
        ).pipe(
          Stream.debounce(NEEDS_YOU_DEBOUNCE),
          Stream.mapEffect(() => read),
        );
      }),
    );

  // Restarts whenever a probe finds the CLI changed, as reply delivery does.
  const follow = board.capabilityChanges.pipe(
    Stream.switchMap((capabilities) =>
      capabilities.database === null
        ? Stream.fail(
            new BoardService.BoardCommandError({ command: "status", reason: "unavailable" }),
          )
        : countFrom(capabilities.features.includes("tail-after")),
    ),
    // No badge while the board cannot be reached, then follow it again after a pause.
    Stream.catch((error) => Stream.concat(Stream.succeed(null), Stream.fail(error))),
    Stream.tapCause((cause) =>
      Effect.logInfo("counting board threads that need you stopped; retrying", { cause }),
    ),
    Stream.retry(backoff),
    Stream.orDie,
  );

  const source = Stream.unwrap(
    Effect.gen(function* () {
      const changes = yield* settingsService.subscribeChanges;
      const current = yield* settingsService.getSettings.pipe(Effect.option);
      return Stream.concat(
        current._tag === "Some" ? Stream.succeed(current.value) : Stream.empty,
        changes,
      );
    }),
  ).pipe(
    Stream.map((settings) => (settings.boardEnabled ? settings.boardCliPath : null)),
    Stream.changes,
    Stream.switchMap((cliPath) => (cliPath === null ? Stream.succeed(null) : follow)),
    // A reply to a listed thread re-reads the lists; clients hear only when they changed.
    Stream.changesWith((left, right) => JSON.stringify(left) === JSON.stringify(right)),
  );

  // One tail for every client, running only while one is watching.
  const changes = yield* Stream.share(source, { capacity: 1, strategy: "sliding", replay: 1 });
  return BoardNeedsYou.of({ changes });
});

export const layer = Layer.effect(BoardNeedsYou, make);
