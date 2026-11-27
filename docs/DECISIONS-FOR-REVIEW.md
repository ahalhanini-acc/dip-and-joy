# Decisions for owner review

Decisions taken while working autonomously (owner instruction 2026-11-28: pick the safest recommended option, continue, log here).
Each entry: question · options · choice · why · how hard to change.

## Decided by the owner (Phase 1, 2026-11-28)

| # | Decision | Choice |
|---|---|---|
| A | Operations Manager tier | **A1** manager tier (owner-only control) |
| B | General Manager default keys | **B2** all except `accounting.periods.manage`, `receivables.write_off.approve` (applied to dev, audited) |
| C | Session lifetime | **C1** 12 h idle / 7 days absolute |
| D | Two-factor auth | **D1** TOTP in Phase 9 security review, required for Owner + Managers |
| E | Arabic digits | **E1** Latin digits (setting) |
| F | Dev fingerprint pin | done (`br-super-bonus-bhqt1lck`) |
| G | Push | **G1** push main and check CI |

## Autonomous decisions (Phases 2–10)

_Appended per phase below._
