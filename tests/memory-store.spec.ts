import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { acquireFileLock } from '../src/file-lock.ts'
import { MEMORY_DESCRIPTION_MAX_CHARS, MEMORY_INDEX_DESCRIPTION_MAX_CHARS } from '../src/memory-limits.ts'
import {
  MarkdownMemoryStore,
  MemoryConflictError,
  MemoryValidationError,
  defaultMemoryRoot,
  memoryLockPath,
  renderIndexDescription,
} from '../src/memory-store.ts'
import { directoryAlias } from './directory-link.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function store(): MarkdownMemoryStore {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-'))
  roots.push(root)
  return new MarkdownMemoryStore(new Context(), root)
}

describe('MarkdownMemoryStore', () => {
  it.each(['global', 'workspace'])('rejects one competing %s write within the same Store', async (kind) => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/concurrent')
    const revision = kind === 'global'
      ? (await memory.readGlobal()).revision
      : (await memory.readWorkspace(scope)).revision
    const outcomes = await Promise.allSettled(['first', 'second'].map(name => kind === 'global'
      ? memory.commitGlobal({ expectedRevision: revision, content: name })
      : memory.commitWorkspace({ scope, expectedRevision: revision, changes: [{ action: 'put', record: {
        name, description: name, type: 'project', content: name,
      } }] })))
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = outcomes.find(result => result.status === 'rejected')
    expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(MemoryConflictError)
    if (kind === 'global') expect((await memory.readGlobal()).content).toBe('first\n')
    else expect((await memory.readWorkspace(scope)).records.map(record => record.name)).toEqual(['first'])
  })

  it.each(['memory', 'MEMORY', 'Memory'])('rejects reserved index name %s without changing a generation', async (name) => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/reserved')
    await memory.commitWorkspace({ scope, expectedRevision: (await memory.readWorkspace(scope)).revision,
      changes: [{ action: 'put', record: { name: 'existing-note', description: 'Keep this.', type: 'project', content: 'Original.' } }],
    })
    const before = await memory.readWorkspace(scope)
    await expect(memory.commitWorkspace({ scope, expectedRevision: before.revision,
      changes: [
        { action: 'delete', name: 'existing-note' },
        { action: 'put', record: { name, description: 'Invalid.', type: 'project', content: 'Must not publish.' } },
      ],
    })).rejects.toThrow(/reserved/)
    expect(await memory.readWorkspace(scope)).toEqual(before)
    expect(readFileSync(join(scope.directory, 'MEMORY.md'), 'utf8')).toBe(before.index)
  })

  it('initializes and revision-checks GLOBAL.md', async () => {
    const memory = store()
    memory.initialize()
    const initial = await memory.readGlobal()
    expect(initial.content).toContain('# Global Memory')

    const committed = await memory.commitGlobal({
      expectedRevision: initial.revision,
      content: '# Global Memory\n\n- Prefer Chinese.\n\n',
    })
    expect(committed.revision).not.toBe(initial.revision)
    expect((await memory.readGlobal()).content).toBe('# Global Memory\n\n- Prefer Chinese.\n')

    await expect(memory.commitGlobal({
      expectedRevision: initial.revision,
      content: '# stale\n',
    })).rejects.toBeInstanceOf(MemoryConflictError)
  })

  it('publishes validated Workspace records with a generated index', async () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/example')
    const empty = await memory.readWorkspace(scope)

    const committed = await memory.commitWorkspace({
      scope,
      expectedRevision: empty.revision,
      changes: [{
        action: 'put',
        record: {
          name: 'review-before-publish',
          description: 'Run focused checks before publishing.',
          type: 'feedback',
          content: 'Run the smallest relevant checks before publishing.\n\n**Why:** Avoid preventable regressions.\n\n**How to apply:** Select checks from the changed surface.\n',
        },
      }],
    })
    const view = await memory.readWorkspace(scope)
    expect(view.revision).toBe(committed.revision)
    expect(view.records).toHaveLength(1)
    expect(view.index.startsWith('<!-- Gen by re-dsh-memory. Do not edit directly. -->\n')).toBe(true)
    expect(view.index).toContain('- review-before-publish — ')
    expect(readFileSync(join(scope.directory, 'MEMORY.md'), 'utf8')).toBe(view.index)
    expect(readFileSync(join(scope.directory, 'review-before-publish.md'), 'utf8')).toContain('type: feedback')
  })

  it('discovers Workspaces through opaque ids without exposing Host paths', async () => {
    const memory = store()
    memory.initialize()
    const scopes = [memory.scopeForCwd('/work/zeta-project'), memory.scopeForCwd('/work/alpha-project')]
    for (const [index, scope] of scopes.entries()) {
      const empty = await memory.readWorkspace(scope)
      await memory.commitWorkspace({
        scope,
        expectedRevision: empty.revision,
        changes: [{ action: 'put', record: {
          name: `project-note-${index}`,
          description: `Project note ${index}.`,
          type: 'project',
          content: `Workspace ${index}.\n`,
        } }],
      })
    }

    const catalog = memory.listWorkspaces()
    expect(catalog.workspaces.map(entry => entry.displayName)).toEqual(['alpha-project', 'zeta-project'])
    expect(catalog.workspaces.every(entry => /^workspace:[a-f0-9]{64}$/u.test(entry.workspaceId))).toBe(true)
    expect(JSON.stringify(catalog)).not.toContain(scopes[0]!.key)
    expect(JSON.stringify(catalog)).not.toContain(scopes[0]!.directory)

    const selected = catalog.workspaces[0]!
    const view = memory.readWorkspaceById(selected.workspaceId)
    expect(view).toMatchObject({
      workspaceId: selected.workspaceId,
      displayName: 'alpha-project',
      recordCount: 1,
      records: [{ name: 'project-note-1', type: 'project' }],
    })
    expect(JSON.stringify(view)).not.toContain(scopes[1]!.directory)
    expect(memory.readWorkspaceById(`workspace:${'f'.repeat(64)}` as typeof selected.workspaceId)).toBeUndefined()
  })

  it('commits one canonical Workspace batch through an opaque id', async () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/browser-edit')
    const empty = await memory.readWorkspace(scope)
    await memory.commitWorkspace({
      scope,
      expectedRevision: empty.revision,
      changes: [{ action: 'put', record: {
        name: 'old-record',
        description: 'Will be replaced.',
        type: 'project',
        content: 'Old.\n',
      } }],
    })
    const summary = memory.listWorkspaces().workspaces[0]!
    const before = memory.readWorkspaceById(summary.workspaceId)!
    const committed = await memory.commitWorkspaceById({
      workspaceId: summary.workspaceId,
      expectedRevision: before.revision,
      changes: [
        { action: 'delete', name: 'old-record' },
        { action: 'put', record: {
          name: 'new-record',
          description: 'Created in the same generation.',
          type: 'feedback',
          content: 'New.\n',
        } },
      ],
    })
    expect(committed?.revision).not.toBe(before.revision)
    expect(memory.readWorkspaceById(summary.workspaceId)?.records).toEqual([{
      name: 'new-record',
      description: 'Created in the same generation.',
      type: 'feedback',
      content: 'New.\n',
    }])

    await expect(memory.commitWorkspaceById({
      workspaceId: summary.workspaceId,
      expectedRevision: before.revision,
      changes: [{ action: 'put', record: {
        name: 'stale-record',
        description: 'Must conflict.',
        type: 'project',
        content: 'Stale.\n',
      } }],
    })).rejects.toBeInstanceOf(MemoryConflictError)

    const stable = memory.readWorkspaceById(summary.workspaceId)!
    await expect(memory.commitWorkspaceById({
      workspaceId: summary.workspaceId,
      expectedRevision: stable.revision,
      changes: [
        { action: 'put', record: {
          name: 'out-of-order',
          description: 'Must not publish.',
          type: 'project',
          content: 'Invalid batch.\n',
        } },
        { action: 'delete', name: 'new-record' },
      ],
    })).rejects.toBeInstanceOf(MemoryValidationError)
    expect(memory.readWorkspaceById(summary.workspaceId)?.revision).toBe(stable.revision)
  })

  it('deletes a record as one revision-checked Workspace generation', async () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/delete')
    const empty = await memory.readWorkspace(scope)
    const created = await memory.commitWorkspace({
      scope,
      expectedRevision: empty.revision,
      changes: [{ action: 'put', record: {
        name: 'temporary-reference',
        description: 'A reference that will be removed.',
        type: 'reference',
        content: 'https://example.com\n',
      } }],
    })
    const deleted = await memory.commitWorkspace({
      scope,
      expectedRevision: created.revision,
      changes: [{ action: 'delete', name: 'temporary-reference' }],
    })
    expect(deleted.operation).toBe('delete')
    expect((await memory.readWorkspace(scope)).records).toEqual([])
  })

  it('rejects unsafe record names before writing', async () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/reject')
    const empty = await memory.readWorkspace(scope)
    await expect(memory.commitWorkspace({
      scope,
      expectedRevision: empty.revision,
      changes: [{ action: 'put', record: {
        name: '../escape',
        description: 'Must not leave the Workspace directory.',
        type: 'project',
        content: 'unsafe\n',
      } }],
    })).rejects.toBeInstanceOf(MemoryValidationError)
  })

  it('resolves only canonical receipt-owned Workspace keys', () => {
    const memory = store()
    const scope = memory.scopeForCwd('/work/recovery-target')
    expect(memory.workspaceTargetForKey(scope.key)).toEqual({
      key: scope.key,
      directory: scope.directory,
    })
    expect(() => memory.workspaceTargetForKey('../escape')).toThrow(MemoryValidationError)
    expect(() => memory.workspaceTargetForKey('not-a-workspace-key')).toThrow(MemoryValidationError)
  })

  it('renders only Global memory when a Session has no cwd', () => {
    const memory = store()
    memory.initialize()
    expect(memory.renderContext()).toContain('### Global Memory')
    expect(memory.renderContext()).not.toContain('### Current Workspace Memory Index')
    expect(memory.renderContext()).not.toContain('Revision:')
    expect(memory.renderContext()).not.toContain('sha256:')
  })

  it('waits for a foreign lock file before committing Global or Workspace memory', async () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/locked')
    for (const kind of ['global', 'workspace'] as const) {
      const initial = kind === 'global' ? await memory.readGlobal() : await memory.readWorkspace(scope)
      const lockKey = kind === 'global' ? 'global' : `workspace:${scope.key}`
      const release = await acquireFileLock(memoryLockPath(memory.root, lockKey), { staleMs: 60_000 })
      let settled = false
      const pending = kind === 'global'
        ? memory.commitGlobal({ expectedRevision: initial.revision, content: 'locked global' })
        : memory.commitWorkspace({
          scope,
          expectedRevision: initial.revision,
          changes: [{ action: 'put', record: {
            name: 'locked-record', description: 'Locked.', type: 'project', content: 'Locked.',
          } }],
        })
      const observed = pending.then(() => { settled = true })
      await new Promise(resolveDone => setTimeout(resolveDone, 80))
      expect(settled).toBe(false)
      release()
      await observed
    }
  })

  it('skips unreadable record files, reports them, and blocks writes until they are fixed', async () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/broken-record')
    const empty = await memory.readWorkspace(scope)
    await memory.commitWorkspace({
      scope,
      expectedRevision: empty.revision,
      changes: [{ action: 'put', record: {
        name: 'good-record', description: 'Still readable.', type: 'project', content: 'Good.',
      } }],
    })
    const brokenPath = join(scope.directory, 'broken-record.md')
    writeFileSync(brokenPath, 'not a frontmatter document\n', 'utf8')

    const view = await memory.readWorkspace(scope)
    expect(view.records.map(record => record.name)).toEqual(['good-record'])
    expect(view.issues).toMatchObject([{ file: 'broken-record.md' }])
    expect(view.index).not.toContain('broken-record')
    expect(memory.listWorkspaces().workspaces[0]).toMatchObject({ displayName: 'broken-record', recordCount: 1 })
    expect(memory.renderContext(scope.cwd)).toContain('Unreadable memory files (ignored): broken-record.md')
    await expect(memory.commitWorkspace({
      scope,
      expectedRevision: view.revision,
      changes: [{ action: 'put', record: {
        name: 'next-record', description: 'Blocked while a file is unreadable.', type: 'project', content: 'Blocked.',
      } }],
    })).rejects.toThrow(/unreadable memory files/)

    rmSync(brokenPath)
    const fixed = await memory.readWorkspace(scope)
    expect(fixed.issues).toBeUndefined()
    await expect(memory.commitWorkspace({
      scope,
      expectedRevision: fixed.revision,
      changes: [{ action: 'put', record: {
        name: 'next-record', description: 'Allowed after the fix.', type: 'project', content: 'Allowed.',
      } }],
    })).resolves.toMatchObject({ operation: 'create' })
  })

  it('tolerates a UTF-8 BOM in a memory record', async () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/bom-record')
    const empty = await memory.readWorkspace(scope)
    await memory.commitWorkspace({
      scope,
      expectedRevision: empty.revision,
      changes: [{ action: 'put', record: {
        name: 'bom-record', description: 'Edited by another editor.', type: 'reference', content: 'Body.',
      } }],
    })
    const path = join(scope.directory, 'bom-record.md')
    writeFileSync(path, `\uFEFF${readFileSync(path, 'utf8')}`, 'utf8')
    const view = await memory.readWorkspace(scope)
    expect(view.records.map(record => record.name)).toEqual(['bom-record'])
    expect(view.issues).toBeUndefined()
  })

  it('truncates long index descriptions while rejecting stored descriptions over the limit', async () => {
    expect(renderIndexDescription('a'.repeat(MEMORY_INDEX_DESCRIPTION_MAX_CHARS))).toBe('a'.repeat(MEMORY_INDEX_DESCRIPTION_MAX_CHARS))
    expect(renderIndexDescription('a'.repeat(MEMORY_INDEX_DESCRIPTION_MAX_CHARS + 1)))
      .toBe(`${'a'.repeat(MEMORY_INDEX_DESCRIPTION_MAX_CHARS)}…`)

    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/description-limits')
    const empty = await memory.readWorkspace(scope)
    const description = '一'.repeat(MEMORY_INDEX_DESCRIPTION_MAX_CHARS + 5)
    await memory.commitWorkspace({
      scope,
      expectedRevision: empty.revision,
      changes: [{ action: 'put', record: {
        name: 'long-description', description, type: 'project', content: 'Body.',
      } }],
    })
    const view = await memory.readWorkspace(scope)
    expect(view.records[0]?.description).toBe(description)
    expect(view.index).toContain(`- long-description — ${'一'.repeat(MEMORY_INDEX_DESCRIPTION_MAX_CHARS)}…`)
    expect(view.index).not.toContain(description)

    await expect(memory.commitWorkspace({
      scope,
      expectedRevision: view.revision,
      changes: [{ action: 'put', record: {
        name: 'too-long',
        description: 'a'.repeat(MEMORY_DESCRIPTION_MAX_CHARS + 1),
        type: 'project',
        content: 'Body.',
      } }],
    })).rejects.toThrow(/at most 240 characters/)

    await expect(memory.commitWorkspace({
      scope,
      expectedRevision: view.revision,
      changes: [{ action: 'put', record: {
        name: 'at-limit',
        description: 'a'.repeat(MEMORY_DESCRIPTION_MAX_CHARS),
        type: 'project',
        content: 'Body.',
      } }],
    })).resolves.toMatchObject({ operation: 'create' })
  })

  it('restores a backup directory and cleans stale staging from an interrupted publish', async () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/crash-recovery')
    const empty = await memory.readWorkspace(scope)
    await memory.commitWorkspace({
      scope,
      expectedRevision: empty.revision,
      changes: [{ action: 'put', record: {
        name: 'survivor', description: 'Survives the crash.', type: 'project', content: 'Still here.',
      } }],
    })
    renameSync(scope.directory, `${scope.directory}.backup`)
    const old = new Date(Date.now() - 60_000)
    utimesSync(`${scope.directory}.backup`, old, old)
    const staleStage = `${scope.directory}.stage-${randomUUID()}`
    const freshStage = `${scope.directory}.stage-${randomUUID()}`
    mkdirSync(staleStage)
    mkdirSync(freshStage)
    utimesSync(staleStage, old, old)

    const recovered = new MarkdownMemoryStore(new Context(), memory.root)
    recovered.initialize()

    expect(existsSync(scope.directory)).toBe(true)
    expect(existsSync(`${scope.directory}.backup`)).toBe(false)
    expect(existsSync(staleStage)).toBe(false)
    expect(existsSync(freshStage)).toBe(true)
    expect(recovered.listWorkspaces().workspaces).toMatchObject([{ displayName: 'crash-recovery', recordCount: 1 }])
    expect((await recovered.readWorkspace(scope)).records.map(record => record.name)).toEqual(['survivor'])
  })

  it('derives readable names from non-ASCII folders and keeps legacy keys reachable', () => {
    const memory = store()
    memory.initialize()
    const scope = memory.scopeForCwd('/work/数学笔记')
    expect(scope.key.startsWith('数学笔记-')).toBe(true)
    expect(memory.workspaceReferenceForCwd('/work/数学笔记').displayName).toBe('数学笔记')
    const other = memory.scopeForCwd('/work/我的项目')
    expect(other.key).not.toBe(scope.key)
    expect(memory.workspaceReferenceForCwd('/work/我的项目').displayName).toBe('我的项目')

    const legacyCwd = memory.scopeForCwd('/work/化学笔记').cwd
    const legacyKey = `workspace-${createHash('sha256').update(legacyCwd).digest('hex').slice(0, 16)}`
    mkdirSync(join(memory.root, 'workspaces', legacyKey), { recursive: true })
    expect(memory.scopeForCwd('/work/化学笔记').key).toBe(legacyKey)
  })

  it.skipIf(process.platform !== 'win32')('treats Windows drive-letter case as one Workspace identity', () => {
    const memory = store()
    memory.initialize()
    const upper = memory.scopeForCwd('D:\\Work\\DriveCase')
    const lower = memory.scopeForCwd('d:\\Work\\DriveCase')
    expect(lower.key).toBe(upper.key)
    expect(lower.cwd).toBe(upper.cwd)
  })

  it('resolves an alias path to the canonical Workspace', () => {
    const memory = store()
    memory.initialize()
    const root = mkdtempSync(join(tmpdir(), 'dsh-memory-alias-'))
    roots.push(root)
    const actual = join(root, '数学笔记')
    mkdirSync(actual)
    const alias = directoryAlias(actual, join(root, '数学笔记-link'))
    if (alias.toLowerCase() === actual.toLowerCase()) return

    const canonical = memory.scopeForCwd(actual)
    const linked = memory.scopeForCwd(alias)

    expect(canonical.cwd).toBe(realpathSync.native(actual))
    expect(linked.key).toBe(canonical.key)
    expect(linked.cwd).toBe(canonical.cwd)
    expect(linked.directory).toBe(canonical.directory)
    expect(memory.workspaceReferenceForCwd(alias).displayName).toBe('数学笔记')
  })

  it.skipIf(process.platform !== 'win32')('keeps a lower-case drive digest reachable from the canonical cwd', () => {
    const memory = store()
    memory.initialize()
    const root = mkdtempSync(join(tmpdir(), 'dsh-memory-drive-digest-'))
    roots.push(root)
    const scope = memory.scopeForCwd(root)
    const lowerDrive = `${root[0]!.toLowerCase()}${root.slice(1)}`
    const legacyKey = `${scope.key.slice(0, -16)}${createHash('sha256').update(lowerDrive).digest('hex').slice(0, 16)}`
    mkdirSync(join(memory.root, 'workspaces', legacyKey))

    expect(memory.scopeForCwd(root).key).toBe(legacyKey)
  })

  it('falls back to the OS home directory when DSH_HOME is unset', () => {
    const previousDshHome = process.env.DSH_HOME
    const previousHome = process.env.HOME
    try {
      delete process.env.DSH_HOME
      expect(defaultMemoryRoot()).toBe(join(homedir(), '.dsh', 'memory'))

      if (process.platform === 'win32') {
        process.env.HOME = join(tmpdir(), 'dsh-memory-not-a-home')
        expect(defaultMemoryRoot()).toBe(join(homedir(), '.dsh', 'memory'))
      }

      process.env.DSH_HOME = '   '
      expect(defaultMemoryRoot()).toBe(join(homedir(), '.dsh', 'memory'))
    } finally {
      if (previousDshHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousDshHome
      if (previousHome === undefined) delete process.env.HOME
      else process.env.HOME = previousHome
    }
  })
})
