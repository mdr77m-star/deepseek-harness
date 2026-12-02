import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const SCANNER = fileURLToPath(new URL('../config/skills/android-engineering/scripts/audit-android-project.mjs', import.meta.url))

describe('bundled Android project audit', () => {
  it('reads a Gradle Android project without executing or modifying it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-android-audit-'))
    await mkdir(join(root, 'gradle/wrapper'), { recursive: true })
    await mkdir(join(root, 'app/src/main'), { recursive: true })
    await mkdir(join(root, 'app/src/test/java/com/example/demo'), { recursive: true })
    await writeFile(join(root, 'settings.gradle.kts'), 'pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }\ninclude(":app")\n')
    await writeFile(join(root, 'build.gradle.kts'), [
      'plugins {',
      '  id("com.android.application") version "8.9.2" apply false',
      '  id("org.jetbrains.kotlin.android") version "2.1.10" apply false',
      '}',
      '',
    ].join('\n'))
    await writeFile(join(root, 'gradle/wrapper/gradle-wrapper.properties'),
      'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.2-bin.zip\n')
    await writeFile(join(root, 'gradlew'), '#!/bin/sh\nexit 0\n')
    await writeFile(join(root, 'app/build.gradle.kts'), [
      'plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }',
      'android {',
      '  namespace = "com.example.demo"',
      '  compileSdk = 36',
      '  defaultConfig {',
      '    applicationId = "com.example.demo"',
      '    minSdk = 24',
      '    targetSdk = 36',
      '    versionCode = 7',
      '    versionName = "1.2.0"',
      '  }',
      '  signingConfigs { create("release") { storePassword = System.getenv("ANDROID_STORE_PASSWORD") } }',
      '  buildTypes { release { signingConfig = signingConfigs.getByName("release") } }',
      '}',
      'dependencies { implementation("com.google.firebase:firebase-analytics:22.0.0") }',
      '',
    ].join('\n'))
    await writeFile(join(root, 'app/src/main/AndroidManifest.xml'), [
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.example.demo">',
      '  <uses-permission android:name="android.permission.INTERNET" />',
      '  <application android:allowBackup="false" android:usesCleartextTraffic="false">',
      '    <activity android:name=".MainActivity" android:exported="true" />',
      '    <service android:name=".SyncService" android:exported="false" />',
      '  </application>',
      '</manifest>',
      '',
    ].join('\n'))
    await writeFile(join(root, 'app/src/test/java/com/example/demo/MainTest.kt'), 'class MainTest\n')

    const before = await import('node:fs/promises').then(fs => fs.readdir(join(root, 'app/src/main')))
    const result = spawnSync(process.execPath, [SCANNER, '--root', root, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    const report = JSON.parse(result.stdout) as {
      status: string
      toolchain: Record<string, unknown>
      modules: Array<{
        path: string
        type: string
        namespace?: string
        applicationId?: string
        compileSdk?: string
        minSdk?: string
        targetSdk?: string
        manifest?: {
          permissions: string[]
          components: Array<{ name: string; exported: string }>
        }
        dependencyHints: string[]
        hasUnitTests: boolean
      }>
      releaseSignals: {
        signingConfigDeclared: boolean
        secretLikeAssignmentsDetected: number
      }
    }

    expect(report.status).toBe('android-gradle-project')
    expect(report.toolchain).toMatchObject({
      gradleWrapperVersion: '8.14.2',
      androidGradlePluginVersion: '8.9.2',
      kotlinPluginVersion: '2.1.10',
    })
    expect(report.modules).toHaveLength(1)
    expect(report.modules[0]).toMatchObject({
      path: 'app',
      type: 'application',
      namespace: 'com.example.demo',
      applicationId: 'com.example.demo',
      compileSdk: '36',
      minSdk: '24',
      targetSdk: '36',
      hasUnitTests: true,
      dependencyHints: ['com.google.firebase:firebase-analytics:22.0.0'],
    })
    expect(report.modules[0]?.manifest?.permissions).toEqual(['android.permission.INTERNET'])
    expect(report.modules[0]?.manifest?.components).toEqual([
      { type: 'activity', name: '.MainActivity', exported: 'true', permission: undefined },
      { type: 'service', name: '.SyncService', exported: 'false', permission: undefined },
    ])
    expect(report.releaseSignals.signingConfigDeclared).toBe(true)
    expect(report.releaseSignals.secretLikeAssignmentsDetected).toBeGreaterThan(0)
    expect(JSON.stringify(report)).not.toContain('ANDROID_STORE_PASSWORD')
    const after = await import('node:fs/promises').then(fs => fs.readdir(join(root, 'app/src/main')))
    expect(after).toEqual(before)
  })

  it('reports a non-Android folder without guessing it is an Android app', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-not-android-'))
    await writeFile(join(root, 'README.md'), 'A normal project.\n')
    const result = spawnSync(process.execPath, [SCANNER, '--root', root, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 10000,
    })
    expect(result.status).toBe(2)
    expect(JSON.parse(result.stdout)).toMatchObject({ status: 'not-detected' })
  })
})
