/**
 * Native Electron shell for the existing DeepSeek Harness Web IDE.
 *
 * The renderer is deliberately unprivileged. The existing dsh web profile
 * runs in a standalone stock Node child process, listens on an ephemeral
 * loopback port, and exposes only the existing same-origin Web UI.
 */
import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import { fork } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import {
  isSameOriginNavigation,
  parseDesktopHostMessage,
} from './host-protocol.ts'
import type {
  DesktopHostMessage,
  DesktopHostReady,
} from './host-protocol.ts'

interface HostChild {
  connected: boolean
  send(message: unknown, callback?: (error: Error | null) => void): boolean
  kill(): boolean
  on(event: 'message', listener: (message: unknown) => void): this
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this
  on(event: 'error', listener: (error: Error) => void): this
  stdout?: { on(event: 'data', listener: (chunk: Buffer | string) => void): void }
  stderr?: { on(event: 'data', listener: (chunk: Buffer | string) => void): void }
}

interface DesktopPreferences {
  version: 1
  workspace: string
}

const MAIN_FILE = fileURLToPath(import.meta.url)
const APP_ROOT = resolve(dirname(MAIN_FILE), '..')
const SPLASH_PATH = join(APP_ROOT, 'splash.html')
const PREFERENCE_VERSION = 1
const STARTUP_TIMEOUT_MS = 60_000
const SHUTDOWN_TIMEOUT_MS = 8_000
const require = createRequire(import.meta.url)

let mainWindow: BrowserWindow | undefined
let hostProcess: HostChild | undefined
let hostReady: DesktopHostReady | undefined
let allowQuit = false
let quitting = false
let currentWorkspace: string | undefined
let launchStartedAt = 0

function log(message: string, detail?: unknown): void {
  if (detail === undefined) process.stdout.write('[desktop] ' + message + '\n')
  else process.stdout.write('[desktop] ' + message + ' ' + String(detail) + '\n')
}

function preferencePath(): string {
  return join(app.getPath('userData'), 'desktop-preferences.json')
}

async function readPreferences(): Promise<DesktopPreferences | undefined> {
  try {
    const raw: unknown = JSON.parse(await readFile(preferencePath(), 'utf8'))
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
    const record = raw as Record<string, unknown>
    if (record.version !== PREFERENCE_VERSION || typeof record.workspace !== 'string') return undefined
    const info = await stat(record.workspace)
    return info.isDirectory()
      ? { version: PREFERENCE_VERSION, workspace: resolve(record.workspace) }
      : undefined
  } catch {
    return undefined
  }
}

async function savePreferences(workspace: string): Promise<void> {
  const target = preferencePath()
  const directory = dirname(target)
  await mkdir(directory, { recursive: true })
  const temporary = target + '.tmp-' + String(process.pid)
  await writeFile(temporary, JSON.stringify({
    version: PREFERENCE_VERSION,
    workspace,
  } satisfies DesktopPreferences, null, 2), { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, target)
}

async function chooseWorkspace(defaultPath?: string): Promise<string | undefined> {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a project folder',
    defaultPath,
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Open project',
  })
  if (result.canceled || result.filePaths.length === 0) return undefined
  const selected = resolve(result.filePaths[0])
  const info = await stat(selected)
  if (!info.isDirectory()) throw new Error('The selected project path is not a directory.')
  return selected
}

function desktopHostEntry(): string {
  const packagePath = require.resolve('@deepseek-ai/dsh/package.json')
  return join(dirname(packagePath), 'lib', 'desktop-host.js')
}

function hostNodeExecutable(): string {
  if (app.isPackaged) {
    const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
    if (resources === undefined) throw new Error('Electron did not expose its packaged resources directory.')
    return join(resources, 'node', 'node.exe')
  }
  const configured = process.env.DSH_DESKTOP_NODE_EXECUTABLE
  if (configured === undefined || configured.trim() === '') {
    throw new Error('The desktop Node runtime is not configured. Run the desktop launcher so it can download and verify Node.js.')
  }
  return resolve(configured)
}

