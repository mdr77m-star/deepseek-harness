/**
 * Package-owned invariant companion for adaptive expertise memory.
 * @module @deepseek-ai/dsh-adaptive-expertise/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-adaptive-expertise'

export const name = 'adaptive-expertise-invariant'
export const inject = ['invariants']

/** This package owns no event stream; settings validation owns the persisted shape. */
const install: InvariantInstaller = () => {}

/** Reserve this package's invariant registration with the runtime. */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
