import { defineConfig } from 'tsdown'

/**
 * The dsh CLI ships its `bin` plus an standalone desktop child-process entry.
 * The root tsdown builds only the TypeScript output under `lib/types`; these
 * entries bundle into `lib/bin.js` and `lib/desktop-host.js`. The latter is
 * launched by the Electron shell using the stock Node runtime and is not the public CLI command.
 * Declarations come from `tsc -b` (dts: false), matching every package.
 */
export default defineConfig({
  entry: ['lib/types/bin.js', 'lib/types/desktop-host.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})
