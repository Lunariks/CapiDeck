# Issue tracker: Local Markdown

Tickets and issues for CapiDeck live as local Markdown files in `docs/tickets/`, and specs live in `docs/specs/`.

## Conventions

- **Specs**: `docs/specs/<feature-slug>.md` (or `docs/specs/<feature-slug>/spec.md` when a spec has companion files).
- **Implementation tickets**: one file per ticket at `docs/tickets/<feature-slug>/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file.
- **Triage state**: recorded as a `Status:` line near the top of each ticket file (see `docs/agents/triage-labels.md` for the role strings).
- **Comments and history**: append to the bottom of the file under a `## Comments` heading.

## Mandatory checks before closing any ticket

Before marking a ticket done/resolved, run the repository verification scripts from `package.json`:

1. `npm run check` (`node scripts/check.cjs` — syntax check across `src/main`, `src/preload`, `src/renderer/js`, `scripts`, and `test`).
2. `npm test` (`node --test "test/*.test.js"` — unit and integration tests).

Both must pass with exit code `0`.

## When a skill says "publish to the issue tracker"

Create a new file under `docs/tickets/<feature-slug>/` (or `docs/specs/` for specs), creating directories as needed.

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path under `docs/tickets/` (or `docs/specs/`). The user will normally pass the path or the ticket number directly.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `docs/tickets/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `docs/tickets/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `docs/tickets/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then add a context pointer (gist + link) under the `## Decisions so far` heading in `map.md`.
