import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const INITIALIZER = fileURLToPath(new URL('../config/skills/venture-operator/scripts/init-venture-workspace.mjs', import.meta.url))

describe('Venture Operator workspace initializer', () => {
  it('creates templates and preserves files on repeated runs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-venture-workspace-'))
    const destination = join(root, 'docs/venture')
    await mkdir(destination, { recursive: true })
    await writeFile(join(destination, 'venture-brief.md'), '# Existing brief\n')
    await writeFile(join(destination, 'decision-log.md'), '# User decisions\n')

    const first = spawnSync(process.execPath, [INITIALIZER, '--root', root, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(first.error).toBeUndefined()
    expect(first.status).toBe(0)
    const firstReport = JSON.parse(first.stdout) as {
      created: string[]
      preserved: string[]
      overwritten: string[]
    }
    expect(firstReport.created).toHaveLength(8)
    expect(firstReport.preserved).toEqual(['decision-log.md', 'venture-brief.md'])
    expect(firstReport.overwritten).toEqual([])
    expect(await readFile(join(destination, 'venture-brief.md'), 'utf8')).toBe('# Existing brief\n')
    expect(await readFile(join(destination, 'decision-log.md'), 'utf8')).toBe('# User decisions\n')

    const second = spawnSync(process.execPath, [INITIALIZER, '--root', root, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(second.status).toBe(0)
    const secondReport = JSON.parse(second.stdout) as { created: string[]; preserved: string[] }
    expect(secondReport.created).toEqual([])
    expect(secondReport.preserved).toHaveLength(10)
  })

  it('rejects a destination outside the project root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-venture-workspace-path-'))
    const result = spawnSync(process.execPath, [
      INITIALIZER, '--root', root, '--destination', '../outside',
    ], { encoding: 'utf8', timeout: 10000 })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('must be a child path inside --root')
  })
})
