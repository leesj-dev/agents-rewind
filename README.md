# Agents Rewind

A local 2026 year in review for AI coding agents. Compare usage across machines, explore your activity and export a share card. The story and report layout are adapted from [T3 Code Wrapped](https://github.com/pingdotgg/t3code) under MIT.

## Run the 2026 release

Use Node.js 22.15+ with npm. Run the following command from a terminal.

```sh
npx -y https://github.com/leesj-dev/agents-rewind/releases/download/v0.1.2/agents-rewind.tgz
```

The package comes directly from GitHub Releases. It includes precompiled usage engines for macOS and Linux (arm64 and x64) and Windows (x64). No separate Rust or Bun installation is needed. The default command opens a local browser page. Stop the server with Ctrl+C. Append `--help` for options. npx caches packages by URL, so use the URL of a newer version to update.

## Coverage

The story requires at least 20 prompts. Use `--json` to export usage even with fewer prompts. The Rust engine scans all registered local clients in the pinned tokscale-core version except GitHub Copilot, plus Synthetic. Antigravity, its extension and its CLI are grouped together.

- Activity and usage follow local midnight on the collecting computer (also for SSH sources) from 2026-01-01 through 2026-12-31. Input, output including reasoning, cache reads and cache writes count once. Unpriced requests contribute available tokens. Their prices are excluded from the cost estimate.
- No dashboard sign-in is performed. Clients that require cloud exports need a local snapshot. Cursor reads `cursor-cache/usage*.json` and `usage*.csv` under the tokscale configuration directory.
- Set `TOKSCALE_CONFIG_DIR` to choose a cache. Use `--offline` to skip pricing downloads. A cold cache may produce incomplete prices.
- Activity uses local transcripts. Claude Code, Codex, Antigravity (including CLI), Aside, DeepSeek Harness, Gemini CLI, Cursor IDE, Qwen Code, Hermes Agent (JSONL), Cline (CLI and extension), Roo Code, Kilo Code (legacy extension), OpenCode, Pi, Oh My Pi, Kimchi, Senpi, Prime Agent and OpenClaw have readers. OpenClaw supports legacy JSONL, OpenCode uses its SQLite store, and Cursor reads timestamped bubbles from the local IDE database, including chunked conversation headers. Cursor CLI and undated bubbles are excluded from activity. VS Code extensions use the initial task and explicit user feedback in ui_messages.json. Coverage depends on the installed version, storage location and available history. Usage-only records never create prompts.
- Codex automatic reviews (codex-auto-review) are excluded from activity, tokens and cost.
- Conversation counts require at least one qualifying prompt. Slash commands, identified child sessions and explicitly imported Codex turns are excluded. Unknown models count toward prompt totals and appear separately. The main model slide ranks days won.
- Only prompts a person could have typed count as activity. `codex exec`, Codex threads started by the Claude Code plugin, `claude -p` and Antigravity conversations started by another agent are left out of prompts, conversations and concurrent requests. Their tokens and cost still count. Antigravity CLI does not record whether `agy -p` was used, so those runs remain included.
- Delegations count identifiable child sessions once per client from Claude logs, Codex spawn metadata, Antigravity summaries, Aside child starts and OpenCode parent links. A missing parent, missing log or unreadable database can leave gaps. The flow chart shows frequent pairs of distinct known models. Request durations and peak overlap are estimates, including possible queue time. Concurrent requests add to total hours.
- T3 Code percentiles use the original reference window (Nov 22 through Dec 21 UTC). Only those comparisons use the 06:00 activity-day boundary and the two-second busiest-day filter. They are estimates because the local clients record activity differently.
- The engine deduplicates events within each machine. For mirrored threads the report takes the largest recorded spend per model and client, assuming one copy contains the other.

## SSH and JSON

```sh
npx -y https://github.com/leesj-dev/agents-rewind/releases/download/v0.1.2/agents-rewind.tgz --ssh macmini --offline --out rewind-2026.local.json
npx -y https://github.com/leesj-dev/agents-rewind/releases/download/v0.1.2/agents-rewind.tgz --no-local --input rewind-2026.local.json
```

SSH sends the collector and native helper to a temporary directory on a matching OS and CPU. The remote host needs Node.js or Bun. For a different architecture install the matching helper at `~/.local/bin/wrapped-engine` on the remote host. A failed machine appears in the status list and causes a nonzero exit for JSON export.

JSON and SSH omit prompt titles. Reports still contain machine labels, thread identifiers, timestamps, model names and usage. Treat them as private. Older reports without token counts display a dash.

## Build from source

Use Bun, Node.js and rustup. The engine toolchain file selects Rust 1.98. The engine pins a commit of the shared [`usage-core`](https://github.com/leesj-dev/usage-core) crate, and Cargo downloads it along with the revision of [tokscale-core](https://github.com/junhoyeo/tokscale) that it pins. `usage-core` holds the pricing rules and event normalization code shared with CrossBar and Chronicles. agentsview is useful for comparing results independently and is never invoked by the collector.

```sh
bun install --frozen-lockfile
bun run build
bun run typecheck
bun test
(cd engine && cargo test --locked --release)
bun run release
```

`bun run release` builds and tests a local package for the current host. The release workflow combines all five engines into `agents-rewind.tgz` and runs it with npx on each platform using synthetic histories. Manual runs produce artifacts. Pushing a `v*` tag publishes the tested package and SHA256SUMS to GitHub Releases.

## License

MIT. See LICENSE and THIRD_PARTY_NOTICES.md.
