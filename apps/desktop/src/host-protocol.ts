/** Trust-boundary helpers shared by the desktop shell and its tests. */

export interface DesktopHostReady {
  readonly type: 'ready'
  readonly url: string
  readonly cwd?: string
  readonly nodeVersion: '24.23.0'
}

export interface DesktopHostFailure {
  readonly type: 'startup-error' | 'shutdown-error'
  readonly message: string
}

export interface DesktopHostStopped {
  readonly type: 'stopped'
}

export type DesktopHostMessage = DesktopHostReady | DesktopHostFailure | DesktopHostStopped

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Accept only the exact loopback origin produced by the desktop host. */
export function parseDesktopHostMessage(value: unknown): DesktopHostMessage | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined
  if (value.type === 'ready') {
    if (typeof value.url !== 'string') return undefined
    let url: URL
    try {
      url = new URL(value.url)
    } catch {
      return undefined
    }
    if (value.nodeVersion !== '24.23.0') return undefined
    if (url.protocol !== 'http:'
      || url.hostname !== '127.0.0.1'
      || url.username !== ''
      || url.password !== ''
      || url.port === ''
      || !Number.isInteger(Number(url.port))
      || Number(url.port) < 1
      || Number(url.port) > 65535
      || url.pathname !== '/'
      || url.search !== ''
      || url.hash !== '') return undefined
    return {
      type: 'ready',
      url: url.toString(),
      nodeVersion: '24.23.0',
      ...typeof value.cwd === 'string' ? { cwd: value.cwd } : {},
    }
  }
  if (value.type === 'startup-error' || value.type === 'shutdown-error') {
    return typeof value.message === 'string' && value.message.length > 0
      ? { type: value.type, message: value.message.slice(0, 8000) }
      : undefined
  }
  if (value.type === 'stopped') return { type: 'stopped' }
  return undefined
}

/** Navigation may remain in the local app origin; external links leave the window. */
export function isSameOriginNavigation(candidate: string, appOrigin: string): boolean {
  try {
    return new URL(candidate).origin === new URL(appOrigin).origin
  } catch {
    return false
  }
}

/** Resolve the fixed loopback URL from a valid port. */
export function desktopLoopbackUrl(port: number): string {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError('desktop host port must be an integer from 1 to 65535')
  }
  return `http://127.0.0.1:${String(port)}/`
}
