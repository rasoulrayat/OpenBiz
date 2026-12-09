import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";

const logger = createOpenBotLogger("openbiz-sync");
const ROOT = resolve(import.meta.dirname, "..");
const RULES_FILE = "OPENBIZ_RULES.md";
const REPORT_DIRECTORY = resolve(ROOT, ".openbot-build", "openbiz-sync");
const REPORT_FILE = resolve(REPORT_DIRECTORY, "report.md");
const NOTICE_TEXT = "Required Notice:";
const README_TAG = /(OpenBiz is a test fork of \[OpenBot\]\([^)]*\) at tag `)[^`]+(`)/;
const COMMIT_TRAILER = "Co-authored-by: OpenBot <335604065+openbotgit[bot]@users.noreply.github.com>";
const EXIT_PROBLEM = 1;
const EXIT_NEEDS_PERSON = 2;

type RuleList = "keep" | "upstream" | "regenerate" | "hooks" | "identical" | "tests";

interface Rules {
  readonly keep: readonly string[];
  readonly upstream: readonly string[];
  readonly regenerate: readonly string[];
  readonly hooks: readonly { readonly file: string; readonly text: string }[];
  readonly identical: readonly string[];
  readonly tests: readonly string[];
}

interface CommandResult {
  readonly status: number;
  readonly output: string;
}

interface Step {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
}

class SyncStop extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
  ) {
    super(message);
  }
}

const steps: Step[] = [];
const resolvedByRule: string[] = [];

function argument(name: string): string | null {
  const prefix = `--${name}=`;
  const index = process.argv.indexOf(`--${name}`);
  if (index !== -1) return process.argv[index + 1] ?? null;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function run(command: string, args: readonly string[]): CommandResult {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function git(...args: string[]): CommandResult {
  return run("git", ["-c", "core.quotePath=false", ...args]);
}

function gitLines(...args: string[]): string[] {
  return git(...args)
    .output.split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function record(name: string, passed: boolean, detail = ""): void {
  steps.push({ name, passed, detail });
  logger.info(`${passed ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail.split("\n")[0]}` : ""}`);
}

function readList(text: string, list: RuleList): string[] {
  const block = new RegExp(`\`\`\`${list}\\n([\\s\\S]*?)\`\`\``).exec(text);
  if (!block?.[1]) throw new SyncStop(`${RULES_FILE} has no \`${list}\` list.`, EXIT_PROBLEM);
  return block[1]
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function readRules(): Rules {
  const text = readFileSync(resolve(ROOT, RULES_FILE), "utf8").replaceAll("\r\n", "\n");
  return {
    keep: readList(text, "keep"),
    upstream: readList(text, "upstream"),
    regenerate: readList(text, "regenerate"),
    hooks: readList(text, "hooks").map((line) => {
      const [file, ...rest] = line.split(" :: ");
      return { file: file ?? "", text: rest.join(" :: ") };
    }),
    identical: readList(text, "identical"),
    tests: readList(text, "tests"),
  };
}

function globPattern(glob: string): RegExp {
  const source = glob
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*"),
    )
    .join(".*");
  return new RegExp(`^${source}$`);
}

function inList(path: string, globs: readonly string[]): boolean {
  return globs.some((glob) => globPattern(glob).test(path));
}

function conflictedFiles(): string[] {
  return gitLines("diff", "--name-only", "--diff-filter=U");
}

function takeSide(path: string, side: "ours" | "theirs"): void {
  const stage = side === "ours" ? "2" : "3";
  const present = gitLines("ls-files", "-u", "--", path).some((line) => line.split(/\s+/)[2] === stage);
  const result = present
    ? [git("checkout", `--${side}`, "--", path), git("add", "--", path)]
    : [git("rm", "-q", "--", path)];
  const failed = result.find((item) => item.status !== 0);
  if (failed) throw new SyncStop(`Git could not take the ${side} version of ${path}:\n${failed.output}`, EXIT_PROBLEM);
  resolvedByRule.push(`${path} (${side === "ours" ? "OpenBiz" : "OpenBot"} version)`);
}

