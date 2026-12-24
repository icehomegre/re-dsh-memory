/** Import a legacy `dsh-memory` store into the active memory root. */

import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { readWorkspaceDirectory } from './memory-store.ts'

const GLOBAL_FILENAME = 'GLOBAL.md'
const INDEX_FILENAME = 'MEMORY.md'
const WORKSPACE_KEY_PATTERN = /^([\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*)-([a-f0-9]{16})$/u

/** Whether the source record file would be copied, is identical, or conflicts with a target file. */
export type LegacyRecordMigrationState = 'copy' | 'identical' | 'conflict'

export interface LegacyRecordMigrationPlan {
  readonly file: string
  readonly state: LegacyRecordMigrationState
}

export interface LegacyWorkspaceMigrationPlan {
  readonly sourceKey: string
  readonly targetKey: string
  readonly targetExisted: boolean
  readonly records: readonly LegacyRecordMigrationPlan[]
  readonly copyCount: number
  readonly conflictCount: number
}

/** How the legacy root's GLOBAL.md would be handled. */
export type LegacyGlobalMigrationState = 'none' | 'copy' | 'identical' | 'append' | 'merged'

export interface LegacyMemoryMigrationPlan {
  readonly source: string
  readonly target: string
  readonly workspaces: readonly LegacyWorkspaceMigrationPlan[]
  readonly global: LegacyGlobalMigrationState
  readonly sourceRecordCount: number
  readonly copyCount: number
  readonly conflictCount: number
  readonly identicalCount: number
  readonly hasRecordWork: boolean
  readonly hasWork: boolean
}

export interface LegacyMemoryMigrationApplyResult {
  readonly plan: LegacyMemoryMigrationPlan
  readonly backup: string | undefined
  readonly importedRecords: number
  readonly conflicts: readonly string[]
  readonly globalAction: 'none' | 'copied' | 'appended'
  readonly issues: readonly string[]
}

export interface LegacyMigrationDiscoveryOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly cwd?: string
  readonly home?: string
}

