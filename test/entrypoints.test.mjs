import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import {
  escapeWorkflowCommandValue,
  escapeWorkflowCommandProperty,
  formatErrors,
} from "../src/index.mjs";

const cli = fileURLToPath(new URL("../bin/file-token-limit.mjs", import.meta.url));
const action = fileURLToPath(new URL("../src/action.mjs", import.meta.url));
const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

/** @param {string[]} args @param {NodeJS.ProcessEnv} [env] */
function run(args, env = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

test("unavailable and zero push bases check the entire current tree", () => {
  const options = { TOKEN_LIMIT: "10" };
  const all = run(["--all"], options);
  assert.match(all.stderr, /"LICENSE" has/);
  for (const base of ["1".repeat(40), "0".repeat(40)]) {
    const push = run(["--push", base], options);
    assert.equal(push.status, 1);
    assert.equal(push.stderr, all.stderr);
  }
});

test("CLI format, flags, help and version", () => {
  assert.match(run(["--help"]).stdout, /--staged/);
  assert.equal(
    run(["--version"]).stdout.trim(),
    JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version,
  );
  const json = run(["--all", "--token-limit", "10", "--format", "json"], { TOKEN_LIMIT: "5000" });
  assert.equal(json.status, 1);
  assert.ok(
    JSON.parse(json.stdout).some(
      /** @param {import("../src/index.js").Violation} e */ (e) =>
        e.path === "LICENSE" && e.maximum === 40,
    ),
  );
  assert.match(
    run(["--all", "--token-limit", "10", "--format", "github"]).stdout,
    /::error file=LICENSE::/,
  );
  assert.equal(run(["--pr", head, head, "--format", "json"]).stdout, "[]\n");
  assert.equal(run(["--all"], { IGNORE_FILE: "missing" }).status, 2);
  assert.equal(run(["--all", "--ignore-file", "LICENSE"], { IGNORE_FILE: "missing" }).status, 0);
});

test("CLI rejects conflicting modes, invalid limits, formats and partial or non-hex IDs", () => {
  for (const args of [
    ["--all", "--staged"],
    ["--all", "extra"],
    ["--pr", "--help"],
    ["--pr", head, "short"],
    ["--push", "e".repeat(41)],
    ["--push", "F".repeat(40)],
    ["--format", "other"],
    ["--unknown"],
    ...["0", "-1", "1.25", "Infinity", "1e2", "9007199254740991"].map((n) => ["--token-limit", n]),
  ])
    assert.equal(run(args).status, 2, args.join(" "));
});

test("workflow values and properties escape each reserved character exactly once", async () => {
  assert.equal(escapeWorkflowCommandValue("%\r\n:,"), "%25%0D%0A:,");
  assert.equal(escapeWorkflowCommandProperty("%\r\n:,"), "%25%0D%0A%3A%2C");
  const text = fc
    .array(fc.constantFrom("-", '"', "雪", "%", "%", ":", ",", "\r", "\n", "::error::", "%0A", "a"))
    .map((chars) => chars.join(""));
  await fc.assert(
    fc.property(text, (path) => {
      const line = formatErrors([{ path, bytes: 5, maximum: 4 }], "github");
      assert.match(line, /^::error file=[^,:\r\n]*::File has 5 bytes. Reduce to 4 or fewer\.$/);
      assert.equal(decodeURIComponent(escapeWorkflowCommandProperty(path)), path);
      assert.equal(decodeURIComponent(escapeWorkflowCommandValue(path)), path);
    }),
  );
});

/** @param {import("node:test").TestContext} t @param {(dir:string)=>void} [setup] */
function workspace(t, setup) {
  const dir = mkdtempSync(join(tmpdir(), "action-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  execFileSync("git", ["clone", "--quiet", "--no-checkout", "--local", process.cwd(), repo]);
  symlinkSync(tmpdir(), join(dir, "outside"), "dir");
  setup?.(dir);
  const event = join(dir, "event.json");
  const output = join(dir, "output");
  /** @param {NodeJS.ProcessEnv} [inputs] @param {unknown} [payload] */
  return (inputs = {}, payload = {}) => {
    writeFileSync(event, JSON.stringify(payload));
    writeFileSync(output, "");
    const result = spawnSync(process.execPath, [action], {
      encoding: "utf8",
      cwd: dir,
      env: {
        ...process.env,
        GITHUB_WORKSPACE: dir,
        GITHUB_OUTPUT: output,
        GITHUB_EVENT_PATH: event,
        GITHUB_EVENT_NAME: "workflow_dispatch",
        "INPUT_WORKING-DIRECTORY": "repo",
        "INPUT_TOKEN-LIMIT": "5000",
        INPUT_MODE: "auto",
        "INPUT_IGNORE-FILE": "",
        ...inputs,
      },
    });
    return { ...result, outputs: readFileSync(output, "utf8") };
  };
}

test("Action reads PR and push events and appends typed outputs without a working tree", (t) => {
  const invoke = workspace(t);
  const pr = { pull_request: { base: { sha: head }, head: { sha: head } } };
  for (const result of [
    invoke(),
    invoke({ GITHUB_WORKSPACE: "" }),
    invoke({ GITHUB_EVENT_NAME: "pull_request" }, pr),
    invoke({ INPUT_MODE: "push" }, { before: head }),
    invoke({ INPUT_MODE: "all" }),
  ]) {
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.outputs, "violations=0\npassed=true\n");
  }
  const failure = invoke(
    { GITHUB_EVENT_NAME: "push", "INPUT_TOKEN-LIMIT": "10" },
    { before: "0".repeat(40) },
  );
  assert.equal(failure.status, 1);
  assert.match(failure.stdout, /::error file=LICENSE::/);
  const count = failure.stdout.trim().split("\n").length;
  assert.equal(failure.outputs, "violations=" + count + "\npassed=false\n");
});

test("Action rejects invalid events, missing paths, files, traversal and symlink escapes", (t) => {
  const invoke = workspace(t);
  for (const inputs of [
    { INPUT_MODE: "unknown" },
    { GITHUB_WORKSPACE: "", "INPUT_WORKING-DIRECTORY": "outside" },
    { INPUT_MODE: "pr" },
    { INPUT_MODE: "push" },
    { "INPUT_IGNORE-FILE": "missing" },
    { "INPUT_TOKEN-LIMIT": "0" },
    ...["..", "outside", "event.json", "missing\n::notice::message"].map((path) => ({
      "INPUT_WORKING-DIRECTORY": path,
    })),
  ]) {
    const result = invoke(inputs, { before: ["a".repeat(40)] });
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stdout, /^::error::[^\r\n]*\n$/);
    assert.equal(result.outputs, "");
  }
});

test("Action resolves relative event and output paths from the runner directory", (t) => {
  const invoke = workspace(t);
  const result = invoke(
    { INPUT_MODE: "push", GITHUB_EVENT_PATH: "event.json", GITHUB_OUTPUT: "output" },
    { before: head },
  );
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.outputs, "violations=0\npassed=true\n");
});

