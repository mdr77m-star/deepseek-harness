#!/usr/bin/env node
/**
 * Evidence-led venture opportunity comparison.
 * Scores are structured judgments, not market facts or income predictions.
 */
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"

const DEFAULT_WEIGHTS = {
  problemSeverity: 0.11,
  problemFrequency: 0.09,
  reachableDemand: 0.11,
  differentiation: 0.11,
  competitivePressure: 0.07,
  distributionAccess: 0.14,
  monetizationFit: 0.11,
  retentionPotential: 0.11,
  buildFeasibility: 0.07,
  operatingSimplicity: 0.04,
  policySafety: 0.04,
}
const FACTORS = Object.keys(DEFAULT_WEIGHTS)
const CONFIDENCE = new Set(["high", "medium", "low"])

function parseArgs(argv) {
  const options = { format: "markdown" }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === "--input") options.input = argv[++index] ?? ""
    else if (arg === "--format") options.format = argv[++index] ?? ""
    else if (arg === "--help" || arg === "-h") options.help = true
    else throw new Error("Unknown argument: " + arg)
  }
  if (!options.help && !options.input) throw new Error("--input is required")
  if (!["markdown", "json"].includes(options.format)) throw new Error("--format must be markdown or json")
  return options
}

function finiteRange(value, min, max, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(label + " must be a number from " + min + " to " + max)
  }
  return value
}

function validateWeights(weights) {
  const source = weights ?? DEFAULT_WEIGHTS
  if (source === null || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("weights must be an object")
  }
  const normalized = {}
  for (const factor of FACTORS) {
    normalized[factor] = finiteRange(source[factor] ?? DEFAULT_WEIGHTS[factor], 0, 1, "weight " + factor)
  }
  const total = Object.values(normalized).reduce((sum, value) => sum + value, 0)
  if (total <= 0) throw new Error("At least one weight must be greater than zero")
  return { values: normalized, total }
}

function normalizeIdea(idea, weights, minimumCoverage) {
  if (idea === null || typeof idea !== "object" || Array.isArray(idea)) throw new Error("Each idea must be an object")
  if (typeof idea.id !== "string" || !idea.id.trim()) throw new Error("Each idea needs a non-empty id")
  if (typeof idea.name !== "string" || !idea.name.trim()) throw new Error("Idea " + idea.id + " needs a name")
  const ratings = idea.ratings ?? {}
  const evidence = idea.evidence ?? {}
  if (ratings === null || typeof ratings !== "object" || Array.isArray(ratings)) {
    throw new Error("ratings for " + idea.id + " must be an object")
  }
  if (evidence === null || typeof evidence !== "object" || Array.isArray(evidence)) {
    throw new Error("evidence for " + idea.id + " must be an object")
  }
  let scoredWeight = 0
  let weightedPoints = 0
  const factorResults = []
  for (const factor of FACTORS) {
    const weight = weights.values[factor]
    const raw = ratings[factor]
    const proof = evidence[factor]
    if (raw !== undefined) finiteRange(raw, 0, 5, "rating " + factor + " for " + idea.id)
    const validRating = raw !== undefined
    const hasEvidence = proof !== null && typeof proof === "object"
      && typeof proof.source === "string" && proof.source.trim().length > 0
      && typeof proof.claim === "string" && proof.claim.trim().length > 0
    const validEvidence = hasEvidence && CONFIDENCE.has(proof.confidence)
    const included = validRating && validEvidence && weight > 0
    if (included) {
      scoredWeight += weight
      weightedPoints += raw * weight
    }
    factorResults.push({
      factor,
      weight,
      rating: validRating ? raw : null,
      included,
      source: hasEvidence ? proof.source : null,
      claim: hasEvidence ? proof.claim : null,
      confidence: hasEvidence && CONFIDENCE.has(proof.confidence) ? proof.confidence : "missing",
    })
  }
  const coverage = scoredWeight / weights.total
  const score = scoredWeight > 0 ? weightedPoints / scoredWeight : null
  let status = "insufficient-evidence"
  if (coverage >= minimumCoverage && score !== null) {
    if (score >= 3.8) status = "candidate-for-validation"
    else if (score >= 3.0) status = "needs-proof"
    else status = "deprioritize"
  }
  return {
    id: idea.id,
    name: idea.name,
    score: score === null ? null : Number(score.toFixed(2)),
    evidenceCoverage: Number((coverage * 100).toFixed(1)),
    status,
    strongestFactors: factorResults
      .filter(item => item.included)
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
      .slice(0, 3)
      .map(item => ({ factor: item.factor, rating: item.rating, source: item.source, confidence: item.confidence })),
    weakestFactors: factorResults
      .filter(item => item.included)
      .sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0))
      .slice(0, 3)
      .map(item => ({ factor: item.factor, rating: item.rating, source: item.source, confidence: item.confidence })),
    factors: factorResults,
    disconfirmingEvidence: Array.isArray(idea.disconfirmingEvidence) ? idea.disconfirmingEvidence : [],
    assumptions: Array.isArray(idea.assumptions) ? idea.assumptions : [],
    nextExperiment: typeof idea.nextExperiment === "string" ? idea.nextExperiment : null,
    userNotes: typeof idea.userNotes === "string" ? idea.userNotes : null,
  }
}

