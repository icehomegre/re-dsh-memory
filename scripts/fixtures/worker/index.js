/** Test-only bundle for check-dsh-compat.mjs. Never installed in the user's profile. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { SessionConsolidator, WorkerSessionPlanReplay } from '../../../lib/index.mjs'

export const inject = ['connection', 'webServer', 'agents', 'sessions', 'sessionPersistence', 'llm', 'memoryStore']

class OfflineAdapter extends LlmAdapter {
  calls = 0
  async listModels(provider) { return [{ provider, id: 'offline', name: 'Offline' }] }

  async *stream({ tools, messages }) {
    this.calls++
    assert(tools.some(tool => tool.name === 'memory_review_propose'), 'proposal tool missing')
    const request = JSON.stringify(messages)
    assert(request.includes('Fixture evidence'))
    assert(request.includes('Fixture global memory'))
    const block = {
      type: 'tool-call', id: 'proposal', name: 'memory_review_propose',
      arguments: JSON.stringify({ final: true, outcome: 'no-change', changes: [] }),
    }
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

export function apply(ctx) {
  const adapter = new OfflineAdapter()
  ctx.llm.registerAdapter(['memory-fixture'], adapter)
  const sessionId = `session-fixture-${randomUUID()}`
  let handle
  ctx.connection.rpc.handle('/memory-test', async method => {
    if (method === 'start') {
      handle = await ctx.agents.create({
        sessionId, meta: { cwd: process.env.DSH_HOME },
        agentOptions: { provider: 'memory-fixture', model: 'offline' },
      })
      const { session } = handle.agent
      session.append('session/title', { title: 'Compatibility check', messageSeqs: [], source: { kind: 'user' } })
      session.append('user/message', createUserMessage({
        source: { kind: 'user' }, content: [{ type: 'text', text: 'Fixture evidence' }],
      }), { surfaceOp: 'append' })
      assert(await ctx.sessions.flush(session))
      return { ok: true, value: sessionId }
    }
    if (method === 'finish') {
      await handle.dispose()
      return { ok: true, value: null }
    }
    assert.equal(method, 'replay')
    const persistence = {
      listSnapshots: () => ctx.sessionPersistence.list(),
      async inspect(id) {
        const log = await ctx.sessionPersistence.open(id, 'read')
        try { return { meta: log.header, events: (await log.read(0)).events } }
        finally { await log.close() }
      },
    }
    const consolidator = new SessionConsolidator(ctx.memoryStore, persistence, ctx.agents)
    const input = await consolidator.prepare(sessionId)
    const replay = new WorkerSessionPlanReplay(persistence, consolidator)
    const plan = await replay.loadPlan(`session-memory-${input.reviewId}-attempt-1`, input)
    assert.equal(adapter.calls, 1)
    return { ok: true, value: plan.proposal.outcome }
  })
}
