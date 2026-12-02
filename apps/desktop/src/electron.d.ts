/** Electron is supplied by the platform runtime downloaded by the desktop scripts. */
declare module 'electron' {
  export const app: any
  export const BrowserWindow: any
  export const dialog: any
  export const Menu: any
  export const shell: any
  export const utilityProcess: any
}
