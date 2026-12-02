#!/usr/bin/env node
import { access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { ensureElectronRuntime, REPOSITORY_ROOT } from './electron-runtime.mjs'
import { ensureNodeRuntime } from './node-runtime.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const APP_DIR = resolve(SCRIPT_DIR, '..')
const REQUIRED = [
  join(APP_DIR, 'dist', 'main.js'),
  join(REPOSITORY_ROOT, 'apps', 'cli', 'lib', 'desktop-host.js'),
]

async function main() {
  for (const file of REQUIRED) {
    try {
      await access(file, constants.R_OK)
    } catch {
      throw new Error('Missing build artifact: ' + file + '. Run "pnpm run build" and "pnpm --filter @deepseek-ai/dsh-desktop build" first.')
    }
  }
  const [runtime, nodeRuntime] = await Promise.all([
    ensureElectronRuntime(),
    ensureNodeRuntime(),
  ])
  const child = spawn(runtime.executable, [APP_DIR], {
    cwd: REPOSITORY_ROOT,
    env: { ...process.env, DSH_DESKTOP_NODE_EXECUTABLE: nodeRuntime.executable },
    stdio: 'inherit',
    windowsHide: false,
  })
  child.once('error', error => {
    process.stderr.write('[desktop] Could not start Electron: ' + error.message + '\n')
    process.exitCode = 1
  })
  child.once('exit', (code, signal) => {
    process.exitCode = code ?? 1
  })
}

main().catch(error => {
  process.stderr.write('[desktop] ' + (error instanceof Error ? error.message : String(error)) + '\n')
  process.exitCode = 1
})
