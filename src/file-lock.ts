/** Cross-process advisory lock files for the local memory store. */

import { randomUUID } from 'node:crypto'
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeSync,
} from 'node:fs'
import { dirname } from 'node:path'

export interface FileLockOptions {
  timeoutMs?: number
  staleMs?: number
  pollMs?: number
  signal?: AbortSignal
}

/** Raised when another writer keeps a lock longer than the caller is willing to wait. */
export class FileLockTimeoutError extends Error {
  constructor(readonly path: string) {
    super(`timed out waiting for memory lock: ${path}`)
    this.name = 'FileLockTimeoutError'
  }
}

interface LockOwner {
  token: string
  pid: number
  createdAt: number
}

/** Hold one lock file for the duration of a promise or synchronous callback. */
export async function withFileLock<T>(
  path: string,
  body: () => Promise<T> | T,
  options: FileLockOptions = {},
): Promise<T> {
  const release = await acquireFileLock(path, options)
  try {
    return await body()
  } finally {
    release()
  }
}

/** Acquire a lock file atomically and return its idempotent release function. */
export async function acquireFileLock(path: string, options: FileLockOptions = {}): Promise<() => void> {
  const timeoutMs = options.timeoutMs ?? 15_000
  const staleMs = options.staleMs ?? 15_000
  const pollMs = options.pollMs ?? 20
  const signal = options.signal
  mkdirSync(dirname(path), { recursive: true })
  const token = randomUUID()
  const deadline = Date.now() + timeoutMs
  for (;;) {
    signal?.throwIfAborted()
    try {
      const fd = openSync(path, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify({ token, pid: process.pid, createdAt: Date.now() } satisfies LockOwner))
      } finally {
        closeSync(fd)
      }
      break
    } catch (error: unknown) {
      if (!isErrno(error, 'EEXIST')) throw error
      if (reclaimStaleLock(path, staleMs)) continue
      if (Date.now() >= deadline) throw new FileLockTimeoutError(path)
      await delay(pollMs, signal)
    }
  }
  const heartbeat = setInterval(() => { touchOwnLock(path, token) }, Math.max(250, Math.floor(staleMs / 3)))
  heartbeat.unref?.()
  let released = false
  return () => {
    if (released) return
    released = true
    clearInterval(heartbeat)
    try {
      if (readOwner(path)?.token === token) unlinkSync(path)
    } catch {
      // The lock file is advisory; a failed cleanup is reclaimed by staleness later.
    }
  }
}

function reclaimStaleLock(path: string, staleMs: number): boolean {
  try {
    const stat = statSync(path)
    const age = Date.now() - stat.mtimeMs
    if (age < staleMs) return false
    const raw = readFileSync(path, 'utf8')
    const owner = parseOwner(raw)
    if (owner !== undefined && age < staleMs * 6 && isProcessAlive(owner.pid)) return false
    if (readFileSync(path, 'utf8') !== raw) return false
    unlinkSync(path)
    return true
  } catch {
    return false
  }
}

function touchOwnLock(path: string, token: string): void {
  try {
    if (readOwner(path)?.token !== token) return
    const now = new Date()
    utimesSync(path, now, now)
  } catch {
    // A missing or replaced lock file is handled on release.
  }
}

function readOwner(path: string): LockOwner | undefined {
  try {
    return parseOwner(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

function parseOwner(raw: string): LockOwner | undefined {
  try {
    const value = JSON.parse(raw) as Partial<LockOwner>
    if (typeof value.token !== 'string' || typeof value.pid !== 'number' || typeof value.createdAt !== 'number') return undefined
    return value as LockOwner
  } catch {
    return undefined
  }
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error: unknown) {
    return isErrno(error, 'EPERM')
  }
}

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === code
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason instanceof Error ? signal.reason : new Error('aborted while waiting for memory lock'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
