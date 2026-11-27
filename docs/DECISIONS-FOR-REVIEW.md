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

### Phase 2

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P2-1 | Who may edit event types & transport zones? | reuse `settings.edit` · new key | **New key `lookups.manage`** (catalog v2), granted to GM + Operations Manager | every feature has its own key (§0.2) | Easy — toggle in Roles |
| P2-2 | An inquiry's phone matches several customers | link the newest · leave unlinked | **Leave unlinked** (auto-link only on exactly one match) | never guess identity; staff links manually | Easy |
| P2-3 | Who sees customer phone/e-mail/address? | everyone with `customers.view` · only `customers.view_contact` | **Masked unless `customers.view_contact`** | spec §7 sensitive customer data | Easy — key per role |
| P2-4 | Booking buffers | fixed · configurable | **Configurable settings**: hold 24 h, default travel 60 min each way, extra buffer 30 min; cart-type setup/cleanup; zone travel time overrides default | spec §12 buffers; values are business preferences | Easy — Settings → Bookings |
| P2-5 | Can staff confirm a reservation before the quotation is accepted? | yes · no | **No** — holds only; confirmation requires order `confirmed/scheduled` (wired to quotation acceptance in Phase 3) | spec §10 step 6 | Medium |
| P2-6 | Transitions whose module isn't built yet | allow · block | **Block** with `PREREQUISITE_MISSING` (never silently passes) | spec §11 "no bypass" | n/a — resolves as modules land |
| P2-7 | Removing a cart line that had reservations | hard delete everything · keep history | **Keep reservation history on the order** (released + detached from the deleted line) | §0.4 nothing silently lost | Medium |
| P2-8 | Calendar week start | Saturday · Sunday · Monday | **Saturday** | common in Jordan | Easy (one constant) |
| P2-9 | Customer merge (`customers.merge`) | build now · later | **Later** — duplicates are prevented/warned; merge tool deferred | lower risk; no data loss | Medium |
| P2-10 | CSV export safety | raw · escaped | **Formula-injection-safe CSV** (UTF-8 BOM for Excel/Arabic), audited, key `customers.export` | security | Easy |
