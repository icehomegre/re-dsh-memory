<p align="center">
  <img src="docs/assets/dsh-memory-logo.png" alt="re-dsh-memory logo" width="180" />
</p>

<h1 align="center">re-dsh-memory</h1>

<p align="center">
  Claude Code-inspired Auto Memory meets Codex-inspired Session consolidation, bringing simple, transparent, and context-efficient long-term memory to DeepSeek Harness.
</p>

<p align="center">
  <a href="README.md">中文</a> · English
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="MITNC-1.0 license" /></a>
  <img src="https://badgen.net/badge/format/DSH%20bundle/8257D0" alt="DSH bundle" />
</p>

<div align="center">

[Design inspiration](#design-inspiration-claude-code--codex) · [Capabilities](#core-capabilities) · [Installation](#installation) · [Getting started](#getting-started) · [Evaluation](#evaluation) · [Data and privacy](#data-and-privacy) · [Documentation](#documentation)

</div>

> **re-dsh-memory** is a personal, heavily modified fork of [hr98w/dsh-memory](https://github.com/hr98w/dsh-memory), developed on the `re-dsh-memory` branch. Version 0.2.4 is based on upstream 0.1.5 and includes DSH 0.3/0.4 compatibility, hardened persistence, index compression, Windows path fixes, and Workspace memory filtering. The upstream copyright and MIT license are preserved; this fork's modifications and additions are licensed under MITNC-1.0 (see [NOTICE.md](NOTICE.md)). See [CHANGELOG.md](CHANGELOG.md). This fork's package name is `@icehomegre/re-dsh-memory` and it is published to npm; see npm install below.

## Memory that carries forward

Once a Session ends, an Agent can easily lose user preferences, project constraints, and lessons that were already verified. `dsh-memory` keeps this long-term information in readable Markdown files on the user's machine. Later requests receive only Global memory and the current Workspace index.

It does not require an external memory database or dedicated memory service, nor does it put every historical conversation back into context. The Agent sees a small index first and uses DSH's existing file tools to open only the relevant detailed memories.

## Evaluation

The repository includes a [LoCoMo-10 benchmark](benchmark/locomo/README.md) isolated from the published plugin code. It compares plain DSH, online memory only, and online memory plus Session consolidation. The benchmark guide provides copyable commands, environment variables, Judge, and Score steps for `conv-26` or all 10 samples, together with a self-contained [interactive results report](https://hr98w.github.io/dsh-memory/).

![LoCoMo-10 accuracy across three modes](docs/assets/locomo10-accuracy.svg)

In the retained results, Baseline scored 2.60%, Memory scored 73.05%, and Memory + Consolidate scored 77.60%. See the interactive report for complete results, experiment limitations, and per-question answers.

Baseline receives no conversation history; both memory modes read history to form memories first. Each mode has one complete result set, not an average of repeated independent experiments. This is not a comparison against full-context answering or other memory systems. The [experiment retrospective](docs/locomo-retrospective.md) covers the setup, observations, and limitations (in Chinese).

## Design inspiration: Claude Code × Codex

Instead of introducing a vector database or a separate memory service, `dsh-memory` combines two simple mechanisms already used by coding agents:

| Inspiration | Borrowed idea | dsh-memory implementation |
|---|---|---|
| [Claude Code](https://code.claude.com/docs/en/memory) | Use a concise `MEMORY.md` as an index and let the Agent read detailed Markdown on demand | Automatically provide Global memory and the current Workspace index, then progressively disclose details through DSH file tools |
| [Codex](https://learn.chatgpt.com/docs/customization/memories) | Extract and consolidate reusable memory from eligible historical Sessions | Select finished, stable DSH Sessions and let a dedicated, constrained consolidation Agent propose memory changes |

`dsh-memory` brings these ideas together: memories are layered in Markdown and disclosed on demand, while reusable information is continually distilled from historical Sessions.

## Core capabilities

| Capability | Description |
|---|---|
| Local Markdown | Authoritative memory lives under `$DSH_HOME/memory` and can be read or backed up directly |
| Global / Workspace isolation | Global stores cross-project preferences; project facts stay in the current Workspace |
| Claude Code-style progressive disclosure | Global memory and the current Workspace index are provided first; detailed Markdown is opened only when relevant |
| Safe writes | The Agent and Web UI use the same write path and refuse to overwrite concurrent changes |
| Codex-style Session consolidation | Evidence is selected from finished, stable historical Sessions before a dedicated consolidation Agent updates Global and source-Workspace memory |
| Observability | Every review keeps a result record; optional Debug logs capture stages and error chains without copying conversation bodies or credentials |
| Bilingual UI | The Memory pages follow the Chinese or English locale selected by DSH Web |

## How it works

```text
Agent request
  └─ Global memory + current Workspace MEMORY.md
       └─ Agent searches detailed Markdown on demand

Finished DSH Session
  └─ User starts consolidation
       └─ Dedicated consolidation Agent can iteratively review and propose Global / source-Workspace changes
            └─ Host validates evidence, memory scope, and data versions
                 └─ MemoryStore writes atomically and records the result
```

The model only proposes memory changes. Deterministic Host code owns memory scope resolution, content validation, version checks, and the final write.

## Interface

Memory appears as a dedicated section in DSH Settings:

| Page | Purpose |
|---|---|
| Global Memory | Read and edit `GLOBAL.md`, which is available across Workspaces |
| Workspace Memory | Browse, filter, create, update, and delete project-specific memories |
| Session Consolidation | Browse stable Sessions by Workspace, run a review, and inspect the latest result |
| Settings | Select an active DSH text model for consolidation and optionally enable Debug logs |

Workspace memory can be filtered by name, description, type, or content; multiple terms must all match, case-insensitively.

![re-dsh-memory Settings page](docs/assets/memory-settings.png)

![Workspace memory filter](docs/assets/workspace-search.png)

## Installation

### Requirements

- DeepSeek Harness `^0.2.2-rc.5 || ^0.3.0-rc.2 || ^0.4.0-rc.1` (including `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, and `0.4.0-rc.1`) and a working `dsh web` command.
- Building from source also requires Node.js `^22.19.0 || >=24.0.0` and pnpm.

### Install from npm

This fork is published as `@icehomegre/re-dsh-memory`. The `@hr98w/dsh-memory` package on npm is the older upstream version and does not include this fork's changes.

```sh
dsh plugin --profile web add @icehomegre/re-dsh-memory
```

Then restart `dsh web` completely. Bundle composition and the Host ESM entry are loaded at process startup; refreshing the Browser does not apply Host code changes.

### Install from source

After cloning the repository, run these commands from its root:

```sh
pnpm install
pnpm run build
dsh plugin --profile web add "link:$PWD"
```

Then restart `dsh web` completely. Bundle composition and the Host ESM entry are loaded at process startup; refreshing the Browser does not apply Host code changes.

## Migrating from legacy dsh-memory

On Windows where neither `DSH_HOME` nor `HOME` is set, upstream `@hr98w/dsh-memory` wrote memory under `.dsh/memory` in its launch directory (for example `%USERPROFILE%\.dsh\profiles\<profile>\.dsh\memory`). This fork uses `$DSH_HOME/memory` (default `~/.dsh/memory`). If Workspace Memory looks empty after upgrading, migrate the old store:

- **From the UI**: open Settings → Memory. If the Host finds an importable legacy store, a “Legacy dsh-memory data found” banner shows the pending record count. Choose “Import legacy memory”. The import backs up both roots first, copies only missing records, merges `GLOBAL.md`, and never deletes the old store; same-name records with different content stay unchanged and are counted as conflicts.
- **From the command line**:

  ```sh
  # Dry run first: changes nothing.
  npx -y -p @icehomegre/re-dsh-memory re-dsh-memory-migrate --from "C:\Users\you\.dsh\profiles\desktop\.dsh\memory"
  # Review the plan, then write (backs up both roots first).
  npx -y -p @icehomegre/re-dsh-memory re-dsh-memory-migrate --from "C:\Users\you\.dsh\profiles\desktop\.dsh\memory" --apply
  ```

  `--to` overrides the target root (by default `$DSH_HOME/memory` or `~/.dsh/memory`); `--json` prints machine-readable output. From a source checkout you can also run `node lib/migrate-legacy-memory.mjs …` after `pnpm run build`.

If `DSH_HOME` was always set, upstream and this fork use the same `$DSH_HOME/memory`, so no migration is normally needed. Old Workspace keys used ASCII slugs while new keys keep Unicode; `scopeForCwd()` keeps using an existing legacy key directory, so the key-name difference alone does not lose data—only a legacy store in the wrong location needs migration.

## Getting started

Try cross-session memory in a test Workspace: tell the Agent, “Remember: this project's release checklist is called Pinecone. Before each release, remind me to check the rollback plan.” After `memory_update` succeeds, start a new Session in the same Workspace and ask, “What are this project's release conventions?” Check the answer and the Markdown record under Workspace Memory. Keep this project-specific convention out of Global.

Online memory uses the current Agent's model; the separate model setting below is only for manual Session consolidation.

1. Configure and activate at least one text model in DSH Models. API keys remain under DSH ownership.
2. Open Settings → Memory → Settings and select the provider/model used for Session consolidation.
3. Use Global Memory for cross-project preferences and Workspace Memory for project facts and constraints.
4. Select a finished, stable Session under Session Consolidation and start a review.
5. Inspect the result. If troubleshooting is necessary, enable Debug in Settings before running another attempt.

## Data and privacy

Default layout:

```text
$DSH_HOME/memory/
├── GLOBAL.md
├── settings.yml
├── .locks/                             # short-lived cross-process write locks
├── consolidator-workspace/             # dedicated cwd for internal review Sessions
├── debug/<review-id>/attempt-<n>.jsonl # written only when Debug is enabled
├── reviews/<review-id>.md
└── workspaces/<workspace-key>/
    ├── MEMORY.md                        # generated index
    └── <memory-name>.md                 # authoritative detailed memory
```

- Web management is enabled only when the page is served from the local machine; the `/memory` channel uses the DSH Connection Host/Origin and browser-auth fence (loopback by default);
- Web memory-write requests never submit a memory root, absolute path, cwd, or internal Workspace key; the header shows the Host-reported local memory root for diagnostics only;
- Debug is off by default and does not record conversation evidence, memory/model proposal bodies, or API keys;
- `MEMORY.md` is a rebuildable index; detailed Markdown files are authoritative Workspace data.

Writes (Global, Workspace, receipts, settings) are serialized across processes through lock files under `.locks/`; per-scope revision CAS still rejects stale writes. Reads stay lock-free and rely on renaming a complete generation. A `<workspace-key>.backup` directory or stale `.stage-*` directory left by an interrupted publish is restored or removed on the next initialization. The lock files are advisory and assume a local filesystem; network shares and container mounts are not guaranteed. Running one primary DSH writer per `$DSH_HOME` is still recommended.

“Local-first” means that authoritative memory is stored locally; it does not mean that every model operation runs offline. Normal Agent requests send the visible memory context to that Agent's model. Manual Session consolidation sends filtered conversation content, Global memory, and current Workspace memories to the model provider selected in Settings. Enable these features only when the provider's privacy policy is appropriate for your data.

See [SECURITY.md](SECURITY.md) for vulnerability reporting.

## Development and verification

```sh
pnpm run typecheck
pnpm run test
pnpm run build
pnpm run check
```

Run `pnpm run check` before submitting code. See [docs/development.md](docs/development.md) for the verification matrix and manual checks, and [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow.

## Documentation

- [Architecture](docs/architecture.md): implemented components and Host/Browser request flows;
- [Design](docs/design.md): stable product rules and v0.1 boundaries;
- [Session consolidation](docs/session-consolidation.md): full flow, state machine, and data contracts;
- [Roadmap](docs/roadmap.md): completed milestones and future directions;
- [Development](docs/development.md): commands, verification matrix, and release procedure;
- [LoCoMo-10 benchmark](benchmark/locomo/README.md): isolated runs, Judge, Score, and cost reporting;
- [Decision records](docs/decisions/implemented/): non-trivial architecture, behavior, and protocol decisions.

The detailed engineering documents are currently maintained in Chinese. Contributions improving their English accessibility are welcome.

## License

This fork is derived from [hr98w/dsh-memory](https://github.com/hr98w/dsh-memory) (MIT).

- **Upstream code and unmodified portions**: © 2026 hr98w, [MIT License](LICENSE-MIT)
- **Fork modifications and additions**: © 2026 icehomegre, [MITNC-1.0](LICENSE) (MIT + NO CLAUDE)

Both sets of terms apply to the combined work according to their respective portions; the upstream MIT license and the rights it grants are not revoked. See [NOTICE.md](NOTICE.md).