function solveByRule(rules: Rules): string[] {
  const left: string[] = [];
  for (const path of conflictedFiles()) {
    if (inList(path, rules.keep)) takeSide(path, "ours");
    else if (inList(path, rules.upstream) || inList(path, rules.regenerate)) takeSide(path, "theirs");
    else left.push(path);
  }
  return left;
}

function startMerge(tag: string, rules: Rules): void {
  if (existsSync(resolve(ROOT, gitLines("rev-parse", "--git-path", "MERGE_HEAD")[0] ?? ".git/MERGE_HEAD")))
    throw new SyncStop("A merge is in progress. Use `--continue` or `git merge --abort`.", EXIT_PROBLEM);
  const dirty = gitLines("status", "--porcelain");
  if (dirty.length > 0)
    throw new SyncStop(
      `The working tree has changes or new files. Commit or remove them first:\n${dirty.join("\n")}`,
      EXIT_PROBLEM,
    );
  if (git("rev-parse", "--verify", "--quiet", `refs/tags/${tag}`).status !== 0) {
    const fetched = git("fetch", "upstream", "tag", tag, "--no-tags");
    if (fetched.status !== 0)
      throw new SyncStop(
        `The tag ${tag} is not here and the fetch from \`upstream\` failed:\n${fetched.output}`,
        EXIT_PROBLEM,
      );
  }
  if (git("merge-base", "--is-ancestor", tag, "HEAD").status === 0)
    throw new SyncStop(`OpenBiz already has ${tag}. Nothing to do.`, 0);
  const merged = git("merge", "--no-commit", "--no-ff", tag);
  const conflicts = conflictedFiles();
  if (merged.status !== 0 && conflicts.length === 0)
    throw new SyncStop(`The merge of ${tag} failed:\n${merged.output}`, EXIT_PROBLEM);
  record(`Merge ${tag}`, true, `${conflicts.length} files with conflicts`);
  const left = solveByRule(rules);
  if (resolvedByRule.length > 0) record("Conflicts solved by the rules", true, `${resolvedByRule.length} files`);
  if (left.length > 0) {
    const hookFiles = new Set(rules.hooks.map((hook) => hook.file));
    const detail = left
      .map((path) => `${path}${hookFiles.has(path) ? " (has an OpenBiz hook: keep the hook lines)" : ""}`)
      .join("\n");
    record("Conflicts that a person must solve", false, detail);
    throw new SyncStop(
      "Solve these files by hand, run `git add` on them, then run `bun scripts/openbiz-sync.ts --continue`. To cancel, run `git merge --abort`.",
      EXIT_NEEDS_PERSON,
    );
  }
}

function mergedTag(): string {
  const head = gitLines("rev-parse", "--verify", "--quiet", "MERGE_HEAD")[0];
  if (!head) throw new SyncStop("No merge is in progress. Start with `--tag <tag>`.", EXIT_PROBLEM);
  const tag = gitLines("describe", "--tags", "--exact-match", head)[0];
  if (!tag) throw new SyncStop(`The merged commit ${head} has no tag.`, EXIT_PROBLEM);
  return tag;
}

function bun(args: readonly string[]): CommandResult {
  return run(process.execPath, args);
}

function applyRebrand(): void {
  const result = bun(["scripts/openbiz-rebrand.ts"]);
  record("Apply the OpenBiz name again", result.status === 0, result.output.trim().split("\n").slice(-12).join("\n"));
  if (result.status !== 0)
    throw new SyncStop(
      "The rename script found text that it does not know. Update `scripts/openbiz-rebrand.ts`.",
      EXIT_PROBLEM,
    );
}

function updateReadmeTag(tag: string): void {
  const path = resolve(ROOT, "README.md");
  const text = readFileSync(path, "utf8");
  const updated = text.replace(README_TAG, `$1${tag}$2`);
  if (updated !== text) writeFileSync(path, updated);
}

