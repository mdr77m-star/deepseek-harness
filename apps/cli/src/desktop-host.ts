/**
 * Standalone Node child-process entry for the desktop shell.
 *
 * The host deliberately runs on the stock Node ABI, not Electron's embedded
 * Node ABI, because the DSH runtime contains native addons such as node-pty.
 */
import type { Context } from '@deepseek-ai/cordis'
import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from './profile-boot.ts'

interface ParentProcess {
  connected: boolean
  send(message: unknown): boolean
  on(event: 'message', listener: (message: unknown) => void): this
  disconnect(): void
}

interface HostCommand {
  type?: unknown
}

function parentProcess(): ParentProcess {
  const parent = process as NodeJS.Process & Partial<ParentProcess>
  if (typeof parent.send !== 'function'
    || typeof parent.disconnect !== 'function'
    || parent.connected !== true) {
    throw new Error('desktop host must be started by the desktop parent process')
  }
  return parent as ParentProcess
}

function isStopCommand(value: unknown): value is HostCommand {
  return typeof value === 'object' && value !== null
    && (value as HostCommand).type === 'shutdown'
}

function send(parent: ParentProcess, message: unknown): void {
  if (!parent.connected) return
  try {
    parent.send(message)
  } catch {
    // The parent may have exited while startup or graceful shutdown was running.
  }
}

async function main(): Promise<void> {
  const parent = parentProcess()
  let shuttingDown = false
  let stopRequested = false
  let shutdown: (() => Promise<void>) | undefined

  const requestShutdown = (): void => {
    if (shutdown === undefined) {
      stopRequested = true
      return
    }
    if (shuttingDown) return
    shuttingDown = true
    void shutdown().catch((error: unknown) => {
      send(parent, {
        type: 'shutdown-error',
        message: error instanceof Error ? error.message : String(error),
      })
      process.exitCode = 1
    }).finally(() => {
      send(parent, { type: 'stopped' })
      if (parent.connected) parent.disconnect()
    })
  }

  parent.on('message', (message) => {
    if (isStopCommand(message)) requestShutdown()
  })

  try {
    const host = await runProfile({
      environment: loadLayeredEnv('dsh'),
      profile: 'web',
      patchFiles: [],
      args: ['--host', '127.0.0.1', '--port', '0', '--no-open'],
    })
    shutdown = async () => { await host.shutdown.shutdown(0) }

    if (stopRequested) {
      requestShutdown()
      return
    }

    const server = host.ctx.webServer
    if (server.host !== '127.0.0.1' || server.port < 1 || server.port > 65535) {
      throw new Error('desktop host did not bind a valid loopback port')
    }
    send(parent, {
      type: 'ready',
      url: `http://127.0.0.1:${String(server.port)}/`,
      cwd: process.cwd(),
      nodeVersion: process.versions.node,
    })
  } catch (error) {
    send(parent, {
      type: 'startup-error',
      message: error instanceof Error ? error.message : String(error),
    })
    if (parent.connected) parent.disconnect()
    process.exitCode = 1
  }
}

void main()
