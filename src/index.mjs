import { matchesGlob } from "node:path/posix";
import { git, requireSha } from "./git.mjs";

export { prBase, resolveRange } from "./git.mjs";
export {
  escapeWorkflowCommandProperty,
  escapeWorkflowCommandValue,
  formatErrors,
} from "./format.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** @param {string} content */
export function parseIgnoreFile(content) {
  return content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

/** @param {string} path @param {string} pattern */
export function matchesPattern(path, pattern) {
  const directory = pattern.endsWith("/");
  const glob = directory ? pattern.slice(0, -1) : pattern;
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  if (!directory) return matchesGlob(glob.includes("/") ? path : name, glob);
  return parts.some((dir, i) =>
    matchesGlob(glob.includes("/") ? parts.slice(0, i + 1).join("/") : dir, glob),
  );
}

/** @param {string} tree @param {string} [custom] */
function ignorePatterns(tree, custom) {
  const files = custom ? [custom] : [".file-token-limit.ignore", "scripts/file-token-limit.ignore"];
  for (const file of files) {
    if (
      typeof file !== "string" ||
      /[\\\0]/.test(file) ||
      /^[a-z]:/i.test(file) ||
      file.split("/").some((part) => !part || part === "." || part === "..")
    )
      throw new Error("Expected a repository-relative ignore file");
    const entry = decoder.decode(
      git(["--literal-pathspecs", "ls-tree", "--full-tree", "-z", tree, "--", file]),
    );
    if (!entry) continue;
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry);
    if (!match || entry.slice(match[0].length) !== file + "\0")
      throw new Error("Expected a regular ignore file");
    return parseIgnoreFile(decoder.decode(git(["cat-file", "blob", requireSha(match[1])])));
  }
  if (custom) throw new Error("Missing ignore file");
  return [];
}

/** @param {string} base @param {string} tree */
function changes(base, tree) {
  const diff = git([
    "diff",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    "--no-ext-diff",
    "--no-relative",
    "-z",
    base,
    tree,
    "--",
  ]);
  const fields = decoder.decode(diff).split("\0");
  const files = [];
  for (let i = 0; i < fields.length - 1; i += 2) {
    const [before, after, oldId, id] = fields[i]?.slice(1).split(" ") ?? [];
    const path = fields[i + 1];
    if (!before || !after || !path) throw new Error("Invalid Git diff record");
    if (!after.startsWith("100") || oldId === id) continue;
    files.push({
      path,
      id: requireSha(id),
      oldId: before.startsWith("100") ? requireSha(oldId) : undefined,
    });
  }
  return files;
}

/** @param {string[]} ids */
function blobSizes(ids) {
  const sizes = git(["cat-file", "--batch-check=%(objectsize)"], ids.join("\n") + "\n")
    .toString()
    .trim()
    .split("\n");
  return new Map(
    ids.map((id, i) => {
      const bytes = Number(sizes[i]);
      if (!Number.isSafeInteger(bytes)) throw new Error("Missing Git blob");
      return [id, bytes];
    }),
  );
}

/** @param {string} tree @param {string} path @param {string} root */
function excluded(tree, path, root) {
  const attrs = git([
    "-C",
    root,
    "check-attr",
    "--source=" + tree,
    "-z",
    "linguist-generated",
    "diff",
    "--",
    path,
  ])
    .toString()
    .split("\0");
  return attrs[2] === "set" || attrs[2] === "true" || attrs[5] === "unset";
}

/**
 * @param {string} base
 * @param {string} tree
 * @param {number} limit Byte ceiling, inclusive.
 * @param {string} [ignoreFile]
 * @returns {import("./index.js").Violation[]}
 */
export function check(base, tree, limit, ignoreFile) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("Invalid byte limit");
  if (base !== "HEAD") requireSha(base);
  if (tree !== "HEAD") requireSha(tree);
  const patterns = ignorePatterns(tree, ignoreFile);
  const files = changes(base, tree);
  if (!files.length) return [];
  const root = git(["rev-parse", "--show-cdup"]).toString().trim() || ".";
  const sizes = blobSizes(files.flatMap(({ id, oldId }) => (oldId ? [id, oldId] : [id])));
  const errors = [];
  for (const { id, oldId, path } of files) {
    const bytes = sizes.get(id);
    const previous = oldId ? sizes.get(oldId) : 0;
    if (bytes === undefined || previous === undefined) throw new Error("Missing Git blob size");
    if (
      bytes <= limit ||
      bytes < previous ||
      patterns.some((pattern) => matchesPattern(path, pattern))
    )
      continue;
    if (
      excluded(tree, path, root) ||
      git(["cat-file", "blob", id], undefined, 8192).subarray(0, 8192).includes(0)
    )
      continue;
    errors.push({ path, bytes, maximum: Math.max(limit, previous - 1) });
  }
  return errors;
}
