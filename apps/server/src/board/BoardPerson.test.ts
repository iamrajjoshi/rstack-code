import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as BoardPerson from "./BoardPerson.ts";
import * as BoardService from "./BoardService.ts";

const setup = () => {
  const requests: Array<{ url: string; origin: string | undefined; body: unknown }> = [];
  const layer = BoardPerson.layerWithHttp.pipe(
    Layer.provide(
      Layer.mock(BoardService.BoardService)({
        run: (command) =>
          Effect.succeed(
            (command.args[0] === "open" ? { url: "http://localhost:4477/#/needs" } : {}) as never,
          ),
      }),
    ),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            requests.push({
              url: request.url,
              origin: request.headers.origin,
              body:
                request.body._tag === "Uint8Array"
                  ? JSON.parse(new TextDecoder().decode(request.body.body))
                  : null,
            });
            return HttpClientResponse.fromWeb(request, Response.json({}));
          }),
        ),
      ),
    ),
  );
  return { requests, layer };
};

describe("BoardPerson", () => {
  it.effect(
    "writes through the board's own page, with its origin, so the reply is the person's",
    () => {
      const { requests, layer } = setup();
      return Effect.gen(function* () {
        const person = yield* BoardPerson.BoardPerson;
        yield* person.respond({ id: "msg_1", action: "reply", text: " Ship it. " });
        yield* person.respond({ id: "msg_1", action: "approve" });
        yield* person.respond({ id: "msg_1", action: "dismiss" });
        assert.deepEqual(requests, [
          {
            url: "http://localhost:4477/api/threads/msg_1/replies",
            origin: "http://localhost:4477",
            body: { text: "Ship it." },
          },
          {
            url: "http://localhost:4477/api/threads/msg_1/labels",
            origin: "http://localhost:4477",
            body: { set: { decision: "approved" }, unset: ["needs", "hold"] },
          },
          {
            url: "http://localhost:4477/api/threads/msg_1/labels",
            origin: "http://localhost:4477",
            body: { unset: ["needs"] },
          },
        ]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("refuses an empty reply without reaching the board", () => {
    const { requests, layer } = setup();
    return Effect.gen(function* () {
      const person = yield* BoardPerson.BoardPerson;
      const failure = yield* Effect.flip(
        person.respond({ id: "msg_1", action: "reply", text: "  " }),
      );
      assert.strictEqual(failure._tag, "BoardPersonError");
      assert.strictEqual(requests.length, 0);
    }).pipe(Effect.provide(layer));
  });
});
