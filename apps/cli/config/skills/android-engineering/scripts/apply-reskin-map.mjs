#!/usr/bin/env node
/**
 * Conservative Android XML resource reskin transformer.
 * Dry-run by default; only explicitly mapped resource values can be changed.
 */
import { readdir, readFile, stat, writeFile } from "node:fs/promises"
import { basename, join, relative, resolve, sep } from "node:path"

const SKIP = new Set([".git", ".gradle", ".idea", "build", "out", "node_modules", ".cxx", "dist"])
const MAX_FILES = 12000
const MAX_XML_BYTES = 2 * 1024 * 1024

function parseArgs(argv) {
  const options = { root: process.cwd(), format: "markdown", apply: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--root") options.root = argv[++i] ?? ""
    else if (arg === "--map") options.map = argv[++i]
    else if (arg === "--apply") options.apply = true
    else if (arg === "--format") options.format = argv[++i] ?? ""
    else if (arg === "--help" || arg === "-h") options.help = true
    else throw new Error("Unknown argument: " + arg)
  }
  if (options.root === "") throw new Error("--root requires a directory")
  if (!options.help && !options.map) throw new Error("--map is required")
  if (!["markdown", "json"].includes(options.format)) throw new Error("--format must be markdown or json")
  options.root = resolve(options.root)
  return options
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^$()|[\]\\]/g, "\\$&")
}

function escapeXml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;")
}

function assertMap(map) {
  if (map === null || typeof map !== "object" || Array.isArray(map)) throw new Error("Reskin map must be an object")
  for (const section of ["colors", "strings", "styleItems"]) {
    const value = map[section] ?? {}
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(section + " must be an object")
    }
  }
  for (const [name, value] of Object.entries(map.colors ?? {})) {
    if (!name.trim() || typeof value !== "string" || value.length === 0) {
      throw new Error("colors entries require non-empty resource names and string values")
    }
    if (!/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value)) {
      throw new Error("Color " + name + " must use #RRGGBB or #AARRGGBB")
    }
  }
  for (const [name, value] of Object.entries(map.strings ?? {})) {
    if (!name.trim() || typeof value !== "string" || value.length === 0) {
      throw new Error("strings entries require non-empty resource names and string values")
    }
  }
  for (const [styleName, items] of Object.entries(map.styleItems ?? {})) {
    if (!styleName.trim() || items === null || typeof items !== "object" || Array.isArray(items)) {
      throw new Error("styleItems entries must map a non-empty style name to an item object")
    }
    for (const [itemName, value] of Object.entries(items)) {
      if (!itemName.trim() || typeof value !== "string" || value.length === 0) {
        throw new Error("styleItems." + styleName + " entries require non-empty item names and string values")
      }
    }
  }
}

async function findValuesFiles(root) {
  const files = []
  async function visit(dir) {
    if (files.length >= MAX_FILES) return
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = join(dir, entry.name)
      if (!entry.isDirectory()) continue
      if (SKIP.has(entry.name)) continue
      if (/^values(?:-[A-Za-z0-9_-]+)?$/.test(entry.name) && basename(dir) === "res") {
        let children
        try { children = await readdir(full, { withFileTypes: true }) } catch { continue }
        for (const child of children) {
          if (child.isFile() && child.name.endsWith(".xml")) files.push(join(full, child.name))
        }
      } else {
        await visit(full)
      }
    }
  }
  await visit(root)
  return files
}

function replaceNamedElement(xml, tagName, resourceName, newValue) {
  const name = escapeRegExp(resourceName)
  const pattern = new RegExp(
    "(<" + tagName + "\\b(?=[^>]*\\bname\\s*=\\s*[\"']" + name + "[\"'])[^>]*>)([\\s\\S]*?)(</" + tagName + "\\s*>)",
    "g",
  )
  let count = 0
  const next = xml.replace(pattern, (_full, open, _old, close) => {
    count += 1
    return open + escapeXml(newValue) + close
  })
  return { next, count }
}