function scoreDocument(document) {
  if (document === null || typeof document !== "object" || Array.isArray(document)) {
    throw new Error("Input must be a JSON object")
  }
  if (!Array.isArray(document.ideas) || document.ideas.length === 0) {
    throw new Error("ideas must be a non-empty array")
  }
  const ids = new Set()
  for (const idea of document.ideas) {
    if (typeof idea?.id === "string") {
      if (ids.has(idea.id)) throw new Error("Duplicate idea id: " + idea.id)
      ids.add(idea.id)
    }
  }
  const weights = validateWeights(document.weights)
  const minimumCoverage = finiteRange(document.minimumEvidenceCoverage ?? 0.7, 0.01, 1, "minimumEvidenceCoverage")
  const ideas = document.ideas
    .map(idea => normalizeIdea(idea, weights, minimumCoverage))
    .sort((a, b) => {
      if (a.status === "insufficient-evidence" && b.status !== "insufficient-evidence") return 1
      if (b.status === "insufficient-evidence" && a.status !== "insufficient-evidence") return -1
      return (b.score ?? -1) - (a.score ?? -1)
    })
  return {
    generatedAt: new Date().toISOString(),
    asOf: document.asOf ?? null,
    targetMarket: document.targetMarket ?? null,
    weights: weights.values,
    minimumEvidenceCoveragePercent: minimumCoverage * 100,
    ranking: ideas,
    interpretation: {
      candidateForValidation: "Structured evidence is sufficient for a low-cost validation experiment; this is not a build or profit recommendation.",
      needsProof: "The idea has promising and weak dimensions that need targeted evidence before committing to a build.",
      deprioritize: "Current scored evidence is weak relative to the other factors; keep the idea parked unless new evidence changes the case.",
      insufficientEvidence: "Too little weighted evidence is present. Do not rank this idea or infer that it is good or bad.",
    },
    limitations: [
      "Scores are human/model judgments on a 0–5 scale, not objective market measurements.",
      "Only a factor with both a numeric rating and a source-backed claim contributes to the score and evidence coverage.",
      "The default factor weights are a decision aid; change them only when the venture's distribution and business model justify it.",
      "No revenue, installs, demand, market size, conversion, retention, or profit is predicted.",
      "Research should include disconfirming evidence and the 'do not build yet' option.",
    ],
  }
}

function markdown(report) {
  const lines = [
    "# Venture opportunity comparison",
    "",
    "- As of: " + (report.asOf ?? "not supplied"),
    "- Target market: " + (report.targetMarket ?? "not supplied"),
    "- Minimum evidence coverage: " + report.minimumEvidenceCoveragePercent + "%",
    "",
    "> This is a structured decision aid, not a profit forecast. An idea below the evidence threshold is deliberately not ranked.",
    "",
    "| Rank | Opportunity | Score / 5 | Evidence coverage | Decision |",
    "|---:|---|---:|---:|---|",
  ]
  let rank = 0
  for (const idea of report.ranking) {
    if (idea.status !== "insufficient-evidence") rank += 1
    lines.push(
      "| " + (idea.status === "insufficient-evidence" ? "—" : rank)
      + " | " + idea.name
      + " | " + (idea.score ?? "—")
      + " | " + idea.evidenceCoverage + "%"
      + " | " + idea.status + " |",
    )
  }
  for (const idea of report.ranking) {
    lines.push("", "## " + idea.name, "")
    if (idea.status === "insufficient-evidence") {
      lines.push("Insufficient source-backed evidence to rank this opportunity.")
    } else {
      lines.push("- Strongest scored dimensions: " + (idea.strongestFactors.map(item => item.factor + " (" + item.rating + "/5)").join(", ") || "none"))
      lines.push("- Weakest scored dimensions: " + (idea.weakestFactors.map(item => item.factor + " (" + item.rating + "/5)").join(", ") || "none"))
    }
    lines.push("- Next experiment: " + (idea.nextExperiment ?? "not defined"))
    if (idea.disconfirmingEvidence.length) {
      lines.push("- Disconfirming evidence:")
      for (const item of idea.disconfirmingEvidence) lines.push("  - " + String(item))
    }
    if (idea.assumptions.length) {
      lines.push("- Unvalidated assumptions:")
      for (const item of idea.assumptions) lines.push("  - " + String(item))
    }
    lines.push("- Evidence by dimension:")
    for (const factor of idea.factors) {
      lines.push(
        "  - " + factor.factor + ": "
        + (factor.rating === null ? "unscored" : factor.rating + "/5")
        + (factor.included ? " — " + factor.claim + " (" + factor.confidence + "; " + factor.source + ")" : " — not counted"),
      )
    }
  }
  lines.push("", "## Interpretation", "")
  for (const [key, value] of Object.entries(report.interpretation)) lines.push("- " + key + ": " + value)
  lines.push("", "## Limitations", "")
  for (const item of report.limitations) lines.push("- " + item)
  return lines.join("\n")
}

function help() {
  process.stdout.write([
    "Evidence-led venture opportunity comparison",
    "",
    "Usage: node score-venture-opportunities.mjs --input ideas.json [--format markdown|json]",
    "",
    "Each idea supplies id, name, ratings (0..5), and evidence for each scored factor.",
    "Evidence requires source URL/reference, claim, and confidence: high, medium, or low.",
    "A factor without both rating and evidence is not counted toward score or coverage.",
    "",
  ].join("\n"))
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) { help(); return }
  const input = JSON.parse(await readFile(resolve(options.input), "utf8"))
  const report = scoreDocument(input)
  process.stdout.write(options.format === "json"
    ? JSON.stringify(report, null, 2) + "\n"
    : markdown(report) + "\n")
}

main().catch(error => {
  process.stderr.write("score-venture-opportunities: " + (error?.message ?? String(error)) + "\n")
  process.exitCode = 1
})
