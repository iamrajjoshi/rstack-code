// oxlint-disable effecttsgo/node-builtin-import -- Drives the sync script against a throwaway git repository.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  mergeCatalogs,
  mergeSizes,
  pathRule,
  renderIssueBody,
  type SyncReport,
  type SyncStatus,
} from "./rstack-sync-upstream.ts";

const SCRIPT = NodePath.join(import.meta.dirname, "rstack-sync-upstream.ts");

it.each([
  [".github/workflows/ci.yml", "fork-workflow"],
  [".github/workflows/rstack-release.yml", "fork-workflow"],
  [".github/actions/setup-ci-deps/action.yml", undefined],
  [".github/scripts/ci-changes.cjs", undefined],
  ["pnpm-lock.yaml", "lockfile"],
  ["apps/web/src/i18n/translations/pt-BR.json", "i18n-catalog"],
  ["apps/desktop/src/i18n/translations/en.json", "i18n-catalog"],
  ["apps/web/src/i18n/messages.ts", undefined],
  ["apps/mobile/generated-uniwind-themes.css", "mobile-generated"],
  ["apps/mobile/uniwind-types.d.ts", undefined],
  ["apps/server/src/provider/agentContextBudget.json", "context-budget"],
  ["apps/server/src/orchestration-v2/Orchestrator.ts", undefined],
])("pathRule(%s) is %s", (file, rule) => {
  expect(pathRule(file)).toBe(rule);
});

describe("mergeCatalogs", () => {
  it("keeps both sides' additions and upstream's removals", () => {
    const base = { a: "A", gone: "G", edited: "E" };
    const ours = { a: "A", gone: "G", edited: "E", fork: "F" };
    const theirs = { a: "A", edited: "E2", upstream: "U" };
    expect(mergeCatalogs(base, ours, theirs)).toEqual({
      merged: { a: "A", edited: "E2", upstream: "U", fork: "F" },
      conflicts: [],
    });
  });

  it("reports a key both sides changed differently", () => {
    const result = mergeCatalogs({ k: "x" }, { k: "fork" }, { k: "upstream" });
    expect(result.conflicts).toEqual(["k"]);
  });

  it("keeps a key the fork dropped when upstream retranslated it", () => {
    // The fork reworded the source string (to `{app}`), so its key changed.
    expect(mergeCatalogs({ old: "T3 Code" }, { new: "{app}" }, { old: "T3-Code" })).toEqual({
      merged: { new: "{app}" },
      conflicts: [],
    });
  });

  it("accepts the same change on both sides, including JSX entries", () => {
    const jsx = [{ c: "Hi" }];
    expect(mergeCatalogs({}, { k: jsx }, { k: [{ c: "Hi" }] })).toEqual({
      merged: { k: jsx },
      conflicts: [],
    });
  });
});

it("adds the fork's growth to upstream's measured sizes", () => {
  expect(mergeSizes({ a: 100, b: 10 }, { a: 130, b: 10, c: 5 }, { a: 90, b: 12 })).toEqual({
    a: 120,
    b: 12,
    c: 5,
  });
});

const sh = (cwd: string, ...args: string[]) =>
  NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const write = (cwd: string, file: string, content: string) => {
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(cwd, file)), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(cwd, file), content);
};
const catalog = (entries: Record<string, string>) => `${JSON.stringify(entries, null, 2)}\n`;
const CATALOG = "apps/web/src/i18n/translations/de.json";

