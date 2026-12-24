# Legacy dsh-memory store migration

## Problem

Before 0.2.0, on Windows with `DSH_HOME` and `HOME` both unset, upstream `dsh-memory` resolved its memory root as `<cwd>/.dsh/memory` (typically `%USERPROFILE%\.dsh\profiles\<profile>\.dsh\memory`). Version 0.2.0 resolves `$DSH_HOME/memory` and keeps Unicode workspace slugs instead. An upgraded installation could therefore start with an empty Workspace index even though the old records existed on disk.

## Decision

- `src/memory-migration.ts` owns a pure `planLegacyMemoryMigration()` and `applyLegacyMemoryMigration()`.
- Workspaces are matched by the 16-hex digest suffix of their key. A target directory with the same digest wins; otherwise the legacy key is created unchanged in the target and stays reachable through the legacy key candidates in `scopeForCwd()`.
- Only record files missing from the target are copied. Same-name files with different content are left untouched and reported; the legacy root is never modified.
- Before writes both roots are copied to `<parent of target>/memory-migration-backups/<timestamp>/`. Affected indexes are rebuilt from records with `readWorkspaceDirectory()`.
- `GLOBAL.md` is copied when the target has no content, left alone when identical, and otherwise appended with the old content inside a marker block. Re-running detects the marker.
- The Host exposes `migration/inspect` and `migration/apply`. The Browser supplies no path; candidates are limited to known legacy defaults: `~/.dsh/memory`, `<dsh-home>/profiles/*/.dsh/memory`, `$DSH_PROFILE_DIR/.dsh/memory`, and `<cwd>/.dsh/memory`. Settings offers the import only when records are missing (or the target GLOBAL is empty).
- `re-dsh-memory-migrate` (bin: `lib/migrate-legacy-memory.mjs`) uses the same module for manual migration: dry-run by default, `--apply` to write, `--to` for an explicit target, `--json` for scripts.

## Alternatives considered

- Auto-import on startup: silently writes files and has no clear conflict handling.
- Read-through fallback into legacy roots: keeps two writable roots and the split brain.
- Renaming workspace directories to the Unicode slug: needs the cwd, and a legacy ASCII key already resolves for its cwd.

## Consequences

- The upgrade path is additive. Existing published data formats, peers, and the DSH range stay unchanged.
- Conflict resolution is deliberately manual; an import never overwrites newer content.
- Legacy review receipts and `settings.yml` are not migrated (the receipts reference old workspace keys and the settings reference an old model selection).
