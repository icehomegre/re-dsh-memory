import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyLegacyMemoryMigration,
  discoverLegacyMemoryMigration,
  legacyMemoryRootCandidates,
  planLegacyMemoryMigration,
} from '../src/memory-migration.ts'
import { readWorkspaceDirectory } from '../src/memory-store.ts'

const temporaryDirectories: string[] = []

function temporaryRoot(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-memory-migration-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function writeRecord(directory: string, name: string, description: string, content: string): void {
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, `${name}.md`), [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    'metadata:',
    '  type: project',
    '---',
    '',
    content,
  ].join('\n'))
}

describe('legacy dsh-memory migration', () => {
  it('copies missing records into matching workspaces, keeps conflicts untouched and backs up first', () => {
    const base = temporaryRoot()
    const source = join(base, 'legacy')
    const target = join(base, 'current')
    const digest = 'a'.repeat(16)
    const sourceWorkspace = join(source, 'workspaces', `math-notes-${digest}`)
    const targetWorkspace = join(target, 'workspaces', `数分高代笔记-math-notes-${digest}`)

    writeRecord(sourceWorkspace, 'fresh-note', 'Fresh legacy note', 'Fresh legacy body.\n')
    writeRecord(sourceWorkspace, 'same-note', 'Same note', 'Same body.\n')
    writeRecord(sourceWorkspace, 'clash-note', 'New clash description', 'New clash body.\n')
    writeRecord(targetWorkspace, 'same-note', 'Same note', 'Same body.\n')
    writeRecord(targetWorkspace, 'clash-note', 'Current clash description', 'Current clash body.\n')
    writeFileSync(join(source, 'GLOBAL.md'), '# Global Memory\n\n## User Preferences\n\n- legacy global rule\n')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'GLOBAL.md'), '# Global Memory\n\n## User Preferences\n')

    const plan = planLegacyMemoryMigration(source, target)
    expect(plan.copyCount).toBe(1)
    expect(plan.identicalCount).toBe(1)
    expect(plan.conflictCount).toBe(1)
    expect(plan.sourceRecordCount).toBe(3)
    expect(plan.global).toBe('copy')
    expect(plan.hasRecordWork).toBe(true)
    expect(plan.workspaces).toEqual([expect.objectContaining({
      sourceKey: `math-notes-${digest}`,
      targetKey: `数分高代笔记-math-notes-${digest}`,
      targetExisted: true,
      copyCount: 1,
      conflictCount: 1,
    })])
    expect(existsSync(join(target, 'workspaces', `数分高代笔记-math-notes-${digest}`, 'fresh-note.md'))).toBe(false)

    const result = applyLegacyMemoryMigration(source, target)
    expect(result.importedRecords).toBe(1)
    expect(result.conflicts).toEqual([`math-notes-${digest}/clash-note.md`])
    expect(result.globalAction).toBe('copied')
    expect(result.backup).toBeDefined()
    expect(existsSync(join(result.backup!, 'source', 'workspaces', `math-notes-${digest}`, 'fresh-note.md'))).toBe(true)
    expect(existsSync(join(result.backup!, 'target', 'workspaces', `数分高代笔记-math-notes-${digest}`, 'clash-note.md'))).toBe(true)

    expect(readFileSync(join(targetWorkspace, 'fresh-note.md'), 'utf8')).toContain('Fresh legacy body.')
    expect(readFileSync(join(targetWorkspace, 'clash-note.md'), 'utf8')).toContain('Current clash body.')
    expect(readFileSync(join(target, 'GLOBAL.md'), 'utf8')).toContain('- legacy global rule')

    const view = readWorkspaceDirectory(targetWorkspace)
    expect(view.issues).toBeUndefined()
    expect(view.records.map(record => record.name).sort()).toEqual(['clash-note', 'fresh-note', 'same-note'])
    expect(view.index).toContain('fresh-note')
    expect(readFileSync(join(targetWorkspace, 'MEMORY.md'), 'utf8')).toBe(view.index)

    const secondPlan = planLegacyMemoryMigration(source, target)
    expect(secondPlan.copyCount).toBe(0)
    expect(secondPlan.conflictCount).toBe(1)
    expect(secondPlan.global).toBe('identical')
    expect(secondPlan.hasWork).toBe(false)
    expect(applyLegacyMemoryMigration(source, target)).toMatchObject({ backup: undefined, importedRecords: 0 })
  })

  it('appends a differing GLOBAL.md once and marks the import as already merged', () => {
    const base = temporaryRoot()
    const source = join(base, 'legacy')
    const target = join(base, 'current')
    mkdirSync(source, { recursive: true })
    mkdirSync(target, { recursive: true })
    writeFileSync(join(source, 'GLOBAL.md'), '# Global Memory\n\n## User Preferences\n\n- old rule\n')
    writeFileSync(join(target, 'GLOBAL.md'), '# Global Memory\n\n## User Preferences\n\n- new rule\n')

    expect(planLegacyMemoryMigration(source, target).global).toBe('append')
    const result = applyLegacyMemoryMigration(source, target)
    expect(result.globalAction).toBe('appended')
    const merged = readFileSync(join(target, 'GLOBAL.md'), 'utf8')
    expect(merged).toContain('- new rule')
    expect(merged).toContain('- old rule')
    expect(merged).toContain('re-dsh-memory legacy global import')
    expect(merged.match(/- old rule/gu)).toHaveLength(1)
    expect(merged.startsWith('# Global Memory')).toBe(true)

    const secondPlan = planLegacyMemoryMigration(source, target)
    expect(secondPlan.global).toBe('merged')
    expect(secondPlan.hasWork).toBe(false)
    expect(applyLegacyMemoryMigration(source, target).backup).toBeUndefined()
    expect(readFileSync(join(target, 'GLOBAL.md'), 'utf8')).toBe(merged)
  })

  it('finds the old profile-local root, offers only pending sources, and clears the offer after import', () => {
    const base = temporaryRoot()
    const dshHome = join(base, '.dsh')
    const target = join(dshHome, 'memory')
    const legacy = join(dshHome, 'profiles', 'desktop', '.dsh', 'memory')
    const digest = 'b'.repeat(16)
    writeRecord(join(legacy, 'workspaces', `history-${digest}`), 'old-note', 'Old note', 'Old body.\n')
    writeFileSync(join(legacy, 'GLOBAL.md'), '# Global Memory\n\n- legacy rule\n')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'GLOBAL.md'), '# Global Memory\n')

    const options = { home: join(base, 'home'), cwd: join(base, 'cwd'), env: {} }
    const candidates = legacyMemoryRootCandidates(target, options)
    expect(candidates).toContain(legacy)
    expect(candidates).not.toContain(target)

    const before = discoverLegacyMemoryMigration(target, options)
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ source: legacy, copyCount: 1, hasRecordWork: true })

    const applied = applyLegacyMemoryMigration(before[0]!.source, target)
    expect(applied.importedRecords).toBe(1)
    expect(applied.globalAction).toBe('copied')
    expect(existsSync(join(target, 'workspaces', `history-${digest}`, 'old-note.md'))).toBe(true)
    expect(discoverLegacyMemoryMigration(target, options)).toEqual([])
  })

  it('rejects a source that is not a dsh-memory store and never accepts the target as its own source', () => {
    const base = temporaryRoot()
    const target = join(base, 'memory')
    mkdirSync(target, { recursive: true })
    expect(() => planLegacyMemoryMigration(target, target)).toThrow(/same directory/u)
    expect(() => planLegacyMemoryMigration(join(base, 'missing'), target)).toThrow(/not a directory/u)
    const unrelated = join(base, 'unrelated')
    mkdirSync(unrelated, { recursive: true })
    writeFileSync(join(unrelated, 'notes.txt'), 'not memory')
    expect(() => planLegacyMemoryMigration(unrelated, target)).toThrow(/not a dsh-memory store/u)
  })
})