function reportChildOutput(stream: 'stdout' | 'stderr', chunk: Buffer | string): void {
  const value = String(chunk).trimEnd()
  if (value !== '') log('host ' + stream + ':', value)
}

function startNodeHost(workspace: string): Promise<DesktopHostReady> {
  const startedAt = performance.now()
  const entry = desktopHostEntry()
  const nodeExecutable = hostNodeExecutable()
  const environment = { ...process.env, DSH_DESKTOP: '1' }
  delete environment.DSH_DESKTOP_NODE_EXECUTABLE
  delete environment.ELECTRON_RUN_AS_NODE
  log('starting stock Node host for', workspace)
  const child = fork(entry, [], {
    cwd: workspace,
    env: environment,
    execPath: nodeExecutable,
    execArgv: [],
    silent: true,
    serialization: 'json',
  }) as unknown as HostChild
  hostProcess = child
  child.stdout?.on('data', chunk => reportChildOutput('stdout', chunk))
  child.stderr?.on('data', chunk => reportChildOutput('stderr', chunk))

  return new Promise((resolveReady, rejectReady) => {
    let settled = false
    const finish = (error?: Error, ready?: DesktopHostReady): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (error !== undefined) rejectReady(error)
      else if (ready !== undefined) {
        log('host ready in', Math.round(performance.now() - startedAt) + ' ms')
        resolveReady(ready)
      } else rejectReady(new Error('Desktop host finished without a ready message.'))
    }
    const timeout = setTimeout(() => {
      finish(new Error('Desktop host did not become ready within 60 seconds.'))
      child.kill()
    }, STARTUP_TIMEOUT_MS)

    child.on('message', (raw: unknown) => {
      const message: DesktopHostMessage | undefined = parseDesktopHostMessage(raw)
      if (message === undefined) {
        log('ignored malformed host message')
        return
      }
      if (message.type === 'ready') {
        finish(undefined, message)
      } else if (message.type === 'startup-error') {
        finish(new Error(message.message))
      } else if (message.type === 'stopped') {
        finish(new Error('Desktop host stopped before startup completed.'))
      }
    })
    child.on('error', error => finish(error))
    child.on('exit', (code, signal) => {
      const status = code === null ? String(signal) : String(code)
      if (!settled) finish(new Error('Desktop host exited during startup (code/signal ' + status + ').'))
      else if (!quitting && hostProcess === child) {
        hostProcess = undefined
        hostReady = undefined
        void showHostFailure('The local coding host stopped unexpectedly (code/signal ' + status + ').')
      }
    })
  })
}

async function stopNodeHost(): Promise<void> {
  const child = hostProcess
  hostProcess = undefined
  hostReady = undefined
  if (child === undefined) return
  await new Promise<void>(resolveStop => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolveStop()
    }
    const timeout = setTimeout(() => {
      log('host did not stop gracefully; terminating Node child')
      child.kill()
      finish()
    }, SHUTDOWN_TIMEOUT_MS)
    child.on('exit', finish)
    try {
      if (!child.connected) {
        child.kill()
        finish()
      } else {
        // A false return only means the IPC write buffer is busy; the callback
        // is the authoritative delivery error. Keep the graceful timeout armed.
        child.send({ type: 'shutdown' }, error => {
          if (error === null) return
          log('could not send graceful host shutdown:', error.message)
          child.kill()
          finish()
        })
      }
    } catch (error) {
      log('could not request graceful host shutdown:', error)
      child.kill()
      finish()
    }
  })
}

async function showHostFailure(message: string): Promise<void> {
  if (quitting || mainWindow === undefined || mainWindow.isDestroyed()) return
  await dialog.showMessageBox(mainWindow, {
    type: 'error',
    title: 'DeepSeek Harness host error',
    message: 'The local development host could not continue.',
    detail: message,
    buttons: ['Quit'],
    defaultId: 0,
  })
  app.quit()
}