it("applies the path rules and leaves only real conflicts", () => {
  const repo = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "rstack-sync-"));
  try {
    sh(repo, "init", "--quiet", "--initial-branch=main");
    sh(repo, "config", "user.email", "test@example.com");
    sh(repo, "config", "user.name", "test");
    write(repo, ".github/workflows/ci.yml", "base\n");
    write(repo, ".github/workflows/old.yml", "base\n");
    write(repo, ".github/actions/setup/action.yml", "base\n");
    write(repo, "apps/server/package.json", '{ "version": "0.1.10" }\n');
    write(repo, "pnpm-lock.yaml", "base\n");
    write(repo, CATALOG, catalog({ a: "A" }));
    write(repo, "src.ts", "base\n");
    sh(repo, "add", "--all");
    sh(repo, "commit", "--quiet", "-m", "base");

    sh(repo, "switch", "--quiet", "-c", "upstream");
    write(repo, ".github/workflows/ci.yml", "upstream\n");
    NodeFS.rmSync(NodePath.join(repo, ".github/workflows/old.yml"));
    write(repo, ".github/workflows/new.yml", "upstream\n");
    write(repo, ".github/actions/setup/action.yml", "upstream\n");
    write(repo, "apps/server/package.json", '{ "version": "0.1.11" }\n');
    write(repo, "pnpm-lock.yaml", "upstream\n");
    write(repo, CATALOG, catalog({ a: "A", u: "U" }));
    write(repo, "src.ts", "upstream\n");
    sh(repo, "add", "--all");
    sh(repo, "commit", "--quiet", "-m", "upstream");

    sh(repo, "switch", "--quiet", "main");
    write(repo, ".github/workflows/rstack-release.yml", "fork\n");
    write(repo, "pnpm-lock.yaml", "fork\n");
    write(repo, CATALOG, catalog({ a: "A", f: "F" }));
    write(repo, "src.ts", "fork\n");
    sh(repo, "add", "--all");
    sh(repo, "commit", "--quiet", "-m", "fork");
    const forkTip = sh(repo, "rev-parse", "HEAD");

    const result = NodeChildProcess.spawnSync(
      process.execPath,
      [SCRIPT, "merge", "--remote", ".", "--ref", "upstream", "--on-conflict", "commit"],
      { cwd: repo, encoding: "utf8" },
    );
    expect(result.status, result.stderr).toBe(1);
    const report: SyncReport = JSON.parse(
      NodeFS.readFileSync(NodePath.join(repo, ".git/rstack-sync.json"), "utf8"),
    );

    expect(report.status).toBe("conflicts");
    expect(report.upstreamVersion).toBe("0.1.11");
    expect(report.conflicts).toEqual([
      { path: "src.ts", forkCommits: [expect.stringMatching(/ fork$/u)] },
    ]);
    expect(report.autoResolved).toEqual([
      { path: CATALOG, rule: "i18n-catalog" },
      { path: "pnpm-lock.yaml", rule: "lockfile" },
    ]);
    expect(report.workflowsKeptOut).toEqual({
      changed: [".github/workflows/ci.yml", ".github/workflows/old.yml"],
      added: [".github/workflows/new.yml"],
    });

    // The committed attempt never changes a workflow file, and takes upstream's other automation.
    expect(sh(repo, "diff", "--name-only", forkTip, "HEAD", "--", ".github/workflows")).toBe("");
    expect(sh(repo, "show", "HEAD:.github/actions/setup/action.yml")).toBe("upstream");
    expect(sh(repo, "show", "HEAD:pnpm-lock.yaml")).toBe("upstream");
    expect(JSON.parse(sh(repo, "show", `HEAD:${CATALOG}`))).toEqual({ a: "A", u: "U", f: "F" });
    expect(sh(repo, "show", "HEAD:src.ts")).toContain("<<<<<<<");
  } finally {
    NodeFS.rmSync(repo, { recursive: true, force: true });
  }
});

const runScript = (repo: string, ...args: string[]) =>
  NodeChildProcess.spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo,
    encoding: "utf8",
    // Regeneration needs the real workspace; these repositories only test the git side.
    env: { ...process.env, RSTACK_SYNC_VP: "true" },
  });

