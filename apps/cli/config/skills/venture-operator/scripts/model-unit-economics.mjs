#!/usr/bin/env node
/**
 * Transparent, assumption-driven unit-economics model.
 * No external network calls, hidden defaults, market benchmarks, or forecasts.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const BASE_REQUIRED = [
  'dailyActiveUsers',
  'sessionsPerUserPerDay',
  'adRequestsPerSession',
  'fillRate',
  'showRate',
  'realizedEcpm',
]
const OPTIONAL_NUMBERS = [
  'otherRevenuePerPeriod',
  'acquisitionSpendPerPeriod',
  'infrastructureCostPerPeriod',
  'otherOperatingCostPerPeriod',
  'newCustomersPerPeriod',
  'monthlyContributionPerActiveUser',
  'expectedLifetimeMonths',
]

function args(argv) {
  const values = { input: undefined, format: 'markdown' }
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index]
    if (item === '--input') values.input = argv[++index]
    else if (item === '--format') values.format = argv[++index]
    else if (item === '--help' || item === '-h') values.help = true
    else throw new Error('Unknown argument: ' + item)
  }
  if (!values.help && !values.input) throw new Error('--input is required')
  if (!['markdown', 'json'].includes(values.format)) throw new Error('--format must be markdown or json')
  return values
}

function numberAt(object, key, fallback) {
  const value = object[key] ?? fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(key + ' must be a finite non-negative number')
  }
  return value
}

function normalizeScenario(source, defaults, name) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('Scenario "' + name + '" must be an object')
  }
  const scenario = { ...defaults, ...source }
  for (const key of BASE_REQUIRED) {
    scenario[key] = numberAt(scenario, key)
  }
  if (scenario.fillRate > 1) throw new Error('fillRate must be between 0 and 1')
  if (scenario.showRate > 1) throw new Error('showRate must be between 0 and 1')
  for (const key of OPTIONAL_NUMBERS) {
    scenario[key] = numberAt(scenario, key, 0)
  }
  if (source.monthlyContributionPerActiveUser === undefined) {
    scenario.monthlyContributionPerActiveUser = null
  }
  if (source.expectedLifetimeMonths === undefined) {
    scenario.expectedLifetimeMonths = null
  }
  return scenario
}

function calculateScenario(config, name, input) {
  const days = config.periodDays
  const adImpressions = input.dailyActiveUsers
    * input.sessionsPerUserPerDay
    * input.adRequestsPerSession
    * input.fillRate
    * input.showRate
    * days
  const adRevenue = adImpressions * input.realizedEcpm / 1000
  const otherRevenue = input.otherRevenuePerPeriod
  const totalRevenue = adRevenue + otherRevenue
  const totalCosts = input.acquisitionSpendPerPeriod
    + input.infrastructureCostPerPeriod
    + input.otherOperatingCostPerPeriod
  const contribution = totalRevenue - totalCosts
  const dailyAdRevenuePerDau = input.sessionsPerUserPerDay
    * input.adRequestsPerSession
    * input.fillRate
    * input.showRate
    * input.realizedEcpm / 1000
  const breakEvenRequiredRevenue = Math.max(0, totalCosts - otherRevenue)
  const breakEvenDau = dailyAdRevenuePerDau > 0
    ? breakEvenRequiredRevenue / (dailyAdRevenuePerDau * days)
    : (breakEvenRequiredRevenue === 0 ? 0 : null)
  const cac = input.newCustomersPerPeriod > 0
    ? input.acquisitionSpendPerPeriod / input.newCustomersPerPeriod
    : null
  const ltv = input.monthlyContributionPerActiveUser !== null && input.expectedLifetimeMonths > 0
    ? input.monthlyContributionPerActiveUser * input.expectedLifetimeMonths
    : null
  return {
    name,
    periodDays: days,
    currency: config.currency,
    dailyActiveUsers: input.dailyActiveUsers,
    servedImpressions: adImpressions,
    estimatedAdRevenue: adRevenue,
    otherRevenue,
    totalRevenue,
    acquisitionSpend: input.acquisitionSpendPerPeriod,
    infrastructureCost: input.infrastructureCostPerPeriod,
    otherOperatingCost: input.otherOperatingCostPerPeriod,
    totalCosts,
    contributionAfterListedCosts: contribution,
    contributionMarginPercent: totalRevenue > 0 ? contribution / totalRevenue * 100 : null,
    adRevenuePerDauPerPeriod: input.dailyActiveUsers > 0 ? adRevenue / input.dailyActiveUsers : null,
    breakEvenDau: breakEvenDau === null ? null : Math.ceil(breakEvenDau),
    customerAcquisitionCost: cac,
    customerLifetimeValue: ltv,
    ltvToCacRatio: ltv !== null && cac !== null && cac > 0 ? ltv / cac : null,
  }
}

function markdown(report) {
  const fmt = (value) => value === null || value === undefined
    ? 'not calculable from supplied inputs'
    : new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value)
  const lines = [
    '# Unit economics — assumption-driven model',
    '',
    '- As of: ' + (report.asOf ?? 'not supplied'),
    '- Period: ' + report.periodDays + ' days',
    '- Currency: ' + report.currency,
    '- Evidence quality: ' + report.evidenceQuality,
    '- eCPM source: ' + (report.realizedEcpmSource || 'not supplied'),
    '',
    '> These are arithmetic outputs from the supplied assumptions, not an earnings forecast or market benchmark. Replace estimates with measured publisher and analytics data.',
    '',
  ]
  for (const scenario of report.scenarios) {
    lines.push(
      '## ' + scenario.name,
      '',
      '| Metric | Result |',
      '|---|---:|',
      '| DAU | ' + fmt(scenario.dailyActiveUsers) + ' |',
      '| Served ad impressions | ' + fmt(scenario.servedImpressions) + ' |',
      '| Estimated ad revenue | ' + report.currency + ' ' + fmt(scenario.estimatedAdRevenue) + ' |',
      '| Other revenue | ' + report.currency + ' ' + fmt(scenario.otherRevenue) + ' |',
      '| Total revenue | ' + report.currency + ' ' + fmt(scenario.totalRevenue) + ' |',
      '| Listed costs | ' + report.currency + ' ' + fmt(scenario.totalCosts) + ' |',
      '| Contribution after listed costs | ' + report.currency + ' ' + fmt(scenario.contributionAfterListedCosts) + ' |',
      '| Contribution margin | ' + (scenario.contributionMarginPercent === null ? 'not calculable' : fmt(scenario.contributionMarginPercent) + '%') + ' |',
      '| Break-even DAU | ' + fmt(scenario.breakEvenDau) + ' |',
      '| CAC | ' + fmt(scenario.customerAcquisitionCost) + ' |',
      '| LTV | ' + fmt(scenario.customerLifetimeValue) + ' |',
      '| LTV:CAC | ' + fmt(scenario.ltvToCacRatio) + ' |',
      '',
    )
  }
  lines.push(
    '## Excluded or unverified items',
    '',
    ...report.excludedItems.map(item => '- ' + item),
    '',
    'Do not treat contribution as accounting profit. Taxes, refunds, payment/store fees, contractor time, support, legal/compliance costs, currency conversion and other omitted costs must be added when applicable.',
  )
  return lines.join('\n')
}

function help() {
  process.stdout.write([
    'Transparent unit-economics model',
    '',
    'Usage: node model-unit-economics.mjs --input <assumptions.json> [--format markdown|json]',
    '',
    'Required base values: dailyActiveUsers, sessionsPerUserPerDay,',
    'adRequestsPerSession, fillRate (0..1), showRate (0..1), realizedEcpm.',
    'Optional scenarios override base values; only explicitly supplied values are used.',
    '',
  ].join('\n'))
}

async function main() {
  const options = args(process.argv.slice(2))
  if (options.help) { help(); return }
  const path = resolve(options.input)
  const raw = JSON.parse(await readFile(path, 'utf8'))
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Input must be a JSON object')
  const periodDays = numberAt(raw, 'periodDays', 30)
  if (periodDays <= 0) throw new Error('periodDays must be greater than zero')
  const currency = typeof raw.currency === 'string' && raw.currency.trim() ? raw.currency.trim() : 'USD'
  const base = normalizeScenario(raw.base, {}, 'base')
  const scenarios = [{ name: 'Base', values: base }]
  if (raw.scenarios !== undefined) {
    if (raw.scenarios === null || typeof raw.scenarios !== 'object' || Array.isArray(raw.scenarios)) {
      throw new Error('scenarios must be an object keyed by scenario name')
    }
    for (const [name, values] of Object.entries(raw.scenarios)) {
      scenarios.push({ name, values: normalizeScenario(values, base, name) })
    }
  }
  const report = {
    generatedAt: new Date().toISOString(),
    asOf: raw.asOf ?? null,
    currency,
    periodDays,
    evidenceQuality: raw.evidenceQuality ?? 'not stated — distinguish measured values from assumptions',
    realizedEcpmSource: raw.realizedEcpmSource ?? null,
    formula: 'DAU × sessions/user/day × ad requests/session × fill rate × show rate × days × realized eCPM ÷ 1000',
    scenarios: scenarios.map(item => calculateScenario({ currency, periodDays }, item.name, item.values)),
    excludedItems: [
      'The model does not predict installs, DAU growth, retention, eCPM, fill rate, conversion, or future demand.',
      'The model does not assume all ad requests become matched requests or served impressions; fill rate and show rate are explicit supplied inputs.',
      'Taxes, payment/store fees, refunds, salaries, support, legal costs, currency conversion and omitted costs are not included unless placed in the listed cost inputs.',
      'Use finalized publisher earnings for reporting; estimated ad revenue may be adjusted for invalid traffic and other reconciliation.',
      'LTV is calculated only when both monthlyContributionPerActiveUser and expectedLifetimeMonths are supplied.',
    ],
  }
  process.stdout.write(options.format === 'json' ? JSON.stringify(report, null, 2) + '\n' : markdown(report) + '\n')
}

main().catch(error => {
  process.stderr.write('unit-economics: ' + (error?.message ?? String(error)) + '\n')
  process.exitCode = 1
})
