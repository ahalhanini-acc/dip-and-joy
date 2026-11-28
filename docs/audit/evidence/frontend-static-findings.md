# Frontend static findings: apps/web (read-only audit)

Scope: `apps/web/src` (React + Vite PWA). I only read the source and ran small node/grep scripts over it. I did not run the app.
Date: 2026-11-28. Branch: `audit/v1`.
Severity is a guess: P1 means money/stock can be wrong or silently lost, P2 means a real defect with user-visible or integrity impact, P3 means minor.
Confidence: **CONFIRMED** means I saw it when reading the code. **SUSPECTED** means it depends on server behaviour I did not fully trace.

Context I confirmed and used below:
- `api()` (`apps/web/src/lib/api.ts:14-45`) throws `ApiClientError` on every non-2xx response and on network failure (`NETWORK_ERROR`). It never sends an idempotency header. Idempotency is a body field (`idempotencyKey`) required by the server only on these routes: opening balance, GRN, purchase return, employee advance, payroll pay, payment, refund, supplier payment, material issue, material return, and WhatsApp send (`apps/worker/src/routes/*.ts`, `once(...)`).
- Server `once()` (`apps/worker/src/lib/idempotency.ts:468-482`) keys on `scope:key` only. It stores `requestHash: scope`, so the request body is not hashed. Any repeat of a key returns the stored result with `replay: true`, whatever the new body contains.
- `Button` disables itself while `loading` (`components/ui/button.tsx:39`). `ConfirmDialog` disables its submit while busy (`components/ui/confirm-dialog.tsx:78`).
- QueryClient: `mutations.retry: false`, `queries.retry: 1` (`main.tsx:9-15`). There is no global query or mutation error handler.

---

## 1. Silent failures, error handling, double submit

### FE-01 · P1 · Direct goods receipts reuse one idempotency key. The second and later receipts are silently dropped.
- `pages/purchasing/PurchasingPage.tsx:223` creates `const [key] = useState(newKey)` once per `ReceiptsTab` mount.
- `pages/purchasing/PurchasingPage.tsx:236`: every "direct receipt" `DocDialog` submit sends `idempotencyKey: key`.
- Server: `apps/worker/src/routes/purchasing.ts:237` `once(tx, 'grn', input.idempotencyKey, ...)` and `:276` `return c.json({ receipt: out.result, replay: out.replay }, out.replay ? 200 : 201)`.
- What happens: the first direct GRN posts. A second direct GRN entered in the same tab session (different supplier, products or quantities) goes out with the same key. The server replays the first receipt with HTTP 200. The UI never checks `replay`, closes the dialog and refreshes the list as if it succeeded. No stock is received and no error is shown.
- Why it is a defect: received goods vanish with no error. This breaks §0.4 ("nothing is ever silently lost"), and inventory and payables are understated.
- Confidence: CONFIRMED by reading (client key scope and server replay semantics). The key resets when the user leaves the tab, because Radix Tabs unmount inactive content.

### FE-02 · P2 · Opening balance makes a fresh idempotency key on every submit, so it has no retry protection.
- `pages/inventory/InventoryPage.tsx:100` sends `idempotencyKey: newKey()` inside `submit()`.
- What happens: suppose the request reaches the server and commits, but the response is lost (`NETWORK_ERROR`). The user clicks Confirm again with a new key and a second opening balance posts.
- Why it is a defect: the server asks for idempotency on stock postings to stop this exact duplicate.
- Confidence: CONFIRMED by reading. Double-click is blocked by `loading`. Only a retry after a lost response duplicates.

### FE-03 · P2 · Event material issue makes a fresh idempotency key on every click.
- `pages/events/EventsPage.tsx:104`: `act(..., { idempotencyKey: newKey(), kind: 'planned' })`.
- What happens: the same lost-response retry as FE-02 issues stock twice. Server-side status checks may block it, because the event may leave `preparing`. I did not trace that.
- Confidence: CONFIRMED (client); SUSPECTED (actual duplication).

