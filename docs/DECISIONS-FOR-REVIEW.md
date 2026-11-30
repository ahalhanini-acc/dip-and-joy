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

### Phase 3

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P3-1 | Quotation PDF | server-generated PDF · printable bilingual page (browser "Save as PDF") | **Printable page** `/quotations/:id/print` from the frozen snapshot | Arabic shaping/bidi in Worker PDF libraries is unreliable; browser print renders El Messiri correctly | Medium (add server PDF later) |
| P3-2 | Tax rate | seed 16 % GST · seed nothing | **Seed nothing**; quotations use 0 % ("No tax") until a tax rate is created (new key `pricing.taxes.manage`, catalog v3) | spec §24: tax config must be reviewed by a qualified accountant | Easy — add a rate in Catalog → Taxes |
| P3-3 | Labour hour cost / transport cost per event | invent defaults · 0 + warning | **0 with a visible warning** ("Labour hour cost is not set") until set in Settings → Pricing | never show invented costs | Easy |
| P3-4 | Which cost bucket for a product | manual per product · by category | **By category code**: consumables/packaging → consumables, equipment → equipment, services → other, everything else → food | uses existing data | Easy |
| P3-5 | Who may set prices by hand | anyone creating quotations · `pricing.override` | **`pricing.override`** for manual/combined methods and for changing a package's configured price; discounts need `pricing.discount.apply` | spec §10 step 4 | Easy — keys per role |
| P3-6 | Approval thresholds | fixed · settings | **Settings**: discount > 10 % → `pricing.discount.approve`; margin < 20 % → `pricing.low_margin.approve`; requester can never approve own request | spec §15 | Easy |
| P3-7 | New quotation version while one is out | keep both live · supersede | **Supersede** previous draft/sent versions; their public links stop working | one valid offer at a time | Medium |
| P3-8 | Change after acceptance | block · revise | **Revise** (`quotations.revise` + reason) moves a confirmed/scheduled order back to "quotation prepared"; reservations are kept; customer must accept the new version | spec §16 | Medium |
| P3-9 | Public link security | short token · 256-bit | **256-bit random token, only its SHA-256 stored**, expiry (setting, default 7 days), rate limits 60 views / 10 decisions per IP per 10 min; acceptance records name + IP + timestamp + version | spec §16, §33 | Easy |
| P3-10 | Holds at acceptance | leave as holds · confirm | **Auto-confirm** order holds; expired holds re-reserved if still free; conflicts are logged on the order for staff | spec §10 step 6 | Medium |
| P3-11 | Units & categories | empty · seeded | **Seed generic units** (g, kg, ml, l, pc, pack, box, hour; kg→g, l→ml) **and the spec's example categories** as editable reference data | spec §14 examples | Easy (edit/deactivate) |
| P3-12 | WhatsApp sharing of quotations | official API now · manual `wa.me` link | **Manual share link** now; official API in Phase 8 | spec §28 (unconfigured → manual) | n/a |
| P3-13 | Cost basis for estimates | standard cost · weighted average | **Product standard cost** now; switches to moving weighted average when Phase 4 inventory exists | WAC needs receipts | Medium |

### Phase 4

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P4-1 | Inventory valuation | FIFO · moving weighted average | **Moving weighted average per product (company-wide)**; batches keep their receipt cost for reference | spec §17 names WAC | Hard |
| P4-2 | Negative stock | allow with approval · never | **Never** (checked under row lock + DB check constraint) | spec §17 "prevent unauthorized negative"; safest | Medium |
| P4-3 | Adjustments | immediate with key · approval | **Approval required** (`inventory.adjust` requests, `inventory.adjust.approve` approves; never the requester); executed atomically on approval | spec §17 + §0.4 | Easy |
| P4-4 | Who returns goods to suppliers | Warehouse keeper · purchasing/GM | **`purchasing.returns.create`** (GM by default, not in the warehouse template) — returns affect payables | conservative | Easy — Roles |
| P4-5 | Stock reservations | per batch · per product at the warehouse | **Per product at MAIN**; availability = usable (non-expired, non-quarantined) on-hand − other orders' reservations; all-or-nothing reservation with a shortage list | simple & safe; FEFO picking happens at issuance (Phase 5) | Medium |
| P4-6 | Same batch number received twice | reject · merge | **Merge only if the expiry date matches**, otherwise `BATCH_EXISTS` | batch traceability | Easy |
| P4-7 | Stock-count corrections | vs. snapshot · vs. current balance | **vs. current balance at approval** (respects movements made during the count); approver ≠ submitter | avoids double-correcting | Easy |
| P4-8 | Landed costs on supplier invoices | revalue stock now · record and post in accounting | **Recorded on the invoice**; accounting treatment in Phase 6 (no retroactive stock revaluation) | keeps ledger immutable | Medium |
| P4-9 | Opening balances | any time · only before first movement | **Only for products with no movements**, key `inventory.adjust.approve` | prevents back-dated manipulation | Easy |
| P4-10 | Viewing purchase orders | reuse requests key · own key | **New key `purchasing.view`** (catalog v4) for orders/receipts/invoices/returns | §0.2 | Easy |
| P4-11 | Costing basis (resolves P3-13) | standard · WAC | **WAC once a product has stock**, standard cost before that | spec §17 | Easy |

