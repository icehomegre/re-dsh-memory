/** Run after building. Pass a DSH executable to check a specific installation. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = process.argv[2] ? resolve(process.argv[2]) : 'dsh'
// Electron-as-Node or other launchers: [executable, ...prefixArgs] via env.
const launcher = process.env.DSH_MEMORY_COMPAT_LAUNCHER
  ? JSON.parse(process.env.DSH_MEMORY_COMPAT_LAUNCHER)
  : [cli]
if (!Array.isArray(launcher) || launcher.length === 0 || launcher.some(part => typeof part !== 'string')) {
  throw new TypeError('DSH_MEMORY_COMPAT_LAUNCHER must be a non-empty JSON string array')
}
const root = fileURLToPath(new URL('..', import.meta.url))
const home = mkdtempSync(join(tmpdir(), 'dsh-memory-compat-'))
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('DSH_')))
env.DSH_HOME = home
const run = (...args) => execFileSync(launcher[0], [...launcher.slice(1), ...args], {
  env, cwd: home, encoding: 'utf8', timeout: 60_000,
})

try {
  console.log('DSH', run('--version').trim())
  run('plugin', '--profile', 'web', 'add', `link:${root}`, `link:${join(root, 'scripts/fixtures/worker')}`)
  const config = run('web', '--dump-config')
  assert.match(config, /^- id: dsh-memory$/m)
  const web = spawn(launcher[0], [...launcher.slice(1), 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], {
    env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const done = once(web, 'exit')
  const timeout = setTimeout(() => web.kill('SIGKILL'), 60_000)
  let logs = ''
  try {
    const entry = await new Promise((resolve, reject) => {
      for (const stream of [web.stdout, web.stderr]) stream.on('data', chunk => {
        logs += chunk
        const url = logs.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/u)?.[0]
        if (url) resolve(url)
      })
      done.then(() => reject(new Error('Web exited before startup')), reject)
    })
    await checkWeb(entry)
    assert(!/did not activate|failed to import|startup failed|plugin tree failed to load/iu.test(logs), 'Web startup diagnostics')
  } catch (error) {
    console.error(logs.replace(/token=[\w-]+/gu, 'token=[redacted]'))
    try {
      const debugRoot = join(home, 'memory', 'debug')
      for (const entry of readdirSync(debugRoot, { recursive: true })) {
        const path = join(debugRoot, String(entry))
        if (/attempt-\d+\.jsonl$/u.test(path)) console.error(`--- ${path} ---\n${readFileSync(path, 'utf8')}`)
      }
    } catch {
      // Debug logs are written only after a consolidation attempt reaches the worker.
    }
    throw error
  } finally {
    web.kill('SIGTERM')
    await done
    clearTimeout(timeout)
  }
  console.log('Web boot, client bundle, live/cold titles, restricted worker and persisted replay passed')
} finally {
  rmSync(home, { recursive: true, force: true })
}

async function checkWeb(entry) {
  const { origin } = new URL(entry)
  const login = await fetch(entry, { redirect: 'manual' })
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const html = await (await fetch(origin, { headers: { cookie } })).text()
  assert(html.includes('__DSH_BOOT__'))
  const client = html.match(/"id":"@icehomegre\/re-dsh-memory","url":"([^"]+)"/u)?.[1]
  assert(client, 'missing memory Client in boot manifest')
  const bundle = await fetch(new URL(client, origin), { headers: { cookie } })
  assert(bundle.ok && (await bundle.text()).includes('window.__ModuleLoader__.load'))

  async function rpc(method, payload = {}, channel = 'memory') {
    const rpcId = randomUUID()
    const response = await fetch(`${origin}/${channel}/${method}`, {
      method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload }),
    })
    assert(response.ok, `${method}: HTTP ${response.status}`)
    const body = await response.json()
    assert.equal(body.rpcId, rpcId)
    assert(body.result.ok, body.result.error?.message)
    return body.result.value
  }

  assert.equal((await rpc('status')).root, join(home, 'memory'))
  const global = await rpc('global/read')
  const write = { expectedRevision: global.revision, content: 'Fixture global memory\n' }
  assert.equal((await rpc('global/replace', write)).status, 'committed')
  assert.equal((await rpc('global/replace', { ...write, content: 'Stale write\n' })).status, 'conflict')
  assert.equal((await rpc('global/read')).content, write.content)
  const { revision } = await rpc('models/read')
  const saved = await rpc('models/select', {
    expectedRevision: revision, provider: 'memory-fixture', model: 'offline', debugEnabled: true,
  })
  assert.equal(saved.status, 'committed')
  const sessionId = await rpc('start', {}, 'memory-test')
  const source = async () => (await rpc('sessions/list')).sessions.find(s => s.sessionId === sessionId)
  const live = await waitFor(async () => {
    const session = await source()
    return session?.title === 'Compatibility check' ? session : undefined
  }, 5_000)
  assert.equal(live.reason, 'live')
  await rpc('finish', {}, 'memory-test')
  const cold = await waitFor(async () => {
    const session = await source()
    return session?.title === 'Compatibility check' ? session : undefined
  }, 5_000)
  assert.equal(cold.title, live.title)
  assert.equal(cold.eligible, true)
  const result = await rpc('sessions/consolidate', { sessionId })
  assert.equal(result.status, 'no-change')
  assert.equal(await rpc('replay', {}, 'memory-test'), 'no-change')
}

async function waitFor(read, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value !== undefined) return value
    if (Date.now() >= deadline) throw new Error('timed out waiting for the title projection')
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}
