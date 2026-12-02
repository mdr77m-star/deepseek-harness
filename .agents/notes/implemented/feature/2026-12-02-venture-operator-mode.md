# Venture Operator product and growth mode

The shipped `venture` agent preset gives the coding harness a founder-style product and growth workflow without changing the existing default preset. It composes the full coding toolset and exposes the Android engineering skill, market research, web search, planning, goals, todo tracking, workflows, subagents, and session-local Schedule tools. The Web preset roster localizes the shipped Venture Operator name and description in English and Chinese; it remains a user-selectable preset rather than an automatic change to every session.

The `venture-operator` skill owns the operating loop: define the customer and problem, research current alternatives and channels, score the opportunity, expose assumptions, model economics, run cheap validation, specify and build the MVP, prepare distribution, require approval for launch actions, and measure/iterate from observed results. It asks the agent to retain a Venture Brief, evidence, assumptions, unit economics, requirements, growth plan, KPI scoreboard, experiment backlog, decision log, and launch checklist in the project's own workspace. The supplied templates are starting points, not proof that any market, revenue or user metric exists.

The unit-economics script calculates a transparent advertising scenario from explicit inputs. The AdMob equation uses DAU, sessions per user, impressions per session, fill rate, realized eCPM and period length. Other supplied inputs determine listed costs, break-even DAU, CAC, and optional LTV. The script does not predict installs, DAU growth, retention, fill rate, eCPM, conversion, demand, or future earnings; a user must source or label each assumption. Contribution after listed costs is not accounting profit when taxes, fees, refunds, labour, support, or other expenses remain outside the inputs.

The Venture preset includes the existing Schedule capability for user-directed session-local reminders and review cadence. Schedule persists records in the session log and delivers due work only when its supported live root-agent runtime can run; a cold session resumes overdue reminders when it becomes live again. It is not continuous background monitoring, an external notification service, or a promise that a process will keep running after it is closed.

The Android engineering skill now documents a conservative resource reskin utility. `apply-reskin-map.mjs` dry-runs by default and only changes explicitly named `color`, `string`, and `style item` values in source `res/values*` XML. A user-authorized `--apply` is required to write. It does not transform Compose, layouts, launcher artwork, binary assets, manifests, navigation, or business logic; those still require ordinary, separately reviewed engineering changes. The Android static auditor remains a read-only first-pass inventory rather than a Gradle model, merged-manifest, runtime, or Play compliance verifier.

## Verification obligations

- Web preset display-copy tests cover the fifth shipped preset and its localized name/description.
- Web preset-selection snapshots and browser scenario cover the additional Venture Operator option.
- CLI composition coverage checks the Venture persona, skill, coding tools and Schedule tools.
- Calculator fixtures cover scenario arithmetic, listed contribution and invalid fill-rate input.
- Resource reskin fixtures cover dry-run non-mutation, explicit mapped writes, untouched entries, XML escaping and invalid colour rejection.
- The package, UI and CLI checks plus the built application smoke and full CI matrix remain required before release.

## Current boundary

This increment creates the selectable Venture Operator mode, its business-operating instructions/templates, an explicit-input economics calculator, schedule-enabled follow-up and a narrow Android XML values reskin utility. It does not create access to the user's AdMob reports, Play Console, Google Analytics, financial accounts, advertising accounts or private customer data. Those require supported connectors, user-granted permissions and real reporting data. It does not launch campaigns, spend money, sign legal terms, submit store declarations, publish releases, or change production services on the user's behalf.

A first-class Android Studio-style workspace and Gradle task panel, resolved Gradle/dependency and merged-manifest inspection, authorized APK/AAB analysis adapter, complete asset/layout/Compose reskin support, real AdMob/Play Console analytics connectors, cross-product growth dashboard, SEO/ASO data pipeline, and controlled deployment/release workflows remain separate work. The model must distinguish instructions, static analysis, a built artifact, a tested build, a live deployment, a store-approved release, and actual revenue as different evidence states.
