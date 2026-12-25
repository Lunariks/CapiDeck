# Domain Docs

How the engineering skills should consume CapiDeck's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root (created lazily on demand when domain terms are resolved).
- **`docs/adr/`**: read ADRs that touch the area you're about to work in.
- **`docs/specs/`**: read existing specs relevant to the feature or platform integration being changed.

If any of these files or entries don't exist yet, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates `GLOSSARY.md` and ADRs lazily when terms or decisions actually get resolved.

## File structure

Single-context repo:

```
/
├── GLOSSARY.md          ← created on demand
├── docs/
│   ├── adr/             ← architecture decision records
│   ├── agents/          ← skill configuration (issue-tracker, triage-labels, domain)
│   ├── specs/           ← feature specifications
│   └── tickets/         ← local Markdown tickets & wayfinder maps
└── src/
```

## Use the glossary's vocabulary

When your output names a domain concept (in a ticket title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0001 (<title>), but worth reopening because…_