### Phase 5

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P5-1 | Is a departure checklist mandatory? | optional · mandatory | **Mandatory** — an order cannot depart without a completed (and, where flagged, manager-approved) departure checklist | spec §10 step 9 | Easy (template config) |
| P5-2 | Who approves checklist items flagged "needs manager approval" | anyone with key · not the person who completed it | **`checklists.approve`, never the completer** | four-eyes | Easy |
| P5-3 | Reconciliation equation | strict · tolerance | **Strict**: issued (planned + additional) = usable + quarantine + consumed + wasted + damaged + missing, per line | spec §18; nothing silently lost | Medium |
| P5-4 | Returned food not marked safe | allow · force quarantine/waste | **Usable return only when marked "safe to reuse"**; otherwise record as quarantine or waste | food safety | Easy |
| P5-5 | Zero usable return | accept · require confirmation | **Explicit "nothing usable remains" confirmation required** | spec §18 | Easy |
| P5-6 | Missing quantities | own movement type · waste | **Posted as `waste` with reason "missing after event…"**; missing quantity kept on the reconciliation line | avoids new ledger type; still traceable | Medium |
| P5-7 | Closure approval | any manager · four-eyes | **`events.approve`, and the approver must differ from whoever submitted the reconciliation** (`APPROVER_MUST_DIFFER`) | §0.4 | Easy |
| P5-8 | Crew stage moves without `orders.transition` | give crews the generic key · dedicated routes | **Dedicated routes** (`start-preparation` = `events.prepare`, `ready` = `events.materials.issue`, execution = `events.execution.record`) | least privilege | Easy |
| P5-9 | Cart unit status during events | manual · automatic | **Automatic**: deployed on departure, cleaning on return (recorded in status history) | accurate availability | Easy |
| P5-10 | Template edits after copying | live link · copy | **Copied once per order** (new template versions never change existing order checklists) | spec §19 | Hard |
| P5-11 | Actual event material cost | WAC at issue · current WAC | **Cost captured on the ledger at issue time** (consumption + waste + damage out of custody) | immutable ledger | Medium |
| P5-12 | Photo / signature checklist items | upload now · note for now | **Accept a note or an attachment id**; private-storage uploads land with documents in Phase 7 (§0.10) | storage not built yet | Easy |