### FE-04 · P2 · Accounting "backfill" has no error handling and no busy state.
- `pages/finance/AccountingPage.tsx:118`: `onClick={async () => { const r = await api(...'/api/accounting/backfill'...); toast.success(...) }}`. There is no try/catch and no `loading`.
- What happens: a failure becomes an unhandled promise rejection and the user sees nothing. Repeated clicks fire parallel backfill posts to the journal.
- Confidence: CONFIRMED by reading. Whether a duplicate backfill double-posts depends on the server: SUSPECTED.

### FE-05 · P2 · A failed query is shown as "no data" (empty state) instead of an error.
Pattern: `q.isPending ? <Skeleton/> : !q.data?.items.length ? <EmptyState/> : ...` with no `isError` branch or guard in the component:
- `pages/purchasing/PurchasingPage.tsx:68` (purchase requests), `:148` (purchase orders), `:230` (goods receipts), `:289` (supplier invoices)
- `pages/inventory/InventoryPage.tsx:158` (stock movements), `:212` (stock counts)
- `pages/finance/AccountingPage.tsx:121` (journal entries), `:237` (accounting periods)
- `pages/hr/AttendancePage.tsx:51`, `:101` (attendance / leave). This file has no `isError` at all.
- `pages/engagement/EngagementPages.tsx:59`, `:188` (website submissions / complaints)
- `pages/ops/OpsPages.tsx:46` (vehicles)
- `pages/orders/OrderPricing.tsx:98` (order items show "none"), `:129` (quotation versions show "no versions")
- Why it is a defect: a 403, 500 or network error looks like "there are no journal entries / no open POs / no periods". Users may then re-create documents or decide the work is done.
- Confidence: CONFIRMED by reading.

### FE-06 · P2 · Order-page finance and stock panels disappear when their query fails.
- `pages/finance/InvoicesPage.tsx:258`: `if (!can('invoices.view') || !q.data) return null;` (order finance: invoice, deposits, financial status).
- `pages/inventory/InventoryPage.tsx:276`: `if (!can('inventory.view') || !q.data?.lines.length) return null;` (stock reservations and shortages).
- What happens: on an error the panel is not rendered at all. A user with permission cannot tell "no invoice yet" or "no shortage" apart from "load failed". The "Create invoice" and "Reserve stock" buttons also vanish.
- Confidence: CONFIRMED by reading.

### FE-07 · P2 · A failed logout is treated as success. The server session stays alive.
- `components/layout/AppShell.tsx:138-145`: `try { await api('/api/auth/logout') } finally { clear(); qc.clear(); navigate('/login') }`.
- What happens: if the logout POST fails (offline, 5xx), the UI shows the login screen but the HttpOnly session cookie and the server session remain. Reloading calls `/api/auth/me` (`lib/auth.tsx:19-31`) and the user is logged back in. On a shared device the next person inherits the session.
- Confidence: CONFIRMED by reading.

### FE-08 · P2 · Several async click handlers have no try/catch, so failures are invisible (unhandled rejections).
- `components/layout/NotificationBell.tsx:41`: mark all read.
- `pages/customers/CustomerDetailPage.tsx:153`: **delete customer contact**. There is also no confirmation and no reason prompt, which matters under §0.4 for a destructive action.
- `pages/hr/EmployeesPage.tsx:135`: **deactivate compensation item** (allowance/deduction, which affects payroll). There is no confirmation and no reason.
- `pages/ops/OpsPages.tsx:192`: complete maintenance record.
- `pages/engagement/EngagementPages.tsx:114`: FAQ publish toggle. `:168`: feedback publish.
- `pages/ops/TasksPage.tsx:188`: workflow task template activate/deactivate.
- Confidence: CONFIRMED by reading. Whether the server requires a reason or soft-deletes contacts is a backend check.

### FE-09 · P2 · Stock count "Submit" throws away counted quantities the user has not saved.
- `pages/inventory/InventoryPage.tsx:257` (Save → `PUT /lines` with `edits`) and `:258` (Submit → `POST /submit`, which does not send `edits`).
- What happens: a counter types the counted quantities and clicks Submit straight away. The typed values are never sent, and the count is submitted with whatever was saved before (possibly nothing). Once it is no longer `counting`, the inputs disappear.
- Confidence: CONFIRMED by reading. The server may reject submitting lines with no counts: SUSPECTED.

