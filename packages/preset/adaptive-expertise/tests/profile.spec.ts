import { describe, expect, it } from 'vitest'
import {
  applyExpertiseObservation,
  expertiseLevelForScore,
  normalizeExpertiseDomain,
} from '../src/profile.ts'
import type { ExpertiseProfile } from '../src/profile.ts'

const EMPTY: ExpertiseProfile = { domains: [] }

describe('adaptive expertise profile', () => {
  it('normalizes domain keys without collapsing distinct skill areas', () => {
    expect(normalizeExpertiseDomain('  Android Development ')).toBe('android-development')
    expect(normalizeExpertiseDomain('C++')).toBe('c++')
    expect(normalizeExpertiseDomain('3D / Blender')).toBe('3d-/-blender')
    expect(() => normalizeExpertiseDomain('')).toThrow()
  })

  it('recognizes strong independent expertise immediately in that domain', () => {
    const result = applyExpertiseObservation(EMPTY, {
      domain: 'Kotlin',
      signal: 'advanced_independent',
      summary: 'Designed a coroutine-safe data flow and explained the trade-offs independently.',
    }, '2026-12-02T10:00:00.000Z')

    expect(result.domain.level).toBe('advanced')
    expect(result.domain.score).toBe(60)
    expect(result.domain.observations).toBe(1)
  })

  it('classifies intermediate and foundational evidence independently', () => {
    const intermediate = applyExpertiseObservation(EMPTY, {
      domain: 'Android',
      signal: 'intermediate_independent',
      summary: 'Identified the lifecycle issue and proposed a correct state restoration approach.',
    }, '2026-12-02T10:00:00.000Z')
    const basic = applyExpertiseObservation(intermediate.profile, {
      domain: 'Blender',
      signal: 'basic_independent',
      summary: 'Created a basic mesh and explained the purpose of object mode.',
    }, '2026-12-02T10:01:00.000Z')

    expect(basic.profile.domains.find(item => item.domain === 'android')?.level).toBe('intermediate')
    expect(basic.profile.domains.find(item => item.domain === 'blender')?.level).toBe('beginner')
  })

  it('does not increase score when the same evidence summary is submitted twice', () => {
    const first = applyExpertiseObservation(EMPTY, {
      domain: 'Kotlin',
      signal: 'intermediate_independent',
      summary: 'Explained why structured concurrency prevents leaked jobs.',
    }, '2026-12-02T10:00:00.000Z')
    const duplicate = applyExpertiseObservation(first.profile, {
      domain: ' kotlin ',
      signal: 'advanced_independent',
      summary: '  Explained why structured concurrency prevents leaked jobs.  ',
    }, '2026-12-02T10:05:00.000Z')

    expect(duplicate.duplicate).toBe(true)
    expect(duplicate.domain.score).toBe(25)
    expect(duplicate.domain.observations).toBe(1)
  })

  it('reduces the score when repeated real tasks require step-by-step guidance', () => {
    const first = applyExpertiseObservation(EMPTY, {
      domain: 'Git',
      signal: 'advanced_independent',
      summary: 'Resolved a complex rebase conflict and explained the recovery strategy.',
    }, '2026-12-02T10:00:00.000Z')
    const next = applyExpertiseObservation(first.profile, {
      domain: 'Git',
      signal: 'needed_step_by_step',
      summary: 'Needed guided instructions to stage a single file and inspect the commit.',
    }, '2026-12-02T10:05:00.000Z')

    expect(next.domain.score).toBe(40)
    expect(next.domain.level).toBe('intermediate')
  })

  it('keeps only the configured number of recent evidence summaries', () => {
    let profile = EMPTY
    for (let index = 0; index < 4; index += 1) {
      profile = applyExpertiseObservation(profile, {
        domain: 'Web',
        signal: 'basic_independent',
        summary: `Distinct observed behavior number ${index + 1}.`,
      }, `2026-12-02T10:0${index}:00.000Z`, 2).profile
    }
    expect(profile.domains[0]?.observations).toBe(4)
    expect(profile.domains[0]?.evidence).toHaveLength(2)
    expect(expertiseLevelForScore(60)).toBe('advanced')
    expect(expertiseLevelForScore(20)).toBe('intermediate')
    expect(expertiseLevelForScore(19)).toBe('beginner')
  })

  it('rejects empty or oversized evidence and invalid caps', () => {
    expect(() => applyExpertiseObservation(EMPTY, {
      domain: 'Java',
      signal: 'basic_independent',
      summary: 'short',
    })).toThrow()
    expect(() => applyExpertiseObservation(EMPTY, {
      domain: 'Java',
      signal: 'basic_independent',
      summary: 'This is a sufficiently long evidence summary.',
    }, undefined, 0)).toThrow()
  })
})
