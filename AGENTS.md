# Development

Use the Node version in `.node-version`, Bun 1.4.2, Git with `check-attr --source`, `ssh-keygen` for signed test fixtures, actionlint 1.7.12 and zizmor 1.33.1. From the repository root run

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check
actionlint
zizmor --offline --strict-collection --pedantic action.yml .github/workflows
node bin/file-token-limit.mjs --staged
node bin/file-token-limit.mjs --all
```

Keep the CLI and Action executable from source with no runtime dependencies. Update the declarations and README when changing the API. Keep each file within 20,000 bytes.

Read checked content from Git objects only. Test changes with temporary repositories and synthetic data. Pin external actions to full commit IDs, disable persisted checkout credentials and keep permissions minimal. Never include private data in this public repository. Report security issues through [SECURITY.md](SECURITY.md).