### FE-10 · P3 · Form input is cleared even when the save failed.
The helper swallows the error (sets `error`, does not rethrow), then `.then(...)` or the next statement resets the form:
- `pages/engagement/EngagementPages.tsx:266` (WhatsApp template; `run` defined at `:254`) and `:288` (recurring task)
- `pages/ops/OpsPages.tsx:53` (vehicle) and `:68` (transport provider); `save` defined at `:37`
- `pages/ops/TasksPage.tsx:120` (task comment; `act` defined at `:103`)
- Confidence: CONFIRMED by reading.

### FE-11 · P2 · Several state-changing buttons have no busy/disabled state, so a double click sends duplicate requests.
- Financial: `pages/purchasing/PurchasingPage.tsx:297` post supplier invoice. `pages/finance/AccountingPage.tsx:165` post journal entry. `pages/finance/InvoicesPage.tsx:266` create invoice from order. `pages/ops/OpsPages.tsx:100` run depreciation. `pages/finance/AccountingPage.tsx:233` create fiscal year.
- Approval: `pages/purchasing/PurchasingPage.tsx:76` approve purchase request, `:157` approve PO.
- Other: `pages/hr/PayrollPage.tsx:51` create payroll run (submit button has no `loading`; handler at `:45`). `pages/inventory/InventoryPage.tsx:210` create stock count. `pages/orders/OrderPricing.tsx:141` send quotation. `pages/events/EventsPage.tsx:168-169` checklist complete/approve.
- Why it is a defect: none of these send an idempotency key, so protection rests entirely on server state checks.
- Confidence: CONFIRMED (no busy state). SUSPECTED (actual duplicate records). Most of these are status transitions the server probably rejects the second time; payroll run creation, stock count creation and depreciation runs are the most likely to duplicate.

### FE-12 · P2 · A payroll run is cancelled with no confirmation and a hard-coded reason.
- `pages/hr/PayrollPage.tsx:85`: `api('/api/payroll-runs/${id}/cancel', { body: { reason: 'recalculate' } })` sits on a plain button labelled "Cancel", next to the dialog's own controls.
- `:86`: posting payroll has no confirmation either.
- Why it is a defect: the project rule is "every sensitive action requires a reason". The audit trail records a fixed string the user never typed. A run can also be cancelled by mistaking this button for "close dialog".
- Confidence: CONFIRMED by reading.

### FE-13 · P3 · The event "send back" dialog closes as if it succeeded when the call fails.
- `pages/events/EventsPage.tsx:145`: `onConfirm={async (reason) => act(...)}`. `act` (`:73-77`) catches and does not rethrow, so `ConfirmDialog` always calls `close(false)` (`components/ui/confirm-dialog.tsx:58-59`). The error appears only in the page banner and the reason text is lost.
- Confidence: CONFIRMED by reading.

### FE-14 · P3 · The feedback-link button says "copied" even when copying failed.
- `pages/engagement/EngagementPages.tsx:339`: `await navigator.clipboard?.writeText(r.url).catch(() => undefined); toast.success(t('eng.linkCopied'))`. The URL is never displayed, so a clipboard failure (permissions, or an insecure context where `navigator.clipboard` is undefined) means the generated link is lost.
- Confidence: CONFIRMED by reading.

### FE-15 · P3 · Payment-type dialogs keep one key per dialog, and the server replays by key alone.
- `pages/finance/InvoicesPage.tsx:183` (payment/deposit), `pages/finance/PaymentsPage.tsx:81` (refund), `pages/finance/ReceivablesPage.tsx:156` (supplier payment), `pages/hr/EmployeesPage.tsx:213` (advance), `pages/hr/PayrollPage.tsx:69` (pay run).
- What happens: if a submit commits but the response is lost, and the user then changes the amount and resubmits, the server replays the original result (`idempotency.ts:472` stores `requestHash: scope`). The UI reports success for an amount that was never posted. The common case (identical retry) is handled correctly.
- Confidence: SUSPECTED. It is an edge case and the fix belongs mostly on the server (hash the body and reject a mismatch).

