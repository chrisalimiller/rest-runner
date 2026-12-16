# Wiki rules
Project wiki: `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/rest-runner/`  ·  Shared wiki: `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/_shared/`
Obsidian vault notes, accessed directly as files. They are the project's long-term memory and the handoff channel between agents and sessions.

## Layout
- `_shared/index.md` — map of shared pages
- `_shared/preferences.md` — my working preferences
- `_shared/learnings/<topic>.md` — cross-project lessons
- `rest-runner/index.md` — one line per page: `[[page]] — summary`. Start here.
- `rest-runner/handoff.md` — current state of the project
- `rest-runner/log.md` — append-only, newest at the bottom: `## YYYY-MM-DD HH:mm — <task>` + 2–5 bullets
- `rest-runner/backlog.md` — open questions and follow-ups, as checkboxes
- `rest-runner/knowledge/` — architecture, components, gotchas (one topic per page)
- `rest-runner/decisions/YYYY-MM-DD-<slug>.md` — decision records: context, options, decision, consequences
- `rest-runner/research/<topic>.md` — research findings with sources
- `rest-runner/trails/YYYY-MM-DD-<task-slug>.tsv` — pstack decision trails
- `rest-runner/inbox/` — unmerged notes from child agents
- `rest-runner/sessions/` — merged inbox notes (archive)
- `rest-runner/handoffs/YYYY-MM-DD-HHmm.md` — previous handoff.md versions

## Note format
- YAML frontmatter on every note: `type` (index|handoff|log|backlog|knowledge|decision|research|inbox|session), `status` (active|draft|superseded|unmerged|merged), `updated` (YYYY-MM-DD), `tags`, `project: rest-runner`. Inbox notes also have `role`, `model`, `task`, `branch`, `head`.
- Link wiki pages with `[[wikilinks]]`. Refer to code as repo-relative paths plus the short commit SHA. Don't paste large code blocks.
- Absolute dates only. Keep pages under ~300 lines; split by topic when they grow.
- Never write secrets, tokens, credentials, or personal data into the vault.
- Decisions are never deleted: mark the old one `status: superseded` and link the new one.
- Write plainly (pstack **unslop**).

## Who writes what
- **Children** read anything, and create exactly one file: the inbox note their brief names, `rest-runner/inbox/YYYY-MM-DD-HHmm-<role>-<task-slug>.md` (`status: unmerged`). Sections: Summary · Decisions (what · why · evidence, one line each) · Findings (including research sources) · Proposed wiki updates (target page + exact change) · Open questions. Never edit or delete any other wiki file.
- **Orchestrator** writes everything else. See `.agents/orchestration.md`.
