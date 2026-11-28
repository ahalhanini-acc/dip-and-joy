# UI / UX Audit (Section 21, addendum H)

Recommendations here are **separate from confirmed defects** (defects are in DEFECT_REGISTER.csv).

## Owner-on-a-phone walkthrough (addendum H) — PARTIAL
What was done: the business day "inquiry → quote → booking → event → return → payment" was executed end-to-end **through the API** (Scenario A, every step passed), and the screens a phone user would visit were opened on a 360×800 Arabic viewport (dashboard, customers, orders, new order, calendar, events, invoices, receivables, inventory, payroll). Data entry on the phone was **not** performed (to keep DEV free of business records). The confusion points below come from that walk, from building Scenario A (where the audit itself got stuck), and from source review.

### Where a non-technical employee would likely get stuck
1. **Dashboard says nothing useful** — only users/sessions/failed logins, plus a message that indicators "will appear when each module is activated" although every module is live (DJ-AUDIT-0017/0032). The owner has no "what do I need to do today" view. *Biggest owner-facing gap.*
2. **Departure blocked by a checklist the user may never have created.** Building Scenario A, the departure kept failing with "prerequisite missing" because no departure checklist template existed for the cart type. A new business must create a checklist template per cart type before its first event; nothing guides them to do so.
3. **"Nothing remaining" confirmation on returns** — a valid but unexpected extra step when everything was consumed (400 until a checkbox is ticked). Needs a clear inline hint.
4. **Labour cost only reaches event profit after a payroll run is posted by a second person**, and transport cost never reaches the accounts (DJ-AUDIT-0007). The owner will see two different profit numbers.
5. **Four-eyes everywhere** (journal posting, closure approval, payroll posting, approvals): correct, but a 2–3 person business needs to know that one person cannot complete these alone; the error code `APPROVER_MUST_DIFFER` must be explained in plain Arabic in context.
6. **Many steps per event**: order wizard (3 steps) → packages per cart → hold → quotation → send → customer accepts → schedule → preparation → plan materials → issue → ready → checklist → 7 execution events → return → reconcile → approve → invoice → issue → apply deposit. ~25 actions per event. A "next required action" banner on the order page exists via `nextTransitions` (API) — the audit did not verify how prominently the UI shows it.
7. Expired/invalid quotation link shows only "link is invalid" — the customer has no phone/WhatsApp to contact the business.

### Positive observations
- Clean, consistent brand UI; RTL correct; no overflow at any tested size; clear 404 page; order wizard readable at 360 px.
- Error codes are translated rather than raw server messages.

## Recommendations (not defects)
- A "Today" dashboard: events today/tomorrow, carts out, items awaiting my approval, overdue invoices, low stock.
- First-run setup checklist (cart types → checklist templates → packages → payment methods).
- Collapse the 7 execution events into 2–3 big buttons on mobile.
- Show the event profit from the ledger only, with transport included once posted.