### FE-16 · P3 · A server outage looks like a logout.
- `lib/auth.tsx:19-32`: a `/api/auth/me` 5xx or network error (after retries) leaves `q.data` undefined, so `me = null`. `App.tsx:92` then redirects to `/login`. No error is shown.
- Confidence: CONFIRMED by reading.

### FE-17 · P3 · CSV exports are plain links, so server errors download as a file.
- `pages/reports/ReportsPage.tsx:34`, and the `/api/customers/export.csv` href (customers list). A 403 or 500 JSON body is saved as a `.csv` download with no error in the UI.
- Confidence: SUSPECTED. It depends on the response headers the server sends.

### FE-18 · P3 · Default dates use the UTC date, not Asia/Amman.
- `pages/finance/AccountingPage.tsx:181` (journal `entryDate`), `pages/purchasing/PurchasingPage.tsx:23` (PO order date, supplier invoice/due dates), `pages/finance/FinancialReportsPage.tsx:19`, `pages/reports/ReportsPage.tsx:41`, `pages/hr/AttendancePage.tsx:66`, `pages/ops/OpsPages.tsx:144` and `:205` (asset purchase/disposal date), `pages/calendar/CalendarPage.tsx:25`. All use `new Date().toISOString().slice(0, 10)`.
- What happens: between 00:00 and 03:00 Amman time the default date is yesterday. A manual journal entry made then can land in the previous day, or the previous period at month end.
- Confidence: CONFIRMED by reading (CLAUDE.md mandates Asia/Amman).

### FE-19 · P3 · Any error on a public site page is shown as "page not found".
- `pages/site/PublicSite.tsx:182`: `if (q.isError) return <EmptyState title={t('site.notFound')} />`, including for 5xx and network errors.
- Confidence: CONFIRMED by reading.

### FE-20 · P3 · An approval can be rejected without a reason.
- `pages/approvals/ApprovalsPage.tsx:58-64`: notes are optional for both approve and reject. The server may enforce a reason; I did not check.
- Confidence: SUSPECTED.

### FE-21 · P3 · Documents created without an idempotency key can duplicate after a lost response.
- `pages/orders/OrderCreatePage.tsx:157` (orders), `pages/finance/InvoicesPage.tsx:89` (manual invoice), `pages/purchasing/PurchasingPage.tsx:307` (supplier invoice), `pages/finance/AccountingPage.tsx:192` (manual journal entry), `pages/inventory/InventoryPage.tsx:98` (stock adjustment request).
- Confidence: SUSPECTED. These are drafts or approval requests, so the impact is lower.

### FE-22 · P3 · A failed save of the user's language preference is swallowed.
- `components/layout/AppShell.tsx:103`: `.catch(() => undefined)` on `PATCH /api/auth/me` (locale). Minor.
- Confidence: CONFIRMED by reading.

---

## 2. Offline behaviour and storage

Confirmed safe:
- **Financial or stock postings cannot be queued offline.** There is no outbox, background sync or replay code. `api()` throws `NETWORK_ERROR` when offline (`lib/api.ts:27-30`) and every mutation surfaces it. `useOnline` (`lib/useOnline.ts`) only drives a status badge (`AppShell.tsx:126`). `drafts.ts:3-7` documents that drafts are never auto-posted; I verified this, as every `useDraft` consumer posts only on an explicit submit.
- **The service worker does not cache API responses.** `vite.config.ts` has `runtimeCaching: []` and `navigateFallbackDenylist: [/^\/api\//]`, and the precache covers only static `js,css,html,svg,png,woff2`. `public/_headers` sets `no-cache` on `/index.html` and `/sw.js`.
- Mutations are never auto-retried (`main.tsx:13`).