test("Action rejects a bare repository even when it has a valid HEAD", (t) => {
  const invoke = workspace(t, (dir) => {
    execFileSync("git", [
      "clone",
      "--quiet",
      "--bare",
      "--local",
      process.cwd(),
      join(dir, "bare"),
    ]);
  });
  const result = invoke({ "INPUT_WORKING-DIRECTORY": "bare" });
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stdout, /^::error::.*bare/);
  assert.equal(result.outputs, "");
});

test("Action checks the resolved Git directory and common directory", (t) => {
  const outside = mkdtempSync(join(tmpdir(), "git-dir-"));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const metadata = join(outside, "metadata");
  const invoke = workspace(t, (dir) => {
    execFileSync("git", [
      "clone",
      "--quiet",
      "--no-checkout",
      "--separate-git-dir",
      metadata,
      process.cwd(),
      join(dir, "external"),
    ]);
    writeFileSync(join(dir, "repo", ".git", "commondir"), metadata + "\n");
  });
  for (const path of ["external", "repo"]) {
    for (const result of [
      invoke({ "INPUT_WORKING-DIRECTORY": path }),
      invoke({ GITHUB_WORKSPACE: "", "INPUT_WORKING-DIRECTORY": path }),
    ]) {
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stdout, /^::error::.*workspace/);
      assert.equal(result.outputs, "");
    }
  }
});
