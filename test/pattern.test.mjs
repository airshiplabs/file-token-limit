import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesGlob } from "node:path/posix";
import * as fc from "fast-check";
import { matchesPattern } from "../src/index.mjs";

test("repeated wildcards finish within 50 ms without a match", () => {
  const path = ("a".repeat(40) + "/").repeat(5) + "a".repeat(120) + ".txt";
  const pattern = "*a".repeat(16) + "b";
  const start = performance.now();
  assert.equal(matchesPattern(path, pattern), false);
  assert.ok(performance.now() - start < 50);
});

test("recursive directories, ranges, dotfiles and escaped literals", () => {
  for (const [path, pattern] of [
    ["src/index.js", "src/**/index.?s"],
    ["src/a/b/app2.js", "**/app[0-9].js"],
    ["lib/x.ts", "lib/[!a-c].ts"],
    ["lib/dir/test.js", "lib/**"],
    ["a/b/src/app.js", "**/src/"],
    ["nested/.env", ".*"],
    ["file?.txt", "file\\?.txt"],
    ["x/b/c", "x/*/"],
  ])
    assert.ok(path && pattern && matchesPattern(path, pattern), path);
  for (const [path, pattern] of [
    ["src/.private/index.js", "src/**/index.js"],
    ["lib/b.ts", "lib/[^a-c].ts"],
    ["lib", "lib/**"],
    ["src/a/b.js", "src/*.js"],
    ["src/a.txt", "src/*/"],
    [".env", "*"],
  ])
    assert.ok(path && pattern && !matchesPattern(path, pattern), path);
});

test("basic glob subset agrees with Node POSIX matching", async () => {
  const name = fc
    .array(fc.constantFrom("a", "b", "0", "x"), { minLength: 1, maxLength: 8 })
    .map((x) => x.join(""));
  const glob = fc
    .array(fc.constantFrom("a", "b", "?", "*", "[a-b]", "[!x]"), { minLength: 1, maxLength: 5 })
    .map((x) => x.join(""));
  await fc.assert(
    fc.property(name, glob, (path, pattern) => {
      assert.equal(matchesPattern(path, pattern), matchesGlob(path, pattern));
    }),
    { numRuns: 500 },
  );
});