it("merges up to the newest clean upstream commit with --partial, and status reports the rest", () => {
  const repo = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "rstack-sync-"));
  try {
    sh(repo, "init", "--quiet", "--initial-branch=main");
    sh(repo, "config", "user.email", "test@example.com");
    sh(repo, "config", "user.name", "test");
    write(repo, "apps/server/package.json", '{ "version": "0.1.10" }\n');
    write(repo, "src.ts", "base\n");
    sh(repo, "add", "--all");
    sh(repo, "commit", "--quiet", "-m", "base");

    sh(repo, "switch", "--quiet", "-c", "upstream");
    write(repo, "apps/server/package.json", '{ "version": "0.1.11" }\n');
    write(repo, "clean.ts", "upstream\n");
    sh(repo, "add", "--all");
    sh(repo, "commit", "--quiet", "-m", "clean upstream");
    const clean = sh(repo, "rev-parse", "HEAD");
    write(repo, "src.ts", "upstream\n");
    sh(repo, "add", "--all");
    sh(repo, "commit", "--quiet", "-m", "conflicting upstream");
    const conflicting = sh(repo, "rev-parse", "HEAD");

    sh(repo, "switch", "--quiet", "main");
    write(repo, "src.ts", "fork\n");
    sh(repo, "add", "--all");
    sh(repo, "commit", "--quiet", "-m", "fork");

    const partial = runScript(repo, "merge", "--remote", ".", "--ref", "upstream", "--partial");
    expect(partial.status, partial.stderr).toBe(0);
    const report: SyncReport = JSON.parse(
      NodeFS.readFileSync(NodePath.join(repo, ".git/rstack-sync.json"), "utf8"),
    );
    expect(report.status).toBe("merged");
    expect(report.target).toBe(clean);
    expect(report.blocked).toMatchObject({
      target: conflicting,
      commits: 2,
      conflicts: [{ path: "src.ts", forkCommits: [expect.stringMatching(/ fork$/u)] }],
    });
    expect(sh(repo, "rev-parse", "HEAD^2")).toBe(clean);
    expect(sh(repo, "show", "HEAD:src.ts")).toBe("fork");

    const idle: SyncStatus = JSON.parse(
      runScript(repo, "status", "--json", "--no-fetch", "--remote", ".", "--ref", "upstream")
        .stdout,
    );
    expect(idle).toMatchObject({
      upstream: conflicting,
      behind: 1,
      lastMergedUpstream: clean,
      lastMergedVersion: "0.1.11",
      mergeInProgress: false,
      conflicts: [],
      lastReport: { status: "merged", target: clean },
    });

    expect(runScript(repo, "merge", "--remote", ".", "--ref", "upstream").status).toBe(1);
    const midway: SyncStatus = JSON.parse(
      runScript(repo, "status", "--json", "--no-fetch", "--remote", ".", "--ref", "upstream")
        .stdout,
    );
    expect(midway).toMatchObject({
      mergeInProgress: true,
      merging: conflicting,
      conflicts: [{ path: "src.ts", forkCommits: [expect.stringMatching(/ fork$/u)] }],
    });
  } finally {
    NodeFS.rmSync(repo, { recursive: true, force: true });
  }
});

it("gives the commands to finish a blocked partial sync", () => {
  const report: SyncReport = {
    status: "merged",
    upstreamRef: "main",
    target: "c".repeat(40),
    forkTip: "f".repeat(40),
    mergeBase: "b".repeat(40),
    commits: 3,
    upstreamVersion: "0.1.12",
    conflicts: [],
    autoResolved: [],
    workflowsKeptOut: { changed: [], added: [] },
    blocked: {
      target: "d".repeat(40),
      commits: 5,
      upstreamVersion: "0.1.13",
      conflicts: [{ path: "src.ts", forkCommits: ["1234567890 fork change"] }],
    },
  };
  const body = renderIssueBody(report, { runUrl: "https://example.test/run" });
  expect(body).toContain("merged upstream only up to `cccccccccc`");
  expect(body).toContain(`compare/${"c".repeat(40)}...${"d".repeat(40)}) (2 commits`);
  expect(body).toContain("- `src.ts`\n  - 1234567890 fork change");
  for (const command of [
    `node scripts/rstack-sync-upstream.ts merge --ref ${"d".repeat(40)}`,
    "node scripts/rstack-sync-upstream.ts status --json --no-fetch",
    "node scripts/rstack-sync-upstream.ts continue",
    "node scripts/rstack-sync-upstream.ts gate",
    "git push origin HEAD:main",
  ]) {
    expect(body).toContain(command);
  }
  expect(
    renderIssueBody(report, {
      runUrl: "https://example.test/run",
      branch: "rstack-sync/dddddddddd",
      agentFailed: true,
    }),
  ).toContain(
    "agent tried to resolve this merge and did not pass the gate; its attempt is on `rstack-sync/dddddddddd`",
  );
  const failed = renderIssueBody(
    { ...report, checks: [{ name: "check:changed", ok: false }] },
    { runUrl: "https://example.test/run" },
  );
  expect(failed).not.toContain("`main` now contains");
  expect(failed).toContain("so `main` did not change");
  expect(failed).toContain(`compare/${"b".repeat(40)}...${"d".repeat(40)}) (5 commits`);
});

