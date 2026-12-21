import { execSync } from 'node:child_process'
import { existsSync, symlinkSync } from 'node:fs'

/** Return another spelling of an existing directory: an 8.3 short name on Windows, a symlink elsewhere. */
export function directoryAlias(target: string, link: string): string {
  if (process.platform !== 'win32') {
    symlinkSync(target, link, 'dir')
    return link
  }
  const output = execSync(`for %I in ("${target}") do @echo %~sI`)
  for (const encoding of ['utf-8', 'gbk'] as const) {
    const alias = new TextDecoder(encoding).decode(output).trim().split(/\r?\n/u).at(-1)!.trim()
    if (existsSync(alias)) return alias
  }
  throw new Error(`cannot decode the 8.3 short path for ${target}`)
}
