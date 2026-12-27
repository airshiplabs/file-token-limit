import { appendFileSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { check, resolveRange, formatErrors, escapeWorkflowCommandValue } from "./index.mjs";
import { byteLimit } from "./format.mjs";
import { requireSha } from "./git.mjs";

const env = process.env;
function directory() {
  const root = realpathSync(env.GITHUB_WORKSPACE || process.cwd());
  const path = realpathSync(resolve(root, env["INPUT_WORKING-DIRECTORY"] || "."));
  const rel = relative(root, path);
  if (env.GITHUB_WORKSPACE && (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)))
    throw new Error("Working directory must be inside the workspace");
  if (!statSync(path).isDirectory()) throw new Error("Expected a directory");
  return path;
}

function range() {
  let mode = env.INPUT_MODE || "auto";
  if (mode === "auto") {
    if (env.GITHUB_EVENT_NAME === "pull_request") mode = "pr";
    else if (env.GITHUB_EVENT_NAME === "push") mode = "push";
    else mode = "all";
  }
  if (mode === "all") return resolveRange("--all");
  if (mode !== "pr" && mode !== "push") throw new Error("Expected auto, pr, push or all");
  if (!env.GITHUB_EVENT_PATH) throw new Error("Missing GitHub event path");
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  if (mode === "push") return resolveRange("--push", requireSha(event?.before));
  const pr = event?.pull_request;
  return resolveRange("--pr", requireSha(pr?.base?.sha), requireSha(pr?.head?.sha));
}

function main() {
  const cwd = directory();
  const limit = byteLimit(env["INPUT_TOKEN-LIMIT"]);
  process.chdir(cwd);
  const [base, tree] = range();
  const errors = check(base, tree, limit, env["INPUT_IGNORE-FILE"]);
  if (errors.length) {
    console.log(formatErrors(errors, "github"));
    process.exitCode = 1;
  }
  // Only a decimal count and a boolean cross the output file boundary.
  if (!env.GITHUB_OUTPUT) throw new Error("Missing GitHub output path");
  appendFileSync(
    env.GITHUB_OUTPUT,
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
