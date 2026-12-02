# @deepseek-ai/dsh-adaptive-expertise

Evidence-based, per-domain adaptation of explanation depth and autonomy for every agent.

The plugin is mounted once in the base bundle. It registers one namespace with the existing user-settings service, so the profile persists in `$DSH_HOME/settings.yaml` (normally `~/.dsh/settings.yaml`) and is shared across sessions and projects on that harness home. It does not create a second database or store skill state in individual project repositories.

## Behavior

- Skill is tracked by domain, not by one global beginner/intermediate/advanced label.
- A missing domain is **unknown**, never automatically treated as beginner.
- The model records an observation only when it has concrete evidence from a direct human turn.
- Asking a question, requesting clarification, writing in plain language, or encountering a machine/environment problem is not evidence of low skill.
- Recent duplicate summaries do not increase the score; scoring is deterministic and only the configured number of recent evidence summaries is retained.
- The prompt adapts independently for each domain: beginner receives brief step-by-step support; intermediate receives concise explanations and trade-offs; advanced receives direct technical collaboration without forced basics.
- Users can override the interaction style at any time.

## Tools

- `get_user_expertise` reads the saved profile.
- `record_expertise_observation` stores a new evidence-backed observation. The write is restricted to the active root agent during a direct human turn and serialized to avoid concurrent in-process updates overwriting one another.

Signals use a transparent score:

| Signal | Points |
|---|---:|
| `advanced_independent` | +60 |
| `intermediate_independent` | +25 |
| `basic_independent` | +10 |
| `needed_step_by_step` | −20 |

Scores are clamped to 0–100. A score below 20 is beginner, 20–59 intermediate, and 60 or more advanced. These values tune interaction style; they are not a certification or psychological assessment.

## Model Experience

The plugin contributes a dynamic system-prompt section at order 45 and two tools. The section includes the current per-domain summary on every model request; the read tool is available for detailed inspection. The model remains responsible for judging whether an observation is supported by the conversation, so the prompt explicitly forbids treating curiosity or questions as incompetence.

## Known Limitations and Deferred Work

- Evidence assessment is performed by the model, not by a separate behavioral classifier. An inaccurate model assessment can still produce an inaccurate profile; users can correct or remove entries through the settings document.
- The profile is scoped to one harness home, which is treated as one local user identity. A multi-account server must provision a separate harness home per account; sharing one home would also share the expertise profile. A later iteration may add project-specific skill context without losing the global domain history.
- Concurrent writes are serialized within one process. The settings provider protects file writes across processes, but two independent processes updating the same expertise namespace at exactly the same time may still require a future revision-aware merge.
- The first version changes explanation depth and autonomy guidance; it does not yet infer skill from compiler telemetry, run hidden assessments, or create a separate learning curriculum.
