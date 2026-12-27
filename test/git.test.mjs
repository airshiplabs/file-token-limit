import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import {
  check,
  prBase,
  resolveRange,
  formatErrors,
  parseIgnoreFile,
  matchesPattern,
} from "../src/index.mjs";

const cli = fileURLToPath(new URL("../bin/file-token-limit.mjs", import.meta.url));

/** @param {string[]} args */
const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: "pipe" }).trim();

/** @param {import("node:test").TestContext} t @param {string} [hash] */
function fixture(t, hash = "sha1") {
  // Hooks can pass the caller's index and repository paths into the test process.
  const localNames = git("rev-parse", "--local-env-vars").split("\n");
  const previous = process.env;
  process.env = { ...previous, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" };
  t.after(() => {
    process.env = previous;
  });
  for (const name of localNames) delete process.env[name];
  const root = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "token-limit-"));
  process.chdir(dir);
  t.after(() => {
    process.chdir(root);
    rmSync(dir, { recursive: true, force: true });
  });
  git("init", "-q", "--object-format=" + hash);
  mkdirSync("scripts");
  /** @param {Record<string,string|Buffer>} files */
  const snapshot = (files) => {
    for (const [name, content] of Object.entries(files)) writeFileSync(name, content);
    git("add", "-A");
    return git("write-tree");
  };
  return { snapshot, empty: snapshot({}) };
}

test("the merge's first parent supersedes a stale event base only for the matching PR head", () => {
  const current = "1".repeat(40),
    topic = "2".repeat(40);
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.equal(prBase([current, topic], "3".repeat(40), topic), current);
  assert.equal(prBase([current, topic], head, head), head);
  assert.equal(prBase([current, topic], head), head);
  assert.deepEqual(resolveRange("--pr", head), [head, "HEAD"]);
  assert.deepEqual(resolveRange("--push", head), [head, "HEAD"]);
});

// Create signed objects only inside the disposable repository. Never use the developer's key.
function fixtureSigner() {
  const key = join(process.cwd(), ".git", "fixture-key");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "fixture", "-f", key]);
  const signers = key + ".allowed";
  writeFileSync(signers, "fixture@example.invalid " + readFileSync(key + ".pub", "utf8"));
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "gpg.format", "ssh");
  git("config", "user.signingkey", key);
  git("config", "gpg.ssh.allowedSignersFile", signers);
  git("config", "commit.gpgsign", "true");
  assert.equal(git("config", "--get", "commit.gpgsign"), "true");
  /** @param {string} tree @param {string[]} parents */
  return (tree, ...parents) => {
    const id = git(
      "commit-tree",
      "-S",
      "-m",
      "fixture",
      tree,
      ...parents.flatMap((p) => ["-p", p]),
    );
    git("verify-commit", id);
    return id;
  };
}

test("signed synthetic PR ignores target changes after the event base", (t) => {
  const { snapshot, empty } = fixture(t);
  const sign = fixtureSigner();
  const stale = sign(empty);
  const target = sign(snapshot({ "main-big.txt": "target" }), stale);
  rmSync("main-big.txt");
  const topic = sign(snapshot({ "pr-big.txt": "topic" }), stale);
  const merge = sign(snapshot({ "main-big.txt": "target" }), target, topic);
  git("update-ref", "--no-deref", "HEAD", merge);
  git("config", "log.showSignature", "true");
  const range = resolveRange("--pr", stale, topic);
  assert.deepEqual(range, [target, "HEAD"]);
  assert.deepEqual(check(...range, 4), [{ path: "pr-big.txt", bytes: 5, maximum: 4 }]);
});

