#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A git driver run by hand and by rstack-upstream-sync.yml.
// rstack-code: merges upstream T3 Code into the fork with fixed path rules, then gates the result.
// The scheduled workflow and a person finishing a merge by hand run this same file.
//
//   node scripts/rstack-sync-upstream.ts merge [--ref main] [--dry-run] [--partial]
//                                                     merge, apply rules, commit
//   node scripts/rstack-sync-upstream.ts continue     after resolving conflicts
//   node scripts/rstack-sync-upstream.ts gate         checks for the merge commit
//   node scripts/rstack-sync-upstream.ts status [--json] [--no-fetch]
//                                                     how far behind, and any merge in progress
//   node scripts/rstack-sync-upstream.ts resolve      one Claude Code pass over the conflicts,
//                                                     or over the last gate failure
//   node scripts/rstack-sync-upstream.ts agent --ref <sha>
//                                                     merge, resolve, continue, and one more
//                                                     pass if the gate fails
//
// Path rules (see docs/operations/rstack-fork.md#upstream-sync):
//   .github/workflows/**   always the fork's version; upstream additions are never added
//   pnpm-lock.yaml         upstream's version, then regenerated
//   i18n catalogs          merged key by key (a key the fork dropped stays dropped), then
//                          en.json regenerated
//   mobile theme outputs   upstream's version, then regenerated
//   agentContextBudget     upstream's sizes plus the fork's growth, then checked by its test
// Any other conflict stops for a person.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export type PathRule =
  | "fork-workflow"
  | "lockfile"
  | "i18n-catalog"
  | "mobile-generated"
  | "context-budget";

const WORKFLOWS = ".github/workflows";
const I18N_CATALOG = /^apps\/(?:web|mobile|desktop)\/src\/i18n\/translations\/[^/]+\.json$/u;
// Files apps/mobile/scripts/generate-uniwind-themes.mts writes.
const MOBILE_GENERATED = new Set([
  "apps/mobile/generated-uniwind-themes.css",
  "apps/mobile/generated-uniwind-theme-names.json",
  "apps/mobile/generated-uniwind-default-theme-variables.json",
  "apps/mobile/clerk-theme.json",
]);
const CONTEXT_BUDGET = "apps/server/src/provider/agentContextBudget.json";
const CONTEXT_BUDGET_TEST = "apps/server/src/provider/AgentContextBudget.test.ts";

export function pathRule(file: string): PathRule | undefined {
  if (file.startsWith(`${WORKFLOWS}/`)) return "fork-workflow";
  if (file === "pnpm-lock.yaml") return "lockfile";
  if (I18N_CATALOG.test(file)) return "i18n-catalog";
  if (MOBILE_GENERATED.has(file)) return "mobile-generated";
  if (file === CONTEXT_BUDGET) return "context-budget";
  return undefined;
}

type Catalog = Record<string, unknown>;

/** Three-way merge of flat catalogs: a key changed on one side takes that side's value. */
export function mergeCatalogs(base: Catalog, ours: Catalog, theirs: Catalog) {
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  const merged: Catalog = {};
  const conflicts: string[] = [];
  // Upstream's key order first, then keys only the fork has.
  const keys = [...new Set([...Object.keys(theirs), ...Object.keys(ours)])];
  for (const key of keys) {
    const inBase = Object.hasOwn(base, key);
    const inOurs = Object.hasOwn(ours, key);
    const inTheirs = Object.hasOwn(theirs, key);
    const oursChanged = inOurs !== inBase || (inOurs && !same(ours[key], base[key]));
    const theirsChanged = inTheirs !== inBase || (inTheirs && !same(theirs[key], base[key]));
    let pick: "ours" | "theirs";
    if (!oursChanged) pick = "theirs";
    else if (!theirsChanged) pick = "ours";
    else if (inOurs === inTheirs && (!inOurs || same(ours[key], theirs[key]))) pick = "theirs";
    // Keys hash their source string, so the fork dropped this one by rewording the string (often
    // to `{app}`); upstream's new translation of the old string has nothing left to translate.
    else if (inBase && !inOurs) pick = "ours";
    else {
      conflicts.push(key);
      continue;
    }
    const side = pick === "ours" ? ours : theirs;
    if (Object.hasOwn(side, key)) merged[key] = side[key];
  }
  return { merged, conflicts };
}

/**
 * Byte counts of text both sides edited: when the text itself merged cleanly, the merged size is
 * upstream's plus the fork's growth. The budget test then confirms the exact values.
 */
