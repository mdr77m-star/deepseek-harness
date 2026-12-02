import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const TRANSFORMER = fileURLToPath(new URL('../config/skills/android-engineering/scripts/apply-reskin-map.mjs', import.meta.url))

describe('Android resource reskin map', () => {
  it('previews explicit colors, app name, and style items without writing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-reskin-dry-'))
    const values = join(root, 'app/src/main/res/values')
    const night = join(root, 'app/src/main/res/values-night')
    await mkdir(values, { recursive: true })
    await mkdir(night, { recursive: true })
    const colorsFile = join(values, 'colors.xml')
    const stringsFile = join(values, 'strings.xml')
    const stylesFile = join(values, 'themes.xml')
    await writeFile(colorsFile, '<resources>\n  <color name="colorPrimary">#000000</color>\n</resources>\n')
    await writeFile(night + '/colors.xml', '<resources>\n  <color name="colorPrimary">#111111</color>\n</resources>\n')
    await writeFile(stringsFile, '<resources>\n  <string name="app_name">Old name</string>\n</resources>\n')
    await writeFile(stylesFile, '<resources>\n  <style name="Theme.App"><item name="colorPrimary">#000000</item></style>\n</resources>\n')
    const mapping = join(root, 'reskin.json')
    await writeFile(mapping, JSON.stringify({
      colors: { colorPrimary: '#123456' },
      strings: { app_name: 'A & B' },
      styleItems: { 'Theme.App': { colorPrimary: '@color/colorPrimary' } },
    }))
    const before = await Promise.all([colorsFile, night + '/colors.xml', stringsFile, stylesFile].map(file => readFile(file, 'utf8')))
    const result = spawnSync(process.execPath, [TRANSFORMER, '--root', root, '--map', mapping, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    const report = JSON.parse(result.stdout) as {
      mode: string
      applied: boolean
      filesChanged: Array<{ path: string }>
      missingEntries: unknown[]
    }
    expect(report).toMatchObject({ mode: 'dry-run', applied: false, missingEntries: [] })
    expect(report.filesChanged).toHaveLength(4)
    const after = await Promise.all([colorsFile, night + '/colors.xml', stringsFile, stylesFile].map(file => readFile(file, 'utf8')))
    expect(after).toEqual(before)
  })

  it('applies only the explicit map when apply is requested', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-reskin-apply-'))
    const values = join(root, 'app/src/main/res/values')
    await mkdir(values, { recursive: true })
    const colorsFile = join(values, 'colors.xml')
    const stringsFile = join(values, 'strings.xml')
    const stylesFile = join(values, 'themes.xml')
    await writeFile(colorsFile, '<resources><color name="colorPrimary">#000000</color><color name="untouched">#FFFFFF</color></resources>')
    await writeFile(stringsFile, '<resources><string name="app_name">Old name</string><string name="other">Keep me</string></resources>')
    await writeFile(stylesFile, '<resources><style name="Theme.App"><item name="colorPrimary">#000000</item><item name="android:windowLightStatusBar">true</item></style></resources>')
    const mapping = join(root, 'reskin.json')
    await writeFile(mapping, JSON.stringify({
      colors: { colorPrimary: '#123456', missingColor: '#112233' },
      strings: { app_name: 'A & B' },
      styleItems: { 'Theme.App': { colorPrimary: '@color/colorPrimary' } },
    }))
    const result = spawnSync(process.execPath, [TRANSFORMER, '--root', root, '--map', mapping, '--apply', '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.status).toBe(0)
    const report = JSON.parse(result.stdout) as { mode: string; missingEntries: Array<{ name: string }> }
    expect(report.mode).toBe('applied')
    expect(report.missingEntries).toEqual([{ kind: 'color', name: 'missingColor' }])
    expect(await readFile(colorsFile, 'utf8')).toContain('<color name="colorPrimary">#123456</color>')
    expect(await readFile(colorsFile, 'utf8')).toContain('<color name="untouched">#FFFFFF</color>')
    expect(await readFile(stringsFile, 'utf8')).toContain('A &amp; B')
    expect(await readFile(stringsFile, 'utf8')).toContain('<string name="other">Keep me</string>')
    expect(await readFile(stylesFile, 'utf8')).toContain('<item name="colorPrimary">@color/colorPrimary</item>')
    expect(await readFile(stylesFile, 'utf8')).toContain('<item name="android:windowLightStatusBar">true</item>')
  })

  it('rejects unsafe color values before a dry-run or write', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-reskin-invalid-'))
    const values = join(root, 'app/src/main/res/values')
    await mkdir(values, { recursive: true })
    await writeFile(join(values, 'colors.xml'), '<resources><color name="colorPrimary">#000000</color></resources>')
    const mapping = join(root, 'reskin.json')
    await writeFile(mapping, JSON.stringify({ colors: { colorPrimary: '@color/other' } }))
    const result = spawnSync(process.execPath, [TRANSFORMER, '--root', root, '--map', mapping, '--apply'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('must use #RRGGBB or #AARRGGBB')
    expect(await readFile(join(values, 'colors.xml'), 'utf8')).toContain('#000000')
  })
})
