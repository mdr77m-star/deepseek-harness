import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const SCORER = fileURLToPath(new URL('../config/skills/venture-operator/scripts/score-venture-opportunities.mjs', import.meta.url))

describe('Venture Operator opportunity scoring', () => {
  it('ranks only ideas with source-backed evidence coverage', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-venture-opportunity-'))
    const input = join(root, 'ideas.json')
    const factors = [
      'problemSeverity',
      'problemFrequency',
      'reachableDemand',
      'differentiation',
      'competitivePressure',
      'distributionAccess',
      'monetizationFit',
      'retentionPotential',
    ]
    const ratings = Object.fromEntries(factors.map(factor => [factor, 4]))
    const evidence = Object.fromEntries(factors.map(factor => [factor, {
      source: 'https://example.test/' + factor,
      claim: 'Fixture evidence for ' + factor,
      confidence: 'medium',
    }]))
    await writeFile(input, JSON.stringify({
      asOf: '2026-12-02',
      targetMarket: 'test market',
      minimumEvidenceCoverage: 0.7,
      ideas: [
        {
          id: 'strong',
          name: 'Evidence-backed idea',
          ratings,
          evidence,
          disconfirmingEvidence: ['Competitor may already solve the problem'],
          nextExperiment: 'Test a landing page with the target audience',
        },
        {
          id: 'unknown',
          name: 'Unresearched idea',
          ratings: { problemSeverity: 5, distributionAccess: 5 },
          evidence: {},
        },
      ],
    }))
    const result = spawnSync(process.execPath, [SCORER, '--input', input, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    const report = JSON.parse(result.stdout) as {
      ranking: Array<{
        id: string
        score: number | null
        evidenceCoverage: number
        status: string
        disconfirmingEvidence: string[]
      }>
    }
    expect(report.ranking[0]).toMatchObject({
      id: 'strong',
      score: 4,
      evidenceCoverage: 85,
      status: 'candidate-for-validation',
      disconfirmingEvidence: ['Competitor may already solve the problem'],
    })
    expect(report.ranking[1]).toMatchObject({
      id: 'unknown',
      score: null,
      evidenceCoverage: 0,
      status: 'insufficient-evidence',
    })
  })

  it('rejects duplicate idea ids', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-venture-opportunity-duplicate-'))
    const input = join(root, 'ideas.json')
    await writeFile(input, JSON.stringify({
      ideas: [
        { id: 'same', name: 'First' },
        { id: 'same', name: 'Second' },
      ],
    }))
    const result = spawnSync(process.execPath, [SCORER, '--input', input, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Duplicate idea id: same')
  })

  it('rejects an out-of-range rating rather than silently ignoring it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-venture-opportunity-rating-'))
    const input = join(root, 'ideas.json')
    await writeFile(input, JSON.stringify({
      ideas: [{ id: 'bad-rating', name: 'Bad rating', ratings: { problemSeverity: 6 } }],
    }))
    const result = spawnSync(process.execPath, [SCORER, '--input', input, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('rating problemSeverity for bad-rating must be a number from 0 to 5')
  })
})
