import { spawnSync } from "node:child_process";

const sha = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** @param {string[]} args @param {string} [input] @param {number} [prefix] */
export function git(args, input, prefix) {
  const result = spawnSync("git", args, { input, maxBuffer: prefix ?? 128 * 1024 * 1024 });
  // Only the binary probe can stop after a prefix. Never print raw Git stderr in Actions.
  if (
    prefix &&
    result.error &&
    "code" in result.error &&
    result.error.code === "ENOBUFS" &&
    result.stdout.length >= prefix
  )
    return result.stdout.subarray(0, prefix);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const command =
      args[0] === "-C" ? args[2] : args[0] === "--literal-pathspecs" ? args[1] : args[0];
    throw new Error("Git " + command + " failed. Check the repository and fetched history.");
  }
  return result.stdout;
}

/** @param {string[]} args */
function revision(...args) {
  return git(args).toString().trim();
}

function emptyTree() {
  return git(["hash-object", "-t", "tree", "--stdin"], "").toString().trim();
}

/** @param {unknown} value */
export function requireSha(value) {
  if (typeof value !== "string" || !sha.test(value))
    throw new Error("Expected a full lowercase Git SHA");
  return value;
}

/** @param {readonly string[]} parents @param {string} base @param {string} [prHead] */
export function prBase(parents, base, prHead) {
  requireSha(base);
  if (prHead !== undefined) requireSha(prHead);
  // The event base may be stale when GitHub regenerates a synthetic merge.
  if (prHead && parents.length === 2 && parents[1] === prHead) return requireSha(parents[0]);
  return revision("merge-base", base, "HEAD");
}

/**
 * @param {import("./index.js").Mode} [mode]
 * @param {string} [base]
 * @param {string} [prHead]
 * @returns {[string,string]}
 */
export function resolveRange(mode = "--staged", base, prHead) {
  switch (mode) {
    case "--staged":
      return [revision("rev-parse", "--revs-only", "HEAD") || emptyTree(), revision("write-tree")];
    case "--all":
      return [emptyTree(), "HEAD"];
    case "--pr": {
      const parents = revision("rev-list", "--parents", "-n", "1", "HEAD").split(" ").slice(1);
      return [prBase(parents, requireSha(base), prHead), "HEAD"];
    }
    case "--push": {
      const before = requireSha(base);
      const type = git(["cat-file", "--batch-check=%(objecttype)"], before + "\n")
        .toString()
        .trim();
      return [type === "commit" ? before : emptyTree(), "HEAD"];
    }
    default:
      throw new Error("Unknown mode");
  }
}
