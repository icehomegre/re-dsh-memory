#!/usr/bin/env node
/** Merge a legacy dsh-memory store into the active memory root. */

import { defaultMemoryRoot } from './memory-store.ts'
import {
  applyLegacyMemoryMigration,
  planLegacyMemoryMigration,
  type LegacyMemoryMigrationPlan,
} from './memory-migration.ts'

interface CliOptions {
  readonly from: string
  readonly to: string
  readonly apply: boolean
  readonly json: boolean
  readonly help: boolean
}

const USAGE = `Usage: re-dsh-memory-migrate --from <legacy-memory-root> [options]

Copy missing records from a legacy dsh-memory store into the active memory root.
The command is a dry run unless --apply is passed. With --apply both the old and
the current memory roots are backed up before anything is written, and the old
store is never modified or deleted.

Options:
  --from <dir>   legacy memory root containing GLOBAL.md and/or workspaces/
  --to <dir>     target memory root (default: $DSH_HOME/memory or ~/.dsh/memory)
  --apply        write the migration (default is a dry run)
  --json         print the plan and result as JSON
  --help         show this help
`

function parseArgs(argv: readonly string[]): CliOptions {
  let from: string | undefined
  let to: string | undefined
  let apply = false
  let json = false
  let help = false
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!
    if (argument === '--help' || argument === '-h') {
      help = true
    } else if (argument === '--apply') {
      apply = true
    } else if (argument === '--json') {
      json = true
    } else if (argument === '--from' || argument === '--to') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new TypeError(`${argument} requires a directory`)
      index += 1
      if (argument === '--from') from = value
      else to = value
    } else if (argument.startsWith('--')) {
      throw new TypeError(`unknown option: ${argument}`)
    } else if (from === undefined) {
      from = argument
    } else {
      throw new TypeError(`unexpected argument: ${argument}`)
    }
  }
  if (!help && from === undefined) throw new TypeError('--from is required')
  return {
    from: from ?? '',
    to: to ?? defaultMemoryRoot(),
    apply,
    json,
    help,
  }
}

function globalDescription(plan: LegacyMemoryMigrationPlan): string {
  switch (plan.global) {
    case 'none': return 'source has no GLOBAL.md'
    case 'copy': return 'copy GLOBAL.md (target has no content)'
    case 'identical': return 'GLOBAL.md already identical'
    case 'append': return 'append the old GLOBAL.md content to the target GLOBAL.md'
    case 'merged': return 'GLOBAL.md already contains this legacy import'
  }
}

function printPlan(plan: LegacyMemoryMigrationPlan, apply: boolean): void {
  console.log(`Legacy memory migration (${apply ? 'apply' : 'dry run'})`)
  console.log(`  source: ${plan.source}`)
  console.log(`  target: ${plan.target}`)
  console.log(`  records: ${plan.sourceRecordCount} in source, ${plan.copyCount} to copy, ${plan.identicalCount} identical, ${plan.conflictCount} conflicts`)
  console.log(`  GLOBAL.md: ${globalDescription(plan)}`)
  for (const workspace of plan.workspaces) {
    const copied = workspace.records.filter(record => record.state === 'copy').length
    const conflicts = workspace.records.filter(record => record.state === 'conflict')
    console.log(`  workspace ${workspace.sourceKey} -> ${workspace.targetKey}: ${copied} to copy${workspace.targetExisted ? '' : ' (new target directory)'}`)
    for (const conflict of conflicts) console.log(`    conflict (left unchanged): ${workspace.sourceKey}/${conflict.file}`)
  }
}

function main(): void {
  let options: CliOptions
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error('Run with --help for usage.')
    process.exitCode = 1
    return
  }
  if (options.help) {
    console.log(USAGE)
    return
  }
  if (options.apply && !options.from) throw new TypeError('--from is required')

  const plan = planLegacyMemoryMigration(options.from, options.to)
  if (!options.apply) {
    if (options.json) {
      console.log(JSON.stringify({ mode: 'dry-run', plan }, null, 2))
    } else {
      printPlan(plan, false)
      if (plan.hasWork) console.log('\nDry run only. Re-run with --apply to write (a full backup is created first).')
      else console.log('\nNothing to migrate.')
    }
    return
  }

  if (!plan.hasWork) {
    if (options.json) console.log(JSON.stringify({ mode: 'apply', plan, result: null }, null, 2))
    else {
      printPlan(plan, true)
      console.log('\nNothing to migrate.')
      const conflicts = plan.workspaces.flatMap(workspace => workspace.records
        .filter(record => record.state === 'conflict')
        .map(record => `    - ${workspace.sourceKey}/${record.file}`))
      if (conflicts.length > 0) {
        console.log(`Conflicts left unchanged (${conflicts.length}):`)
        console.log(conflicts.join('\n'))
      }
    }
    return
  }

  const result = applyLegacyMemoryMigration(options.from, options.to)
  if (options.json) {
    console.log(JSON.stringify({ mode: 'apply', plan: result.plan, result }, null, 2))
    return
  }
  printPlan(result.plan, true)
  console.log(`\nImported ${result.importedRecords} record(s).`)
  if (result.globalAction !== 'none') console.log(`GLOBAL.md: ${result.globalAction}`)
  console.log(`Backup: ${result.backup}`)
  if (result.conflicts.length > 0) {
    console.log(`Conflicts left unchanged (${result.conflicts.length}):`)
    for (const conflict of result.conflicts) console.log(`  - ${conflict}`)
  }
  if (result.issues.length > 0) {
    console.log(`Unreadable records reported (${result.issues.length}):`)
    for (const issue of result.issues) console.log(`  - ${issue}`)
  }
}

try {
  main()
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