function noticeLines(source: string | null): string[] {
  const args = source ? ["grep", "-h", "-F", NOTICE_TEXT, source] : ["grep", "-h", "-F", "--cached", NOTICE_TEXT];
  return gitLines(...args, "--", ".", ":!README.md", `:!${RULES_FILE}`, ":!scripts/openbiz-sync.ts").sort();
}

function conflictMarkerFiles(tag: string): string[] {
  const pattern = "^(<<<<<<<|>>>>>>>) ";
  const upstream = new Set(gitLines("grep", "-l", "-E", pattern, tag).map((line) => line.slice(tag.length + 1)));
  return gitLines("grep", "--cached", "-l", "-E", pattern).filter((path) => !upstream.has(path));
}

function noticeCount(text: string): number {
  return text.split(NOTICE_TEXT).length - 1;
}

function checkRules(tag: string, rules: Rules): void {
  const markers = conflictMarkerFiles(tag);
  record("No file has a conflict marker left", markers.length === 0, markers.join("\n"));
  const readmeNotices = noticeCount(readFileSync(resolve(ROOT, "README.md"), "utf8"));
  const upstreamReadmeNotices = noticeCount(git("show", `${tag}:README.md`).output);
  record(
    `The README has at most one more \`${NOTICE_TEXT}\` line than OpenBot ${tag}`,
    readmeNotices >= upstreamReadmeNotices && readmeNotices <= upstreamReadmeNotices + 1,
    `${upstreamReadmeNotices} in OpenBot, ${readmeNotices} in OpenBiz`,
  );
  for (const file of rules.identical) {
    const same = git("diff", "--quiet", tag, "--", file).status === 0;
    record(`${file} is the same as in OpenBot ${tag}`, same);
  }
  const upstreamNotices = noticeLines(tag);
  const ownNotices = noticeLines(null);
  record(
    `Each \`${NOTICE_TEXT}\` line is the same as in OpenBot ${tag}`,
    upstreamNotices.join("\n") === ownNotices.join("\n"),
    `${upstreamNotices.length} lines in OpenBot, ${ownNotices.length} lines in OpenBiz`,
  );
  const missing = rules.hooks.filter(
    (hook) =>
      !existsSync(resolve(ROOT, hook.file)) || !readFileSync(resolve(ROOT, hook.file), "utf8").includes(hook.text),
  );
  record(
    "Each OpenBiz hook is in its file",
    missing.length === 0,
    missing.map((hook) => `${hook.file}: \`${hook.text}\` is missing`).join("\n"),
  );
  if (steps.some((step) => !step.passed))
    throw new SyncStop("A rule check failed. Fix the files, run `git add`, then run `--continue`.", EXIT_PROBLEM);
}

function installIfNeeded(tag: string): void {
  if (process.argv.includes("--skip-install")) return;
  const changed = gitLines("diff", "--name-only", "HEAD", tag, "--", "bun.lock", "package.json", "patches");
  if (changed.length === 0) return;
  const result = bun(["install", "--frozen-lockfile"]);
  record(
    "Install the packages of the new release",
    result.status === 0,
    result.output.trim().split("\n").slice(-8).join("\n"),
  );
  if (result.status !== 0) throw new SyncStop("The package install failed.", EXIT_PROBLEM);
}

function runTests(rules: Rules): void {
  if (process.argv.includes("--skip-tests")) {
    record("Tests", false, "Skipped with --skip-tests. The merge is not committed.");
    return;
  }
  rules.tests.forEach((line, index) => {
    const [command = "", ...args] = line.split(/\s+/);
    const result = command === "bun" ? bun(args) : run(command, args);
    const log = resolve(REPORT_DIRECTORY, `test-${index + 1}.log`);
    writeFileSync(log, result.output);
    record(`Test: ${line}`, result.status === 0, result.status === 0 ? "" : `exit code ${result.status}, log: ${log}`);
  });
}

