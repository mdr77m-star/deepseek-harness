# Android engineering foundation inside the standard agent

The full coding presets (`standard`, `code`, and `cordis`) ship an Android engineering skill from `apps/cli/config/skills/android-engineering`. The CLI exposes that directory as a trusted bundled-skill root through `DSH_SHIPPED_SKILL_DIR`; this path is set from the installed CLI's own config directory before the profile composition is loaded. It is intentionally separate from `DSH_BUNDLED_SKILL_DIR`, which remains available for deployment- or user-supplied skill bundles.

The filesystem skill provider accepts `bundledSkillDirs` in addition to the existing singular `bundledSkillDir`. All configured bundle directories are resolved, de-duplicated, and registered as trusted bundled sources. Existing deployments that use the singular field or `DSH_BUNDLED_SKILL_DIR` keep their behavior. The full coding presets add the shipped Android skill root without replacing the deployment's own root. The minimal preset intentionally remains a two-tool surface and does not gain Android skills.

The skill gives the model a repeatable Android workflow: audit before editing, preserve existing app identity and behavior, use the project's Gradle Wrapper, verify actual build and test outputs, inspect permissions and SDK data behavior, prepare evidence-based Google Play and store-listing reports, and use authorized physical devices through ADB. It explicitly forbids emulator installation or use, policy evasion, deceptive cloning, unauthorized binary modification, secret extraction, and claims of guaranteed Play approval or store ranking.

The bundled `audit-android-project.mjs` scanner is deliberately read-only and uses Node.js built-ins only. It inventories Gradle modules and wrapper configuration, statically recognized AGP/Kotlin versions, source manifests, permissions, components, SDK declarations, selected SDK/dependency hints, test/source counts, and release-signing indicators. The optional `--environment` mode probes Java, Android SDK paths, installed SDK platforms/build-tools, ADB version, and connected-device state. It does not execute Gradle, install components, read or print secret values, upload source files, modify the project, or start an emulator.

The report is an inventory rather than a compliance verdict. Source manifests are not merged manifests; convention plugins and version-catalog aliases may leave values unresolved; transitive SDK behavior requires Gradle model/dependency analysis; and policy, runtime, performance, accessibility, device, signing, and Play Console checks remain separate evidence-producing steps. The skill must retain these distinctions when reporting results.

## Verification obligations

- The filesystem provider tests cover the legacy singular root alongside multiple additional trusted bundle roots.
- The CLI's shipped Web composition test boots standard, code, and cordis agents and confirms that the Android skill is discoverable and loadable as a bundled skill.
- The Android audit fixture test asserts module identity, wrapper/AGP/Kotlin versions, SDK values, manifest permissions/components, test presence, dependency hints, redacted signing signals, and read-only behavior.
- Package TypeScript checks, lint, documentation pairing, and the CLI built-artifact smoke remain required before release.

## Current boundary

This foundation makes Android-specific instructions and a safe static inventory available to the existing coding agent. It does not yet provide a full Android Studio-like editor, a first-class Gradle task UI, a merged-manifest/Gradle-model service, APK/AAB decompiler integration, automated reskin transformations, a Play Console connector, or a store analytics backend. Those capabilities must be delivered as independently testable increments; the skill must not imply that they already exist.