function replaceStyleItem(xml, styleName, itemName, newValue) {
  const stylePattern = new RegExp(
    "<style\\b(?=[^>]*\\bname\\s*=\\s*[\"']" + escapeRegExp(styleName) + "[\"'])[^>]*>[\\s\\S]*?</style\\s*>",
    "g",
  )
  let itemCount = 0
  const next = xml.replace(stylePattern, (styleBlock) => {
    const itemPattern = new RegExp(
      "(<item\\b(?=[^>]*\\bname\\s*=\\s*[\"']" + escapeRegExp(itemName) + "[\"'])[^>]*>)([\\s\\S]*?)(</item\\s*>)",
      "g",
    )
    return styleBlock.replace(itemPattern, (_full, open, _old, close) => {
      itemCount += 1
      return open + escapeXml(newValue) + close
    })
  })
  return { next, count: itemCount }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write([
      "Conservative Android resource reskin transformer", "",
      "Usage: node apply-reskin-map.mjs --root DIR --map mapping.json [--apply] [--format markdown|json]", "",
      "Dry-run is the default. --apply is required to write any file.",
      "Only named entries in source res/values* XML files are eligible.",
      "No manifest, permissions, SDK, business logic, network, database, signing, or binary asset is changed.", "",
    ].join("\n"))
    return
  }
  const rootInfo = await stat(options.root)
  if (!rootInfo.isDirectory()) throw new Error("--root is not a directory")
  const map = JSON.parse(await readFile(resolve(options.map), "utf8"))
  assertMap(map)
  const files = await findValuesFiles(options.root)
  const edits = []
  const missing = []
  const seen = new Set()
  const operations = [
    ...Object.entries(map.colors ?? {}).map(([name, value]) => ({ kind: "color", name, value })),
    ...Object.entries(map.strings ?? {}).map(([name, value]) => ({ kind: "string", name, value })),
    ...Object.entries(map.styleItems ?? {}).flatMap(([styleName, items]) => {
      if (items === null || typeof items !== "object" || Array.isArray(items)) {
        throw new Error("styleItems." + styleName + " must be an object")
      }
      return Object.entries(items).map(([itemName, value]) => ({
        kind: "style-item", styleName, itemName, name: styleName + "." + itemName, value,
      }))
    }),
  ]

  for (const file of files) {
    let source
    try {
      const info = await stat(file)
      if (!info.isFile() || info.size > MAX_XML_BYTES) continue
      source = await readFile(file, "utf8")
    } catch { continue }
    if (!source.includes("<resources")) continue
    let next = source
    const matched = []
    for (const operation of operations) {
      const result = operation.kind === "style-item"
        ? replaceStyleItem(next, operation.styleName, operation.itemName, operation.value)
        : replaceNamedElement(next, operation.kind, operation.name, operation.value)
      if (result.count > 0) {
        next = result.next
        matched.push({ kind: operation.kind, name: operation.name, count: result.count })
        seen.add(operation.kind + ":" + operation.name)
      }
    }
    if (next !== source) {
      edits.push({
        path: relative(options.root, file).split(sep).join("/"),
        changed: matched,
        source,
        next,
      })
    }
  }

  for (const operation of operations) {
    const key = operation.kind + ":" + operation.name
    if (!seen.has(key)) missing.push({ kind: operation.kind, name: operation.name })
  }
  if (options.apply) {
    const attempted = []
    try {
      for (const edit of edits) {
        attempted.push(edit)
        await writeFile(join(options.root, edit.path), edit.next, "utf8")
      }
    } catch (error) {
      const rollbackFailures = []
      for (const edit of attempted.reverse()) {
        try {
          await writeFile(join(options.root, edit.path), edit.source, "utf8")
        } catch {
          rollbackFailures.push(edit.path)
        }
      }
      const detail = rollbackFailures.length
        ? " Rollback could not restore: " + rollbackFailures.join(", ")
        : " Previously written files were restored."
      throw new Error("Reskin map application failed." + detail, { cause: error })
    }
  }

  const report = {
    mode: options.apply ? "applied" : "dry-run",
    root: options.root,
    filesInspected: files.length,
    filesChanged: edits.map(edit => ({ path: edit.path, changed: edit.changed })),
    missingEntries: missing,
    applied: options.apply,
    safety: [
      "Only explicitly mapped named resources in source res/values* XML files were eligible.",
      "No manifest, permission, SDK, business logic, database, network, signing, binary asset, or generated build file was modified.",
      "Review the complete diff and run regression tests before release.",
    ],
  }

  if (options.format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n")
  } else {
    const lines = [
      "# Android reskin map", "",
      "- Mode: " + report.mode,
      "- Resource XML files inspected: " + report.filesInspected,
      "- Files " + (options.apply ? "written" : "that would change") + ": " + report.filesChanged.length,
      "- Unmatched map entries: " + report.missingEntries.length,
      "", "## Changes",
    ]
    for (const file of report.filesChanged) {
      lines.push("", "### " + file.path)
      for (const item of file.changed) lines.push("- " + item.kind + " resource " + item.name + " (" + item.count + ")")
    }
    lines.push("", "## Unmatched entries")
    for (const item of report.missingEntries) lines.push("- " + item.kind + " resource " + item.name)
    lines.push("", "## Safety boundary")
    for (const item of report.safety) lines.push("- " + item)
    process.stdout.write(lines.join("\n") + "\n")
  }
}

main().catch(error => {
  process.stderr.write("android-reskin-map: " + (error?.message ?? String(error)) + "\n")
  process.exitCode = 1
})