export function mergeSizes(
  base: Record<string, number>,
  ours: Record<string, number>,
  theirs: Record<string, number>,
) {
  const merged: Record<string, number> = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    merged[key] = (theirs[key] ?? base[key] ?? 0) + (ours[key] ?? 0) - (base[key] ?? 0);
  }
  return merged;
}

export interface CheckResult {
  readonly name: string;
  readonly ok: boolean;
}

export interface ConflictEntry {
  path: string;
  forkCommits: string[];
  detail?: string;
}

/** With `--partial`: the requested upstream commit that conflicted, merged only up to `target`. */
export interface BlockedTarget {
  target: string;
  commits: number;
  upstreamVersion: string;
  conflicts: ConflictEntry[];
}

export interface SyncReport {
  status: "up-to-date" | "merged" | "conflicts" | "dry-run";
  upstreamRef: string;
  target: string;
  forkTip: string;
  mergeBase: string;
  commits: number;
  upstreamVersion: string;
  conflicts: ConflictEntry[];
  autoResolved: Array<{ path: string; rule: PathRule }>;
  workflowsKeptOut: { changed: string[]; added: string[] };
  mergeCommit?: string;
  checks?: CheckResult[];
  blocked?: BlockedTarget;
}

const run = (command: string, args: ReadonlyArray<string>, allowFail = false) => {
  const result = NodeChildProcess.spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFail) {
    throw new Error(`${command} ${args.join(" ")} failed:\n${result.stderr || result.stdout}`);
  }
  return { ok: result.status === 0, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
};
const git = (...args: string[]) => run("git", ["-c", "core.quotePath=false", ...args]).stdout;
const gitOk = (...args: string[]) => run("git", ["-c", "core.quotePath=false", ...args], true).ok;
const lines = (text: string) => text.split("\n").filter((line) => line.length > 0);
const short = (sha: string) => sha.slice(0, 10);

// RSTACK_SYNC_VP lets the tests run the git side without a workspace to regenerate.
const vpBin = () =>
  process.env.RSTACK_SYNC_VP ??
  (NodeFS.existsSync("node_modules/.bin/vp") ? "node_modules/.bin/vp" : "vp");