function installNavigationGuards(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('file://')) {
      try {
        if (resolve(fileURLToPath(url)) === resolve(SPLASH_PATH)) return
      } catch {
        // Malformed file URL: it is not the trusted static splash document.
      }
    }
    const origin = hostReady === undefined ? '' : new URL(hostReady.url).origin
    if (origin !== '' && isSameOriginNavigation(url, origin)) return
    event.preventDefault()
    void openExternal(url)
  })
  window.webContents.session.setPermissionRequestHandler((_contents, permission, callback) => {
    // The local IDE can copy selected code and paths. Clipboard reads, camera,
    // microphone, geolocation, notifications and every other permission stay denied.
    callback(permission === 'clipboard-sanitized-write')
  })
  window.webContents.on('will-attach-webview', event => {
    event.preventDefault()
  })
}

async function openExternal(url: string): Promise<void> {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      log('blocked unsupported external URL scheme', parsed.protocol)
      return
    }
    await shell.openExternal(parsed.toString())
  } catch (error) {
    log('could not open external URL', error)
  }
}

async function loadSplash(message: string): Promise<void> {
  const window = mainWindow
  if (window === undefined || window.isDestroyed()) return
  await window.loadFile(SPLASH_PATH)
  await window.webContents.executeJavaScript(
    'document.getElementById("status").textContent = ' + JSON.stringify(message) + ';',
  )
}

async function connectWorkspace(workspace: string): Promise<void> {
  currentWorkspace = workspace
  await savePreferences(workspace)
  await loadSplash('Opening your project and starting the local coding engine…')
  const ready = await startUtilityHost(workspace)
  hostReady = ready
  const window = mainWindow
  if (window === undefined || window.isDestroyed()) {
    await stopNodeHost()
    return
  }
  await window.loadURL(ready.url)
  window.show()
  log('workspace visible after', Math.round(performance.now() - launchStartedAt) + ' ms')
}

async function selectInitialWorkspace(): Promise<string | undefined> {
  const saved = await readPreferences()
  if (saved !== undefined) return saved.workspace
  return chooseWorkspace(app.getPath('documents'))
}

async function openAnotherWorkspace(): Promise<void> {
  const next = await chooseWorkspace(currentWorkspace)
  if (next === undefined || next === currentWorkspace) return
  const result = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Switch project',
    message: 'Restart the local coding host with this project?',
    detail: 'The current host will stop before the new project opens. Session history is stored separately and will remain on this device.',
    buttons: ['Cancel', 'Switch project'],
    defaultId: 1,
    cancelId: 0,
  })
  if (result.response !== 1) return
  await stopNodeHost()
  await connectWorkspace(next)
}

function installMenu(): void {
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'Open Project…', accelerator: 'CmdOrCtrl+O', click: () => { void openAnotherWorkspace().catch(showHostFailure) } },
        { type: 'separator' },
        { role: 'quit', label: 'Quit DeepSeek Harness' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'DeepSeek Harness on GitHub',
          click: () => { void openExternal('https://github.com/mdr77m-star/deepseek-harness') },
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1050,
    minHeight: 680,
    show: false,
    backgroundColor: '#10141c',
    title: 'DeepSeek Harness',
    autoHideMenuBar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: true,
    },
  })
  installNavigationGuards(window)
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => { mainWindow = undefined })
  return window
}

async function bootDesktop(): Promise<void> {
  launchStartedAt = performance.now()
  app.setName('DeepSeek Harness')
  if (process.platform === 'win32') app.setAppUserModelId('com.deepseekai.harness')
  const window = createMainWindow()
  mainWindow = window
  await window.loadFile(SPLASH_PATH)
  installMenu()
  const workspace = await selectInitialWorkspace()
  if (workspace === undefined) {
    app.quit()
    return
  }
  await connectWorkspace(workspace)
}

app.on('before-quit', (event: { preventDefault(): void }) => {
  if (allowQuit) return
  event.preventDefault()
  if (quitting) return
  quitting = true
  void stopNodeHost().finally(() => {
    allowQuit = true
    app.quit()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const window = mainWindow
    if (window === undefined || window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  void app.whenReady().then(bootDesktop).catch(async (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    log('startup failed:', message)
    if (!quitting) await showHostFailure(message)
    app.quit()
  })
}