### Phase 6

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P6-1 | Chart of accounts | ask the accountant first · editable default | **Editable default chart (33 accounts) with stable `system_key`s**; banner in the UI: must be reviewed by a qualified Jordanian accountant before go-live | spec §24; unblocks work | Easy (edit accounts / mappings) |
| P6-2 | Inventory vs. supplier invoice timing | post inventory at invoice · post at receipt with GRNI clearing | **Receipt: Dr Inventory / Cr GRNI; invoice: Dr GRNI (+tax, landed, expenses) / Cr AP** | stock ledger and GL always agree; invoices may arrive later | Medium |
| P6-3 | When stock movements post | nightly batch · same transaction | **Same transaction, one entry per movement** (`stock_movement:<id>`) | nothing can drift; idempotent | Medium |
| P6-4 | Revenue recognition | at invoice · at service completion | **Order invoices can only be ISSUED once the service is completed** (`SERVICE_NOT_COMPLETED`); earlier money = deposits (customer advances), applied later | spec §24 | Easy |
| P6-5 | Invoice numbering | number drafts · number on issue | **Drafts get `DRF-…`; the legal number (`INV-YYYY-…`, prefix configurable) is assigned when issued** — no gaps from abandoned drafts | Jordan invoicing practice | Easy |
| P6-6 | Correcting an issued invoice | edit/cancel · credit note | **Credit note only** (pro-rata tax); issued invoices are never cancelled | §0.4 | Hard |
| P6-7 | Duplicate payments | idempotency only · also reference check | **Both**: idempotency key replays retries; same method + reference on a posted payment → `DUPLICATE_PAYMENT_REFERENCE` | spec §38 | Easy |
| P6-8 | Overpayment | allow as advance · reject | **Reject** on a specific invoice (`OVERPAYMENT`); money without an invoice is recorded as a deposit | clear AR | Easy |
| P6-9 | Wrong payment | delete · reverse | **Reversal** (key `accounting.journal.reverse`, reason): reverses the payment's journal and its allocations; refuses if deposits were already refunded | §0.4 | Easy |
| P6-10 | Manual journal entries | post immediately · draft + second person | **Draft by `accounting.journal.create`, posted by a different person with `accounting.journal.post`** | four-eyes | Easy |
| P6-11 | Accounting periods | manual creation · auto-create | **Monthly periods auto-created (open) on first posting**; close / reopen (reason) / lock (permanent) by `accounting.periods.manage` (Owner only by default, decision B2) | fewer blockers, still controlled | Easy |
| P6-12 | Write-offs | direct · approval | **Request (`receivables.write_off.request`) → approval by a different person with `receivables.write_off.approve`** (Owner by default, B2) → Dr bad debt / Cr AR | spec §24 + B2 | Easy |
| P6-13 | Refunds | from anywhere · only from unapplied deposits | **Only up to the customer's unapplied deposits** (`INSUFFICIENT_DEPOSIT`); refunding a paid invoice = credit note first | controls | Medium |
| P6-14 | Year-end closing entries | automatic · later | **Not yet**: balance sheet shows "current earnings" (all revenue − expenses to date). Year-end close to retained earnings can be added with the accountant | accountant input needed | Medium |
| P6-15 | Back-fill of Phase 4/5 documents on DEV | run automatically · button | **Idempotent button/endpoint** (Accounting → Journal → Back-fill); not run automatically on the dev branch | owner controls data writes | Easy |