### FE-23 · P3 · Drafts are kept in localStorage with no expiry and are not cleared on logout. One of them holds a visitor's name and phone number.
- Storage: `localStorage`, key prefix `dj.draft.` (`lib/drafts.ts:8,35`). `savedAt` is written (`:35`) but never read, so drafts never expire.
- Logout (`components/layout/AppShell.tsx:138-145`) clears only the React Query cache. `dj.draft.*` survives for the next user of the device.
- What is stored:
  - `dj.draft.site-quote` (`pages/site/PublicSite.tsx:193`): public visitor **name, phone**, event date/time, guests, city, event type, free-text details. This is PII. It is cleared only after a successful submit.
  - `dj.draft.task-new-<orderId|general>` (`pages/ops/TasksPage.tsx:137`): task title, description, assignee id, due date, checklist.
  - `dj.draft.event-returns-<orderId>` (`pages/events/EventsPage.tsx:184`): returned/consumed/wasted quantities and food-safety status.
- No salaries, national IDs, employee documents or payment data are drafted. Employee and compensation forms use plain component state.
- Confidence: CONFIRMED by reading.

### FE-24 · P3 · An event-returns draft can be submitted twice after a lost response.
- `pages/events/EventsPage.tsx:185` makes a new key on every mount, and `:191` calls `clearDraft()` only after a response arrives. If the POST commits but the response is lost, the draft is still there. After a reload the user resubmits it with a new key.
- Confidence: SUSPECTED. The server may reject lines already reconciled (`reconciledAt`); I did not trace that.

---

## 3. Routes and controls

### Route inventory (`apps/web/src/App.tsx`)

