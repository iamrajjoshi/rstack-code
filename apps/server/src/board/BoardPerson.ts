import type { BoardRespondInput, BoardThreadDetail } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as BoardService from "./BoardService.ts";

const MAX_REPLIES = 50;

export class BoardPersonError extends Schema.TaggedError<BoardPersonError>()("BoardPersonError", {
  action: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `The board did not take the ${this.action}.`;
  }
}

const entry = (message: BoardService.BoardMessage) => ({
  id: message.id,
  author: message.author,
  text: message.text,
  createdAt: message.createdAt,
});

/**
 * The person's own view of the board from rstack-code. Writes go through the board's page API,
 * which records them as the person's, made on the page: that is what reply delivery forwards to
 * the thread that asked, and what agents' CLI writes can never claim.
 */
export class BoardPerson extends Context.Service<
  BoardPerson,
  {
    readonly read: (
      id: string,
    ) => Effect.Effect<BoardThreadDetail, BoardService.BoardError | BoardPersonError>;
    readonly respond: (
      input: BoardRespondInput,
    ) => Effect.Effect<void, BoardService.BoardError | BoardPersonError>;
  }
>()("t3/board/BoardPerson") {}

const make = Effect.gen(function* () {
  const board = yield* BoardService.BoardService;
  const http = yield* HttpClient.HttpClient;

  const read = Effect.fn("BoardPerson.read")(function* (id: string) {
    const thread = yield* board.run({ args: ["read", "--", id] }, BoardService.BoardThread);
    return {
      id: thread.id,
      channel: thread.channel,
      title: thread.title,
      labels: thread.labels,
      message: entry(thread.message),
      replies: thread.replies.slice(-MAX_REPLIES).map(entry),
    };
  });

  const respond = Effect.fn("BoardPerson.respond")(function* (input: BoardRespondInput) {
    const text = input.text?.trim() ?? "";
    if (input.action === "reply" && text === "") {
      return yield* new BoardPersonError({ action: "empty reply" });
    }
    // Starts the board's page when it is not running; its API listens on this machine's loopback.
    const { url } = yield* board.run(
      { args: ["open", "--no-open"] },
      Schema.Struct({ url: Schema.String }),
    );
    const origin = new URL(url).origin;
    const path = `/api/threads/${encodeURIComponent(input.id)}`;
    const request =
      input.action === "reply"
        ? HttpClientRequest.post(`${origin}${path}/replies`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text }),
          )
        : HttpClientRequest.post(`${origin}${path}/labels`).pipe(
            HttpClientRequest.bodyJsonUnsafe(
              input.action === "approve"
                ? { set: { decision: "approved" }, unset: ["needs", "hold"] }
                : { unset: ["needs"] },
            ),
          );
    yield* http.execute(request.pipe(HttpClientRequest.setHeader("Origin", origin))).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.mapError((cause) => new BoardPersonError({ action: input.action, cause })),
    );
  });

  return BoardPerson.of({ read, respond });
});

/** Without an HTTP client, for tests to provide their own. */
export const layerWithHttp = Layer.effect(BoardPerson, make);

export const layer = layerWithHttp.pipe(Layer.provide(FetchHttpClient.layer));
