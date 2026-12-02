/**
 * Evidence-based adaptive interaction style and persistent user expertise memory.
 *
 * One global instance is mounted by dsh-base. The settings provider persists
 * the profile in the harness-home settings document, while the prompt context
 * makes each agent adapt its explanations per demonstrated skill domain.
 *
 * @module @deepseek-ai/dsh-adaptive-expertise
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-invariants'
import { settingsNamespace } from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ExpertiseProfile, ExpertiseSignal } from './profile.ts'
import {
  applyExpertiseObservation,
  EXPERTISE_LEVELS,
  EXPERTISE_SIGNALS,
} from './profile.ts'

export const name = 'adaptive-expertise'
export const inject = ['agents', 'settings', 'systemPrompt', 'tools']

export interface Config {
  /** Number of recent evidence summaries retained for each skill domain. */
  maxEvidencePerDomain?: number
}

export const Config: z<Config> = z.object({
  maxEvidencePerDomain: z.number().step(1).min(1).max(20).default(8),
})

export const SETTINGS_NAMESPACE = settingsNamespace('adaptive-expertise')

const SETTINGS_SCHEMA: z<ExpertiseProfile> = z.object({
  domains: z.array(z.object({
    domain: z.string().required(),
    level: z.union([...EXPERTISE_LEVELS] as [string, string, ...string[]]).default('beginner'),
    score: z.number().step(1).min(0).max(100).default(0),
    observations: z.number().step(1).min(0).default(0),
    updatedAt: z.string().default(''),
    evidence: z.array(z.object({
      signal: z.union([...EXPERTISE_SIGNALS] as [string, string, ...string[]]).required(),
      summary: z.string().required(),
      observedAt: z.string().required(),
    })).default([]),
  })).default([]),
})

const PROFILE_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      domains: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            domain: { type: 'string', required: true },
            level: { type: 'string', enum: EXPERTISE_LEVELS, required: true },
            score: { type: 'integer', required: true },
            observations: { type: 'integer', required: true },
            updatedAt: { type: 'string', required: true },
            evidence: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  signal: { type: 'string', enum: EXPERTISE_SIGNALS, required: true },
                  summary: { type: 'string', required: true },
                  observedAt: { type: 'string', required: true },
                },
              },
            },
          },
        },
      },
    },
  },
  render: (_args: unknown, value: ExpertiseProfile) => [
    { type: 'text' as const, text: JSON.stringify(value) },
  ],
}

interface ObservationResult {
  domain: string
  level: string
  score: number
  observations: number
  duplicate: boolean
}

const OBSERVATION_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      domain: { type: 'string', required: true },
      level: { type: 'string', enum: EXPERTISE_LEVELS, required: true },
      score: { type: 'integer', required: true },
      observations: { type: 'integer', required: true },
      duplicate: { type: 'boolean', required: true },
    },
  },
  render: (_args: unknown, value: ObservationResult) => [
    { type: 'text' as const, text: JSON.stringify(value) },
  ],
}

/** Render the evidence-backed user profile as model-visible adaptation policy. */
export function renderExpertiseContext(profile: ExpertiseProfile): string {
  const header = [
    'Adapt explanation depth and autonomy separately for each skill domain.',
    'A domain absent from this profile is UNKNOWN, not beginner. Do not infer low skill from a question, a request for explanation, language fluency, or a temporary blocker.',
    'Use the highest level supported by concrete evidence. The level is a working interaction preference, not a judgement of the person.',
    'For beginner domains, explain unfamiliar concepts briefly and guide the next action step by step while doing the work.',
    'For intermediate domains, keep explanations concise and explain important trade-offs and unfamiliar steps.',
    'For advanced domains, communicate technically and directly, skip fundamentals, and expose architectural choices and controls.',
    'Always adapt to the current task: an advanced user may still be a beginner in another domain. Let the user override the style at any time.',
    'Record a new observation only after meaningful, distinct evidence. Never record a simple question as evidence of low skill, never count the same task twice, and never store source code, credentials, secrets, or personal sensitive details.',
  ]

  if (profile.domains.length === 0) {
    return [...header, 'No demonstrated expertise has been recorded yet. Start by understanding the user\'s goal; do not ask them to rate themselves.'].join('\n')
  }

  const domains = [...profile.domains]
    .sort((a, b) => a.domain.localeCompare(b.domain))
    .map(item => {
      const evidence = item.evidence.at(-1)?.summary
      return `- ${item.domain}: ${item.level} (score ${item.score}/100, ${item.observations} observation(s))${evidence === undefined ? '' : `; latest evidence: ${evidence}`}`
    })

  return [...header, 'Demonstrated user expertise by domain:', ...domains].join('\n')
}

