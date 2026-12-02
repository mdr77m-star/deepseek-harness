/**
 * Electron utility-process entry for the desktop shell.
 *
 * The host owns the existing Web profile and listens only on loopback with an
 * OS-selected port. The parent receives the ready URL over the utility-process
 * message port; shutdown is an explicit graceful message, not a forced kill.
 */
import type { Context } from '@deepseek-ai/cordis'
import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from './profile-boot.ts'

interface ParentPort {
  postMessage(message: unknown): void
  on(event: 'message', listener: (event: { data: unknown }) => void): this
  close(): void
}

interface HostCommand {
  type?: unknown
}

function parentPortOfProcess(): ParentPort {
  const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
  if (parentPort === undefined) {
    throw new Error('desktop host must be started by Electron utilityProcess')
  }
  return parentPort
}

function isStopCommand(value: unknown): value is HostCommand {
  return typeof value === 'object' && value !== null
    && (value as HostCommand).type === 'shutdown'
}

async function main(): Promise<void> {
  const parent = parentPortOfProcess()
  let shuttingDown = false
  let shutdown: (() => Promise<void>) | undefined

  parent.on('message', (event) => {
    if (!isStopCommand(event.data) || shutdown === undefined || shuttingDown) return
    shuttingDown = true
    void shutdown().catch((error: unknown) => {
      parent.postMessage({
        type: 'shutdown-error',
        message: error instanceof Error ? error.message : String(error),
      })
      process.exitCode = 1
    }).finally(() => {
      parent.postMessage({ type: 'stopped' })
      parent.close()
    })
  })

  try {
    const host = await runProfile({
      environment: loadLayeredEnv('dsh'),
      profile: 'web',
      patchFiles: [],
      args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
    })
    shutdown = async () => { await host.shutdown.shutdown(0) }
    const server = host.ctx.webServer
    if (server.host !== '127.0.0.1' || server.port < 1 || server.port > 65535) {
      throw new Error('desktop host did not bind a valid loopback port')
    }
    parent.postMessage({
      type: 'ready',
      url: `http://127.0.0.1:${String(server.port)}/`,
      cwd: process.cwd(),
    })
  } catch (error) {
    parent.postMessage({
      type: 'startup-error',
      message: error instanceof Error ? error.message : String(error),
    })
    parent.close()
    process.exitCode = 1
  }
}

void main()
