# File token limit

Check text files in Git before committing or merging. The default budget is 5,000 estimated tokens per file. Each token counts as four bytes, so the default allows **20,000 bytes**. This measures stored bytes, including line endings. Model token counts vary.

A new file over budget fails. An existing oversized file passes if the edit makes it at least one byte smaller. For example, editing a 22,000-byte file requires reducing it to 21,999 bytes or fewer. Renaming a file counts as adding a new path. Deletions and mode-only changes pass.

## CLI

Use Node.js 24 or newer and Git with `check-attr --source` support. No build or runtime package installation is required. Run the executable from the Git repository you want to check.

```sh
node bin/file-token-limit.mjs
node bin/file-token-limit.mjs --all --token-limit 3000 --format json
```

When installed locally from a checkout or tarball, the command is `file-token-limit`.

| Mode                       | Comparison                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------- |
| No arguments or `--staged` | Index against HEAD, or an empty tree before the first commit                                              |
| `--pr BASE [PR_HEAD]`      | HEAD against the merge base. If HEAD has two parents and the second matches PR_HEAD, use the first parent |
| `--push BEFORE`            | HEAD against the previous commit. A zero or unavailable SHA checks all of HEAD                            |
| `--all`                    | All of HEAD, including unchanged files                                                                    |

Supply full lowercase 40- or 64-character commit IDs. Fetch the PR history before running the PR check.

- `--token-limit N` overrides `TOKEN_LIMIT`. Use a positive integer.
- `--ignore-file PATH` overrides `IGNORE_FILE`. Use a path relative to the repository root.
- `--format text` writes violations to stderr. `--format json` writes an array to stdout. `--format github` prints escaped error annotations.
- `--help` and `--version` work outside a repository.

Exit codes are 0 for success, 1 for violations and 2 for invalid input or a failed check.

## Exclusions

The check reads Git objects from the selected snapshot. Unstaged edits to a file, its attributes or its ignore rules do not change a staged check. Paths must be valid UTF-8. Symlinks and submodules are skipped. A regular file is excluded when any of these apply.

- Its first 8,192 bytes contain a NUL byte.
- Git reports `linguist-generated` as set or true, or `diff` as unset (including `-diff` and `binary`).
- It matches a pattern in the ignore file.

The first available default is `.file-token-limit.ignore`, then `scripts/file-token-limit.ignore`. An explicit file must exist as a regular blob in the checked snapshot. Ignore files are limited to 65,536 bytes. Blank lines and lines starting with `#` are skipped.

Patterns without a slash match the basename, except for `**`. A trailing slash selects directories at any depth for a single name. Other slash-separated patterns start at the root.

- Use `*` and `?` within a name, or character classes such as `[0-9]` and `[!ab]`. Use a backslash to escape a wildcard or a class member, as in `[a\-z]` for `a`, `-` or `z`.
- Use a whole `**` path component to match across directories. Bare `**` matches the full path and `**/` matches the full directory path. Wildcards and classes skip leading dots. Start a pattern component with `.` or `\.` to match a hidden entry.
- Brace expansion, extended globs and negated exceptions are unsupported.

```text
# Examples
*.lock
dist/
docs/generated/*.md
```

## GitHub Action

Check out full history with read-only access. Replace `FULL_COMMIT_SHA` with a reviewed commit of this Action.

```yaml
name: File sizes
on: [pull_request, push]
permissions:
  contents: read
jobs:
  sizes:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: airshiplabs/file-token-limit@FULL_COMMIT_SHA
        id: sizes
        with:
          token-limit: "5000"
```

| Input               | Default | Meaning                                                                                                                            |
| ------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `mode`              | `auto`  | `pr` for pull requests, `push` for pushes, `all` for other events. Explicit `pr` and `push` require the corresponding event fields |
| `token-limit`       | `5000`  | Estimated tokens per file                                                                                                          |
| `ignore-file`       | Empty   | Use the default lookup                                                                                                             |
| `working-directory` | `.`     | Repository directory inside the workspace                                                                                          |

The Action requires a non-bare checkout. The working directory, Git directory and shared Git directory must resolve inside the workspace. If `GITHUB_WORKSPACE` is empty or unset, the initial directory is the workspace. Relative event and output paths use that initial directory.

The Action writes `violations` (decimal count) and `passed` (`true` or `false`). Violations emit file annotations and fail the step. Use `if: always()` in a later step to inspect the outputs after failure. A configuration or Git error fails the step without publishing a count.

## JavaScript

```js
import { check, formatErrors, resolveRange } from "@airshiplabs/file-token-limit";

const [base, tree] = resolveRange("--staged");
const errors = check(base, tree, 20_000);
if (errors.length) {
  console.error(formatErrors(errors));
  process.exitCode = 1;
}
```

The synchronous API uses the current Git repository. `check` takes a limit in **bytes** and returns objects with `path`, `bytes` and `maximum`. See the [type declarations](src/index.d.ts) for range, pattern and formatting helpers.

See [development checks](AGENTS.md), [security reporting](SECURITY.md) and the [MIT license](LICENSE).