test("committed index checks same-size edits, shrinking and mode changes independently of disk", (t) => {
  const { snapshot } = fixture(t);
  const sign = fixtureSigner();
  const old = "a".repeat(6);
  const initial = sign(snapshot({ shrink: old, equal: old, script: old }));
  git("update-ref", "HEAD", initial);
  snapshot({ shrink: old.slice(1), equal: "b".repeat(6) });
  git("update-index", "--chmod=+x", "script");
  assert.match(git("ls-files", "--stage", "--", "script"), /^100755 /);
  writeFileSync("equal", "ok");
  writeFileSync("shrink", "larger on disk");
  const result = spawnSync(
    process.execPath,
    [cli, "--staged", "--token-limit", "1", "--format", "json"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [{ path: "equal", bytes: 6, maximum: 5 }]);
});

test("ignore helpers handle BOM, CRLF, comments and directory boundaries", () => {
  assert.deepEqual(parseIgnoreFile("\uFEFF# first\r\n *.log \r\n # skip\r\n\r\na/b/\r\n"), [
    "*.log",
    "a/b/",
  ]);
  assert.equal(matchesPattern("a/b/c", "a/b/"), true);
  assert.equal(matchesPattern("x/a/b/c", "a/b/"), false);
  assert.equal(matchesPattern("x/dist/c", "dist/"), true);
  assert.equal(matchesPattern("dist", "dist/"), false);
});

test("same-size rewrites, renames and new text fail, shrinking and exact limits pass", (t) => {
  const { snapshot } = fixture(t);
  const old = "a".repeat(20002);
  const base = snapshot({ smaller: old, larger: old, equal: old, prior: old, crossing: "a" });
  rmSync("prior");
  const tree = snapshot({
    smaller: old.slice(1),
    larger: old + "a",
    equal: old.replace("a", "b"),
    renamed: old,
    limit: "é".repeat(10000),
    crossing: old,
    "new\nfile": old,
  });
  const errors = check(base, tree, 20000);
  assert.deepEqual(
    errors.map((e) => e.path),
    ["crossing", "equal", "larger", "new\nfile", "renamed"],
  );
  assert.match(formatErrors(errors), /"equal" has 20002 bytes. Reduce to 20001 or fewer/);
  assert.match(formatErrors(errors), /"new\\nfile"/);
});

test("generated attributes, -diff, binary, symlinks and gitlinks are excluded", (t) => {
  const { empty, snapshot } = fixture(t);
  symlinkSync("long-target".repeat(20), "link");
  const text = "x".repeat(300);
  snapshot({
    ".gitattributes":
      "generated linguist-generated\nscripts/auto linguist-generated=true\nraw -diff\nasset binary\nkeep -linguist-generated\n",
    generated: text,
    "scripts/auto": text,
    raw: text,
    asset: text,
    keep: text,
    binary: Buffer.alloc(300),
  });
  git("update-index", "--add", "--cacheinfo", "160000," + "1".repeat(40) + ",module");
  const tree = git("write-tree");
  writeFileSync(".gitattributes", "keep binary\n");
  process.chdir("scripts");
  assert.deepEqual(check(empty, tree, 150), [{ path: "keep", bytes: 300, maximum: 150 }]);
});

test("only the first 8192 bytes determine binary status", (t) => {
  const { empty, snapshot } = fixture(t);
  const content = "a".repeat(200000);
  const tree = snapshot({
    early: content.slice(0, 8191) + "\0" + content,
    late: content.slice(0, 8192) + "\0" + content,
  });
  assert.deepEqual(
    check(empty, tree, 100).map((x) => x.path),
    ["late"],
  );
});

for (const file of [
  ".file-token-limit.ignore",
  "scripts/file-token-limit.ignore",
  "custom",
  "--custom",
]) {
  test("read patterns from the checked tree at " + file, (t) => {
    const { empty, snapshot } = fixture(t);
    mkdirSync("scripts/dist");
    const text = "a".repeat(100);
    const tree = snapshot({
      [file]: "# generated\n*.lock\ndist/\nscripts/*.gen",
      "scripts/pkg.lock": text,
      "scripts/dist/code": text,
      "scripts/data.gen": text,
      keep: text,
    });
    writeFileSync(file, "keep\n");
    assert.deepEqual(check(empty, tree, 60, file.endsWith("custom") ? file : ""), [
      { path: "keep", bytes: 100, maximum: 60 },
    ]);
  });
}

test("reject paths outside the tree, non-regular files and missing literal paths", (t) => {
  const { empty, snapshot } = fixture(t);
  symlinkSync("keep", "link");
  const tree = snapshot({ keep: "ok", "scripts/example": "file" });
  for (const file of [
    "../keep",
    "/keep",
    "scripts/../keep",
    "C:\\keep",
    "./keep",
    "scripts//example",
  ])
    assert.throws(() => check(empty, tree, 40, file), /relative/);
  for (const file of ["scripts", "link"])
    assert.throws(() => check(empty, tree, 40, file), /regular/);
  for (const file of ["missing", "*", "--help"])
    assert.throws(() => check(empty, tree, 40, file), /Missing/);
  for (const limit of [0, -1, 1.5, Infinity])
    assert.throws(() => check(empty, tree, limit), /byte limit/);
  assert.throws(() => check("--help", tree, 40), /SHA/);
  assert.throws(() => check(empty, "1".repeat(40), 40), /Git ls-tree failed/);
});

for (const hash of ["sha1", "sha256"]) {
  test("staged blob on unborn " + hash + " branch", (t) => {
    const { snapshot } = fixture(t, hash);
    snapshot({ staged: "a".repeat(20001) });
    writeFileSync("staged", "small");
    for (const args of [[], ["--staged"]]) {
      const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /"staged" has 20001 bytes/);
    }
  });
}