| Path | Component | UI guard (App.tsx) | Menu-linked (nav.ts) | Placeholder |
|---|---|---|---|---|
| `/q/:token` | PublicQuotationPage | public | no (sent as a link) | no |
| `/site` | PublicLayout → SiteHome | public | no (public site nav) | no |
| `/site/carts` | SiteCarts | public | site nav | no |
| `/site/packages` | SitePackages | public | site nav | no |
| `/site/faq` | SiteFaq | public | site nav | no |
| `/site/request` | SiteRequest | public | site nav / CTA | no |
| `/site/p/:slug` | SitePage | public | footer (`about`, `terms`, `privacy`) | no (content comes from the CMS; FE-19) |
| `/f/:token` | FeedbackPage | public | no (sent as a link) | no |
| `/quotations/:id/print` | QuotationPrintPage | auth + `quotations.view` | no (linked from OrderPricing) | no |
| `/login` | LoginPage | PublicOnly | n/a | no |
| `/mfa-setup` | MfaSetupPage | auth (mfa route) | n/a | no |
| `/change-password` | ChangePasswordPage | auth (pw route) | n/a | no |
| `/` (index) | DashboardPage | `dashboard.view` | yes | no (shows only 3 security widgets) |
| `/customers` | CustomersListPage | `customers.view` | yes | no |
| `/customers/:id` | CustomerDetailPage | `customers.view` | no (in-app links) | no |
| `/inquiries` | InquiriesListPage | `inquiries.view` | yes | no |
| `/inquiries/:id` | InquiryDetailPage | `inquiries.view` | no | no |
| `/orders` | OrdersListPage | `orders.view` | yes | no |
| `/orders/new` | OrderCreatePage | `orders.create` | no (button) | no |
| `/orders/:id` | OrderDetailPage | `orders.view` | no | no |
| `/calendar` | CalendarPage | `calendar.view` | yes | no |
| `/carts` | CartsPage | `carts.units.view` | yes | no |
| `/catalog/products` | ProductsPage | `products.view` | yes | no |
| `/catalog/recipes` | RecipesPage | `recipes.view` | yes | no |
| `/catalog/packages` | PackagesPage | `packages.view` | yes | no |
| `/events` | EventsPage | `events.view` | yes | no |
| `/events/:id` | EventDetailPage | `events.view` | no | no |
| `/checklist-templates` | ChecklistTemplatesPage | `checklists.templates.manage` | yes | no |
| `/website` | WebsiteAdminPage | `website.content.manage\|website.submissions.view` | yes | no |
| `/feedback` | FeedbackAdminPage | `feedback.view\|complaints.view` | yes | no |
| `/messaging` | MessagingPage | `notifications.whatsapp.send\|notifications.delivery_logs.view\|system.jobs.run` | yes | no |
| `/my-work` | MyWorkPage | `tasks.view_own\|attendance.record_own\|leave.request` | yes | no |
| `/tasks` | TasksPage | `tasks.view_own` | yes, but under a different key (FE-25) | no |
| `/employees` | EmployeesPage | `employees.view` | yes | no |
| `/employees/:id` | EmployeeDetailPage | `employees.view` | no | no |
| `/attendance` | AttendancePage | `attendance.view\|leave.approve\|leave.request` | yes (`attendance.view\|leave.approve`) | no |
| `/payroll` | PayrollPage | `payroll.view` | yes | no |
| `/transport` | TransportPage | `transportation.view` | yes | no |
| `/assets` | AssetsPage | `assets.view` | yes | no |
| `/reports` | ReportsPage | 6 `reports.*.view` keys | yes | no |
| `/invoices` | InvoicesPage | `invoices.view` | yes | no |
| `/invoices/:id` | InvoiceDetailPage | `invoices.view` | no | no |
| `/payments` | PaymentsPage | `payments.view` | yes | no |
| `/receivables` | ReceivablesPage | `receivables.view\|payables.view` | yes | no |
| `/accounting` | AccountingPage | `accounting.accounts.view\|accounting.journal.view` | yes | no |
| `/financial-reports` | FinancialReportsPage | 6 `reports.financial.*` keys | yes | no |
| `/inventory` | InventoryPage | `inventory.view` | yes | no |
| `/purchasing` | PurchasingPage | `purchasing.view` | yes | no |
| `/suppliers` | SuppliersPage | `suppliers.view` | yes | no |
| `/approvals` | ApprovalsPage | `approvals.view` | yes | no |
| `/admin/lookups` | LookupsPage | `lookups.manage` | yes | no |
| `/admin/users` | UsersListPage | `users.view` | yes | no |
| `/admin/users/:id` | UserDetailPage | `users.view` | no | no |
| `/admin/roles` | RolesListPage | `roles.view` | yes | no |
| `/admin/roles/:id` | RoleDetailPage | `roles.view` | no | no |
| `/admin/audit` | AuditLogPage | `audit.view` | yes | no |
| `/admin/login-history` | LoginHistoryPage | `login_history.view` | yes | no |
| `/admin/settings` | SettingsPage | `settings.view` | yes | no |
| `/account` | AccountPage | authenticated only | user menu | no |
| `*` (in shell) | NotFoundPage | — | — | — |

Link check: every sidebar entry (`components/layout/nav.ts:12-90`, 40 entries) and every static or templated `to=` / `navigate()` target resolves to a route above. I found no dead links, no buttons without handlers, no TODO handlers and no "coming soon" placeholder pages (grep for `todo|fixme|coming soon|not implemented` matched only the task status value `'todo'`).

### FE-25 · P3 · The Tasks menu link and its route guard use different keys.
- `components/layout/nav.ts:51` shows `/tasks` for `tasks.view_all|tasks.manage|tasks.templates.manage`. `App.tsx:204` guards the route with `tasks.view_own`.
- What happens: a user granted `tasks.view_all` or `tasks.templates.manage` whose `tasks.view_own` has been removed (per-user deny) sees the link and gets the Forbidden page.
- Confidence: CONFIRMED by reading (the mismatch). Its practical impact depends on the role setup; `SELF_SERVICE` in `packages/shared/src/permissions/roles.ts:29` normally includes `tasks.view_own`.

### FE-26 · P3 · Without `dashboard.view`, every login lands on the Forbidden page.
- The index route requires `dashboard.view` (`App.tsx:163`). After login, `PublicOnly` sends everyone to `/` (`App.tsx:102`). There is no fallback to the first permitted page.
- Confidence: CONFIRMED by reading.

