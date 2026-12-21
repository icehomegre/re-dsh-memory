import { execSync } from 'node:child_process'
import { symlinkSync } from 'node:fs'

/** Return another spelling of an existing directory: an 8.3 short name on Windows, a symlink elsewhere. */
export function directoryAlias(target: string, link: string): string {
  if (process.platform !== 'win32') {
    symlinkSync(target, link, 'dir')
    return link
  }
  return execSync(`for %I in ("${target}") do @echo %~sI`, { encoding: 'utf8' })
    .trim().split(/\r?\n/u).at(-1)!.trim()
}