test("changed text may stay over budget exactly when it shrinks", async (t) => {
  const { snapshot } = fixture(t);
  const sizes = fc.integer({ min: 1, max: 64 });
  const examples = await fc.sample(fc.tuple(sizes, sizes), { seed: 42, numRuns: 60 });
  const base = snapshot(
    Object.fromEntries(examples.map(([old], i) => ["file-" + i, "a".repeat(old)])),
  );
  const tree = snapshot(
    Object.fromEntries(examples.map(([, next], i) => ["file-" + i, "b".repeat(next)])),
  );
  await fc.assert(
    fc.property(sizes, (limit) => {
      const failures = new Map(check(base, tree, limit).map((e) => [e.path, e.maximum]));
      examples.forEach(([old, next], i) => {
        const fails = next > limit && next >= old;
        assert.equal(failures.get("file-" + i), fails ? Math.max(limit, old - 1) : undefined);
      });
    }),
    { numRuns: 4 },
  );
});

test("Git paths survive option-like prefixes, Unicode, quotes and command delimiters", (t) => {
  const { empty, snapshot } = fixture(t);
  const names = ["--help", "-x", "snow-雪", 'quote"', "a\n::notice::b", "a\r\nb", "a%,:b", "%0A"];
  const tree = snapshot(Object.fromEntries(names.map((name) => [name, "oversized"])));
  const errors = check(empty, tree, 1);
  assert.deepEqual(errors.map((e) => e.path).toSorted(), names.toSorted());
  const lines = formatErrors(errors, "github").split("\n");
  assert.equal(lines.length, names.length);
  for (const line of lines) assert.match(line, /^::error file=[^,:\r\n]+::File has 9 bytes/);
});

test("ignore file accepts 64 KiB and rejects a larger blob before decoding", (t) => {
  const { snapshot, empty } = fixture(t);
  const file = ".file-token-limit.ignore";
  const content = Buffer.alloc(65536, 35);
  const tree = snapshot({ [file]: content });
  assert.deepEqual(check(empty, tree, 65536), []);
  const large = snapshot({ [file]: Buffer.concat([content, Buffer.from([255])]) });
  assert.throws(() => check(empty, large, 65536), /65536 bytes/);
  const result = spawnSync(process.execPath, [cli, "--staged"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /65536 bytes/);
});
