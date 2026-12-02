/**
 * Fetch the stock Node.js runtime used by the local DSH host.
 *
 * The DSH host uses native Node addons (including node-pty). Keeping it on
 * official Node avoids Electron's distinct native-module ABI.
 */
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, mkdir, rename, rm, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { spawnSync } from 'node:child_process'

export const NODE_VERSION = '24.23.0'
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPOSITORY_ROOT = resolve(SCRIPT_DIR, '../../..')
const CACHE_ROOT = join(REPOSITORY_ROOT, '.cache')
const NODE_ARCHIVE_SHA256 = {
  x64: '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772',
  arm64: 'aae1d7736df4f9ba8d29aa4e15690b067f3444d19c1988ffddc9edfa7e9fc348',
}

function assertTarget(platform, arch) {
  if (platform !== 'win32' || !['x64', 'arm64'].includes(arch)) {
    throw new Error('The bundled host runtime currently supports Windows x64 and arm64 only.')
  }
}

function quotePowerShell(value) {
  return "'" + value.replaceAll("'", "''") + "'"
}

async function hashFile(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function downloadArchive(url, target) {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok || response.body === null) {
    throw new Error('Node.js download failed: HTTP ' + response.status + ' from ' + url)
  }
  const temporary = target + '.partial'
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary, { flags: 'w' }))
    const info = await stat(temporary)
    if (info.size < 10 * 1024 * 1024) {
      throw new Error('Node.js archive is unexpectedly small (' + String(info.size) + ' bytes)')
    }
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

function verifyRuntime(executable) {
  const result = spawnSync(executable, ['--version'], {
    encoding: 'utf8',
    windowsHide: true,
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0 || result.stdout.trim() !== 'v' + NODE_VERSION) {
    throw new Error('Bundled Node runtime reported ' + String(result.stdout).trim() + '; expected v' + NODE_VERSION)
  }
}

export async function ensureNodeRuntime(platform = process.platform, arch = process.arch) {
  if (process.versions.node !== NODE_VERSION) {
    throw new Error('Desktop dependencies must be installed and built with Node.js ' + NODE_VERSION + '. Current Node.js is ' + process.versions.node + '. This keeps node-pty and other native addons on the same ABI as the bundled host.')
  }
  assertTarget(platform, arch)
  const target = 'node-v' + NODE_VERSION + '-win-' + arch
  const cacheDirectory = join(CACHE_ROOT, target)
  const runtimeRoot = join(cacheDirectory, target)
  const executable = join(runtimeRoot, 'node.exe')

  try {
    await stat(executable)
    verifyRuntime(executable)
    return { version: NODE_VERSION, arch, root: runtimeRoot, executable }
  } catch {
    // Missing or invalid cached runtime is re-extracted from the pinned archive.
  }

  await mkdir(CACHE_ROOT, { recursive: true })
  const archive = join(CACHE_ROOT, target + '.zip')
  const expectedHash = NODE_ARCHIVE_SHA256[arch]
  const url = 'https://nodejs.org/dist/v' + NODE_VERSION + '/' + target + '.zip'
  let archiveReady = false
  try {
    await stat(archive)
    archiveReady = true
  } catch {
    // Download below.
  }
  if (!archiveReady) {
    process.stdout.write('[desktop] Downloading Node.js ' + NODE_VERSION + ' for win-' + arch + '\n')
    await downloadArchive(url, archive)
  }

  const actualHash = await hashFile(archive)
  if (actualHash !== expectedHash) {
    await rm(archive, { force: true })
    throw new Error('Node.js archive SHA-256 mismatch. The archive was discarded.')
  }

  await rm(cacheDirectory, { recursive: true, force: true })
  await mkdir(cacheDirectory, { recursive: true })
  const command = 'Expand-Archive -LiteralPath ' + quotePowerShell(archive)
    + ' -DestinationPath ' + quotePowerShell(cacheDirectory) + ' -Force'
  const extracted = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
  })
  if (extracted.error !== undefined) throw extracted.error
  if (extracted.status !== 0) {
    await rm(cacheDirectory, { recursive: true, force: true })
    throw new Error('Could not extract the verified Node.js runtime.')
  }

  await stat(executable)
  verifyRuntime(executable)
  return { version: NODE_VERSION, arch, root: runtimeRoot, executable }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureNodeRuntime().then(result => {
    process.stdout.write('[desktop] Verified stock Node.js runtime: ' + result.executable + '\n')
  }).catch(error => {
    process.stderr.write('[desktop] ' + (error instanceof Error ? error.message : String(error)) + '\n')
    process.exitCode = 1
  })
}
