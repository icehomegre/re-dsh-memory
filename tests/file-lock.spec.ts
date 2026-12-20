import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { acquireFileLock, FileLockTimeoutError, withFileLock } from '../src/file-lock.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function lockPath(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-lock-'))
  roots.push(root)
  return join(root, '.locks', 'test.lock')
}

describe('file lock', () => {
  it('excludes a second holder and releases on completion', async () => {
    const path = lockPath()
    const release = await acquireFileLock(path)
    await expect(acquireFileLock(path, { timeoutMs: 50, pollMs: 10 })).rejects.toBeInstanceOf(FileLockTimeoutError)
    release()
    const again = await acquireFileLock(path, { timeoutMs: 200, pollMs: 10 })
    again()
  })

  it('reclaims a stale lock from a dead writer', async () => {
    const path = lockPath()
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, JSON.stringify({ token: 'old', pid: 2147483646, createdAt: 1 }), { encoding: 'utf8' })
    const stale = new Date(Date.now() - 10 * 60_000)
    utimesSync(path, stale, stale)
    const release = await acquireFileLock(path, { timeoutMs: 200, staleMs: 100, pollMs: 10 })
    release()
  })

  it('stops waiting when the caller aborts', async () => {
    const path = lockPath()
    const release = await acquireFileLock(path)
    const controller = new AbortController()
    const pending = acquireFileLock(path, { timeoutMs: 10_000, pollMs: 10, signal: controller.signal })
    controller.abort(new Error('caller cancelled'))
    await expect(pending).rejects.toThrow('caller cancelled')
    release()
  })

  it('releases the lock when the guarded body throws', async () => {
    const path = lockPath()
    await expect(withFileLock(path, () => { throw new Error('body failed') })).rejects.toThrow('body failed')
    const release = await acquireFileLock(path, { timeoutMs: 200, pollMs: 10 })
    release()
  })
})
