# Native desktop workstation shell

The apps/desktop workspace adds an Electron main-process shell around the existing dsh web profile. The desktop intentionally reuses the existing Web IDE rather than duplicating the renderer, plugin graph, RPC contract or session runtime.

The main process launches apps/cli/lib/desktop-host.js with the bundled stock Node 24.23.0 executable in a standard child process. The DSH host includes native dependencies such as node-pty, and Electron documents that native addons require rebuilding for Electron's distinct ABI; using the official Node executable avoids silently loading Node-built addons into Electron's ABI. The host calls the existing runProfile for the web profile with an explicit loopback bind and OS-selected port, then sends a bounded ready/error protocol over standard Node child-process IPC. The Electron window loads that exact loopback URL only after validating the protocol message. Host working directory is the selected project; DSH home remains separate so session and settings storage survives changing projects.

The renderer is unprivileged: Node integration is disabled, context isolation and Chromium sandboxing are enabled, no preload bridge is installed, webview attachment is blocked, and external HTTP(S) navigation is delegated to the operating system browser. Host/API requests remain on the existing same-origin WebSocket/HTTP transport and its Host trust checks. The host itself binds to 127.0.0.1; no remote listener or unauthenticated LAN access is introduced.

First-run project selection and subsequent workspace choice are owned by the native main process. Switching projects stops the current host gracefully before starting another. App quit sends a shutdown message, waits for the existing CLI process-shutdown controller, and kills the Node child only after a bounded timeout. No project files are deleted by this lifecycle.

Electron is pinned to 45.6.0 for the native window. A separate official Node.js 24.23.0 Windows runtime is downloaded on demand into the ignored .cache directory and SHA-256 verified against the official Node release manifest. Desktop development and packaging require Node 24.23.0 for dependency installation/build as well, so node-pty and other native addons match the bundled host ABI. The initial portable packaging target is Windows x64 and uses pnpm deploy --prod to construct the app runtime closure.

The main process reports local host-ready and UI-visible timings. These are diagnostic samples, not a comparative benchmark and not a guarantee of best-in-world performance. Repeatable cold/warm startup, idle memory, active coding memory, CPU and project-open measurements are still required before performance tuning or claims.

## Current boundary

This increment provides a native desktop window, secure local host boundary, project-folder selection, app menu, external-browser handoff, graceful host lifecycle, Electron runtime acquisition, a Windows portable packaging path and focused protocol tests. It reuses the existing workspace/session UI and agent/terminal workflows.

It does not yet add a full multi-tab source editor, language servers, syntax-aware refactoring, editor diff/merge, a visual Gradle task panel, signed installer, automatic updates or verified macOS/Linux packaging. The workspace browser is a project/session browser, not a promise of an Android Studio-style file editor. The first release is intentionally honest about that gap.

No pnpm build, Electron runtime launch, Windows package, code-signing, UI automation or performance benchmark has been executed in this environment. The desktop tests and type-check entries are committed for CI, but must be run on a supported Windows runner before shipping a user build.
