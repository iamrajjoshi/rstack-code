import * as NodeAssert from "node:assert/strict";

import { T3_CODE_COORDINATOR_INSTRUCTIONS } from "@t3tools/provider-core/server/orchestrationInstructions";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([{ browser: true, device: true }])(
      "keeps every entry within Codex's per-entry cap with tools %j",
      (availability) => {
        const context = buildCodexAdditionalContext(runtime, availability, true);

        for (const [key, entry] of Object.entries(context)) {
          // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
          const bytes = Buffer.byteLength(entry.value, "utf8");
          const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
          NodeAssert.ok(
            bytes <= limit,
            `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
          );
        }
      },
    );
  });
});

describe("Codex coordinator context", () => {
  it("adds the coordinator entry only for a coordinator thread", () => {
    const runtime = { model: "gpt-6.1-sol" };
    const plain = buildCodexAdditionalContext(runtime, true);
    const coordinator = buildCodexAdditionalContext(runtime, true, true);

    NodeAssert.deepEqual(buildCodexAdditionalContext(runtime, true, false), plain);
    NodeAssert.ok(!JSON.stringify(plain).includes("## T3 Code coordinator"));
    NodeAssert.deepEqual(coordinator, {
      ...plain,
      t3_code_coordinator: { kind: "application", value: T3_CODE_COORDINATOR_INSTRUCTIONS },
    });
  });
});
