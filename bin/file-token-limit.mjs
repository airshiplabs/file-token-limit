#!/usr/bin/env node
import { parseArgs } from "node:util";
import manifest from "../package.json" with { type: "json" };
import { check, resolveRange, formatErrors } from "../src/index.mjs";
import { byteLimit } from "../src/format.mjs";

const help = [
  "Usage: file-token-limit [--staged | --pr BASE [PR_HEAD] | --push BEFORE | --all]",
  "  --staged          Compare the index to HEAD (default)",
  "  --pr              Compare a pull request using full commit SHAs",
  "  --push            Compare a push using the previous full commit SHA",
  "  --all             Check every file in HEAD",
  "  --token-limit N   Positive integer, four bytes per token (TOKEN_LIMIT or 5000)",
  "  --ignore-file P   Repository-relative file in the checked tree (IGNORE_FILE)",
  "  --format FORMAT   text (default), json or github",
  "  --help            Show usage",
  "  --version         Show version",
].join("\n");

function main() {
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      staged: { type: "boolean" },
      pr: { type: "string" },
      push: { type: "string" },
      all: { type: "boolean" },
      "token-limit": { type: "string" },
      "ignore-file": { type: "string" },
      format: { type: "string" },
      help: { type: "boolean" },
      version: { type: "boolean" },
    },
  });
  if (values.help) return console.log(help);
  if (values.version) return console.log(manifest.version);
  const modes = tokens.filter(
    (t) => t.kind === "option" && ["pr", "push", "staged", "all"].includes(t.name),
  );
  if (modes.length > 1 || positionals.length > (values.pr !== undefined ? 1 : 0))
    throw new Error(help);
  const format = values.format ?? "text";
  if (format !== "text" && format !== "github" && format !== "json")
    throw new Error("Expected text, json or github");
  const limit = byteLimit(values["token-limit"] ?? process.env.TOKEN_LIMIT);
  const mode =
    values.pr !== undefined
      ? "--pr"
      : values.push !== undefined
        ? "--push"
        : values.all
          ? "--all"
          : "--staged";
  const [base, tree] = resolveRange(mode, values.pr ?? values.push, positionals[0]);
  const errors = check(base, tree, limit, values["ignore-file"] ?? process.env.IGNORE_FILE);
  const output = formatErrors(errors, format);
  if (format === "text" && output) console.error(output);
  else if (output) console.log(output);
  if (errors.length) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error("file-token-limit: " + (error instanceof Error ? error.message : "Check failed"));
  process.exitCode = 2;
}