function genericCall(title: string, kind: 'read' | 'other', rawInput?: unknown): GenericCallView {
  return { card: 'generic', title, kind, ...rawInput === undefined ? {} : { rawInput } }
}

/** Require a root-agent tool call in the current direct human turn before mutating user memory. */
function requireDirectHumanRoot(ctx: Context, exec: ToolRunContext): void {
  const agent = exec.agent
  if (agent === undefined
    || ctx.agents.get(agent.id) !== agent
    || !ctx.agents.roots().includes(agent)
    || ctx.agents.currentInitiator() !== agent) {
    throw new Error('Expertise memory can only be updated by the active root agent.')
  }

  const events = agent.session.events
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/end') break
    if (event?.type === 'turn/start') break
    if (event?.type === 'user/message' && event.data.source.kind === 'user') return
  }
  throw new Error('Expertise memory updates require a direct human message in the current turn.')
}

/** Register durable settings, dynamic prompt context, and model-facing profile tools. */
export function apply(ctx: Context, config: Config): void {
  const maxEvidencePerDomain = config.maxEvidencePerDomain ?? 8
  if (!Number.isSafeInteger(maxEvidencePerDomain) || maxEvidencePerDomain < 1 || maxEvidencePerDomain > 20) {
    throw new TypeError('maxEvidencePerDomain must be an integer from 1 to 20')
  }

  const profile = ctx.settings.register(SETTINGS_NAMESPACE, SETTINGS_SCHEMA)

  ctx.systemPrompt.section({
    name: 'adaptive:user-expertise',
    order: 45,
    text: () => renderExpertiseContext(profile.get()),
  })

  // Calls from parallel agents/turns share one settings namespace. Serialize
  // read-modify-write so concurrent observations in this process cannot erase
  // one another's domain updates.
  let writeTail: Promise<void> = Promise.resolve()
  const serializeWrite = <T>(task: () => Promise<T>): Promise<T> => {
    const result = writeTail.then(task, task)
    writeTail = result.then(() => undefined, () => undefined)
    return result
  }

  ctx.tools.register(defineTool({
    name: 'get_user_expertise',
    description: 'Read the persistent, evidence-backed expertise profile for the current harness user. The profile is already summarized in the system context; call this only when you need the exact evidence or want to inspect several domains before planning work.',
    parameters: {},
    output: PROFILE_OUTPUT,
    execute: () => profile.get(),
    presentCall: () => genericCall('Read user expertise profile', 'read'),
  }))

  ctx.tools.register(defineTool({
    name: 'record_expertise_observation',
    description: 'Record ONE new, concrete observation of the user’s demonstrated skill in a domain. Use only after meaningful behavior: an independently designed or completed task, a technically sound explanation, or repeated need for step-by-step guidance on a real task. Do NOT infer low skill from asking a question, requesting an explanation, using non-technical language, or encountering an environmental error. Do not record self-reported skill alone. Never count the same task twice. Keep evidence as a short privacy-safe summary; never include code, secrets, credentials, personal data, or sensitive details.',
    parameters: {
      domain: {
        type: 'string',
        required: true,
        description: 'Skill domain, for example android-development, kotlin, backend-architecture, blender, or project-management.',
      },
      signal: {
        type: 'string',
        required: true,
        enum: EXPERTISE_SIGNALS,
        description: 'advanced_independent: independently demonstrates complex reasoning; intermediate_independent: independently handles normal domain tasks; basic_independent: demonstrates foundational understanding; needed_step_by_step: concrete repeated need for guided steps.',
      },
      summary: {
        type: 'string',
        required: true,
        description: 'One short, privacy-safe sentence describing the observed behavior (8–500 characters).',
      },
    },
    output: OBSERVATION_OUTPUT,
    async execute(args, exec) {
      requireDirectHumanRoot(ctx, exec)
      return serializeWrite(async () => {
        const updated = applyExpertiseObservation(profile.get(), {
          domain: args.domain,
          signal: args.signal as ExpertiseSignal,
          summary: args.summary,
        }, new Date().toISOString(), maxEvidencePerDomain)

        if (!updated.duplicate) {
          await profile.update({ domains: updated.profile.domains })
        }

        return {
          domain: updated.domain.domain,
          level: updated.domain.level,
          score: updated.domain.score,
          observations: updated.domain.observations,
          duplicate: updated.duplicate,
        }
      })
    },
    presentCall: args => genericCall('Record expertise evidence', 'other', {
      domain: args.domain,
      signal: args.signal,
      summary: args.summary,
    }),
  }))
}
