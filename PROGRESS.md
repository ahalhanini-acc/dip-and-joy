# PROGRESS — resume point for autonomous work

Owner mode (2026-11-28): build Phases 2→10 continuously; owner reviews afterwards. Plan: `docs/WORK-PLAN.md`.
Hard rules: never connect to production · never deploy · never print/commit secrets · never print test failure snapshots (may contain passwords) · Section 0 for financial data · BLOCKED after 2 failed safe attempts.

## Status

| Phase | State | Commit | CI |
|---|---|---|---|
| 1 Foundation | ✅ approved | 6ba3316, d…housekeeping | ✅ green |
| 2 CRM & booking | ✅ done | phase-2 commit | ✅ green |
| 3 Catalog, pricing, quotations | ✅ done | phase-3 commit | ✅ green |
| 4 Purchasing & inventory | ✅ done | phase-4 commit | ✅ green |
| 5 Event execution | ✅ done | phase-5 commit | ✅ green |
| 6 Accounting & billing | ✅ done | (this commit) | see CI |
| 7 HR, transport, assets, tasks | ⏳ next | | |
| 8 Website, feedback, notifications | ⏳ | | |
| 9 Reports, PWA, security | ⏳ | | |
| 10 Validation & readiness | ⏳ | | |

## Current step

Phase 6 committed → start Phase 7 (HR, payroll, transport, assets, maintenance, tasks; re-read spec §21–23, §27; private document storage §0.10).

## BLOCKED

_None._

## How to resume

1. `git log --oneline | head`, read this file, `docs/WORK-PLAN.md`, `docs/DECISIONS-FOR-REVIEW.md`.
2. `npm run db:status` (dev, pinned) → continue the phase marked "next"/"in progress".
3. Gates before committing a phase: `npm run typecheck && npm run lint && npm run check:catalog && npm test && npm run test:e2e`.
