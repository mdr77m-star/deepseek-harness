/**
 * Download and cache a pinned Electron runtime without adding Electron's
 * multi-platform binary package to the workspace dependency graph.
 */
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { spawnSync } from 'node:child_process'

export const ELECTRON_VERSION = '45.6.0'
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
export const REPOSITORY_ROOT = resolve(SCRIPT_DIR, '../../..')
const CACHE_ROOT = join(REPOSITORY_ROOT, '.cache')
const ELECTRON_ARCHIVE_SHA256 = {
  x64: 'db3d574a51ccedc5b113002b364a9f5d89def2764dc42f9c3bbcf4fb49759ce9',
  arm64: '288806c8f5c58faa94ae76c2df8f607972d3a5125e25a929b0b8f9a6d9c1e04e',
}

function targetName(platform, arch) {
  const platformNames = { win32: 'win32', darwin: 'darwin', linux: 'linux' }
  const archNames = { x64: 'x64', arm64: 'arm64' }
  const os = platformNames[platform]
  const cpu = archNames[arch]
  if (os === undefined || cpu === undefined) {
    throw new Error('Unsupported Electron target: ' + platform + '-' + arch)
  }
  return 'electron-v' + ELECTRON_VERSION + '-' + os + '-' + cpu
}

function executableAt(root, platform) {
  if (platform === 'win32') return join(root, 'electron.exe')
  if (platform === 'darwin') return join(root, 'Electron.app', 'Contents', 'MacOS', 'Electron')
  return join(root, 'electron')
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: 'utf8',
    stdio: 'inherit',
    windowsHide: true,
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    throw new Error(command + ' failed with exit code ' + String(result.status ?? result.signal))
  }
}

async function sha256File(path) {
  const { createHash } = await import('node:crypto')
  const { createReadStream } = await import('node:fs')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function downloadArchive(url, destination) {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok || response.body === null) {
    throw new Error('Electron download failed: HTTP ' + response.status + ' from ' + url)
  }
  const temporary = destination + '.partial'
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary, { flags: 'w' }))
    const info = await stat(temporary)
    if (info.size < 10 * 1024 * 1024) {
      throw new Error('Electron archive is unexpectedly small (' + String(info.size) + ' bytes)')
    }
    await rename(temporary, destination)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

function quotePowerShell(value) {
  return "'" + value.replaceAll("'", "''") + "'"
}

async function extractArchive(archive, destination, platform) {
  const temporary = destination + '.extracting'
  await rm(temporary, { recursive: true, force: true })
  await mkdir(temporary, { recursive: true })
  if (platform === 'win32') {
    const command = 'Expand-Archive -LiteralPath ' + quotePowerShell(archive)
      + ' -DestinationPath ' + quotePowerShell(temporary) + ' -Force'
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command])
  } else {
    run('unzip', ['-q', '-o', archive, '-d', temporary])
  }
  await rm(destination, { recursive: true, force: true })
  await rename(temporary, destination)
  const executable = executableAt(destination, platform)
  await stat(executable)
  if (platform !== 'win32') await chmod(executable, 0o755)
}

export async function ensureElectronRuntime(platform = process.platform, arch = process.arch) {
  const target = targetName(platform, arch)
  const runtimeRoot = join(CACHE_ROOT, target)
  const executable = executableAt(runtimeRoot, platform)
  try {
    await stat(executable)
    return { platform, arch, target, root: runtimeRoot, executable }
  } catch {
    // A missing executable means the cache is absent or incomplete.
  }

  await mkdir(CACHE_ROOT, { recursive: true })
  const archive = join(CACHE_ROOT, target + '.zip')
  const downloadUrl = 'https://github.com/electron/electron/releases/download/v'
    + ELECTRON_VERSION + '/' + target + '.zip'
  try {
    await stat(archive)
  } catch {
    process.stdout.write('[desktop] Downloading Electron ' + ELECTRON_VERSION + ' for ' + platform + '-' + arch + '\n')
    await downloadArchive(downloadUrl, archive)
  }

  if (platform !== 'win32' || ELECTRON_ARCHIVE_SHA256[arch] === undefined) {
    throw new Error('A verified Electron release digest is not configured for this desktop target.')
  }
  const actualHash = await sha256File(archive)
  if (actualHash !== ELECTRON_ARCHIVE_SHA256[arch]) {
    await rm(archive, { force: true })
    throw new Error('Electron runtime archive SHA-256 mismatch. The archive was discarded.')
  }

  try {
    await extractArchive(archive, runtimeRoot, platform)
  } catch (error) {
    await rm(runtimeRoot, { recursive: true, force: true })
    await rm(archive, { force: true })
    throw new Error('Could not extract the official Electron runtime. Ensure unzip or PowerShell is available.', { cause: error })
  }
  return { platform, arch, target, root: runtimeRoot, executable }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureElectronRuntime().then(result => {
    process.stdout.write('[desktop] Electron runtime ready: ' + result.executable + '\n')
  }).catch(error => {
    process.stderr.write('[desktop] ' + (error instanceof Error ? error.message : String(error)) + '\n')
    process.exitCode = 1
  })
}
