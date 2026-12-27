# re-dsh-memory changes

Fork-specific changes, starting with the first fork release 0.2.0 on top of upstream `dsh-memory` 0.1.5. Upstream history stays intact in git; this file starts at the point where the fork diverged.

## 0.2.4 — 2026-12-27

- Added DSH `0.4.0-rc.1` support without narrowing the published compatibility range: `engines.dsh` and the optional DSH peers now accept `^0.2.2-rc.5`, `^0.3.0-rc.2`, and `^0.4.0-rc.1`.
- Adapted consolidation Workspace lookup to DSH 0.4's environment model. The plugin reads `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` when the registry exposes environments, and keeps the legacy `workspace.path` lookup for DSH 0.2 and 0.3. No memory files, receipts, settings, or indexes are rewritten.
- Added DSH `0.4.0-rc.1` to the scheduled and manually dispatchable compatibility smoke matrix.

## 0.2.3 — 2026-12-24

- Explicitly listed DSH `0.3.0-rc.3` and `0.3.0-rc.4` as supported versions in both READMEs and added `0.3.0-rc.3` to the compatibility smoke matrix. The existing `^0.3.0-rc.2` range already covers both releases; no runtime changes and no version bump.
- Added a migration path for legacy `dsh-memory` / `re-dsh-memory` stores left outside the current `$DSH_HOME/memory` root (for example `%USERPROFILE%\.dsh\profiles\<profile>\.dsh\memory` from the old Windows cwd fallback). `re-dsh-memory-migrate` is a dry-run-by-default CLI that maps workspaces by key digest, copies only missing records, leaves same-name conflicts untouched, merges `GLOBAL.md`, backs up both roots and refreshes the affected indexes.
- The Memory settings section now detects such legacy stores and offers a one-click import with the same safe merge behavior (backup first, never delete the old store, conflicts only reported).

## 0.2.2 — 2026-12-21

- Relicensed the fork's modifications and additions under the MIT + NO CLAUDE License (MITNC-1.0). Upstream `dsh-memory` code remains under the original MIT License in `LICENSE-MIT`; `LICENSE` now contains MITNC-1.0 and `NOTICE.md` records the scope. npm metadata uses the custom-license form `SEE LICENSE IN LICENSE`. No runtime changes.

## 0.2.1 — 2026-12-21

- Refreshed the npm package README with the published install instructions and released through GitHub Actions Trusted Publishing. No runtime changes.

## 0.2.0 — 2026-12-21

- Added cross-process advisory lock files (`src/file-lock.ts`, `memory/.locks/`) around Global/Workspace commits, receipt review locks and settings writes, with heartbeat, stale-lock reclaim, timeout and abort support.
- Restores crash leftovers: an orphaned `<workspace-key>.backup` directory becomes current again and stale `<workspace-key>.stage-*` directories are removed on initialization (15s grace period).
- Rolls back an applied Global change when its paired Workspace commit conflicts, instead of reporting `target-conflict` after half the transaction landed.
- Skips unreadable Workspace record files and unreadable receipt files instead of failing the whole view; the read API reports per-file `issues`, and writes to a Workspace with unreadable records are rejected. UTF-8 BOM is tolerated.
- Keeps Unicode letters in Workspace slugs (Chinese folder names no longer collapse to `workspace`) and normalizes Windows drive-letter case; workspaces keyed by the legacy slug stay reachable.
- Canonicalizes existing Workspace cwds with `fs.realpathSync.native`, so Windows junctions, symlinks and 8.3 short names resolve to one Workspace key; missing paths fall back to lexical `resolve()`, legacy keys for the same canonical cwd stay reachable, and the consolidation stability check compares the same canonical cwd.
- Falls back to `os.homedir()` instead of `process.env.HOME ?? process.cwd()` when `DSH_HOME` is unset or blank, preventing `<current-directory>/.dsh/memory` on Windows.
- Global memory editor now tracks unsaved changes, disables refresh while dirty, and preserves edits across refreshes instead of overwriting them.
- `scripts/check-memory-concurrency.mjs` is now a passing check: it asserts exactly one writer commits and the other receives a revision conflict.
- Trimmed the per-request Workspace index: rows are now `- name — description` (no Markdown link shell), descriptions are clipped to 30 characters plus `…`, and the header is `<!-- Gen by re-dsh-memory. Do not edit directly. -->`. Stored descriptions have a hard sanity limit of 240 characters (existing data max is 228); prompts and tool schemas steer writers toward ≤ 30 characters.
- Included the DSH 0.3 compatibility work from upstream PR #5: dynamic session surface loading, title projections, the worker message kind, updated peer dependencies, and the bundle Connection injection.
- Fixed the Windows Session consolidation stability check by resolving `cwd` before comparing it.
- Added a Workspace memory filter: every search term must appear (case-insensitively) in the name, description, type, or Markdown content. Filtering is client-side and never removes drafts from the pending commit.
- Added `allowBuilds.esbuild` to `pnpm-workspace.yaml` so pnpm 12 can install the build dependencies.
- Pointed package repository metadata at the fork and documented the fork in both READMEs.
- Renamed the npm package, bundle manifest name, and Client module id from `@hr98w/dsh-memory` to `@icehomegre/re-dsh-memory`. The internal plugin row id `dsh-memory` and persisted worker/session identifiers are unchanged for compatibility.