function commitMerge(tag: string): void {
  const message = [
    `Merge OpenBot ${tag} into OpenBiz`,
    "",
    "scripts/openbiz-sync.ts made this merge and ran the checks of OPENBIZ_RULES.md.",
    "The commit skips the commit hook because the script runs its own checks.",
    "",
    COMMIT_TRAILER,
  ].join("\n");
  const committed = git("commit", "--no-verify", "-m", message);
  record("Commit the merge", committed.status === 0, committed.status === 0 ? "" : committed.output);
}

function writeReport(tag: string | null, outcome: string): void {
  mkdirSync(REPORT_DIRECTORY, { recursive: true });
  const lines = [
    "# OpenBiz sync report",
    "",
    `- Tag: ${tag ?? "not known"}`,
    `- Branch: ${gitLines("rev-parse", "--abbrev-ref", "HEAD")[0] ?? "not known"}`,
    `- Result: ${outcome}`,
    "",
    "| Step | Result |",
    "| --- | --- |",
    ...steps.map((step) => `| ${step.name} | ${step.passed ? "pass" : "FAIL"} |`),
    "",
    ...steps.filter((step) => step.detail).flatMap((step) => [`## ${step.name}`, "", "```", step.detail, "```", ""]),
    ...(resolvedByRule.length > 0
      ? ["## Files solved by the rules", "", ...resolvedByRule.map((line) => `- ${line}`), ""]
      : []),
  ];
  writeFileSync(REPORT_FILE, lines.join("\n"));
  logger.info(`Report: ${REPORT_FILE}`);
}

function main(): number {
  let tag: string | null = null;
  try {
    mkdirSync(REPORT_DIRECTORY, { recursive: true });
    const rules = readRules();
    if (process.argv.includes("--verify")) {
      tag = argument("tag");
      if (!tag) throw new SyncStop("Use `--verify --tag <tag>`.", EXIT_PROBLEM);
      checkRules(tag, rules);
      writeReport(tag, "The rule checks passed. Nothing was merged.");
      return 0;
    }
    if (process.argv.includes("--continue")) {
      tag = mergedTag();
      const left = conflictedFiles();
      if (left.length > 0) {
        record("Conflicts that a person must solve", false, left.join("\n"));
        throw new SyncStop("These files still have conflicts.", EXIT_NEEDS_PERSON);
      }
      const untracked = gitLines("ls-files", "--others", "--exclude-standard");
      if (untracked.length > 0)
        throw new SyncStop(
          `These new files are not part of the merge. Remove them or run \`git add\` on them:\n${untracked.join("\n")}`,
          EXIT_PROBLEM,
        );
      record(`Continue the merge of ${tag}`, true);
    } else {
      tag = argument("tag");
      if (!tag) throw new SyncStop("Use `--tag <tag>`, for example `--tag v0.88.0`.", EXIT_PROBLEM);
      startMerge(tag, rules);
    }
    installIfNeeded(tag);
    applyRebrand();
    updateReadmeTag(tag);
    const added = git("add", "-u");
    if (added.status !== 0) throw new SyncStop(`\`git add\` failed:\n${added.output}`, EXIT_PROBLEM);
    checkRules(tag, rules);
    runTests(rules);
    if (steps.some((step) => !step.passed))
      throw new SyncStop("A test failed. The merge is not committed. Fix it, then run `--continue`.", EXIT_PROBLEM);
    commitMerge(tag);
    if (steps.some((step) => !step.passed)) throw new SyncStop("The commit failed.", EXIT_PROBLEM);
    writeReport(tag, `OpenBiz now has OpenBot ${tag}. The merge is committed.`);
    return 0;
  } catch (error) {
    if (!(error instanceof SyncStop)) throw error;
    writeReport(tag, error.message);
    (error.exitCode === 0 ? logger.info : logger.error).call(logger, error.message);
    return error.exitCode;
  }
}

process.exitCode = main();
