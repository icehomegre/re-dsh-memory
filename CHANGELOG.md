# re-dsh-memory changes

Fork-specific changes on top of upstream `dsh-memory` 0.1.5. Upstream history stays intact in git; this file starts at the point where the fork diverged.

## 2026-12-20

- Included the DSH 0.3 compatibility work from upstream PR #5: dynamic session surface loading, title projections, the worker message kind, updated peer dependencies, and the bundle Connection injection.
- Fixed the Windows Session consolidation stability check by resolving `cwd` before comparing it.
- Added a Workspace memory filter: every search term must appear (case-insensitively) in the name, description, type, or Markdown content. Filtering is client-side and never removes drafts from the pending commit.
- Added `allowBuilds.esbuild` to `pnpm-workspace.yaml` so pnpm 12 can install the build dependencies.
- Pointed package repository metadata at the fork and documented the fork in both READMEs.
- Renamed the npm package, bundle manifest name, and Client module id from `@hr98w/dsh-memory` to `@icehomegre/re-dsh-memory`. The internal plugin row id `dsh-memory` and persisted worker/session identifiers are unchanged for compatibility.