const fakeAgentRepo = () => {
  const repo = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "rstack-sync-"));
  sh(repo, "init", "--quiet", "--initial-branch=main");
  sh(repo, "config", "user.email", "test@example.com");
  sh(repo, "config", "user.name", "test");
  write(repo, "apps/server/package.json", '{ "version": "0.1.10" }\n');
  write(repo, "scripts/rstack-sync-agent.md", "AGENT PROMPT\n");
  write(repo, "src.ts", "base\n");
  sh(repo, "add", "--all");
  sh(repo, "commit", "--quiet", "-m", "base");
  sh(repo, "switch", "--quiet", "-c", "upstream");
  write(repo, "src.ts", "upstream\n");
  sh(repo, "commit", "--quiet", "-am", "upstream");
  sh(repo, "switch", "--quiet", "main");
  write(repo, "src.ts", "fork\n");
  sh(repo, "commit", "--quiet", "-am", "fork");
  // vp fails check:changed until src.ts says "fixed", and must never see the agent's token.
  const bin = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "rstack-sync-bin-"));
  write(
    bin,
    "vp",
    `#!/bin/sh\n[ -z "$CLAUDE_CODE_OAUTH_TOKEN" ] || exit 9\ncase "$*" in *check:changed*) grep -q fixed src.ts || { echo "BROKEN src.ts"; exit 1; } ;; esac\n`,
  );
  // The fake agent records each prompt; "resolved" on the first pass, "fixed" after a gate failure.
  write(
    bin,
    "claude",
    [
      "#!/bin/sh",
      'cat >> "$PROMPTS"',
      '[ "$CLAUDE_CODE_OAUTH_TOKEN" = token ] && [ -z "$GH_TOKEN" ] || exit 3',
      'if [ "$FAKE_AGENT" = resolve ]; then',
      '  if grep -q "Gate output" "$PROMPTS"; then echo fixed > src.ts; else echo resolved > src.ts; fi',
      "  git add src.ts",
      "fi",
      `echo '{"subtype":"success","num_turns":2,"duration_ms":60000,"result":"done"}'`,
      "",
    ].join("\n"),
  );
  NodeFS.chmodSync(NodePath.join(bin, "vp"), 0o755);
  NodeFS.chmodSync(NodePath.join(bin, "claude"), 0o755);
  const runAgent = (mode: string) =>
    NodeChildProcess.spawnSync(
      process.execPath,
      [SCRIPT, "agent", "--remote", ".", "--ref", "upstream"],
      {
        cwd: repo,
        encoding: "utf8",
        env: {
          ...process.env,
          RSTACK_SYNC_VP: NodePath.join(bin, "vp"),
          RSTACK_SYNC_CLAUDE: NodePath.join(bin, "claude"),
          CLAUDE_CODE_OAUTH_TOKEN: "token",
          GH_TOKEN: "github",
          PROMPTS: NodePath.join(bin, "prompts.txt"),
          FAKE_AGENT: mode,
        },
      },
    );
  const prompts = () => NodeFS.readFileSync(NodePath.join(bin, "prompts.txt"), "utf8");
  const cleanup = () => {
    NodeFS.rmSync(repo, { recursive: true, force: true });
    NodeFS.rmSync(bin, { recursive: true, force: true });
  };
  return { repo, runAgent, prompts, cleanup };
};

it("lets the agent resolve the conflicts and fix a failed gate in one merge commit", () => {
  const { repo, runAgent, prompts, cleanup } = fakeAgentRepo();
  try {
    const result = runAgent("resolve");
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(sh(repo, "show", "HEAD:src.ts")).toBe("fixed");
    expect(sh(repo, "rev-parse", "HEAD^2")).toBe(sh(repo, "rev-parse", "upstream"));
    expect(sh(repo, "status", "--porcelain")).toBe("");
    const text = prompts();
    expect(text).toContain("AGENT PROMPT");
    expect(text).toContain('"path": "src.ts"');
    expect(text).toContain("BROKEN src.ts");
  } finally {
    cleanup();
  }
});

it("commits an agent attempt that leaves conflicts, for a person to read", () => {
  const { repo, runAgent, cleanup } = fakeAgentRepo();
  try {
    expect(runAgent("nothing").status).toBe(1);
    expect(sh(repo, "log", "-1", "--format=%s")).toMatch(/^rstack-sync: agent attempt at /u);
    expect(sh(repo, "show", "HEAD:src.ts")).toContain("<<<<<<<");
    expect(sh(repo, "status", "--porcelain")).toBe("");
  } finally {
    cleanup();
  }
});
