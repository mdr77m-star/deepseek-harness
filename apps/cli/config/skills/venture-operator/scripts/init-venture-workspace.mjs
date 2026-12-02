#!/usr/bin/env node
/**
 * Idempotently scaffold a Venture Operator workspace without overwriting user files.
 */
import { copyFile, mkdir, stat } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const TEMPLATE_DIR = resolve(SCRIPT_DIR, "../templates")
const TEMPLATE_FILES = [
  "venture-brief.md",
  "market-evidence.md",
  "assumptions.md",
  "unit-economics.md",
  "product-requirements.md",
  "growth-plan.md",
  "kpi-scoreboard.md",
  "experiment-backlog.md",
  "decision-log.md",
  "launch-checklist.md",
]

function parseArgs(argv) {
  const options = { root: process.cwd(), destination: "docs/venture", format: "markdown" }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === "--root") options.root = argv[++index] ?? ""
    else if (arg === "--destination") options.destination = argv[++index] ?? ""
    else if (arg === "--format") options.format = argv[++index] ?? ""
    else if (arg === "--help" || arg === "-h") options.help = true
    else throw new Error("Unknown argument: " + arg)
  }
  if (options.root === "" || options.destination === "") throw new Error("--root and --destination must not be empty")
  if (!["markdown", "json"].includes(options.format)) throw new Error("--format must be markdown or json")
  options.root = resolve(options.root)
  if (isAbsolute(options.destination)) throw new Error("--destination must be relative to --root")
  const destination = resolve(options.root, options.destination)
  const rel = relative(options.root, destination)
  if (rel === "" || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new Error("--destination must be a child path inside --root")
  }
  options.destinationPath = destination
  return options
}

function printHelp() {
  process.stdout.write([
    "Initialize a Venture Operator project workspace",
    "",
    "Usage: node init-venture-workspace.mjs [--root DIR] [--destination RELATIVE_DIR] [--format markdown|json]",
    "",
    "Defaults to docs/venture inside the project. Existing files are never overwritten.",
    "This creates local Markdown working records; it does not invent market or analytics data.",
    "",
  ].join("\n"))
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) { printHelp(); return }
  const rootInfo = await stat(options.root)
  if (!rootInfo.isDirectory()) throw new Error("--root is not a directory")
  await mkdir(options.destinationPath, { recursive: true })

  const created = []
  const preserved = []
  for (const name of TEMPLATE_FILES) {
    const source = join(TEMPLATE_DIR, name)
    const target = join(options.destinationPath, name)
    try {
      await stat(target)
      preserved.push(name)
      continue
    } catch {}
    await copyFile(source, target)
    created.push(name)
  }

  const report = {
    root: options.root,
    destination: relative(options.root, options.destinationPath).split(sep).join("/"),
    created,
    preserved,
    total: TEMPLATE_FILES.length,
    overwritten: [],
  }
  if (options.format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n")
  } else {
    const lines = [
      "# Venture workspace initialized",
      "",
      "- Destination: " + report.destination,
      "- Created: " + created.length,
      "- Preserved existing files: " + preserved.length,
      "- Overwritten: 0",
      "",
      "## Created",
      ...created.map(name => "- " + name),
      "",
      "## Preserved",
      ...(preserved.length ? preserved.map(name => "- " + name) : ["- None"]),
      "",
      "Fill the evidence, assumptions, and metrics from real sources. Blank fields are intentionally not predictions.",
    ]
    process.stdout.write(lines.join("\n") + "\n")
  }
}

main().catch(error => {
  process.stderr.write("init-venture-workspace: " + (error?.message ?? String(error)) + "\n")
  process.exitCode = 1
})