Forms that lose input on error: see FE-10, FE-09 and FE-13. Every other dialog form I read keeps its state when `api()` throws.

---

## 4. i18n

Automated check (node script over `src/**/*.ts(x)`, excluding tests):
- `ar.json` and `en.json` both have **1747 leaf keys** and are in exact parity (0 keys in only one file).
- Static `t('...')` keys and key-like `label:` / `crumb:` / `title:` strings: **0 missing** in either locale.
- Backend error codes found in `apps/worker/src` and `packages/shared/src` (93 codes): **all present** under `errors.*` in both locales.
- 127 template-literal (dynamic) `t(\`...\`)` calls. I spot-checked the enumerated families (`status.doc`, `movement`, `finance.kinds`, `events.exec`, `hr.runStatus`, `status.approval`, `purpose`, `finance.periodStatus`, `requirement`, `costWarning`, `costBucket`, `reports.tabs`, `dashboard.widgets`, `eng.deliveryStatus`, `settings.keys/groups`, `finance.close|reopen|lock`, `hr.allowance|deduction`) and found them complete, except FE-27.
- No Arabic literals in components (grep for U+0600–U+06FF: none).

### FE-27 · P3 · The reports page uses a translation family that does not exist.
- `pages/reports/ReportsPage.tsx:90`: `t(\`customers.sources.${x.source}\`, { defaultValue: x.source })`. `customers.sources` is missing from both locales; the real family is `source.*`. The Arabic UI shows raw enum values such as `phone_call` and `instagram`.
- Confidence: CONFIRMED by reading plus the script.

### FE-28 · P3 · Some UI strings are hard-coded instead of translated.
- `pages/engagement/EngagementPages.tsx:268`: `<option>utility</option>`, `<option>marketing</option>`. `:267`: `AR` / `EN` option labels.
- `pages/orders/OrdersListPage.tsx:67-68`: `aria-label="from"` / `"to"`.
- `pages/orders/OrderCreatePage.tsx:101`: `aria-label="steps"`.
- `components/ui/pagination.tsx:11`: `aria-label="pagination"`.
- `pages/site/PublicSite.tsx:222`: honeypot label `Website`. This is intentional and hidden from people.
- Confidence: CONFIRMED by reading.

### FE-29 · P3 · Toast messages reuse the wrong translation keys.
- `pages/orders/OrderCreatePage.tsx:171` shows `t('users.created')` ("Account created." / "تم إنشاء الحساب.") after **creating an order**. `pages/customers/CreateCustomerDialog.tsx:37` and `pages/inquiries/InquiryDetailPage.tsx:159` reuse the same key. `pages/orders/OrderDetailPage.tsx:210` shows `users.updated` after cancelling an order.
- Confidence: CONFIRMED by reading (values checked in en.json/ar.json).

---

## 5. Permission keys used in the UI (to cross-check against the backend)

Sources: `can('...')`, `<Guard permission="...">`, `nav.ts` `permission:`, and report tab `perm:`. `a|b` expressions are split into single keys. Dynamic: `VersionedCatalog.tsx:41,86` `can(\`${base}.manage\`)`, which resolves to `recipes.manage` / `packages.manage`.

**157 distinct keys** (plus `recipes.manage` and `packages.manage` from the dynamic check). Every one exists in `packages/shared/src/permissions/catalog.ts`, which has 172 keys.

