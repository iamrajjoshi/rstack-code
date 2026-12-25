import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  SEND_TO_USER_MAX_LENGTH,
  SEND_TO_USER_TOOL_NAME,
  WRAP_UP_ACTION_LABEL_MAX_LENGTH,
  WRAP_UP_ASK_MAX_LENGTH,
  WRAP_UP_MAX_ACTIONS,
  WRAP_UP_RECAP_MAX_LENGTH,
  WRAP_UP_TOOL_NAME,
} from "@t3tools/shared/toolOutput";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Claude 5.1+ returns text written before a tool call only as a short summary; tool input arrives intact.
// It affects only the caller's thread, so read-only sandboxes and plan mode may use it.
const SendToUserTool = Tool.make(SEND_TO_USER_TOOL_NAME, {
  description:
    "Show the user a Markdown message in this thread, exactly as written, before your turn ends. Use it for content the user must read in full mid-turn, such as a draft, a code block, or what a question you are about to ask refers to. Don't repeat it in your reply.",
  parameters: Schema.Struct({
    message: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(SEND_TO_USER_MAX_LENGTH),
    ).annotate({ description: "Markdown, shown verbatim." }),
  }),
  success: Schema.Struct({
    sentMessage: Schema.String,
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Send a message to the user")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients)
  // Claude Code defers MCP tools behind ToolSearch; Anthropic says to declare this from the first request.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

const boundedText = (max: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));

const WrapUpInput = Schema.Struct({
  recap: boundedText(WRAP_UP_RECAP_MAX_LENGTH).annotate({
    description:
      "2-3 plain-text sentences, no markdown: what is now true, then what is not done or verified.",
  }),
  ask: Schema.optional(boundedText(WRAP_UP_ASK_MAX_LENGTH)).annotate({
    description:
      "One short question whenever the next move is the user's call (a choice or a go-ahead); ask it here, not in your reply.",
  }),
  actions: Schema.optional(
    Schema.Array(
      Schema.Struct({
        label: boundedText(WRAP_UP_ACTION_LABEL_MAX_LENGTH).annotate({
          description: "1-3 words, sent as the user's reply.",
        }),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(WRAP_UP_MAX_ACTIONS)),
  ).annotate({ description: "Answers to `ask`, recommended first. Requires `ask`." }),
});

const WrapUpTool = Tool.make(WRAP_UP_TOOL_NAME, {
  description:
    "Show a short recap card at the end of every turn in which you changed a file, ran a command or did multi-step work. Call it once, then write your final reply. Add `ask` and 1-2 `actions` only when the user must decide what happens next; each action is a one-tap reply.",
  parameters: WrapUpInput,
  success: Schema.Struct({
    wrapUp: WrapUpInput,
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Wrap up the turn")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClientsAndSubagents)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

export const MessageToolkit = Toolkit.make(SendToUserTool, WrapUpTool);
