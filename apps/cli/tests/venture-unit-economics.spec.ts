import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const MODEL = fileURLToPath(new URL('../config/skills/venture-operator/scripts/model-unit-economics.mjs', import.meta.url))

describe('Venture Operator unit-economics model', () => {
  it('calculates advertising contribution and break-even from explicit inputs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-venture-model-'))
    const input = join(dir, 'assumptions.json')
    await writeFile(input, JSON.stringify({
      currency: 'USD',
      periodDays: 30,
      evidenceQuality: 'synthetic fixture values',
      realizedEcpmSource: 'test fixture only',
      base: {
        dailyActiveUsers: 1000,
        sessionsPerUserPerDay: 2,
        adRequestsPerSession: 2,
        fillRate: 0.5,
        showRate: 0.8,
        realizedEcpm: 2,
        otherRevenuePerPeriod: 30,
        acquisitionSpendPerPeriod: 10,
        infrastructureCostPerPeriod: 40,
        otherOperatingCostPerPeriod: 20,
        newCustomersPerPeriod: 5,
        monthlyContributionPerActiveUser: 0.1,
        expectedLifetimeMonths: 5,
      },
      scenarios: {
        low: { dailyActiveUsers: 500, realizedEcpm: 1 },
      },
    }))
    const result = spawnSync(process.execPath, [MODEL, '--input', input, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    const report = JSON.parse(result.stdout) as {
      scenarios: Array<{
        name: string
        servedImpressions: number
        estimatedAdRevenue: number
        totalRevenue: number
        totalCosts: number
        contributionAfterListedCosts: number
        breakEvenDau: number
        customerAcquisitionCost: number
        customerLifetimeValue: number
        ltvToCacRatio: number
      }>
    }
    expect(report.scenarios[0]).toMatchObject({
      name: 'Base',
      servedImpressions: 48000,
      estimatedAdRevenue: 96,
      totalRevenue: 126,
      totalCosts: 70,
      contributionAfterListedCosts: 56,
      breakEvenDau: 417,
      customerAcquisitionCost: 2,
      customerLifetimeValue: 0.5,
      ltvToCacRatio: 0.25,
    })
    expect(report.scenarios[1]).toMatchObject({
      name: 'low',
      servedImpressions: 24000,
      estimatedAdRevenue: 24,
    })
  })

  it('rejects a show rate outside the zero-to-one range', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-venture-show-rate-'))
    const input = join(dir, 'assumptions.json')
    await writeFile(input, JSON.stringify({
      base: {
        dailyActiveUsers: 100,
        sessionsPerUserPerDay: 1,
        adRequestsPerSession: 1,
        fillRate: 0.8,
        showRate: 1.1,
        realizedEcpm: 1,
      },
    }))
    const result = spawnSync(process.execPath, [MODEL, '--input', input, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('showRate must be between 0 and 1')
  })

  it('rejects invalid fill rate and does not invent an eCPM', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-venture-invalid-'))
    const input = join(dir, 'assumptions.json')
    await writeFile(input, JSON.stringify({
      base: {
        dailyActiveUsers: 100,
        sessionsPerUserPerDay: 1,
        adRequestsPerSession: 1,
        fillRate: 1.1,
        showRate: 1,
        realizedEcpm: 0,
      },
    }))
    const result = spawnSync(process.execPath, [MODEL, '--input', input, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('fillRate must be between 0 and 1')
  })
})