const vp = (...args: string[]) => {
  console.log(`> vp ${args.join(" ")}`);
  const result = NodeChildProcess.spawnSync(vpBin(), args, { stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status === 0;
};
/** `vp`, with the output also appended to `log` for the agent's second pass. */
const vpLogged = (log: string, ...args: string[]) => {
  console.log(`> vp ${args.join(" ")}`);
  const result = NodeChildProcess.spawnSync(
    "bash",
    ["-o", "pipefail", "-c", '"$@" 2>&1 | tee -a "$RSTACK_SYNC_LOG"', "vp", vpBin(), ...args],
    { stdio: "inherit", env: { ...process.env, RSTACK_SYNC_LOG: log } },
  );
  if (result.error) throw result.error;
  return result.status === 0;
};

const statePath = () => git("rev-parse", "--git-path", "rstack-sync.json");
const saveState = (report: SyncReport, reportPath?: string) => {
  const text = `${JSON.stringify(report, null, 2)}\n`;
  NodeFS.writeFileSync(statePath(), text);
  if (reportPath) NodeFS.writeFileSync(reportPath, text);
};
const loadState = (): SyncReport => JSON.parse(NodeFS.readFileSync(statePath(), "utf8"));
const gateLogPath = () => git("rev-parse", "--git-path", "rstack-sync-gate.log");

const upstreamVersionAt = (rev: string) =>
  JSON.parse(git("show", `${rev}:apps/server/package.json`)).version as string;

const unmergedPaths = () => [...new Set(lines(git("diff", "--name-only", "--diff-filter=U")))];

/** Puts every workflow file back to the fork's version: kept, restored, or never added. */
function restoreForkWorkflows() {
  const inHead = new Set(lines(git("ls-tree", "-r", "--name-only", "HEAD", "--", WORKFLOWS)));
  const inIndex = new Set(lines(git("ls-files", "--", WORKFLOWS)));
  for (const file of new Set([...inHead, ...inIndex])) {
    if (inHead.has(file)) {
      git("checkout", "HEAD", "--", file);
    } else {
      git("rm", "--cached", "--force", "--quiet", "--", file);
      NodeFS.rmSync(file, { force: true });
    }
  }
  if (!gitOk("diff", "--cached", "--quiet", "HEAD", "--", WORKFLOWS)) {
    throw new Error(`Refusing to continue: the merge still changes ${WORKFLOWS}.`);
  }
}

function applyConflictRules(report: SyncReport) {
  for (const file of unmergedPaths()) {
    const rule = pathRule(file);
    if (rule === "fork-workflow") continue;
    if (rule === "lockfile" || rule === "mobile-generated") {
      if (!gitOk("checkout", "--theirs", "--", file)) continue;
      git("add", "--", file);
      report.autoResolved.push({ path: file, rule });
    } else if (rule === "i18n-catalog" || rule === "context-budget") {
      const stage = (n: number) => {
        const result = run("git", ["show", `:${n}:${file}`], true);
        return result.ok ? (JSON.parse(result.stdout) as Catalog) : undefined;
      };
      const [base, ours, theirs] = [stage(1), stage(2), stage(3)];
      if (!base || !ours || !theirs) continue;
      if (rule === "context-budget") {
        const sizes = (catalog: Catalog) => catalog as Record<string, number>;
        const merged = mergeSizes(sizes(base), sizes(ours), sizes(theirs));
        NodeFS.writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`);
        git("add", "--", file);
        report.autoResolved.push({ path: file, rule });
        continue;
      }
      const { merged, conflicts } = mergeCatalogs(base, ours, theirs);
      if (conflicts.length > 0) {
        report.conflicts.push({
          path: file,
          forkCommits: [],
          detail: `keys changed on both sides: ${conflicts.slice(0, 20).join(", ")}`,
        });
        continue;
      }
      NodeFS.writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`);
      git("add", "--", file);
      report.autoResolved.push({ path: file, rule });
    }
  }
}

function recordConflicts(report: SyncReport) {
  const detailed = new Map(report.conflicts.map((conflict) => [conflict.path, conflict.detail]));
  report.conflicts = unmergedPaths().map((file) => {
    const detail = detailed.get(file);
    return {
      path: file,
      forkCommits: lines(
        git("log", "--oneline", "--no-merges", `${report.target}..${report.forkTip}`, "--", file),
      ),
      ...(detail ? { detail } : {}),
    };
  });
}

/** Rebuilds generated files from the merged sources instead of trusting either side's copy. */
function regenerate() {
  const steps: Array<[string, string[]]> = [
    ["lockfile", ["install", "--lockfile-only", "--ignore-scripts", "--no-frozen-lockfile"]],
    ["install", ["install", "--frozen-lockfile"]],
    ["web i18n", ["run", "--filter", "@t3tools/web", "i18n:generate"]],
    ["mobile i18n", ["run", "--filter", "@t3tools/mobile", "i18n:generate"]],
    ["desktop i18n", ["run", "--filter", "@t3tools/desktop", "i18n:generate"]],
    ["mobile themes", ["run", "--filter", "@t3tools/mobile", "generate"]],
  ];
  for (const [name, args] of steps) {
    if (!vp(...args)) throw new Error(`Regenerating ${name} failed.`);
  }
  const generated = lines(git("status", "--porcelain", "--untracked-files=all"))
    .map((line) => line.slice(3))
    .filter((file) => {
      const rule = pathRule(file);
      return rule === "i18n-catalog" || rule === "mobile-generated" || rule === "context-budget";
    });
  if (generated.length > 0 && !vp("fmt", "--no-error-on-unmatched-pattern", ...generated)) {
    throw new Error("Formatting generated files failed.");
  }
  git("add", "--all");
}

function commitMerge(report: SyncReport) {
  restoreForkWorkflows();
  regenerate();
  restoreForkWorkflows();
  git(
    "commit",
    "--quiet",
    "--no-verify",
    "-m",
    `:recycle: ref[upstream]: merge upstream ${report.upstreamRef} (${short(report.target)}, ${report.upstreamVersion})`,
  );
  report.status = "merged";
  report.mergeCommit = git("rev-parse", "HEAD");
}

function merge(options: Options) {
  if (lines(git("status", "--porcelain", "--untracked-files=no")).length > 0) {
    throw new Error("The working tree has uncommitted changes.");
  }
  if (gitOk("rev-parse", "--verify", "--quiet", "MERGE_HEAD")) {
    throw new Error(
      "A merge is already in progress. Finish it with `continue` or run `git merge --abort`.",
    );
  }
  git("fetch", "--quiet", "--no-tags", options.remote, options.ref);
  return mergeTarget(options, git("rev-parse", "FETCH_HEAD^{commit}"));
}

/** True when merging `rev` into HEAD conflicts only in files the path rules resolve. */
function mergesCleanly(rev: string) {
  const result = run(
    "git",
    ["merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", rev],
    true,
  );
  if (result.ok) return true;
  return lines(result.stdout)
    .slice(1)
    .every((file) => pathRule(file) !== undefined);
}

/**
 * The newest commit on upstream's first-parent history before `target` that merges without a
 * real conflict, found by bisection: conflicts only accumulate as upstream moves on.
 */
function newestCleanUpstreamCommit(mergeBase: string, target: string) {
  const candidates = lines(
    git("rev-list", "--first-parent", "--reverse", `${mergeBase}..${target}`),
  ).slice(0, -1);
  let low = 0;
  let high = candidates.length - 1;
  let found: string | undefined;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (mergesCleanly(candidates[middle]!)) {
      found = candidates[middle];
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

function mergeTarget(options: Options, target: string): SyncReport {
  const forkTip = git("rev-parse", "HEAD");
  const mergeBase = git("merge-base", "HEAD", target);
  const report: SyncReport = {
    status: "up-to-date",
    upstreamRef: options.ref,
    target,
    forkTip,
    mergeBase,
    commits: Number(git("rev-list", "--count", `HEAD..${target}`)),
    upstreamVersion: upstreamVersionAt(target),
    conflicts: [],
    autoResolved: [],
    workflowsKeptOut: {
      changed: lines(
        git(
          "diff",
          "--name-only",
          "--no-renames",
          "--diff-filter=MD",
          mergeBase,
          target,
          "--",
          WORKFLOWS,
        ),
      ),
      added: lines(
        git(
          "diff",
          "--name-only",
          "--no-renames",
          "--diff-filter=A",
          mergeBase,
          target,
          "--",
          WORKFLOWS,
        ),
      ),
    },
  };
  if (report.commits === 0) {
    console.log(`Up to date with ${options.remote} ${options.ref} (${short(target)}).`);
    saveState(report, options.report);
    return report;
  }

  console.log(`Merging ${report.commits} upstream commits ${short(mergeBase)}..${short(target)}.`);
  run("git", ["merge", "--no-ff", "--no-commit", "--no-verify", target], true);
  if (!gitOk("rev-parse", "--verify", "--quiet", "MERGE_HEAD")) {
    throw new Error("git merge did not start; see its output above.");
  }
  restoreForkWorkflows();
  applyConflictRules(report);
  recordConflicts(report);

  if (report.conflicts.length > 0 && options.partial && !options.dryRun) {
    // Merge as much of upstream as merges cleanly, so main keeps moving while a person resolves
    // the rest; the report keeps the requested commit's conflicts for them.
    git("merge", "--abort");
    const blocked: BlockedTarget = {
      target,
      commits: report.commits,
      upstreamVersion: report.upstreamVersion,
      conflicts: report.conflicts,
    };
    const partial = newestCleanUpstreamCommit(mergeBase, target);
    if (partial === undefined) {
      console.log("No earlier upstream commit merges cleanly; reporting the conflicts.");
      return mergeTarget({ ...options, partial: false }, target);
    }
    console.log(`Conflicts at ${short(target)}; merging up to ${short(partial)} instead.`);
    const result = mergeTarget({ ...options, partial: false }, partial);
    result.blocked = blocked;
    saveState(result, options.report);
    return result;
  }

  if (options.dryRun) {
    report.status = report.conflicts.length > 0 ? "conflicts" : "dry-run";
    git("merge", "--abort");
  } else if (report.conflicts.length > 0) {
    report.status = "conflicts";
    if (options.onConflict === "commit") {
      // Only for the rstack-sync/<sha> branch: rules applied, real conflicts left with markers.
      git("add", "--all");
      git(
        "commit",
        "--quiet",
        "--no-verify",
        "-m",
        `rstack-sync: unresolved merge of ${short(target)}`,
      );
      report.mergeCommit = git("rev-parse", "HEAD");
    }
  } else {
    commitMerge(report);
  }
  saveState(report, options.report);
  printReport(report);
  return report;
}

function continueMerge(options: Options) {
  const report = loadState();
  if (!gitOk("rev-parse", "--verify", "--quiet", "MERGE_HEAD")) {
    throw new Error("No merge in progress. Start one with `merge`.");
  }
  if (unmergedPaths().length > 0) {
    recordConflicts(report);
    printReport(report);
    throw new Error("Resolve and `git add` the files above first.");
  }
  report.conflicts = [];
  commitMerge(report);
  saveState(report, options.report);
  printReport(report);
  return gate(options);
}

function gate(options: Options) {
  const report = loadState();
  // check:changed against the upstream commit covers exactly what the fork changes on top of it.
  const checks: Array<[string, string[]]> = [
    ["check:changed", ["run", "check:changed", report.target]],
    ["i18n:check", ["run", "i18n:check"]],
    ["agent context budget", ["test", "run", CONTEXT_BUDGET_TEST]],
  ];
  const log = gateLogPath();
  NodeFS.writeFileSync(log, "");
  report.checks = checks.map(([name, args]) => ({ name, ok: vpLogged(log, ...args) }));
  saveState(report, options.report);
  const failed = report.checks.filter((check) => !check.ok).map((check) => check.name);
  console.log(failed.length === 0 ? "Gate passed." : `Gate failed: ${failed.join(", ")}.`);
  return failed.length === 0;
}

// Upstream source is untrusted input to the agent: it may read, edit and run targeted checks, but
// gets no command that commits, pushes or reaches the network itself.
const AGENT_PROMPT = "scripts/rstack-sync-agent.md";
export const AGENT_ALLOWED_TOOLS = [
  "Read",
  "Glob",
  "Grep",
  "Edit(*)",
  "Write(*)",
  "Bash(git status)",
  "Bash(git status *)",
  "Bash(git diff)",
  "Bash(git diff *)",
  "Bash(git log *)",
  "Bash(git show *)",
  "Bash(git add *)",
  "Bash(node scripts/rstack-sync-upstream.ts status *)",
  "Bash(vp test run *)",
  "Bash(vp run --filter * typecheck)",
  "Bash(vp fmt *)",
  "Bash(vp lint *)",
];
const AGENT_DENIED_TOOLS = [
  "Edit(.github/**)",
  "Edit(scripts/rstack-sync-upstream.ts)",
  `Edit(${AGENT_PROMPT})`,
];

export const agentArgs = () => [
  "-p",
  "--model",
  "opus",
  "--max-turns",
  "150",
  "--output-format",
  "json",
  // Anything the allow list does not cover is denied, not asked about.
  "--permission-prompts",
  "none",
  "--setting-sources",
  "project",
  "--strict-mcp-config",
  "--disable-slash-commands",
  "--tools",
  "Read,Glob,Grep,Edit,Write,Bash",
  "--allowedTools",
  ...AGENT_ALLOWED_TOOLS,
  "--disallowedTools",
  ...AGENT_DENIED_TOOLS,
];

// Only the claude process gets the token; the checks run upstream code.
const AGENT_TOKEN = process.env.CLAUDE_CODE_OAUTH_TOKEN;
delete process.env.CLAUDE_CODE_OAUTH_TOKEN;

function runAgent(prompt: string) {
  const bin = process.env.RSTACK_SYNC_CLAUDE ?? "claude";
  const quoted = agentArgs().map((arg) => (/^[\w,./=-]+$/u.test(arg) ? arg : `'${arg}'`));
  console.log(`> ${bin} ${quoted.join(" ")} < prompt`);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${NodePath.resolve("node_modules/.bin")}${NodePath.delimiter}${process.env.PATH ?? ""}`,
    CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ...(AGENT_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN: AGENT_TOKEN } : {}),
  };
  // The scrub above leaves GitHub tokens in place.
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const result = NodeChildProcess.spawnSync(bin, agentArgs(), {
    input: prompt,
    encoding: "utf8",
    env,
    stdio: ["pipe", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60 * 60 * 1000,
  });
  if (result.error) console.error(`claude: ${result.error.message}`);
  try {
    const out = JSON.parse(result.stdout) as Record<string, unknown>;
    const minutes = Math.round(Number(out.duration_ms) / 60_000);
    const denied = Array.isArray(out.permission_denials) ? out.permission_denials.length : 0;
    console.log(
      `Agent: ${String(out.subtype)}, ${String(out.num_turns)} turns, ${minutes} min, ${denied} tool calls denied`,
    );
    console.log(String(out.result ?? ""));
  } catch {
    console.log(result.stdout);
  }
}

/** One agent pass: over the conflicts while merging, else over the last gate failure. */
function resolve(options: Options) {
  const merging = gitOk("rev-parse", "--verify", "--quiet", "MERGE_HEAD");
  const report = loadState();
  const prompt = [
    NodeFS.readFileSync(AGENT_PROMPT, "utf8"),
    "## Merge state (`node scripts/rstack-sync-upstream.ts status --json --no-fetch`)",
    "",
    "```json",
    JSON.stringify(status({ ...options, ref: report.target, fetch: false }), null, 2),
    "```",
  ];
  if (!merging) {
    const failed = (report.checks ?? []).filter((check) => !check.ok).map((check) => check.name);
    const log = NodeFS.existsSync(gateLogPath()) ? NodeFS.readFileSync(gateLogPath(), "utf8") : "";
    prompt.push(
      "",
      `## Gate output (failed: ${failed.join(", ")}; last 300 lines)`,
      "",
      "```",
      log.split("\n").slice(-300).join("\n"),
      "```",
    );
  }
  runAgent(prompt.join("\n"));
  if (merging) {
    const left = unmergedPaths();
    if (left.length > 0) console.log(`Still unresolved: ${left.join(", ")}`);
    return left.length === 0;
  }
  git("add", "--all");
  restoreForkWorkflows();
  if (!gitOk("diff", "--cached", "--quiet", "HEAD")) {
    git("commit", "--quiet", "--amend", "--no-edit", "--no-verify");
    report.mergeCommit = git("rev-parse", "HEAD");
    saveState(report, options.report);
  }
  return true;
}

/**
 * Merges `--ref` and lets the agent resolve it; true only when the gate passes. Otherwise HEAD is
 * a commit of the attempt, unresolved files included, for a person to read.
 */
function agent(options: Options) {
  const report = merge({ ...options, partial: false, onConflict: "leave" });
  let passed = report.status === "up-to-date";
  try {
    if (report.status === "merged") {
      passed = gate(options) || (resolve(options) && gate(options));
    } else if (report.status === "conflicts" && resolve(options)) {
      passed = continueMerge(options) || (resolve(options) && gate(options));
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
  if (!passed && gitOk("rev-parse", "--verify", "--quiet", "MERGE_HEAD")) {
    git("add", "--all");
    restoreForkWorkflows();
    git(
      "commit",
      "--quiet",
      "--no-verify",
      "-m",
      `rstack-sync: agent attempt at ${short(report.target)}, unfinished`,
    );
  }
  console.log(passed ? "Agent merge passed the gate." : "Agent merge did not pass.");
  return passed;
}

function printReport(report: SyncReport) {
  console.log(`\nStatus: ${report.status}`);
  for (const entry of report.autoResolved)
    console.log(`  resolved by rule (${entry.rule}): ${entry.path}`);
  if (report.workflowsKeptOut.added.length > 0) {
    console.log(`  upstream workflows not added: ${report.workflowsKeptOut.added.join(", ")}`);
  }
  for (const conflict of report.conflicts) {
    console.log(`  CONFLICT ${conflict.path}${conflict.detail ? ` (${conflict.detail})` : ""}`);
    for (const commit of conflict.forkCommits) console.log(`      ${commit}`);
  }
  if (report.blocked) {
    console.log(
      `  merged only up to ${short(report.target)}: ${short(report.blocked.target)} conflicts in ${report.blocked.conflicts.length} files`,
    );
  }
}

export interface SyncStatus {
  upstreamRef: string;
  upstream: string;
  upstreamVersion: string;
  /** Upstream commits `HEAD` does not contain. */
  behind: number;
  /** The newest upstream commit `HEAD` contains. */
  lastMergedUpstream: string;
  lastMergedVersion: string;
  mergeInProgress: boolean;
  /** The upstream commit being merged, while a merge is in progress. */
  merging?: string;
  conflicts: ConflictEntry[];
  /** The last `merge`/`continue`/`gate` report in this checkout, if any. */
  lastReport?: Pick<SyncReport, "status" | "target" | "checks" | "blocked">;
}

/** Machine-readable state for a person or agent picking up a sync in this checkout. */
function status(options: Options & { readonly fetch: boolean }): SyncStatus {
  let upstream: string;
  if (options.fetch) {
    git("fetch", "--quiet", "--no-tags", options.remote, options.ref);
    upstream = git("rev-parse", "FETCH_HEAD^{commit}");
  } else {
    const tracking = `refs/remotes/${options.remote}/${options.ref}`;
    const known = gitOk("rev-parse", "--verify", "--quiet", tracking);
    upstream = git("rev-parse", `${known ? tracking : options.ref}^{commit}`);
  }
  const mergeInProgress = gitOk("rev-parse", "--verify", "--quiet", "MERGE_HEAD");
  const lastMergedUpstream = git("merge-base", "HEAD", upstream);
  const saved = NodeFS.existsSync(statePath()) ? loadState() : undefined;
  const conflicts = mergeInProgress
    ? unmergedPaths().map((file) => ({
        path: file,
        forkCommits: lines(git("log", "--oneline", "--no-merges", "MERGE_HEAD..HEAD", "--", file)),
      }))
    : [];
  return {
    upstreamRef: options.ref,
    upstream,
    upstreamVersion: upstreamVersionAt(upstream),
    behind: Number(git("rev-list", "--count", `HEAD..${upstream}`)),
    lastMergedUpstream,
    lastMergedVersion: upstreamVersionAt(lastMergedUpstream),
    mergeInProgress,
    ...(mergeInProgress ? { merging: git("rev-parse", "MERGE_HEAD") } : {}),
    conflicts,
    ...(saved
      ? {
          lastReport: {
            status: saved.status,
            target: saved.target,
            ...(saved.checks ? { checks: saved.checks } : {}),
            ...(saved.blocked ? { blocked: saved.blocked } : {}),
          },
        }
      : {}),
  };
}

function renderStatus(state: SyncStatus) {
  const out = [
    `Upstream ${state.upstreamRef}: ${short(state.upstream)} (${state.upstreamVersion}), ${state.behind} commits behind`,
    `Last merged upstream: ${short(state.lastMergedUpstream)} (${state.lastMergedVersion})`,
  ];
  if (state.mergeInProgress) {
    out.push(
      `Merge of ${short(state.merging ?? "")} in progress, ${state.conflicts.length} files unresolved`,
    );
    for (const conflict of state.conflicts) out.push(`  ${conflict.path}`);
  }
  return out.join("\n");
}

const UPSTREAM_REPOSITORY = "https://github.com/pingdotgg/t3code";

export function renderIssueBody(
  report: SyncReport,
  context: { runUrl: string; branch?: string; agentFailed?: boolean },
) {
  // What is left to merge: the blocked commit after a partial merge, else this run's target.
  const blocked = report.blocked;
  const remaining = blocked?.target ?? report.target;
  const failed = (report.checks ?? []).filter((check) => !check.ok);
  // A partial merge reaches main only when its checks passed.
  const landed = blocked !== undefined && failed.length === 0;
  const from = landed ? report.target : report.mergeBase;
  // `blocked.commits` counts from the merge base too.
  const commits = (blocked ?? report).commits - (landed ? report.commits : 0);
  const out = [
    landed
      ? `The upstream sync merged upstream only up to \`${short(report.target)}\`; the rest conflicts. Run: ${context.runUrl}`
      : `The scheduled upstream sync could not update \`main\`. Run: ${context.runUrl}`,
    "",
    `- Upstream range left to merge: [\`${short(from)}..${short(remaining)}\`](${UPSTREAM_REPOSITORY}/compare/${from}...${remaining}) (${commits} commits, upstream version ${blocked?.upstreamVersion ?? report.upstreamVersion})`,
    `- Upstream commit to merge: \`${remaining}\``,
    `- Fork tip before this run: \`${short(report.forkTip)}\``,
  ];
  if (landed) out.push(`- \`main\` now contains upstream \`${report.target}\``);
  else if (blocked) {
    out.push(
      `- Upstream merges cleanly up to \`${report.target}\`, but that merge failed its checks, so \`main\` did not change`,
    );
  }
  if (context.agentFailed) {
    out.push(
      `- A Claude Code agent tried to resolve this merge and did not pass the gate${context.branch ? `; its attempt is on \`${context.branch}\` (to read; never merge it)` : ""}`,
    );
  } else if (context.branch) {
    out.push(`- Attempt with conflict markers: \`${context.branch}\` (to read; never merge it)`);
  }
  const conflicts = blocked?.conflicts ?? report.conflicts;
  if (conflicts.length > 0) {
    out.push(
      "",
      `### Conflicts (${conflicts.length} files, with the fork commits that touch each)`,
      "",
    );
    for (const conflict of conflicts) {
      out.push(`- \`${conflict.path}\`${conflict.detail ? ` (${conflict.detail})` : ""}`);
      for (const commit of conflict.forkCommits.slice(0, 10)) out.push(`  - ${commit}`);
    }
  }
  if (failed.length > 0) {
    out.push("", "### Failing checks", "");
    for (const check of failed) out.push(`- \`${check.name}\`: logs at ${context.runUrl}`);
  }
  out.push(
    "",
    "### Finish locally",
    "",
    "Merge, never rebase. Resolve each file by keeping upstream's new behaviour and re-applying the",
    "fork commits listed under it (docs/operations/rstack-fork.md, Upstream sync).",
    "",
    "```bash",
    "git switch main && git pull --ff-only",
    "git remote get-url upstream || git remote add upstream https://github.com/pingdotgg/t3code.git",
    "vp i",
    `node scripts/rstack-sync-upstream.ts merge --ref ${remaining}`,
    "node scripts/rstack-sync-upstream.ts status --json --no-fetch   # what is still unresolved",
    "# resolve the files listed and git add them; continue regenerates, commits and runs the gate:",
    "node scripts/rstack-sync-upstream.ts continue",
    "# after committing fixes for anything the gate reports, run it again:",
    "node scripts/rstack-sync-upstream.ts gate",
    "git push origin HEAD:main",
    "```",
    "",
    "The next scheduled run after `main` contains this upstream commit closes this issue.",
  );
  return out.join("\n");
}

export function renderSummary(report: SyncReport, pushed: string) {
  const range = `\`${short(report.mergeBase)}..${short(report.target)}\``;
  if (report.status === "up-to-date") {
    return `### Upstream sync\n\nUp to date with upstream \`${report.upstreamRef}\` (\`${short(report.target)}\`). Nothing released.`;
  }
  const failed = (report.checks ?? []).filter((check) => !check.ok).map((check) => check.name);
  return [
    "### Upstream sync",
    "",
    `- Range: ${range}, ${report.commits} commits, upstream version ${report.upstreamVersion}`,
    `- Result: ${report.status}${failed.length > 0 ? `, failing checks: ${failed.join(", ")}` : ""}`,
    `- Resolved by rule: ${report.autoResolved.length}, conflicts: ${report.conflicts.length}`,
    `- Upstream workflows kept out: ${report.workflowsKeptOut.changed.length} changed, ${report.workflowsKeptOut.added.length} added`,
    ...(report.blocked
      ? [
          `- Partial: \`${short(report.blocked.target)}\` conflicts in ${report.blocked.conflicts.length} files, so this merged up to \`${short(report.target)}\``,
        ]
      : []),
    `- Pushed: ${pushed}`,
  ].join("\n");
}

interface Options {
  readonly ref: string;
  readonly remote: string;
  readonly dryRun: boolean;
  readonly onConflict: "leave" | "commit";
  readonly partial: boolean;
  readonly report?: string;
}

function main(argv: ReadonlyArray<string>) {
  const [command = "", ...args] = argv;
  const option = (name: string) => {
    const index = args.indexOf(name);
    return index === -1 ? undefined : args[index + 1];
  };
  const reportOption = option("--report");
  const options: Options = {
    ref: option("--ref") ?? "main",
    remote: option("--remote") ?? "upstream",
    dryRun: args.includes("--dry-run"),
    onConflict: option("--on-conflict") === "commit" ? "commit" : "leave",
    partial: args.includes("--partial"),
    ...(reportOption ? { report: NodePath.resolve(reportOption) } : {}),
  };
  switch (command) {
    case "merge": {
      const report = merge(options);
      return report.status !== "conflicts";
    }
    case "continue":
      return continueMerge(options);
    case "gate":
      return gate(options);
    case "resolve":
      return resolve(options);
    case "agent":
      return agent(options);
    case "status": {
      const state = status({ ...options, fetch: !args.includes("--no-fetch") });
      console.log(args.includes("--json") ? JSON.stringify(state, null, 2) : renderStatus(state));
      return true;
    }
    case "issue-body":
    case "summary": {
      const report: SyncReport = JSON.parse(
        NodeFS.readFileSync(option("--from") ?? statePath(), "utf8"),
      );
      console.log(
        command === "summary"
          ? renderSummary(report, option("--pushed") ?? "no")
          : renderIssueBody(report, {
              runUrl: option("--run-url") ?? "",
              ...(option("--branch") ? { branch: option("--branch")! } : {}),
              agentFailed: args.includes("--agent-failed"),
            }),
      );
      return true;
    }
    default:
      console.error(
        "Usage: rstack-sync-upstream.ts merge|continue|gate|status|resolve|agent|issue-body|summary [options]",
      );
      return false;
  }
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)) ? 0 : 1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }
}