```
accounting.accounts.manage accounting.accounts.view accounting.journal.create accounting.journal.post accounting.journal.reverse
accounting.journal.view accounting.periods.manage approvals.view assets.depreciation.run assets.dispose assets.maintenance.manage
assets.manage assets.view assignments.manage assignments.view attendance.manage attendance.record_own attendance.view audit.view
calendar.view carts.types.manage carts.types.view carts.units.change_status carts.units.manage carts.units.view checklists.approve
checklists.complete checklists.templates.manage communications.create communications.view complaints.manage complaints.view
customers.archive customers.create customers.edit customers.export customers.view dashboard.view employees.compensation.manage
employees.documents.manage employees.documents.view employees.manage employees.view events.approve events.execution.record
events.materials.issue events.materials.return events.prepare events.reconcile events.view feedback.publish feedback.request
feedback.view inquiries.assign inquiries.convert inquiries.create inquiries.edit inquiries.view inventory.adjust
inventory.adjust.approve inventory.counts.approve inventory.counts.manage inventory.quarantine.manage inventory.reservations.manage
inventory.view invoices.create invoices.credit_note invoices.issue invoices.view leave.approve leave.request login_history.view
lookups.manage notifications.delivery_logs.view notifications.whatsapp.configure notifications.whatsapp.send orders.create
orders.edit orders.reschedule orders.view packages.view payables.pay payables.view payments.record payments.refund payments.view
payroll.advances.manage payroll.post payroll.run payroll.view pricing.discount.apply pricing.override pricing.taxes.manage
pricing.view_costs pricing.view_margins products.manage products.view purchasing.invoices.create purchasing.orders.approve
purchasing.orders.create purchasing.receipts.create purchasing.requests.approve purchasing.requests.create purchasing.requests.view
purchasing.returns.create purchasing.view quotations.create quotations.revise quotations.send quotations.view receivables.collect
receivables.view receivables.write_off.request recipes.adjust_quantities recipes.view reports.assets.view
reports.customer_satisfaction.view reports.event_profitability.view reports.export reports.financial.balance_sheet
reports.financial.cash_flow reports.financial.general_ledger reports.financial.pnl reports.financial.tax
reports.financial.trial_balance reports.inventory.view reports.operations.view reports.sales.view reservations.create
reservations.release reservations.view roles.manage roles.view sessions.revoke sessions.view settings.edit settings.view
suppliers.manage suppliers.view system.jobs.run tasks.create tasks.manage tasks.templates.manage tasks.view_all tasks.view_own
transportation.manage transportation.vehicles.manage transportation.view users.create users.deactivate users.edit users.mfa.reset
users.permissions.manage users.reset_password users.view website.content.manage website.submissions.view
```

UI gating that the backend should check (key mismatches worth checking against the routes):
- Payment reversal is shown under `accounting.journal.reverse` (`pages/finance/PaymentsPage.tsx:51`), not a `payments.*` key.
- Opening balance is shown under `inventory.adjust.approve` (`pages/inventory/InventoryPage.tsx:79,116`).
- Supplier invoice **post** is shown under `purchasing.invoices.create` (`pages/purchasing/PurchasingPage.tsx:297`). There is no separate post key in the UI.
- Payroll **pay** is shown under `payroll.post` (`pages/hr/PayrollPage.tsx:87`).
- Material "ready" transition is shown under `events.materials.issue` (`pages/events/EventsPage.tsx:105`).
- Stock count creation has no `can()` of its own; it relies on the tab's `inventory.counts.manage` (`InventoryPage.tsx:42,210`).
- Self-approval is hidden client-side by comparing `createdBy` / `requestedBy` / `submittedBy` with `me.user.id`: `PurchasingPage.tsx:76,157`, `AccountingPage.tsx:165`, `PayrollPage.tsx:86`, `InventoryPage.tsx:255,259`, `EventsPage.tsx:118`. The backend must enforce the same rule.

---

## Counts

| Category | Findings | Ids |
|---|---|---|
| 1. Silent failures / double submit | 22 | FE-01 … FE-22 |
| 2. Offline / storage | 2 (plus 3 confirmed-safe items) | FE-23, FE-24 |
| 3. Routes & controls | 2 (60 routes inventoried, 0 dead links, 0 placeholders) | FE-25, FE-26 |
| 4. i18n | 3 | FE-27, FE-28, FE-29 |
| 5. UI permission keys | 157 keys listed (+2 dynamic), 0 missing from the catalog | — |

By severity: P1 = 1 (FE-01). P2 = 10 (FE-02 to FE-09, FE-11, FE-12; FE-05 alone covers 16 locations). P3 = 18. Total 29.
