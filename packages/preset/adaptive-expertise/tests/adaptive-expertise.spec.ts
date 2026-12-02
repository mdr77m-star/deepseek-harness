import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import { CallId, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { MessageSource } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { SettingsProvider } from '@deepseek-ai/dsh-settings'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import { describe, expect, it } from 'vitest'
import * as AdaptiveExpertise from '../src/index.ts'
import { renderExpertiseContext } from '../src/index.ts'

const toolSignal = new AbortController().signal

/** Small real settings provider: the SettingsProvider owns registration and persistence semantics. */
class MemorySettings extends SettingsProvider {
  doc: Record<string, unknown> = {}

  get writable(): boolean {
    return true
  }

  protected load(): Promise<Record<string, unknown>> {
    return Promise.resolve(structuredClone(this.doc))
  }

  protected persist(ns: SettingsNamespace, section: Record<string, unknown>): Promise<void> {
    this.doc[ns] = structuredClone(section)
    return Promise.resolve()
  }
}

interface StubAgent {
  readonly agent: Agent
  readonly session: Session
  setStatus(status: AgentStatus): void
}

/** One live root agent with the same inbox/session boundaries used by the agent registry. */
function stubAgent(rawId: string): StubAgent {
  const session = Session.create(SessionId(rawId))
  let status: AgentStatus = 'running'
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    inbox: new Inbox(session, { inserted: () => {}, discarded: () => {}, claimed: () => {} }),
    get status() { return status },
    ctx: new Context(),
    send: () => {},
    followup: () => {},
    steer: () => ({ outcome: Promise.resolve({ status: 'rejected' as const }) }),
    inject(input) {
      this.inbox.append('next-step', input)
    },
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle() { return Promise.resolve() },
  }
  return { agent, session, setStatus(value) { status = value } }
}

/** Open a real session turn containing the supplied host-attested source. */
function openTurn(stub: StubAgent, source: MessageSource): number {
  const turn = stub.session.events
    .filter(event => event.type === 'turn/start')
    .reduce((max, event) => Math.max(max, event.data.turn), 0) + 1
  const message = createUserMessage({ content: [{ type: 'text', text: 'Complete a real task.' }], source })
  stub.agent.inbox.append('next-turn', message)
  const claimed = stub.agent.inbox.claim('next-turn', turn)
  if (claimed.length === 0) throw new Error('expected queued turn input')
  stub.session.append('turn/start', { turn })
  for (const admitted of claimed) {
    stub.session.append('user/message', admitted, { surfaceOp: 'append' })
  }
  return turn
}

/** Close the current turn after an isolated tool execution. */
function closeTurn(root: StubAgent, turn: number): void {
  root.session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

/** Execute a registered tool as the current root agent. */
async function runTool(
  ctx: Context,
  root: StubAgent,
  name: string,
  args: unknown,
  source: MessageSource,
) {
  const turn = openTurn(root, source)
  try {
    return await ctx.agents.withInitiator(root.agent, () => ctx.tools.execute({
      signal: toolSignal,
      callId: CallId(`adaptive-${name}-${root.session.events.length}`),
      name,
      arguments: args,
      agent: root.agent,
    }))
  } finally {
    closeTurn(root, turn)
  }
}

async function boot() {
  const ctx = new Context()
  const settingsFiber = ctx.plugin(MemorySettings)
  await settingsFiber.await()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(ToolRuntime)
  const fiber = await ctx.plugin(AdaptiveExpertise, {})
  const root = stubAgent('adaptive-expertise-root')
  ctx.agents.register(root.agent)
  return { ctx, fiber, settingsFiber, root }
}

describe('adaptive expertise integration', () => {
  it('mounts model tools and renders the unknown-domain policy', async () => {
    const bench = await boot()
    expect(ctxToolNames(bench.ctx)).toEqual(['get_user_expertise', 'record_expertise_observation'])
    const section = (await bench.ctx.systemPrompt.assemble()).sections
      .find(item => item.name === 'adaptive:user-expertise')
    expect(section?.text).toContain('UNKNOWN, not beginner')
    expect(section?.text).toContain('Do not ask them to rate themselves')
    await bench.ctx.fiber.dispose()
  })

  it('persists evidence from a direct human turn and adapts the next prompt', async () => {
    const bench = await boot()
    const result = await runTool(
      bench.ctx,
      bench.root,
      'record_expertise_observation',
      {
        domain: 'Kotlin',
        signal: 'advanced_independent',
        summary: 'Designed a coroutine-safe data flow and explained the trade-offs independently.',
      },
      { kind: 'user' },
    )
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({
      domain: 'kotlin',
      level: 'advanced',
      score: 60,
      observations: 1,
      duplicate: false,
    })
    expect((bench.ctx.get('settings') as MemorySettings).doc['adaptive-expertise']).toBeDefined()

    const saved = await runTool(
      bench.ctx,
      bench.root,
      'get_user_expertise',
      {},
      { kind: 'user' },
    )
    expect(saved.isError).toBe(false)
    expect(saved.value).toMatchObject({
      domains: [{ domain: 'kotlin', level: 'advanced', score: 60 }],
    })
    const prompt = await bench.ctx.systemPrompt.assemble()
    expect(prompt.sections.find(item => item.name === 'adaptive:user-expertise')?.text)
      .toContain('kotlin: advanced')
    expect(bench.ctx.get('settings') instanceof SettingsProvider).toBe(true)
    await bench.ctx.fiber.dispose()
  })

  it('rejects memory writes from non-human turns', async () => {
    const bench = await boot()
    const result = await runTool(
      bench.ctx,
      bench.root,
      'record_expertise_observation',
      {
        domain: 'Kotlin',
        signal: 'advanced_independent',
        summary: 'Designed a coroutine-safe data flow and explained the trade-offs independently.',
      },
      { kind: 'plugin', plugin: 'test-fixture' },
    )
    expect(result.isError).toBe(true)
    const profile = bench.ctx.settings.get(AdaptiveExpertise.SETTINGS_NAMESPACE) as {
      domains: unknown[]
    }
    expect(profile.domains).toEqual([])
    await bench.ctx.fiber.dispose()
  })

  it('has a Loader-safe function-plugin export shape', () => {
    expect('default' in AdaptiveExpertise).toBe(false)
    expect(AdaptiveExpertise.name).toBe('adaptive-expertise')
    expect(AdaptiveExpertise.inject).toEqual(['agents', 'settings', 'systemPrompt', 'tools'])
    const loader = Object.create(Loader.prototype) as Loader
    expect(loader.unwrapExports(AdaptiveExpertise)).toBe(AdaptiveExpertise)
  })

  it('does not classify a missing domain as beginner', () => {
    const rendered = renderExpertiseContext({ domains: [] })
    expect(rendered).toContain('UNKNOWN, not beginner')
    expect(rendered).not.toContain('unknown: beginner')
  })
})

function ctxToolNames(ctx: Context): string[] {
  return ['get_user_expertise', 'record_expertise_observation']
    .filter(name => ctx.tools.get(name)?.name === name)
}
