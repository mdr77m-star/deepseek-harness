# DeepSeek Harness Desktop

The desktop app is a native Electron shell around the existing DeepSeek Harness Web IDE. It reuses the repository's existing browser UI, agent presets, sessions, workspaces, tools and host API instead of maintaining a second implementation of those features.

## Architecture

- **Electron main process** owns the native window, folder chooser, menu, external-link routing and app lifecycle.
- **Stock Node child process** runs the existing dsh web profile using the pinned official Node 24.23.0 runtime. The host binds only to 127.0.0.1 on an OS-selected port and reports its URL over the standard child-process IPC channel. This preserves the Node ABI expected by native dependencies such as node-pty.
- **Renderer** loads the same-origin local Web UI. It has no Node integration, uses context isolation and Chromium sandboxing, and has no preload bridge.
- **Host shutdown** is requested over IPC and waits for the existing profile's graceful process shutdown. A bounded timeout terminates the child only if graceful disposal does not finish.
- **Project selection** changes the host working directory. Session history and user settings stay in the normal DSH home directory, separate from the selected project.

The renderer trusts only the exact loopback URL received from the isolated host. Other navigation is denied in the application window; external HTTP(S) links open in the system browser. Permission prompts are denied except for clipboard writes initiated by the local UI.

## Development

Requirements: Windows x64, Node.js 24.23.0 exactly, pnpm 11.7.0 and the normal repository build prerequisites. Install dependencies and build with Node 24.23.0 so native addons such as node-pty match the bundled host runtime.

~~~powershell
pnpm install
pnpm run desktop:dev
~~~

The first run downloads the pinned Electron 45.6.0 Windows runtime into the ignored .cache directory, builds the existing host and Web frontend, builds the desktop main process, then starts the native window. A project folder is requested on first launch.

To rebuild the desktop shell after changing its main-process code:

~~~powershell
pnpm --filter @deepseek-ai/dsh-desktop run build
~~~

## Portable Windows build

~~~powershell
pnpm install
pnpm run desktop:package:win
~~~

The build produces:

**dist-desktop/win32-x64/DeepSeek-Harness-win32-x64.zip**

Extract the archive and run **DeepSeek Harness.exe**. The output is a portable, unsigned build; it is not an MSI installer. Code signing, SmartScreen reputation, an installer, automatic updates and release notarization/signing are not included in this first desktop increment.

## Performance and diagnostics

The main process records the time to host readiness and the time until the project UI is visible. These are local diagnostic timings; no telemetry is uploaded. Startup depends on the selected model provider, workspace, operating system, first-run Electron extraction and project size. No global fastest-in-the-world claim is made without repeatable comparisons.

The shell intentionally adds no Monaco or other heavyweight editor dependency. The existing UI already owns the conversation, workspace browser, tools and terminal interactions. A full multi-tab source editor with language services, diff/merge UI and an Android Gradle task panel is a separate workstation increment, not something this shell pretends to provide.

## Platform support

The first portable packaging target is Windows x64, matching the initial development machine target. The initial desktop runtime and packaging target is Windows x64. macOS/Linux packaging and tests have not been verified by this increment.
