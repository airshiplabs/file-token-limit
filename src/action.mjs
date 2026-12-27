import { appendFileSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { check, resolveRange, formatErrors, escapeWorkflowCommandValue } from "./index.mjs";
import { byteLimit } from "./format.mjs";
import { git, requireSha } from "./git.mjs";

const env = process.env;

function enterRepository() {
  const root = realpathSync(env.GITHUB_WORKSPACE || process.cwd());
  /** @param {string} path */
  function insideWorkspace(path) {
    const resolved = realpathSync(path);
    const rel = relative(root, resolved);
    if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel))
      throw new Error("Repository directories must be inside the workspace");
    return resolved;
  }
  const cwd = insideWorkspace(resolve(root, env["INPUT_WORKING-DIRECTORY"] || "."));
  if (!statSync(cwd).isDirectory()) throw new Error("Expected a directory");
  process.chdir(cwd);
  const repo = git([
    "rev-parse",
    "--path-format=absolute",
    "--is-bare-repository",
    "--git-dir",
    "--git-common-dir",
  ]);
  const fields = new TextDecoder("utf-8", { fatal: true }).decode(repo).split("\n");
  const [bare, gitDir, commonDir] = fields;
  if (bare !== "false") throw new Error("Expected a non-bare Git repository");
  if (fields.length !== 4 || fields[3] !== "" || !gitDir || !commonDir)
    throw new Error("Invalid Git directory paths");
  insideWorkspace(gitDir);
  insideWorkspace(commonDir);
}

/** @param {string | undefined} eventPath */
function range(eventPath) {
  let mode = env.INPUT_MODE || "auto";
  if (mode === "auto") {
    if (env.GITHUB_EVENT_NAME === "pull_request") mode = "pr";
    else if (env.GITHUB_EVENT_NAME === "push") mode = "push";
    else mode = "all";
  }
  if (mode === "all") return resolveRange("--all");
  if (mode !== "pr" && mode !== "push") throw new Error("Expected auto, pr, push or all");
  if (!eventPath) throw new Error("Missing GitHub event path");
  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  if (mode === "push") return resolveRange("--push", requireSha(event?.before));
  const pr = event?.pull_request;
  return resolveRange("--pr", requireSha(pr?.base?.sha), requireSha(pr?.head?.sha));
}

function main() {
  if (!env.GITHUB_OUTPUT) throw new Error("Missing GitHub output path");
  const output = resolve(env.GITHUB_OUTPUT);
  const eventPath = env.GITHUB_EVENT_PATH && resolve(env.GITHUB_EVENT_PATH);
  const limit = byteLimit(env["INPUT_TOKEN-LIMIT"]);
  enterRepository();
  const [base, tree] = range(eventPath);
  const errors = check(base, tree, limit, env["INPUT_IGNORE-FILE"]);
  if (errors.length) {
    console.log(formatErrors(errors, "github"));
    process.exitCode = 1;
  }
  // Only a decimal count and a boolean cross the output file boundary.
  appendFileSync(
    output,
    "violations=" + errors.length + "\npassed=" + (errors.length === 0) + "\n",
  );
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : "Check failed";
  console.log("::error::" + escapeWorkflowCommandValue(message));
  process.exitCode = 2;
}