function normalizedForComparison(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function samePath(left: string, right: string): boolean {
  return normalizedForComparison(left) === normalizedForComparison(right)
}

function isNestedPath(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function listWorkspaceKeys(workspacesRoot: string): string[] {
  try {
    return readdirSync(workspacesRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && WORKSPACE_KEY_PATTERN.test(entry.name))
      .map(entry => entry.name)
      .sort()
  } catch {
    return []
  }
}

function listRecordFiles(directory: string): string[] {
  try {
    return readdirSync(directory)
      .filter(name => name.endsWith('.md') && name !== INDEX_FILENAME)
      .sort()
  } catch {
    return []
  }
}

function normalizeLineEndings(value: string): string {
  return value.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n')
}

function digestOf(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16)
}

function legacyGlobalMarker(sourceContent: string): string {
  const digest = digestOf(normalizeLineEndings(sourceContent).trimEnd())
  return `<!-- re-dsh-memory legacy global import sha256:${digest} -->`
}

function isBlankGlobal(content: string): boolean {
  return content.split('\n').every(line => line.trim() === '' || /^#+\s/u.test(line))
}

function stripGlobalTitle(content: string): string {
  const normalized = normalizeLineEndings(content)
  return normalized.replace(/^#\s+Global Memory\s*\n?/u, '').trim()
}

function readIfExists(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/** Build a deterministic plan for importing one legacy memory root. */
export function planLegacyMemoryMigration(sourceInput: string, targetInput: string): LegacyMemoryMigrationPlan {
  const source = resolve(sourceInput)
  const target = resolve(targetInput)
  if (!isDirectory(source)) throw new TypeError(`legacy memory source is not a directory: ${source}`)
  if (samePath(source, target)) throw new TypeError('legacy memory source and target memory root are the same directory')

  const sourceWorkspacesRoot = join(source, 'workspaces')
  if (!existsSync(sourceWorkspacesRoot) && !existsSync(join(source, GLOBAL_FILENAME))) {
    throw new TypeError(`not a dsh-memory store (missing GLOBAL.md and workspaces/): ${source}`)
  }
  const targetWorkspacesRoot = join(target, 'workspaces')

  const targetKeys = listWorkspaceKeys(targetWorkspacesRoot)
  const targetByDigest = new Map<string, string[]>()
  for (const key of targetKeys) {
    const digest = key.slice(-16)
    const group = targetByDigest.get(digest)
    if (group === undefined) targetByDigest.set(digest, [key])
    else group.push(key)
  }

  const workspaces: LegacyWorkspaceMigrationPlan[] = []
  let sourceRecordCount = 0
  let copyCount = 0
  let conflictCount = 0
  let identicalCount = 0

  for (const sourceKey of listWorkspaceKeys(sourceWorkspacesRoot)) {
    const digest = sourceKey.slice(-16)
    const matches = targetByDigest.get(digest) ?? []
    const targetKey = matches.includes(sourceKey)
      ? sourceKey
      : (matches.length === 0 ? sourceKey : [...matches].sort()[0]!)
    const sourceDirectory = join(sourceWorkspacesRoot, sourceKey)
    const targetDirectory = join(targetWorkspacesRoot, targetKey)
    const targetExisted = existsSync(targetDirectory)
    const targetFiles = new Set(listRecordFiles(targetDirectory))
    const records: LegacyRecordMigrationPlan[] = []
    let workspaceCopies = 0
    let workspaceConflicts = 0

    for (const file of listRecordFiles(sourceDirectory)) {
      sourceRecordCount += 1
      if (!targetFiles.has(file)) {
        records.push({ file, state: 'copy' })
        workspaceCopies += 1
        continue
      }
      if (readFileSync(join(sourceDirectory, file)).equals(readFileSync(join(targetDirectory, file)))) {
        records.push({ file, state: 'identical' })
        identicalCount += 1
        continue
      }
      records.push({ file, state: 'conflict' })
      workspaceConflicts += 1
      conflictCount += 1
    }
    copyCount += workspaceCopies
    workspaces.push({
      sourceKey,
      targetKey,
      targetExisted,
      records,
      copyCount: workspaceCopies,
      conflictCount: workspaceConflicts,
    })
  }

  const sourceGlobal = readIfExists(join(source, GLOBAL_FILENAME))
  const targetGlobal = readIfExists(join(target, GLOBAL_FILENAME))
  let global: LegacyGlobalMigrationState
  if (sourceGlobal === undefined) {
    global = 'none'
  } else if (targetGlobal === undefined || isBlankGlobal(targetGlobal)) {
    global = 'copy'
  } else if (normalizeLineEndings(targetGlobal).trimEnd() === normalizeLineEndings(sourceGlobal).trimEnd()) {
    global = 'identical'
  } else if (targetGlobal.includes(legacyGlobalMarker(sourceGlobal))) {
    global = 'merged'
  } else {
    global = 'append'
  }

  const hasRecordWork = copyCount > 0
  return {
    source,
    target,
    workspaces,
    global,
    sourceRecordCount,
    copyCount,
    conflictCount,
    identicalCount,
    hasRecordWork,
    hasWork: hasRecordWork || global === 'copy' || global === 'append',
  }
}

/** Candidate legacy roots that could have been written by older dsh-memory defaults. */
export function legacyMemoryRootCandidates(
  targetInput: string,
  options: LegacyMigrationDiscoveryOptions = {},
): string[] {
  const target = resolve(targetInput)
  const env = options.env ?? process.env
  const home = options.home ?? homedir()
  const cwd = options.cwd ?? process.cwd()
  const add = (value: string | undefined, map: Map<string, string>): void => {
    if (value === undefined || value.trim() === '') return
    const candidate = resolve(value)
    if (samePath(candidate, target) || isNestedPath(candidate, target) || isNestedPath(target, candidate)) return
    if (!isDirectory(candidate)) return
    const key = normalizedForComparison(candidate)
    if (!map.has(key)) map.set(key, candidate)
  }

  const candidates = new Map<string, string>()
  add(join(home, '.dsh', 'memory'), candidates)
  if (env.DSH_PROFILE_DIR !== undefined) add(join(env.DSH_PROFILE_DIR, '.dsh', 'memory'), candidates)
  add(join(cwd, '.dsh', 'memory'), candidates)

  const dshHome = dirname(target)
  let profileEntries: import('node:fs').Dirent[] = []
  try {
    profileEntries = readdirSync(join(dshHome, 'profiles'), { withFileTypes: true })
  } catch {
    profileEntries = []
  }
  for (const entry of profileEntries) {
    if (entry.isDirectory()) add(join(dshHome, 'profiles', entry.name, '.dsh', 'memory'), candidates)
  }

  return [...candidates.values()]
}

/** Inspect auto-discovered legacy roots and keep only those with pending record or empty-target GLOBAL work. */
export function discoverLegacyMemoryMigration(
  targetRoot: string,
  options: LegacyMigrationDiscoveryOptions = {},
): LegacyMemoryMigrationPlan[] {
  const plans: LegacyMemoryMigrationPlan[] = []
  for (const source of legacyMemoryRootCandidates(targetRoot, options)) {
    try {
      const plan = planLegacyMemoryMigration(source, targetRoot)
      if (plan.hasRecordWork || plan.global === 'copy') plans.push(plan)
    } catch {
      // A malformed or unrelated directory is not a usable legacy memory store.
    }
  }
  return plans
}

function uniqueBackupDirectory(target: string, now: Date): string {
  const backupsRoot = join(dirname(resolve(target)), 'memory-migration-backups')
  const stamp = now.toISOString().replace(/[:.]/gu, '-')
  let directory = join(backupsRoot, stamp)
  let suffix = 2
  while (existsSync(directory)) {
    directory = join(backupsRoot, `${stamp}-${suffix}`)
    suffix += 1
  }
  return directory
}

/** Copy both roots before any migration write. Never modifies the legacy source. */
export function createLegacyMigrationBackup(source: string, target: string, now = new Date()): string {
  const directory = uniqueBackupDirectory(target, now)
  mkdirSync(directory, { recursive: true })
  cpSync(source, join(directory, 'source'), { recursive: true })
  if (existsSync(target)) cpSync(target, join(directory, 'target'), { recursive: true })
  return directory
}

/** Apply a migration plan: back up, copy missing records, merge GLOBAL.md and refresh indexes. */
export function applyLegacyMemoryMigration(sourceInput: string, targetInput: string, now = new Date()): LegacyMemoryMigrationApplyResult {
  const plan = planLegacyMemoryMigration(sourceInput, targetInput)
  if (!plan.hasWork) {
    return {
      plan,
      backup: undefined,
      importedRecords: 0,
      conflicts: plan.workspaces.flatMap(workspace => workspace.records
        .filter(record => record.state === 'conflict')
        .map(record => `${workspace.sourceKey}/${record.file}`)),
      globalAction: 'none',
      issues: [],
    }
  }

  const backup = createLegacyMigrationBackup(plan.source, plan.target, now)
  const targetWorkspacesRoot = join(plan.target, 'workspaces')
  const affectedKeys = new Set<string>()
  let importedRecords = 0

  for (const workspace of plan.workspaces) {
    if (workspace.copyCount === 0) continue
    const targetDirectory = join(targetWorkspacesRoot, workspace.targetKey)
    mkdirSync(targetDirectory, { recursive: true })
    for (const record of workspace.records) {
      if (record.state !== 'copy') continue
      copyFileSync(
        join(plan.source, 'workspaces', workspace.sourceKey, record.file),
        join(targetDirectory, record.file),
      )
      importedRecords += 1
    }
    affectedKeys.add(workspace.targetKey)
  }

  let globalAction: 'none' | 'copied' | 'appended' = 'none'
  if (plan.global === 'copy') {
    mkdirSync(plan.target, { recursive: true })
    copyFileSync(join(plan.source, GLOBAL_FILENAME), join(plan.target, GLOBAL_FILENAME))
    globalAction = 'copied'
  } else if (plan.global === 'append') {
    const sourceGlobal = readFileSync(join(plan.source, GLOBAL_FILENAME), 'utf8')
    const targetGlobal = readFileSync(join(plan.target, GLOBAL_FILENAME), 'utf8')
    const body = stripGlobalTitle(sourceGlobal)
    const block = `${legacyGlobalMarker(sourceGlobal)}\n## Imported from legacy dsh-memory (${now.toISOString().slice(0, 10)})\n\n${body}\n`
    writeFileSync(join(plan.target, GLOBAL_FILENAME), `${targetGlobal.trimEnd()}\n\n---\n\n${block}`, 'utf8')
    globalAction = 'appended'
  }

  const issues: string[] = []
  for (const key of affectedKeys) {
    const directory = join(targetWorkspacesRoot, key)
    const view = readWorkspaceDirectory(directory)
    writeFileSync(join(directory, INDEX_FILENAME), view.index, 'utf8')
    for (const issue of view.issues ?? []) issues.push(`${key}/${issue.file}: ${issue.message}`)
  }

  return {
    plan,
    backup,
    importedRecords,
    conflicts: plan.workspaces.flatMap(workspace => workspace.records
      .filter(record => record.state === 'conflict')
      .map(record => `${workspace.sourceKey}/${record.file}`)),
    globalAction,
    issues,
  }
}

/** Summarize one plan for the Memory settings migration banner. */
export function legacyMigrationSourceSummary(plan: LegacyMemoryMigrationPlan): {
  path: string
  recordsToImport: number
  recordsInSource: number
  conflicts: number
  pendingGlobal: boolean
} {
  return {
    path: plan.source,
    recordsToImport: plan.copyCount,
    recordsInSource: plan.sourceRecordCount,
    conflicts: plan.conflictCount,
    pendingGlobal: plan.global === 'copy' || plan.global === 'append',
  }
}
