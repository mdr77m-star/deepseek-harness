#!/usr/bin/env node
/**
 * Read-only Android project and local-toolchain inventory.
 * Uses only Node.js built-ins; never runs Gradle, installs SDK components,
 * edits files, uploads project data, or starts an emulator.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'

const MAX_FILES = 12000
const MAX_DEPTH = 14
const MAX_TEXT_BYTES = 1024 * 1024
const SKIP_DIRS = new Set([
  '.git', '.gradle', '.idea', '.kotlin', 'build', 'out', 'node_modules',
  '.cxx', '.externalNativeBuild', 'captures', 'dist', 'target',
])
const BUILD_FILES = new Set(['build.gradle', 'build.gradle.kts'])
const SETTINGS_FILES = new Set(['settings.gradle', 'settings.gradle.kts'])

function parseArgs(argv) {
  const options = { root: process.cwd(), format: 'markdown', environment: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--root') options.root = argv[++i] ?? ''
    else if (arg === '--format') options.format = argv[++i] ?? ''
    else if (arg === '--environment') options.environment = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error('Unknown argument: ' + arg)
  }
  if (options.root === '') throw new Error('--root requires a directory')
  if (!['markdown', 'json'].includes(options.format)) throw new Error('--format must be markdown or json')
  options.root = resolve(options.root)
  return options
}

async function walk(root) {
  const files = []
  let truncated = false
  async function visit(dir, depth) {
    if (depth > MAX_DEPTH || files.length >= MAX_FILES) {
      truncated = true
      return
    }
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (files.length >= MAX_FILES) { truncated = true; return }
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await visit(full, depth + 1)
      } else if (entry.isFile()) files.push(full)
    }
  }
  await visit(root, 0)
  return { files, truncated }
}

async function readText(path) {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_TEXT_BYTES) return undefined
    return await readFile(path, 'utf8')
  } catch { return undefined }
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (match?.[1] !== undefined) return match[1].trim().replace(/[;,]+$/, '')
  }
  return undefined
}

function escaped(value) {
  return value.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
}

function pluginVersion(text, pluginId) {
  const id = escaped(pluginId)
  return firstMatch(text, [
    new RegExp("id\\s*\\(\\s*[\"']" + id + "[\"']\\s*\\)\\s*version\\s*[\"']([^\"']+)[\"']"),
    new RegExp("id\\s+[\"']" + id + "[\"']\\s+version\\s+[\"']([^\"']+)[\"']"),
    new RegExp("classpath\\s*\\(\\s*[\"']" + id + ":[^:\"']+:([^\"']+)[\"']\\s*\\)"),
  ])
}

function parseVersionCatalog(text) {
  const lines = (text ?? '').split(/\r?\n/)
  let section = ''
  const versions = {}
  const plugins = {}
  for (const raw of lines) {
    const line = raw.trim()
    const heading = /^\[([^\]]+)\]$/.exec(line)
    if (heading) { section = heading[1]; continue }
    if (line === '' || line.startsWith('#')) continue
    const pair = /^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(line)
    if (!pair) continue
    const key = pair[1]
    const value = pair[2].trim()
    if (section === 'versions') {
      const match = /^["']([^"']+)["']$/.exec(value)
      if (match) versions[key] = match[1]
    } else if (section === 'plugins') {
      const id = /\bid\s*=\s*["']([^"']+)["']/.exec(value)?.[1]
      const version = /\bversion\s*=\s*["']([^"']+)["']/.exec(value)?.[1]
      const versionRef = /\bversion\.ref\s*=\s*["']([^"']+)["']/.exec(value)?.[1]
      if (id) plugins[id] = version ?? (versionRef ? versions[versionRef] : undefined)
    }
  }
  return { versions, plugins }
}

function dslValue(text, key) {
  const keyName = escaped(key)
  return firstMatch(text, [
    new RegExp("\\b" + keyName + "\\s*=\\s*[\"']?([^\"'\\s,)]+)"),
    new RegExp("\\b" + keyName + "\\s*\\(\\s*[\"']?([^\"'\\s,)]+)"),
    new RegExp("\\b" + keyName + "\\s+[\"']?([^\"'\\s,)]+)"),
  ])
}

function parseAttributes(tag) {
  const attributes = {}
  for (const match of tag.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*["']([^"']*)["']/g)) {
    attributes[match[1]] = match[2]
  }
  return attributes
}

function parseManifest(xml) {
  if (xml === undefined) return undefined
  const rootTag = /<manifest\b[^>]*>/s.exec(xml)?.[0]
  const applicationTag = /<application\b[^>]*>/s.exec(xml)?.[0]
  const permissions = [...xml.matchAll(/<(uses-permission|uses-permission-sdk-23|uses-permission-sdk-m)\b[^>]*>/g)]
    .map(match => parseAttributes(match[0])['android:name'])
    .filter(Boolean)
  const components = []
  for (const match of xml.matchAll(/<(activity-alias|activity|service|receiver|provider)\b[^>]*>/g)) {
    const attributes = parseAttributes(match[0])
    components.push({
      type: match[1],
      name: attributes['android:name'] ?? '(unnamed)',
      exported: attributes['android:exported'] ?? 'unspecified',
      permission: attributes['android:permission'],
    })
  }
  const root = parseAttributes(rootTag ?? '')
  const application = parseAttributes(applicationTag ?? '')
  return {
    package: root.package,
    versionCode: root['android:versionCode'],
    versionName: root['android:versionName'],
    minSdk: /<uses-sdk\b[^>]*android:minSdkVersion=["']([^"']+)/s.exec(xml)?.[1],
    targetSdk: /<uses-sdk\b[^>]*android:targetSdkVersion=["']([^"']+)/s.exec(xml)?.[1],
    permissions: [...new Set(permissions)].sort(),
    components,
    application: {
      debuggable: application['android:debuggable'],
      allowBackup: application['android:allowBackup'],
      usesCleartextTraffic: application['android:usesCleartextTraffic'],
      networkSecurityConfig: application['android:networkSecurityConfig'],
    },
  }
}

function unique(values) {
  return [...new Set(values.filter(Boolean))]
}

function dependencyHints(text) {
  const matches = []
  for (const match of text.matchAll(/(?:implementation|api|runtimeOnly|kapt|ksp)\s*\(?\s*["']([^"']+)["']/g)) {
    const coordinate = match[1]
    if (/(ads|admob|firebase|analytics|crashlytics|billing|location|maps|vpn|accessibility|facebook|appsflyer|adjust)/i.test(coordinate)) {
      matches.push(coordinate)
    }
  }
  return unique(matches).sort()
}

function countPossibleSecrets(text) {
  if (text === undefined) return 0
  const patterns = [
    /\b(?:storePassword|keyPassword|apiKey|client_secret|secret_key)\s*[:=]\s*["']?([^\s"'#]+)/gi,
    /(?:AIza[0-9A-Za-z_-]{30,}|sk-[A-Za-z0-9_-]{20,})/g,
  ]
  return patterns.reduce((total, pattern) => total + [...text.matchAll(pattern)].length, 0)
}

function run(command, args) {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 256 * 1024,
    })
    return {
      available: result.error === undefined && result.status === 0,
      exitCode: result.status,
      output: [result.stdout, result.stderr].filter(Boolean).join('\n').trim().slice(0, 1200),
      error: result.error?.code,
    }
  } catch (error) {
    return { available: false, error: error?.code ?? 'SPAWN_FAILED' }
  }
}

async function inspectEnvironment() {
  const sdkRoot = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME
  const java = run(process.platform === 'win32' ? 'java.exe' : 'java', ['-version'])
  const sdk = {
    configured: Boolean(sdkRoot), pathExists: false, platforms: [], buildTools: [],
    adb: { available: false },
  }
  if (sdkRoot) {
    try { sdk.pathExists = (await stat(sdkRoot)).isDirectory() } catch {}
    if (sdk.pathExists) {
      for (const [folder, key] of [['platforms', 'platforms'], ['build-tools', 'buildTools']]) {
        try {
          sdk[key] = (await readdir(join(sdkRoot, folder), { withFileTypes: true }))
            .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
        } catch {}
      }
      const adbPath = join(sdkRoot, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
      sdk.adb = run(adbPath, ['version'])
      if (sdk.adb.available) {
        const devices = run(adbPath, ['devices', '-l'])
        const rows = devices.output.split(/\r?\n/).slice(1).filter(line => line.trim())
        sdk.adb.devices = rows.map(line => {
          const parts = line.trim().split(/\s+/)
          return { serial: parts[0], state: parts[1] }
        })
      }
    }
  } else {
    sdk.adb = run(process.platform === 'win32' ? 'adb.exe' : 'adb', ['version'])
  }
  return {
    java: { available: java.available, output: java.output, error: java.error },
    androidSdk: sdk,
    noEmulator: true,
    note: 'This audit does not start, install, or require an Android emulator.',
  }
}

async function audit(root, includeEnvironment) {
  const rootInfo = await stat(root)
  if (!rootInfo.isDirectory()) throw new Error('--root is not a directory')
  const inventory = await walk(root)
  const relativePath = path => relative(root, path).split(sep).join('/')
  const byName = name => inventory.files.filter(path => basename(path) === name)
  const buildPaths = inventory.files.filter(path => BUILD_FILES.has(basename(path)))
  const settingsPaths = inventory.files.filter(path => SETTINGS_FILES.has(basename(path)))
  const manifestPaths = inventory.files.filter(path => basename(path) === 'AndroidManifest.xml')
  const wrapperPropsPaths = inventory.files.filter(path => basename(path) === 'gradle-wrapper.properties')
  const versionCatalogPaths = inventory.files.filter(path => basename(path) === 'libs.versions.toml')
  const buildTexts = await Promise.all(buildPaths.map(readText))
  const settingsTexts = await Promise.all(settingsPaths.map(readText))
  const wrapperTexts = await Promise.all(wrapperPropsPaths.map(readText))
  const catalogTexts = await Promise.all(versionCatalogPaths.map(readText))
  const wrapperVersion = firstMatch(wrapperTexts.filter(Boolean).join('\n'), [
    /distributionUrl\s*=.*?gradle-([0-9][A-Za-z0-9.+-]*)-(?:all|bin)\.zip/i,
  ])
  const catalog = parseVersionCatalog(catalogTexts.filter(Boolean).join('\n'))
  const gradleText = [...buildTexts, ...settingsTexts].filter(Boolean).join('\n')
  const agp = pluginVersion(gradleText, 'com.android.application')
    ?? pluginVersion(gradleText, 'com.android.library')
    ?? firstMatch(gradleText, [/com\.android\.tools\.build:gradle:([0-9][A-Za-z0-9.+-]*)/])
    ?? catalog.plugins['com.android.application']
    ?? catalog.plugins['com.android.library']
  const kotlin = pluginVersion(gradleText, 'org.jetbrains.kotlin.android')
    ?? pluginVersion(gradleText, 'org.jetbrains.kotlin.jvm')
    ?? firstMatch(gradleText, [/org\.jetbrains\.kotlin:kotlin-gradle-plugin:([0-9][A-Za-z0-9.+-]*)/])
    ?? catalog.plugins['org.jetbrains.kotlin.android']
    ?? catalog.plugins['org.jetbrains.kotlin.jvm']

  const modules = []
  for (let index = 0; index < buildPaths.length; index += 1) {
    const path = buildPaths[index]
    const text = buildTexts[index] ?? ''
    const relativeDir = relativePath(dirname(path)) || '.'
    const expectedManifest = relativeDir === '.' ? 'src/main/AndroidManifest.xml' : relativeDir + '/src/main/AndroidManifest.xml'
    const manifestPath = manifestPaths.find(item => relativePath(item) === expectedManifest)
    const manifest = manifestPath ? parseManifest(await readText(manifestPath)) : undefined
    const declaresAndroidPlugin = /com\.android\.(?:application|library|dynamic-feature)|com\.android\.tools\.build:gradle/.test(text)
    const isConventionOrRootDeclaration = /\bapply\s+false\b/.test(text) && manifest === undefined
    const isAndroid = (declaresAndroidPlugin && !isConventionOrRootDeclaration) || manifest !== undefined
    if (!isAndroid) continue
    modules.push({
      path: relativeDir,
      type: /com\.android\.application/.test(text) ? 'application'
        : /com\.android\.dynamic-feature/.test(text) ? 'dynamic-feature'
          : /com\.android\.library/.test(text) ? 'library' : 'android-module',
      namespace: dslValue(text, 'namespace'),
      applicationId: dslValue(text, 'applicationId'),
      compileSdk: dslValue(text, 'compileSdk') ?? dslValue(text, 'compileSdkVersion'),
      minSdk: dslValue(text, 'minSdk') ?? dslValue(text, 'minSdkVersion'),
      targetSdk: dslValue(text, 'targetSdk') ?? dslValue(text, 'targetSdkVersion'),
      versionCode: dslValue(text, 'versionCode'),
      versionName: dslValue(text, 'versionName'),
      manifest: manifest ? { path: relativePath(manifestPath), ...manifest } : undefined,
      dependencyHints: dependencyHints(text),
      hasUnitTests: inventory.files.some(file => relativePath(file).startsWith(relativeDir + '/src/test/')),
      hasInstrumentedTests: inventory.files.some(file => relativePath(file).startsWith(relativeDir + '/src/androidTest/')),
    })
  }

  const wrappers = inventory.files.filter(path => /(^|\/)gradlew(?:\.bat)?$/.test(relativePath(path))).map(relativePath)
  const signingFiles = inventory.files.filter(path => /\.(?:jks|keystore|p12|pfx)$/i.test(path)).map(relativePath)
  const manifests = []
  for (const path of manifestPaths) {
    const manifest = parseManifest(await readText(path))
    if (manifest !== undefined) manifests.push({ path: relativePath(path), ...manifest })
  }
  const settingsTextsForSecrets = await Promise.all(
    inventory.files.filter(path => /(?:gradle\.properties|local\.properties)$/i.test(path)).map(readText),
  )
  const secretHints = countPossibleSecrets(
    gradleText + '\n' + settingsTextsForSecrets.filter(Boolean).join('\n'),
  )
  const fileCounts = {
    kotlin: inventory.files.filter(path => extname(path) === '.kt').length,
    java: inventory.files.filter(path => extname(path) === '.java').length,
    xml: inventory.files.filter(path => extname(path) === '.xml').length,
    resources: inventory.files.filter(path => /\/src\/(?:main\/)?res\//.test(relativePath(path))).length,
    assets: inventory.files.filter(path => /\/src\/(?:main\/)?assets\//.test(relativePath(path))).length,
    unitTestFiles: inventory.files.filter(path => /\/src\/test\//.test(relativePath(path))).length,
    deviceTestFiles: inventory.files.filter(path => /\/src\/androidTest\//.test(relativePath(path))).length,
  }
  const projectDetected = buildPaths.length > 0 && (modules.length > 0 || manifestPaths.length > 0)
  const partialDetected = !projectDetected && (
    manifestPaths.length > 0 || inventory.files.some(path => /(^|\/)gradlew(?:\.bat)?$/.test(relativePath(path)))
  )
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    root,
    status: projectDetected ? 'android-gradle-project' : partialDetected ? 'partial-android-project' : 'not-detected',
    inventory: {
      filesScanned: inventory.files.length,
      truncated: inventory.truncated,
      buildFiles: buildPaths.map(relativePath),
      settingsFiles: settingsPaths.map(relativePath),
      wrapperScripts: wrappers,
      wrapperProperties: wrapperPropsPaths.map(relativePath),
      versionCatalogs: versionCatalogPaths.map(relativePath),
      manifests: manifestPaths.map(relativePath),
      localPropertiesPresent: byName('local.properties').length > 0,
      moduleCount: modules.length,
      fileCounts,
    },
    toolchain: {
      gradleWrapperVersion: wrapperVersion,
      androidGradlePluginVersion: agp,
      kotlinPluginVersion: kotlin,
      detectedFrom: 'static project files; unresolved aliases and generated or merged values may require Gradle model inspection',
    },
    modules,
    manifests,
    releaseSignals: {
      signingConfigDeclared: /\bsigningConfig\b/.test(gradleText),
      signingMaterialFiles: signingFiles,
      secretLikeAssignmentsDetected: secretHints,
      note: 'Secret values are never included. Keep keystores and passwords out of source control; verify signing identity separately.',
    },
    dependencyHints: unique(modules.flatMap(module => module.dependencyHints)).sort(),
    limitations: [
      'This is a read-only static inventory, not a Gradle sync or build.',
      'Only source manifests are inspected; merged manifests and transitive SDK manifests require Gradle dependency and manifest processing.',
      'Version-catalog aliases and convention plugins may leave some versions unresolved.',
      'No runtime, performance, accessibility, policy, or release-signing verdict is implied by this report.',
    ],
  }
  if (includeEnvironment) report.environment = await inspectEnvironment()
  return report
}

function renderMarkdown(report) {
  const lines = [
    '# Android project audit', '',
    '- Status: ' + report.status,
    '- Files scanned: ' + report.inventory.filesScanned + (report.inventory.truncated ? ' (scan limit reached)' : ''),
    '- Android modules: ' + report.inventory.moduleCount,
    '- Gradle Wrapper: ' + (report.toolchain.gradleWrapperVersion ?? 'not detected'),
    '- Android Gradle Plugin: ' + (report.toolchain.androidGradlePluginVersion ?? 'not resolved statically'),
    '- Kotlin plugin: ' + (report.toolchain.kotlinPluginVersion ?? 'not resolved statically'),
    '', '## Modules',
  ]
  if (report.modules.length === 0) lines.push('- No Android Gradle module was identified.')
  for (const module of report.modules) {
    lines.push(
      '', '### ' + module.path + ' (' + module.type + ')',
      '- Namespace: ' + (module.namespace ?? 'not detected'),
      '- Application ID: ' + (module.applicationId ?? module.manifest?.package ?? 'not detected'),
      '- SDK: compile ' + (module.compileSdk ?? 'unknown') + ', min ' + (module.minSdk ?? module.manifest?.minSdk ?? 'unknown') + ', target ' + (module.targetSdk ?? module.manifest?.targetSdk ?? 'unknown'),
      '- Version: code ' + (module.versionCode ?? module.manifest?.versionCode ?? 'unknown') + ', name ' + (module.versionName ?? module.manifest?.versionName ?? 'unknown'),
      '- Tests: unit ' + (module.hasUnitTests ? 'present' : 'not detected') + ', device ' + (module.hasInstrumentedTests ? 'present' : 'not detected'),
    )
    if (module.manifest?.permissions?.length) lines.push('- Permissions: ' + module.manifest.permissions.join(', '))
    if (module.dependencyHints.length) lines.push('- Relevant dependency hints: ' + module.dependencyHints.join(', '))
  }
  lines.push('', '## Static release signals')
  lines.push('- Gradle wrapper scripts: ' + (report.inventory.wrapperScripts.join(', ') || 'not found'))
  lines.push('- Signing config declared: ' + (report.releaseSignals.signingConfigDeclared ? 'yes' : 'not detected'))
  lines.push('- Keystore-like files: ' + (report.releaseSignals.signingMaterialFiles.join(', ') || 'none found'))
  lines.push('- Possible secret assignments: ' + report.releaseSignals.secretLikeAssignmentsDetected + ' (values redacted)')
  lines.push('', '## File inventory')
  for (const [key, value] of Object.entries(report.inventory.fileCounts)) lines.push('- ' + key + ': ' + value)
  if (report.environment) {
    lines.push('', '## Local Android toolchain')
    lines.push('- Java: ' + (report.environment.java.available ? report.environment.java.output.split('\n')[0] : 'not detected'))
    lines.push('- Android SDK: ' + (report.environment.androidSdk.pathExists ? 'found' : 'not configured or path missing'))
    lines.push('- SDK platforms: ' + (report.environment.androidSdk.platforms.join(', ') || 'not detected'))
    lines.push('- Build tools: ' + (report.environment.androidSdk.buildTools.join(', ') || 'not detected'))
    lines.push('- ADB: ' + (report.environment.androidSdk.adb.available ? 'available' : 'not detected'))
    for (const device of report.environment.androidSdk.adb.devices ?? []) lines.push('- Device ' + device.serial + ': ' + device.state)
    lines.push('- Emulator: not used or required')
  }
  lines.push('', '## Limitations')
  for (const limitation of report.limitations) lines.push('- ' + limitation)
  return lines.join('\n')
}

function printHelp() {
  process.stdout.write([
    'Read-only Android project audit', '',
    'Usage: node audit-android-project.mjs [--root DIR] [--format markdown|json] [--environment]', '',
    'The scanner never edits the project, executes Gradle, installs SDK components,',
    'uploads files, or starts an emulator. --environment performs short version and',
    'device queries using Java and ADB only.', '',
  ].join('\n'))
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) { printHelp(); return }
  const report = await audit(options.root, options.environment)
  process.stdout.write(options.format === 'json'
    ? JSON.stringify(report, null, 2) + '\n'
    : renderMarkdown(report) + '\n')
  if (report.status === 'not-detected') process.exitCode = 2
}

main().catch(error => {
  process.stderr.write('android-project-audit: ' + (error?.message ?? String(error)) + '\n')
  process.exitCode = 1
})