### Phase 7

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P7-1 | Who may change pay | anyone with `employees.manage` · a dedicated key | **New key `employees.compensation.manage`** (catalog v5; Owner, GM, HR by default). Viewing pay stays `employees.view_compensation`; salary values are never written to the audit log (only which fields changed) | §0.2, confidentiality | Easy — Roles |
| P7-2 | Sensitive documents | public bucket · private bucket + signed links | **Separate private R2 bucket** (`SENSITIVE_FILES`), JSON/base64 upload ≤ 4 MB (PDF/JPEG/PNG/WebP, content-sniffed), **5-minute HMAC links bound to the requesting user**, permission re-checked at download, every link + download audited, soft delete only | §0.10 | Medium |
| P7-3 | Staff / vehicle conflicts | warn · block | **Block in the database** (employee and vehicle reservations use the same exclusion constraint as carts); window = union of the order's cart windows | spec §21 | Hard |
| P7-4 | Leave vs. assignments | allow · block both ways | **Approved leave blocks new assignments, and leave can't be approved over an existing assignment** (`LEAVE_CONFLICT`); approver ≠ the employee | no silent gaps in crews | Easy |
| P7-5 | Payroll basis | — | Monthly = base salary per run (runs ≤ 31 days, **non-overlapping**); hourly = attendance hours × rate; per-event = assignments on events in the period × rate (or the assignment's labour cost); recurring allowances/deductions; open advances recovered up to available pay | spec §21 | Medium |
| P7-6 | Event labour double counting | — | **Never added on top of salary**: event labour is the portion of the same payroll cost posted with the order as a dimension (for event profitability); the rest is overhead; non-overlapping periods mean an event is paid once | spec §21 "no double counting" | Medium |
| P7-7 | Payroll approval | same person · four-eyes | **Calculated by `payroll.run` (HR), approved & posted by a different person with `payroll.post`** (GM/Owner by default); payment is idempotent and once per run | §0.4 | Easy |
| P7-8 | Social-security / tax treatment | compute now · configurable deductions | **Recurring deduction items per employee** (posted to payroll liabilities); statutory rules (SSC %, income tax) to be confirmed with the accountant | Jordan-specific rules need confirmation | Medium |
| P7-9 | Depreciation | daily · monthly straight-line | **Monthly straight-line, starting the month after purchase**, capped at cost − residual; one run per month (`DEPRECIATION_EXISTS`) | spec §22 | Easy |
| P7-10 | Asset acquisition posting | none · on creation | **On creation: Dr fixed assets / Cr chosen funding** (opening balance, supplier credit, cash, bank) | GL must match the register | Easy |
| P7-11 | Asset disposal | direct · approval | **Request + approval by another holder of `assets.dispose`**; posts accumulated depreciation, proceeds, gain/loss | §0.4 | Easy |
| P7-12 | Task permissions | — | Assignees may move their own task's status; reassigning, mandatory tasks and cancelling mandatory tasks need `tasks.manage`; `tasks.view_all` for the team board | least privilege | Easy |
| P7-13 | Workflow-generated tasks | — | Templates per order status (optional assignee role → first active user in that role), **deduplicated per template × order**; mandatory ones block event closure (existing prerequisite) | spec §27 | Easy |
| P7-14 | Recurring tasks | now · with the scheduler | **Phase 8** (scheduled Worker / cron) | needs the scheduler | — |

### Phase 8

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P8-1 | Where the public site lives | `/` with the app at `/app` · `/site` | **`/site/*` (and `/f/<token>` for feedback, `/q/<token>` for quotations)**; the staff app keeps `/`. A custom domain can later point its root to `/site` | no disruption to existing links | Medium |
| P8-2 | Prices on the public site | show · hide | **Hidden** — carts and packages show names, descriptions, guest range, duration and staff only; visitors request a quote | prices depend on guests/distance; avoids stale prices | Easy |
| P8-3 | Spam protection | CAPTCHA (third party) · honeypot + timing + rate limit | **Honeypot field + minimum 3 s fill time + per-IP limit (5/hour, setting)**; no third-party script | privacy, no external dependency | Easy (add Turnstile later) |
| P8-4 | What a website request creates | customer + order · CRM inquiry | **A CRM booking request (inquiry, source = website)**, never a customer or confirmed booking; holders of `website.submissions.view` are notified | spec §28 | Easy |
| P8-5 | Feedback link | permanent · expiring | **Expiring token link (14 days, setting), one submission, only for orders whose service is completed**; new key `feedback.request` (catalog v6) | spec §29 | Easy |
| P8-6 | Publishing reviews | any · consent only | **Only with the customer's explicit consent**, first name only, published by `feedback.publish` (DB check enforces consent) | privacy | Hard |
| P8-7 | Low ratings | — | **Overall ≤ 2 notifies complaint handlers** (`complaints.manage`) | quick recovery | Easy |
| P8-8 | WhatsApp without credentials | pretend / queue · honest "not sent" | **Recorded as not sent + manual wa.me link**; a delivery can only be "submitted" with a provider message id (DB check). Cloud API provider activates when `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` secrets exist | spec §30 | Easy |
| P8-9 | Scheduler | external · Workers Cron | **Workers Cron every 15 min** (+ `system.jobs.run`, new key, for a manual run): hold expiry, recurring tasks, due/overdue task reminders, upcoming-event reminders, overdue invoices, low stock — all deduplicated | spec §27/§30 | Easy |
| P8-10 | Recurring rules | full RRULE · small subset | **DAILY / WEEKLY;BYDAY / MONTHLY;BYMONTHDAY** at 08:00 Amman | covers real needs, testable | Easy |
| P8-11 | Email channel | now · later | **Later** (no provider chosen); the delivery log supports it | needs owner's provider choice | Easy |

### Phase 9

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P9-1 | MFA method (decision D1) | SMS · e-mail · TOTP app | **TOTP authenticator app (RFC 6238)**, required for Owner + Manager tiers (setting), optional for others; secrets AES-GCM encrypted with `MFA_ENCRYPTION_KEY` | no SMS provider/cost, works offline | Medium |
| P9-2 | Login with MFA | session then prompt · no session until verified | **No session until the code is verified** (5-minute signed challenge); wrong codes count toward lockout | strongest | Easy |
| P9-3 | Lost authenticator | recovery codes · admin reset | **Reset by the Owner** (`users.mfa.reset`, new key, catalog v7; Section 0.3 policy, reason, audit, target signed out); recovery codes later | simple, controlled | Easy |
| P9-4 | Enrolment QR code | QR library · manual key + otpauth link | **Manual key + otpauth link** (no extra dependency); QR can be added | smaller bundle | Easy |
| P9-5 | Report export format | XLSX · CSV | **CSV (UTF-8 BOM, CRLF, formula-injection safe)** — opens in Excel with Arabic; needs the report key **and** `reports.export`; audited | no heavy XLSX library | Easy |
| P9-6 | Event profitability source | quotation estimates · ledger | **General ledger lines tagged with the order** (revenue, materials, waste, labour) + recorded transport costs | real, auditable numbers | Medium |
| P9-7 | Offline support | offline posting · drafts only | **Drafts only** (quote form, tasks, event returns) kept on the device; posting always online | §35, avoids conflicting financial/stock records | Medium |
| P9-8 | Code splitting | none · per route | **Per route (55 lazy screens)**: 354 → 277 kB gzip initial | faster first load on phones | Easy |
| P9-9 | Dev-only audit advisories | force-fix · document | **Documented** (docs/11-security-review.md); production deps have 0 vulnerabilities | forced major changes are riskier | Easy |

### Phase 10

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| P10-1 | How §38 is proven | manual checklist · automated | **Automated twice**: API-level (`lifecycle.test.ts`, every step asserted) and browser-level (`e2e/lifecycle.spec.ts` on Neon DEV); extra scenarios in `scenarios.test.ts`; matrix in docs/12-acceptance-matrix.md | repeatable before every release | — |
| P10-2 | Tablet coverage | none · own project | **Playwright `tablet` project (820×1180, touch)** running the RTL layout checks of 17 staff screens + the public site (also on the phone project) | §38 mobile & tablet | Easy |
| P10-3 | Backup restore test | simulate · owner-run | **Owner-run** in Neon (procedure in docs/backup-and-recovery.md) — we never touch production | hard rule | — |

### Repair Phase A (audit fixes, branch `fix/phase-a`, 2026-11-28)

No owner decision (A–G) was changed. Where a fix needed a business choice, the safest option was taken and is listed here.

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PA-1 | Which database may a non-production Worker use? (DJ-AUDIT-0001/0002) | denylist only · pinned allowlist | **Pinned allowlist**: every non-production build (local `wrangler dev`, E2E, **staging**) must have `DEV_DB_FINGERPRINT` and connect only to that database; the build environment is a compile-time constant (`define` per wrangler env), so `APP_ENV` in `.dev.vars` can no longer switch the guard off. **Owner action when staging is created:** set the staging secret `DEV_DB_FINGERPRINT` to the staging branch's fingerprint. | fail closed after the 2026-11-27 incident | Easy |
| PA-2 | Does assigning a role count as granting its keys? (DJ-AUDIT-0003) | tier check only · key check | **Key check**: a non-owner may move a user only between roles whose differing keys they hold themselves (same rule as per-user overrides). The Owner is exempt. | Section 0.2/0.3 "no escalation" | Easy |
| PA-3 | Reused idempotency key with different content (DJ-AUDIT-0004) | replay first result · refuse | **Refuse with 409 `IDEMPOTENCY_KEY_REUSED`** (same content + same user still replays). Keys created before the fix replay only for their original user. | never report success for something not recorded | Easy |
| PA-4 | Cost of event materials consumed/returned after the average cost changed (DJ-AUDIT-0006) | today's average · cost at issue | **Cost at issue** (implements decision P5-11 as written); the company average of what remains is re-derived from the remaining value. | custody must clear to zero; matches P5-11 | Medium — **accountant to confirm** the costing method |
| PA-5 | How do transport costs reach the books? (DJ-AUDIT-0007) | report only · supplier invoice · accrue when entered | **Accrue when entered** on the transport assignment: Dr *Transport & fuel* (6500) / Cr *Accrued expenses* (new account 2500), tagged with the order; edits post only the difference; cancelling an assignment zeroes its costs (old values kept in the audit log) and reverses the entry. Event profitability now reads transport from the ledger (decision P9-6 unchanged in substance). Legacy costs: `POST /api/accounting/backfill` posts them. **Accountant:** when the driver/transport provider is paid, book the payment against *Accrued expenses*, not as a new expense (otherwise it is counted twice). | P&L and event profit agree; Scenario A = 130.000 | Medium — **accountant to confirm** |
| PA-6 | Idempotency key for direct goods receipts (DJ-AUDIT-0005) | one per page · one per dialog | **One per dialog opening** (a retry inside the same dialog is protected; a new receipt gets a new key) | each receipt is a separate document | Easy |
| PA-7 | Audit correction (DJ-AUDIT-0027) | — | Mutation M14 targeted the **write-off** balance check at approval time, not deposit allocation (which is enforced by `OVERPAYMENT` and was verified). Tests now cover all three: deposit allocation, payment allocation, and write-off approved after a partial payment. | correct record | — |

### Repair Phase A2 (branch `fix/phase-a2`, 2026-11-28)

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PA-8 | What stays editable on an issued invoice? (DJ-AUDIT-0008) | nothing · settlement only | **Settlement only**, enforced by a database trigger (migration 0009): `amount_paid`, `amount_credited`, `amount_written_off`, `status` (never back to draft), `collector_user_id`, `notes`, `updated_at`. Amounts, customer, order, dates, numbering and lines are frozen; issued invoices cannot be deleted. A credit note may get its lines only in the transaction that creates it. The API answers `409 RECORD_LOCKED`. No accounting rule changed. | Section 0.4: corrections only via credit note / reversal | Easy (one migration) |
| PA-9 | Production without the MFA secret (DJ-AUDIT-0015) | warn · refuse privileged · refuse everyone | **Refuse Owner/Manager tiers** (login and existing sessions → `503 MFA_NOT_CONFIGURED`), whatever the `mfa_required_for_managers` setting says; staff keep working. Only a production **build** does this (compile-time), so local DEV/E2E are unchanged. `/api/health` shows `mfaConfigured`, and `npm run smoke` with `SMOKE_URL` fails a release without the secret. | never silently drop to password-only for privileged accounts | Easy |
| PA-10 | Rate limit for public link lookups (DJ-AUDIT-0030) | per route · shared miss budget | **Shared miss budget**: failed quotation/feedback token lookups (view, accept, reject, submit) from one IP: **10 per 10 minutes**, then 429. Opening a real link never counts. The existing per-route limits stay. Quote requests must now send the form fill time (`startedAt`); the website form always does. | stops token guessing without bothering customers | Easy (constant in `lib/rate-limit.ts`) |

### Repair B–F (branch `fix/phase-b-f`, 2026-11-28)

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PB-1 | Which "today" do forms default to? (FE-18) | device date · UTC date · business time zone | **Business time zone** (Asia/Amman by default) through `todayInBusinessTz()`; a guard test forbids the UTC pattern | between 00:00–03:00 the UTC date is yesterday | Easy |
| PB-2 | How long are form drafts kept on a device? (FE-23) | forever · fixed expiry | **Staff drafts 7 days; the public visitor's quote request 24 hours**; expired drafts are deleted; **logout deletes every draft** (language and layout preferences stay). A draft is NOT deleted when a session merely times out, so typed work survives a re-login. | personal data must not linger on shared devices | Easy (constants in `lib/drafts.ts`) |
| PB-3 | E2E in CI | enable now · document | **Documented** in `docs/ci-e2e.md`: it needs a Neon API key only the owner can create | instruction: no new secrets | Easy once the key exists |
| PB-4 | Bundle splitting | per-route only · vendor groups | **Vendor groups** (react, ui, data, i18n) on top of the existing per-route lazy loading | entry 906 → 197 kB; libraries cached across releases | Easy |

### Silent saves (branch `fix/ui-silent-saves`, DJ-AUDIT-0021/0022/0023, 2026-11-29)

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PC-1 | What happens when logout fails on the server? | go to login anyway · stay | **Stay signed in and say so** (the session is still open on the server). A 401 (already ended) counts as logged out. | a shared device must never look logged out while the session lives | Easy |
| PC-2 | May an approval or a leave request be rejected without a reason? | allowed · required | **A reason (≥ 3 characters) is required for every rejection, enforced on the server** (shared `decisionSchema`); approvals may still add optional notes. The leave screen now asks for the reason. | Section 0.4: sensitive decisions leave an audit trail | Easy |
| PC-3 | Payroll run cancel / post | one click · confirm | **Cancel = confirmation + the user's own reason** (the hard-coded "recalculate" is gone); **post = confirmation**. | audit trail; avoids mistaking "Cancel run" for "close dialog" | Easy |
| PC-4 | Removing a customer contact / stopping a pay item | one click · confirm | **Confirmation dialog** (the server already soft-deletes and audits both). | destructive action | Easy |
| PC-5 | Errors that escape a handler | ignore · global toast | **A global safety net** shows any unhandled async failure as a translated toast; action buttons (`AsyncButton`) are busy while running, send one request per click, and show success only after the server confirmed. | nothing fails silently | Easy |
| PC-6 | Draft documents created without an idempotency key (FE-21: order, manual invoice, supplier invoice, manual journal, stock adjustment request) | add keys now · later | **Not changed in this step**: the server does not accept a key on these routes yet, and they create drafts/requests (not postings). Double clicks are now blocked by busy buttons; a retry after a lost response can still create a second **draft**. Listed for a later server change. | needs server work; low impact | Medium |

### Fewer database round trips (branch `fix/perf-db-calls`, 2026-11-29)

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PP-1 | How to make requests faster on a distant database | raise test timeouts · cache across requests · fewer round trips | **Fewer round trips per request**, no timeout changes and no caching between requests: permissions are still read from the database on every request (a revocation still takes effect immediately). Caches live only for one request/transaction. | correctness first; faster on any network | — |
| PP-2 | Where the savings come from | — | Session + user + role + permissions in **one** query (was 3); order and event responses in **one** query each with nested JSON decoded by Drizzle (was 4–5; equivalence tests prove identical output); posting accounts resolved in one query per journal and remembered for the transaction; stock locations, products, open periods and settings looked up once per request; no duplicate checks for documents created in the same transaction (the unique index still guards them). | measured with a statement counter over the whole §38 lifecycle | Easy |
| PP-3 | Guarding against regressions | none · budgets | **Round-trip budgets** in `lifecycle.test.ts` for the 12 heaviest write requests (set to today's counts) and a cap of 6 statements for every authenticated read. | a later change cannot silently make DEV/production slow again | Easy |

### Dashboard, statements and receipts (branch `fix/reports`, DJ-AUDIT-0017/0018, 2026-11-29)

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PR-1 | Where do dashboard money figures come from? | own queries · the ledger | **The general ledger through the same function as the Profit & Loss report** (revenue, expenses, net profit for the chosen dates, default = this month) and ledger balances at the end of the period (receivables, payables, cash & bank). Tests prove they equal the reports. | figures must match the books | — |
| PR-2 | Permissions for the new figures and documents | reuse data keys · new keys | **Five new keys (catalog v8, 177 keys)**: `dashboard.kpis.operations.view`, `dashboard.kpis.financial.view`, `receivables.statements.view`, `payables.statements.view`, `payments.receipts.view`. A dashboard figure needs its dashboard key **and** the key of its own data (e.g. `inventory.view`, `reports.financial.pnl`), so nothing becomes visible that was not before. Defaults: operations key for every role (figures still filtered by data keys); financial key, statements and receipts for the Accountant (Owner = all; General Manager = all except the two keys it already lacked). | Section 0.2: every feature has its own key; no permission loosened | Easy (admin UI) |
| PR-3 | What is a customer / supplier statement? | invoice list · ledger | **The receivables (or payables) control-account lines tagged with that customer (supplier)**, with opening balance, running balance and closing balance; unapplied deposits are shown separately for customers. Tests cross-check the closing balance against the open invoices / unpaid supplier invoices. | always agrees with the books | Medium |
| PR-4 | Receipt for refunds | none · voucher | Refunds print as **"سند صرف (استرداد)"** from the same page; reversed payments show **"معكوسة"** on the document. | one document type per payment | Easy |
| PR-5 | Dashboard "modules will appear" text (DJ-AUDIT-0032) | keep · replace | Replaced: the card now appears only when the role has no figures at all, and says so; the "24 hours" label no longer mixes Arabic-Indic and Latin digits. | accurate text | Easy |

### Invoice print view (branch `feat/invoice-print`, 2026-11-29)

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PI-1 | Permission | reuse `invoices.view` · new key | **New key `invoices.print`** (catalog v9, 178 keys); granted by the templates that hold `invoices.*` (Accountant, General Manager; Owner = all). | Section 0.2 | Easy |
| PI-2 | Can a draft be printed? | no · yes, marked | **Yes, marked "مسودة — ليست فاتورة صادرة"** so it can be reviewed; cancelled documents show "ملغاة". | review before issue; never mistaken for an issued invoice | Easy |
| PI-3 | Tax / JoFotara fields | invent · placeholders | **Explicit placeholders** (seller tax number, JoFotara invoice ID, QR code) in a dashed box titled "حقول مؤقتة بانتظار المحاسب"; the API returns `eInvoicing.status = 'not_configured'` and `null` values. Nothing is invented. | waits for the accountant (DJ-AUDIT-0019) | Medium (needs the JoFotara spec) |
| PI-4 | Customer contact details on the invoice | phone/address · none | **Name, company, customer code and city only**; phone and address stay behind `customers.view_contact`. | minimum personal data on a printed document | Easy |

### Cleanup (branch `fix/cleanup`, DJ-AUDIT-0009/0011/0012, 2026-11-29)

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PX-1 | Keys enforced nowhere (0009) | remove · deprecate · wire | **Wire `orders.view_financials`** (the order's financial status is now left out of order detail, the orders list and the customer page for roles without it); **deprecate `customers.merge` and `reports.budget.view`** (their features do not exist; keys are never removed — they stay in the catalog and database, cannot be newly assigned and grant nothing). Catalog v10, 178 keys (176 active). A role or user may keep a deprecated key it already holds so existing roles can still be saved. | no dead toggles; no permission loosened | Easy (un-deprecate when the feature is built) |
| PX-2 | Unreadable database address (0011) | allow · deny | **Denied** (fail closed) in every guard. | incident rule | — |
| PX-3 | Endpoint chosen inside the connection string (0012) | ignore · compare · refuse | **Refused everywhere** — `options=endpoint=…` or a password `endpoint=…$…`/`;…` — for db scripts and for every Worker build including production. Neon only needs this for clients without SNI, which we do not use. | the host and fingerprint must say which database is used | Easy |

### WhatsApp consent, retries and dead letter (branch `fix/batch-g`, DJ-AUDIT-0016, 2026-12-01)

| # | Question | Options | Choice | Why | How hard to change |
|---|---|---|---|---|---|
| PW-1 | When is consent required? | provider sends only · every send | **Every send, including the manual wa.me link** when WhatsApp is not configured: no recorded `whatsapp_consent` → `409 WHATSAPP_CONSENT_REQUIRED`, nothing recorded or sent. Consent is **re-checked before every retry**; if it was withdrawn the delivery is cancelled (`consent_withdrawn`) and audited. | safest for the customer and the brand; the manual link is still a message from the business | Easy |
| PW-2 | How is consent recorded? | flag only · flag + audit | Existing flag and time on the customer, plus audit records **`customer.whatsapp_consent_granted` / `_withdrawn`** (who and when) on create and edit. No new permission: recording consent is part of `customers.create` / `customers.edit`. | evidence of consent without a schema change | Easy |
| PW-3 | Retry schedule | fixed · exponential | **5 attempts in total**: the first immediately, then after 1 min, 5 min, 25 min and ~2 h (60 s × 5ⁿ, capped at 12 h). Constant `WHATSAPP_MAX_ATTEMPTS` in `apps/worker/src/lib/whatsapp-delivery.ts`. | covers short provider outages without spamming | Easy (constant) |
| PW-4 | What is a dead letter? | new status (migration) · existing columns | **No migration:** a dead-lettered delivery is `status = failed` with **no next attempt**, plus an audit record `whatsapp.dead_lettered`. The delivery log shows it as "فشلت نهائياً" with the attempts and last error. Messages the queue consumer cannot process at all (e.g. database unreachable) are retried 3× by Cloudflare and then go to a **dead-letter queue** whose consumer dead-letters the delivery the same way. There is no "send again" button yet (staff can send a new message). | no schema change on production; nothing silent | Medium (button = new key) |
| PW-5 | Queues per environment | dev only · all | **`dj-whatsapp-<env>` + `dj-whatsapp-dlq-<env>`** for dev (simulated locally by `wrangler dev`), staging and production in `wrangler.jsonc`. **The owner must create the staging/production queues before the next deploy** (`npx wrangler queues create dj-whatsapp-production` and `… dj-whatsapp-dlq-production`); a deploy without them fails loudly. If the queue binding is ever missing, the 15-minute scheduled job retries overdue deliveries instead (safety net, also covers a lost queue message). | Cloudflare Queues as requested, with a fallback that never loses a retry | Easy |
| PW-6 | Double sends | — | Each attempt **claims** the delivery with one conditional update (due and still pending) and holds a 5-minute lease, so the queue, a duplicate message and the scheduled job can never send the same message twice. Still "submitted" only with the provider's message id (database check). | at-most-once per attempt | — |
