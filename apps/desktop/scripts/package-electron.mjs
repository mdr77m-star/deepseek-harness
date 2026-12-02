#!/usr/bin/env node
import { access, cp, mkdir, rename, rm, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { ensureElectronRuntime, REPOSITORY_ROOT } from './electron-runtime.mjs'
import { ensureNodeRuntime } from './node-runtime.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const APP_DIR = resolve(SCRIPT_DIR, '..')
const OUTPUT_ROOT = join(REPOSITORY_ROOT, 'dist-desktop')

function parseArgs(argv) {
  const options = { platform: process.platform, arch: process.arch }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--platform') options.platform = argv[++index] ?? ''
    else if (argument === '--arch') options.arch = argv[++index] ?? ''
    else throw new Error('Unknown argument: ' + argument)
  }
  if (options.platform !== 'win32') {
    throw new Error('The portable packaging script currently supports Windows only. Build and verify other targets before adding them.')
  }
  if (!['x64', 'arm64'].includes(options.arch)) throw new Error('Windows architecture must be x64 or arm64.')
  return options
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: 'inherit',
    windowsHide: true,
    shell: false,
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) throw new Error(command + ' failed with exit code ' + String(result.status ?? result.signal))
}

function ps(value) {
  return "'" + value.replaceAll("'", "''") + "'"
}

async function assertBuild(files) {
  for (const file of files) {
    try { await access(file, constants.R_OK) } catch {
      throw new Error('Missing build artifact: ' + file + '. Run "pnpm run build" and "pnpm --filter @deepseek-ai/dsh-desktop build" first.')
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (process.platform !== 'win32') {
    throw new Error('Build the Windows portable package on Windows so native archive permissions and launcher behavior can be verified.')
  }
  const [runtime, nodeRuntime] = await Promise.all([
    ensureElectronRuntime(options.platform, options.arch),
    ensureNodeRuntime(options.platform, options.arch),
  ])
  const bundleDir = join(OUTPUT_ROOT, options.platform + '-' + options.arch)
  const appName = 'DeepSeek Harness'
  const portableFolder = 'DeepSeekHarness'
  const portableDir = join(bundleDir, portableFolder)
  const resourcesDir = join(portableDir, 'resources')
  const deployedAppDir = join(resourcesDir, 'app')
  const zipPath = join(bundleDir, 'DeepSeek-Harness-' + options.platform + '-' + options.arch + '.zip')

  await assertBuild([
    join(APP_DIR, 'dist', 'main.js'),
    join(APP_DIR, 'splash.html'),
    join(REPOSITORY_ROOT, 'apps', 'cli', 'lib', 'desktop-host.js'),
    join(nodeRuntime.root, 'node.exe'),
  ])
  await mkdir(bundleDir, { recursive: true })
  await rm(portableDir, { recursive: true, force: true })
  await rm(zipPath, { force: true })
  await cp(runtime.root, portableDir, { recursive: true, preserveTimestamps: true })
  await mkdir(resourcesDir, { recursive: true })
  await cp(nodeRuntime.root, join(resourcesDir, 'node'), { recursive: true, preserveTimestamps: true })

  const deployTarget = '"' + deployedAppDir.replaceAll('"', '\\"') + '"'
  const deploy = spawnSync('pnpm', [
    '--filter', '@deepseek-ai/dsh-desktop',
    'deploy', '--prod', deployTarget,
  ], {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
    stdio: 'inherit',
    windowsHide: true,
    shell: process.platform === 'win32',
  })
  if (deploy.error !== undefined) throw deploy.error
  if (deploy.status !== 0) {
    throw new Error('pnpm deploy failed. Verify pnpm 11 and built workspace packages.')
  }

  const electronExe = join(portableDir, 'electron.exe')
  const productExe = join(portableDir, appName + '.exe')
  await rename(electronExe, productExe)
  const command = 'Compress-Archive -Path ' + ps(join(portableDir, '*'))
    + ' -DestinationPath ' + ps(zipPath) + ' -CompressionLevel Optimal -Force'
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], REPOSITORY_ROOT)

  const [zipInfo, appInfo] = await Promise.all([stat(zipPath), stat(productExe)])
  process.stdout.write([
    '',
    'Portable desktop build created.',
    'Executable: ' + productExe,
    'Archive: ' + zipPath,
    'Archive size: ' + (zipInfo.size / (1024 * 1024)).toFixed(1) + ' MiB',
    'Executable size: ' + (appInfo.size / (1024 * 1024)).toFixed(1) + ' MiB',
    '',
    'This is an unsigned portable build. Code signing, SmartScreen reputation, installer UX and automatic updates are separate release steps.',
  ].join('\n') + '\n')
}

main().catch(error => {
  process.stderr.write('[desktop] ' + (error instanceof Error ? error.message : String(error)) + '\n')
  process.exitCode = 1
})
