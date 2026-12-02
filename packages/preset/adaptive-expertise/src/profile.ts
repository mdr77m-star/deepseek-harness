/**
 * Pure, deterministic rules for adapting the agent's interaction style to
 * demonstrated user expertise. No profile is inferred from a question alone.
 */

export const EXPERTISE_LEVELS = ['beginner', 'intermediate', 'advanced'] as const
export type ExpertiseLevel = typeof EXPERTISE_LEVELS[number]

export const EXPERTISE_SIGNALS = [
  'advanced_independent',
  'intermediate_independent',
  'basic_independent',
  'needed_step_by_step',
] as const
export type ExpertiseSignal = typeof EXPERTISE_SIGNALS[number]

export interface ExpertiseEvidence {
  signal: ExpertiseSignal
  summary: string
  observedAt: string
}

export interface ExpertiseDomain {
  /** Stable, normalized domain key (for example: android-development or kotlin). */
  domain: string
  level: ExpertiseLevel
  /** Explainable mastery score, clamped to 0..100. */
  score: number
  /** Number of distinct observations contributing to the current score. */
  observations: number
  updatedAt: string
  /** Most recent evidence summaries; never store source code, secrets, or credentials. */
  evidence: ExpertiseEvidence[]
}

export interface ExpertiseProfile {
  domains: ExpertiseDomain[]
}

export interface ExpertiseObservation {
  domain: string
  signal: ExpertiseSignal
  summary: string
}

export interface ExpertiseUpdateResult {
  profile: ExpertiseProfile
  domain: ExpertiseDomain
  duplicate: boolean
}

const SIGNAL_POINTS: Record<ExpertiseSignal, number> = {
  advanced_independent: 60,
  intermediate_independent: 25,
  basic_independent: 10,
  needed_step_by_step: -20,
}

const MAX_DOMAINS = 40
const MAX_DOMAIN_LENGTH = 80
const MIN_EVIDENCE_LENGTH = 8
const MAX_EVIDENCE_LENGTH = 500

/**
 * Normalize a human-readable skill area into a stable settings key.
 * @param value - domain name supplied by the model.
 * @returns lower-case key with collapsed whitespace.
 */
export function normalizeExpertiseDomain(value: string): string {
  const domain = value.trim().toLocaleLowerCase('en-US').replace(/\s*\/\s*/g, '-').replace(/\s+/g, '-')
  if (domain.length === 0 || domain.length > MAX_DOMAIN_LENGTH
    || !/^[\p{L}\p{N}][\p{L}\p{N}._+#/-]*$/u.test(domain)) {
    throw new TypeError('domain must be a short, human-readable skill area')
  }
  return domain
}

/** Convert the cumulative evidence score into the user-facing expertise level. */
export function expertiseLevelForScore(score: number): ExpertiseLevel {
  if (score >= 60) return 'advanced'
  if (score >= 20) return 'intermediate'
  return 'beginner'
}

/**
 * Apply one distinct observation without allowing duplicate evidence to inflate
 * the score. Scores are deterministic so a profile can be inspected and reset.
 * @param profile - current persisted expertise profile.
 * @param observation - concrete evidence from the current user interaction.
 * @param observedAt - ISO timestamp; injectable for deterministic tests.
 * @param maxEvidencePerDomain - retained evidence summaries per domain.
 * @returns next profile, affected domain, and whether the observation was a duplicate.
 */
export function applyExpertiseObservation(
  profile: ExpertiseProfile,
  observation: ExpertiseObservation,
  observedAt = new Date().toISOString(),
  maxEvidencePerDomain = 8,
): ExpertiseUpdateResult {
  if (!EXPERTISE_SIGNALS.includes(observation.signal)) {
    throw new TypeError('unsupported expertise observation signal')
  }
  if (!Number.isSafeInteger(maxEvidencePerDomain) || maxEvidencePerDomain < 1 || maxEvidencePerDomain > 20) {
    throw new TypeError('maxEvidencePerDomain must be an integer from 1 to 20')
  }

  const domainKey = normalizeExpertiseDomain(observation.domain)
  const summary = observation.summary.trim().replace(/\s+/g, ' ')
  if (summary.length < MIN_EVIDENCE_LENGTH || summary.length > MAX_EVIDENCE_LENGTH) {
    throw new TypeError(`evidence summary must contain ${MIN_EVIDENCE_LENGTH}..${MAX_EVIDENCE_LENGTH} characters`)
  }

  const currentIndex = profile.domains.findIndex(item => item.domain === domainKey)
  const current = currentIndex >= 0 ? profile.domains[currentIndex] : undefined
  const duplicate = current?.evidence.some(item =>
    item.summary.toLocaleLowerCase('en-US') === summary.toLocaleLowerCase('en-US')) ?? false

  if (duplicate && current !== undefined) {
    return { profile, domain: current, duplicate: true }
  }

  const score = Math.max(0, Math.min(100, (current?.score ?? 0) + SIGNAL_POINTS[observation.signal]))
  const evidence: ExpertiseEvidence[] = [
    ...(current?.evidence ?? []),
    { signal: observation.signal, summary, observedAt },
  ].slice(-maxEvidencePerDomain)
  const domain: ExpertiseDomain = {
    domain: domainKey,
    level: expertiseLevelForScore(score),
    score,
    observations: (current?.observations ?? 0) + 1,
    updatedAt: observedAt,
    evidence,
  }

  let domains = [...profile.domains]
  if (currentIndex >= 0) {
    domains[currentIndex] = domain
  } else {
    if (domains.length >= MAX_DOMAINS) {
      const oldestIndex = domains.reduce((oldest, item, index, all) =>
        item.updatedAt < (all[oldest]?.updatedAt ?? item.updatedAt) ? index : oldest, 0)
      domains.splice(oldestIndex, 1)
    }
    domains.push(domain)
  }

  return { profile: { domains }, domain, duplicate: false }
}
