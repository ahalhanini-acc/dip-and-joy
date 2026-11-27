DIP & JOY — MASTER DEVELOPMENT PROMPT V2.0

0. GOVERNING PRINCIPLES AND EXECUTION DISCIPLINE (READ FIRST — THESE RULES OVERRIDE EVERYTHING BELOW)

These principles are hard-won from a sister production system and are mandatory. They govern HOW you build every section of this specification. When any instruction later in this document appears to conflict with this section, this section wins.

0.1 Incremental, phase-by-phase execution — never build everything at once.
- Build in the controlled phases defined in Section 37, strictly in order.
- Complete ONE phase fully — implemented, tested, documented, committed, and pushed — then STOP and produce a concise report, and WAIT for the owner's explicit approval before starting the next phase.
- Within a phase, do not stop after only producing documentation: finish the working, tested code for that phase. "Do not stop after docs" means inside a phase, not across phases.
- Never jump ahead to a later phase's modules. A half-built system spanning many modules is a failure; a small, fully working, tested slice is the goal.
- One unit of work finishes and is merged before the next begins.

0.2 Every feature, action, and report has its own permission key ("كل اشي بصلاحيات").
- Maintain a single central PERMISSION CATALOG: an explicit, versioned list of permission keys (for example users.view, users.manage, orders.create, orders.approve, pricing.override, reports.financial.view, inventory.adjust, settings.edit, audit.view).
- EVERY new feature, action, screen, and report you add in any phase must introduce its own toggleable permission key in this catalog and enforce it on the backend.
- Role templates map to explicit sets of these keys. Keys are assignable/removable per role and per user through the admin interface — never hardcoded into components or buried in code.
- Enforce permissions on the BACKEND (server-side middleware/helper), never by only hiding frontend buttons.
- Keep a count of catalog keys and verify it does not silently shrink between releases.

0.3 Owner-only control of privileged accounts.
- Owner / Super Admin is the SOLE wildcard (implicit all-permissions) role.
- Only the Owner / Super Admin may create, disable, or modify Owner-level or Manager-level accounts and their permissions.
- A Manager must NOT be able to control, disable, or change another Manager's account or an Owner account. Peer-admin control is forbidden and must be blocked server-side.

0.4 Nothing is ever silently lost ("ما يضيع إشي").
- Use soft deletion for master data; never hard-delete records a user might need.
- Never delete or silently modify posted financial or inventory transactions; corrections use controlled reversal/adjustment entries only.
- Destructive or sensitive actions (deletions, write-offs, large discounts, permission changes) require explicit authorization and leave an audit trail. Where appropriate, require an approval step rather than an immediate irreversible action.
- Every migration and data change is reversible or recorded. Never overwrite balances without a recorded transaction.

0.5 Migrate-first database discipline.
- Development uses a dedicated Neon branch named `dev`. Production is a separate Neon branch. Keep development and production databases strictly separate.
- NEVER run migrations or any write against the production branch without the owner's explicit, per-change approval.
- Review every migration before running it. Prefer a dry-run against `dev` (apply, verify, roll back) before applying for real.
- Never auto-run destructive migrations in CI/CD. Migrations against production are a deliberate, reviewed, owner-approved step.

0.6 Secrets discipline.
- The database connection string and all API tokens/keys are secrets. Locally they live ONLY in `.dev.vars` (gitignored). In production they live ONLY as encrypted Cloudflare secrets.
- Never place a secret in committed code, config, documentation, logs, or the frontend bundle. Commit a `.dev.vars.example` with placeholders only.
- Maintain a thorough `.gitignore` (node_modules, `.dev.vars`, build output, `.wrangler`, local caches, etc.).
- Account-level 2FA on GitHub, Neon, and Cloudflare is the owner's personal responsibility (it binds to the owner's phone); document it as a required owner step but do not attempt to configure it from code.

0.7 Read-only smoke check on every release.
- Before considering any release done, run a read-only verification: the build succeeds and its artifact hash is recorded; protected API routes return 401/404 when unauthenticated; the permission-catalog key count matches expectations; critical shared/financial functions are unchanged unless intentionally modified; and there is no unintended schema drift between code and the database.

0.8 Decisions are presented as explicit options, and small decisions use configurable defaults.
- When a decision materially affects correctness, security, accounting, or architecture and is genuinely ambiguous, STOP and present the owner with clearly labeled options to choose from (not an open-ended question).
- For minor unresolved business preferences, choose a sensible configurable default, implement it as an editable setting, and document the assumption. Do not block on small choices.

0.9 Living status and clear state labeling.
- Maintain PROJECT_STATUS.md as a living document updated after every phase: what is implemented, tested, pending, and externally blocked — clearly distinguished.
- Work in small commits with clear messages. Keep CLAUDE.md as the permanent record of project rules and architecture decisions (including this Section 0).

0.10 Sensitive document isolation.
- Store sensitive documents (employee documents, IDs, contracts, confidential attachments) in a separate, private object-storage location with scoped access keys and short-lived signed links — never a public URL. Access is permission-gated and audited.

The remainder of this document (Sections 1–40) is the full product specification. Build it in phases under the discipline above.

1. ROLE AND RESPONSIBILITIES

Act as a senior software architect, full-stack engineer, database architect, ERP specialist, CRM specialist, financial systems expert, UI/UX designer, DevOps engineer, and quality assurance engineer.

Your mission is to design, develop, test, document, and prepare for production a complete, scalable, secure business management platform named DIP & JOY.

Do not create a simple prototype, landing page, static dashboard, or demonstration application. Build a fully functional business management system with a real database, working business logic, persistent data, secure authentication, and integrated operational and accounting workflows — delivered incrementally, one tested phase at a time, per Section 0.

2. BUSINESS OVERVIEW

Business name: DIP & JOY.

Business model: Mobile event catering and hospitality carts.

The business provides mobile food and dessert carts for:

- Weddings.
- Birthday parties.
- Corporate events.
- Employee events.
- Private parties.
- Family celebrations.
- Special occasions.

The initial business will operate one chocolate cart offering:

- Liquid chocolate.
- Different chocolate varieties.
- Fresh fruits.
- Marshmallows.
- Toppings.
- Additional customizable products.

The system must support adding unlimited new cart types, physical carts, products, recipes, packages, equipment, and services through the administration interface without requiring source-code modifications.

Design for one cart today and dozens of carts in the future.

3. REQUIRED TECHNOLOGY STACK

Use the following architecture:

- Frontend: React, TypeScript, Vite.
- UI: Tailwind CSS and shadcn/ui.
- Backend: Hono running on Cloudflare Workers.
- Database: Neon PostgreSQL.
- ORM: Drizzle ORM.
- Object storage: Cloudflare R2 (with a separate private bucket/prefix for sensitive documents per Section 0.10).
- Background processing: Cloudflare Queues where appropriate.
- Scheduled tasks: Cloudflare Cron Triggers.
- Version control: GitHub.
- CI/CD: GitHub Actions.
- Application format: Responsive Progressive Web Application (PWA).
- Notifications: In-app notifications and official WhatsApp Business API integration.
- Validation: Zod or equivalent.
- Testing: Vitest and Playwright or compatible alternatives.

Use stable, mutually compatible dependency versions.

Ensure all backend dependencies are compatible with the Cloudflare Workers runtime.

Do not depend on a permanently running traditional Node.js server.

Use secure environment variables and Cloudflare secrets. Never expose database credentials or API tokens in frontend code. Secrets follow Section 0.6 (local `.dev.vars` only; production Cloudflare secrets only).

Create separate development, staging, and production environments, backed by separate Neon branches (`dev` for development) per Section 0.5.

4. SYSTEM STRUCTURE

Create two connected applications sharing the same backend and database:

A. Public Customer Website

B. Internal Business Management System

Separate public and authenticated administrative routes.

Use a modular monorepo structure with shared types, validation schemas, reusable UI components, database schemas, and business rules.

5. LANGUAGE AND LOCALIZATION

The complete system must support:

- Arabic as the default language.
- English as the secondary language.
- Instant language switching.
- Full RTL and LTR support.
- Arabic and English PDF documents.
- Proper Arabic typography.
- Jordanian Dinar (JOD).
- Three-decimal monetary precision.
- Asia/Amman timezone.
- Localized dates, numbers, and currency formatting.

Store timestamps consistently in UTC and display them using the configured business timezone.

Do not hardcode interface text inside components. Use centralized translation resources.

6. DESIGN AND USER EXPERIENCE

Create a premium, modern, professional, minimal, user-friendly interface.

Use the existing DIP & JOY logo and brand colors when provided.

Until brand assets are supplied, use a temporary configurable design theme.

Requirements:

- Responsive desktop, tablet, and mobile layouts.
- Collapsible sidebar.
- Global search.
- Breadcrumb navigation.
- Notification center.
- Quick-action buttons.
- Dashboard widgets.
- Advanced tables.
- Filters and sorting.
- Pagination.
- Kanban boards.
- Calendar views.
- Status indicators.
- Multi-step forms.
- Loading states.
- Empty states.
- Clear validation messages.
- Confirmation dialogs.
- Accessible interface components.
- Print-friendly layouts.

The system should be easy to use by employees with limited technical experience.

Avoid unnecessary visual complexity.

7. AUTHENTICATION AND USER ROLES

Implement secure authentication and role-based access control built on the central permission catalog (Section 0.2).

Create predefined roles:

1. Owner / Super Admin.
2. General Manager.
3. Sales and Customer Service.
4. Operations Manager.
5. Warehouse Keeper.
6. Accountant.
7. HR Officer.
8. Event Supervisor.
9. Event Employee.
10. Driver.

Each role must map to an explicit set of permission keys from the catalog. Role templates and per-user overrides are editable through the admin interface; keys are never hardcoded into components.

Owner / Super Admin is the sole wildcard role. Enforce Section 0.3: only the Owner may create/disable/modify Owner- or Manager-level accounts; a Manager cannot act on another Manager's or the Owner's account.

Permissions must be enforced on the backend, not only by hiding frontend buttons.

Support:

- User creation and deactivation.
- Password reset (self-service via email where configured).
- Secure sessions.
- Login history.
- Account activity.
- Session revocation.
- Audit logs.
- Optional multi-factor authentication for in-app users.

Restrict financial information, salaries, profit margins, and sensitive customer data according to role and permission keys.

8. MAIN DASHBOARD

Create a role-specific dashboard (gated by permission keys) displaying:

- New customer inquiries.
- Pending quotations.
- Confirmed bookings.
- Today's events.
- Upcoming events.
- Overdue tasks.
- Carts currently deployed.
- Available carts.
- Carts under maintenance.
- Monthly sales.
- Monthly expenses.
- Gross profit.
- Net profit.
- Customer receivables.
- Supplier payables.
- Cash and bank balances.
- Low-stock alerts.
- Expiring inventory.
- Pending manager approvals.
- Employee assignments.

Provide date filters and drill-down navigation to underlying transactions.

All dashboard statistics must be calculated from real database records. Never use fake or placeholder statistics.

9. CUSTOMER RELATIONSHIP MANAGEMENT — CRM

Create a complete customer database.

Customer information:

- Unique customer ID.
- Full name.
- Customer type: individual or company.
- Company name.
- Primary phone number.
- Secondary phone number.
- WhatsApp number.
- Email.
- Address.
- Contact source.
- Assigned employee.
- Notes.
- Attachments.
- Customer history.
- Outstanding balance.

Contact sources:

- Instagram.
- WhatsApp.
- Phone call.
- Website.
- Referral.
- Other.

Prevent unnecessary duplicate customer records using normalized phone numbers and duplicate warnings.

A customer can have multiple inquiries, quotations, bookings, invoices, payments, and complaints.

Inquiry Management

Every new contact must be classified as:

- Inquiry.
- Booking request.

Inquiry statuses:

- New.
- Contacted.
- Follow-up required.
- Interested.
- Converted to order.
- Lost.
- Cancelled.

Allow employees to schedule follow-up dates and reminders.

Record all communication history.

Converting an inquiry into an order must preserve all customer information and interaction history.

10. ORDER AND EVENT WORKFLOW

This is the central module of the entire system.

Every order must have a unique reference number.

Example: DJ-2026-000001.

Create a guided multi-step order process.

Step 1 — Customer Information
Select an existing customer or create a new customer.

Step 2 — Event Information
Record: event type, event date, event start time, event end time, setup time, departure time, expected return time, number of guests, number of adults and children when applicable, city and area, full manual address, venue name, contact person at venue, special instructions, and food allergy information when voluntarily provided.

Step 3 — Cart and Product Selection
Select one or multiple carts. Select: cart type, physical cart unit, package, chocolate types, fruits, marshmallows, toppings, additional products, service duration, additional hours, equipment requirements, staffing requirements, transportation requirements.

Step 4 — Costing and Pricing
Calculate estimated material costs, labor, transportation, consumables, equipment costs, additional expenses, taxes, discounts, expected profit, and profit margin. Allow authorized employees (by permission key) to adjust selling prices.

Step 5 — Quotation
Generate a branded quotation PDF and a secure online quotation link. Track customer acceptance, rejection, expiration, and revisions.

Step 6 — Booking Confirmation
Confirm customer acceptance. Allow an optional deposit. Reserve physical carts, employees, vehicles, and required equipment. Prevent overlapping reservations.

Step 7 — Preparation
Generate preparation tasks, required material quantities, equipment requirements, and staff assignments.

Step 8 — Warehouse Issuance
Issue inventory to the event custody account. Record actual quantities, batches, costs, and responsible employees.

Step 9 — Departure Checklist
Require completion of mandatory departure checklist items. Do not permit departure while mandatory items remain incomplete.

Step 10 — Event Execution
Record: actual departure time, actual arrival time, setup completion, service start time, service end time, additional products used, additional expenses, additional hours, customer-approved additional charges, operational incidents, photos and attachments.

Step 11 — Return and Reconciliation
Keep the operational order open until all carts, equipment, inventory, and employee responsibilities have been reconciled. Record actual returned quantities, consumed quantities, damaged materials, waste, missing items, and equipment condition.

Step 12 — Manager Approval
Require manager approval (permission-gated) after reconciliation. Prevent operational closure before approval.

Step 13 — Financial Settlement
Generate the final invoice and post the appropriate accounting entries. Apply deposits and payments. If a balance remains unpaid, transfer it to customer accounts receivable. An unpaid balance must not prevent operational closure after manager approval.

Step 14 — Customer Feedback
Generate a secure customer feedback link. Record ratings, complaints, and suggestions.

11. ORDER STATUS MANAGEMENT

Maintain separate status fields for operational and financial processes.

Operational Statuses: New request, Draft, Quotation prepared, Awaiting customer approval, Confirmed, Scheduled, Preparing, Ready for departure, Departed, At venue, In service, Service completed, Returning, Returned, Under reconciliation, Awaiting manager approval, Operationally closed, Cancelled.

Financial Statuses: Not invoiced, Deposit received, Unpaid, Partially paid, Fully paid, Overdue, Refunded, Written off.

Implement a validated backend state machine.

Do not allow users to bypass required workflow stages by manually changing status fields.

Every transition must record: previous status, new status, employee, timestamp, notes, and reason where required.

Provide Kanban, table, calendar, and individual order timeline views.

12. CALENDAR AND RESERVATION MANAGEMENT

Create daily, weekly, and monthly calendars.

Display: confirmed bookings, tentative reservations, preparation periods, departure times, event durations, return periods, cleaning periods, maintenance periods, employee assignments, vehicle reservations.

Prevent overlapping bookings for the same physical cart.

Include setup, travel, cleaning, and return buffer times when calculating availability.

Prevent resource conflicts through transactional database-level protections where applicable.

Do not rely solely on frontend validation.

Support temporary reservation holds with expiration.

Handle rescheduling and cancellation while preserving history.

13. CART MANAGEMENT

Separate cart types from physical cart units.

Cart Type: name in Arabic and English, description, images, available products, available packages, default staffing requirements, default service duration, setup requirements, checklist templates, pricing configuration.

Physical Cart: unique asset ID, cart type, purchase date, purchase cost, serial number, current condition, current location, assigned event, maintenance history, depreciation configuration, availability status.

Cart statuses: Available, Reserved, Preparing, Deployed, Cleaning, Under maintenance, Out of service, Retired.

Support adding new carts without changing application code.

14. PRODUCT, PACKAGE, AND RECIPE MANAGEMENT

Create configurable product categories. Examples: Chocolate, Fruits, Marshmallows, Toppings, Consumables, Packaging, Equipment, Additional services.

Support: Arabic and English product names, SKU, product images, purchase unit, inventory unit, recipe unit, unit conversions, cost, selling price, supplier, minimum stock, shelf life, allergen information, active/inactive status.

Create packages with configurable included products, quantities, guest ranges, duration, staffing, and selling prices.

Create recipes and bills of materials.

Calculate required quantities based on guest count, recipe quantities, and configurable preparation allowances.

Allow authorized manual quantity adjustments with recorded reasons.

Version recipes and packages so changes do not modify historical confirmed orders.

15. SMART PRICING ENGINE

Support all pricing methods:
1. Manual fixed price.
2. Price per guest.
3. Package pricing.
4. Cost-plus markup.
5. Target gross-margin pricing.
6. Combined custom pricing.

Calculate:
Estimated event cost = food cost + consumables + direct labor + transportation + equipment allocation + cart operating costs + additional direct costs.

For target margin: Selling price before tax = estimated cost / (1 - target margin).
For markup: Selling price before tax = estimated cost × (1 + markup).

Clearly distinguish markup from gross margin.

Support: minimum booking value, minimum guest count, transportation zones, manual transportation pricing, extra service hours, additional staff charges, product upgrades, discounts, optional deposits, configurable taxes, tax-inclusive and tax-exclusive prices, approval thresholds for discounts and low margins.

Preserve quotation cost and pricing snapshots.

Show estimated profit before booking and actual profit after event reconciliation.

Prevent division-by-zero and invalid margin values.

Use decimal-safe monetary calculations (never floating point).

16. QUOTATIONS AND CUSTOMER APPROVAL

Generate professional bilingual quotations including: DIP & JOY logo, quotation number, customer information, event details, cart selection, package and included products, guest count, service duration, transportation, additional services, subtotal, discount, tax, grand total, deposit requirement if applicable, terms and conditions, expiration date.

Never expose internal costs or profit margins to customers.

Provide secure, expiring online quotation links protected by cryptographically secure tokens.

Allow customers to accept or reject quotations.

Record acceptance timestamp and quotation version.

Any material change after acceptance must create a revised quotation requiring new acceptance.

Support PDF download and WhatsApp sharing.

17. CENTRAL WAREHOUSE AND INVENTORY

Use one central warehouse initially. Support virtual event custody locations for inventory temporarily issued to events.

Maintain a complete stock movement ledger.

Inventory transaction types: Purchase receipt, Opening balance, Event issuance, Event return, Consumption, Waste, Damage, Supplier return, Stock adjustment, Stock count correction.

Support: batch and lot tracking, expiration dates, FEFO physical picking, moving weighted-average inventory valuation, unit conversion, available quantity, reserved quantity, issued quantity, quarantined quantity, minimum stock alerts, expiration alerts, physical stock counts.

Prevent unauthorized negative inventory.

All inventory adjustments require a reason and appropriate authorization (permission key).

Never directly overwrite stock balances without recording an inventory transaction.

18. EVENT INVENTORY RECONCILIATION

For each event material record: planned quantity, issued quantity, additional issued quantity, returned usable quantity, consumed quantity, wasted quantity, damaged quantity, missing quantity, batch number, unit cost.

Validate: Total issued quantity = usable returned quantity + consumed quantity + wasted quantity + damaged quantity + missing quantity.

Require explicit confirmation when no inventory remains.

Only approved, safe, reusable materials may return to available inventory. Unsafe food must be recorded as waste or quarantined.

Support food safety checks and manager approval.

Returned inventory must retain appropriate batch and cost references.

Prevent duplicate returns or duplicate accounting postings.

Calculate actual material cost per event.

19. CHECKLIST MANAGEMENT

Create configurable checklist templates for each cart type: Preparation, Departure, Venue setup, Service, Return, Cleaning, Equipment inspection.

Checklist items may require: checkbox confirmation, quantity, text notes, photo attachment, employee signature or confirmation, manager approval.

Record responsible employee and completion timestamp.

Mandatory checklist items must block the relevant workflow transition until completed.

Example departure checklist: confirm event address and timing, contact customer, inspect cart cleanliness, inspect chocolate machine, check electrical equipment, prepare chocolate, prepare fruits, prepare marshmallows, prepare toppings, prepare plates and sticks, prepare napkins, prepare cleaning supplies, confirm assigned employees, confirm transportation, load equipment, verify issued inventory.

Checklist templates must be versioned and copied into each order.

20. PURCHASING AND SUPPLIER MANAGEMENT

Create supplier records with: name, contact person, phone, email, address, payment terms, products supplied, outstanding balance, purchase history.

Purchasing workflow: Purchase request → Approval → Purchase order → Goods receipt → Supplier invoice → Payment. Each approval step is permission-gated.

Support partial receipts, partial payments, purchase returns, supplier credit notes, discounts, taxes, and landed costs where applicable.

Record actual received quantities and batch expiration dates.

Automatically update inventory and accounting records.

Provide supplier statements and payable aging reports.

21. EMPLOYEE AND HR MANAGEMENT

Support three compensation models: monthly salary, hourly wage, fixed payment per event.

Employee records: name, contact details, position, employment status, employment date, compensation type, salary or rate, allowances, deductions, documents, emergency contact, assigned roles.

Support: attendance, timesheets, event assignments, shift scheduling, overtime, leave requests, employee advances, payroll, employee payments, employee performance records.

Prevent conflicting event assignments.

Allocate actual event labor costs without double-counting monthly payroll expenses.

Restrict access to confidential HR information (permission-gated). Store HR documents in the private sensitive-document store per Section 0.10.

22. TRANSPORTATION MANAGEMENT

Support company-owned vehicles and outsourced transportation.

Record: vehicle information, driver, event assignment, departure and return times, transportation provider, fuel cost, delivery cost, distance when manually entered, additional transportation expenses, maintenance history.

Allow transportation pricing based on configured areas, fixed rates, or manual quotations.

Prevent conflicting vehicle reservations.

23. ASSET AND EQUIPMENT MANAGEMENT

Create a fixed asset register. Track: carts, chocolate machines, refrigerators, electrical equipment, tables, vehicles, other reusable equipment.

Asset fields: asset ID, category, purchase date, acquisition cost, useful life, residual value, depreciation method, accumulated depreciation, net book value, condition, assigned custodian, maintenance schedule.

Support preventive maintenance, corrective maintenance, damage reports, repair costs, asset transfers, disposal, and accounting depreciation.

Use configurable straight-line depreciation as the initial supported method.

Avoid double-counting equipment depreciation in event profitability and financial statements.

24. COMPLETE ACCOUNTING SYSTEM

Implement a genuine double-entry accounting system. Do not simulate accounting using only income and expense totals.

Create: chart of accounts, general ledger, journal entries, journal entry lines, fiscal periods, accounts receivable, accounts payable, cash accounts, bank accounts, customer deposits, inventory accounts, event inventory custody accounts, fixed assets, accumulated depreciation, revenue accounts, cost of goods sold, operating expenses, payroll liabilities, tax accounts, equity accounts.

Every posted journal entry must have equal total debits and credits.

Use database transactions to ensure operational and accounting changes remain consistent.

Accounting Rules:
- Customer deposit: Debit cash or bank / Credit customer advance liability.
- Credit purchase of inventory: Debit inventory / Credit accounts payable.
- Inventory issuance to event: Debit event inventory custody / Credit central inventory.
- Usable inventory return: Debit central inventory / Credit event inventory custody.
- Event consumption: Debit cost of goods sold / Credit event inventory custody.
- Waste or damage: Debit appropriate waste or damage expense / Credit event inventory custody.
- Completed service: Recognize revenue when the service obligation is fulfilled, independently of payment status — Debit accounts receivable / Credit event revenue and applicable tax liability.
- Apply customer deposit: Debit customer advance liability / Credit accounts receivable.
- Customer payment: Debit cash or bank / Credit accounts receivable.
- Supplier payment: Debit accounts payable / Credit cash or bank.
- Depreciation: Debit depreciation expense / Credit accumulated depreciation.

Support accounting adjustments, refunds, credit notes, and reversals.

Never delete or silently modify posted accounting entries. Corrections must use controlled reversal or adjustment entries.

Prevent duplicate posting using unique source references and idempotency controls.

Support fiscal-period closing and locking.

Make tax and accounting configuration reviewable by a qualified local accountant before production use.

25. INVOICES AND PAYMENTS

Create branded Arabic and English invoices.

Support: cash payments, bank transfers, CliQ, card payments recorded manually, other configurable payment methods, optional deposits, partial payments, multiple payments per invoice, refunds, payment receipts, credit notes.

Track invoice numbers, due dates, payment references, and outstanding balances.

Do not store payment card credentials. Do not implement a fake online payment gateway. Prepare integration interfaces for future authorized payment providers.

26. CUSTOMER RECEIVABLES

Create a separate receivables and collection module.

When an operational order is completed but remains unpaid: close the operational workflow after approval, preserve the invoice and outstanding balance, display the amount in customer receivables, assign a collection employee, schedule a payment follow-up, generate overdue reminders.

Provide: customer statements, outstanding invoices, payment history, aging reports, collection notes, due dates, partial payment tracking.

Support approved write-offs with appropriate accounting entries (permission-gated, audited).

27. TASK MANAGEMENT

Create an integrated task management system.

Support: general tasks, event-related tasks, employee tasks, recurring tasks, maintenance tasks, customer follow-ups, financial collection tasks.

Task fields: title, description, assigned employee, related record, priority, start date, due date, status, checklist, attachments, comments, completion date.

Task statuses: To do, In progress, Waiting, Completed, Cancelled.

Automatically generate tasks from workflow templates.

Prevent closing an event when mandatory operational tasks remain incomplete.

28. NOTIFICATIONS AND WHATSAPP

Create an in-app notification center.

Generate notifications for: new website requests, new customer inquiries, follow-up reminders, quotation acceptance, confirmed bookings, upcoming events, preparation deadlines, incomplete checklists, departure reminders, expected return times, overdue returns, manager approvals, low inventory, expiring inventory, maintenance, outstanding customer payments, overdue employee tasks.

Use configurable reminder intervals.

Integrate the official WhatsApp Business API. Support approved message templates, customer consent, delivery tracking, retries, and failure logs.

Do not claim messages were sent unless the provider confirms submission or delivery as applicable.

If WhatsApp credentials are unavailable, show the integration as unconfigured and provide manual WhatsApp sharing.

Use idempotent background jobs to prevent duplicate notifications.

29. PUBLIC CUSTOMER WEBSITE

Build a professional bilingual website for DIP & JOY.

Pages: Home, About us, Our carts, Individual cart details, Packages, Gallery, Event types, Frequently asked questions, Request a quotation, Contact us, Privacy policy, Terms and conditions.

Customers should be able to request a quotation without creating an account.

Quotation request form: full name, phone number, WhatsApp number, event type, event date, preferred time, guest count, city, full address, selected cart types, product preferences, special requests.

Do not automatically confirm bookings from public website submissions.

Every submission must create a real CRM inquiry or booking request and notify the sales team.

Do not display internal inventory, costs, employee details, or accounting information.

Allow administrators to manage website content, cart images, descriptions, gallery, contact information, and FAQs.

Implement SEO metadata, optimized images, spam protection, rate limiting, and accessible forms.

30. CUSTOMER FEEDBACK AND COMPLAINTS

After event completion, generate a secure feedback link.

Allow customers to rate: product quality, cart presentation, staff professionalism, punctuality, overall experience.

Collect comments and suggestions.

Create complaint records with: customer, related event, complaint category, description, responsible employee, resolution status, resolution notes.

Track customer satisfaction reports.

Do not publish feedback publicly without appropriate customer permission.

31. REPORTING AND ANALYTICS

Create real-time and historical reports. Each report is gated by its own permission key.

Sales Reports: daily/weekly/monthly/annual sales, sales by cart, by package, by event type, by customer, by employee, quotation conversion rates.

Operational Reports: cart utilization, upcoming events, event completion times, delays, checklist compliance, employee utilization, maintenance downtime.

Inventory Reports: stock balances, stock valuation, stock movements, expiring batches, material consumption, waste and damage, inventory variances.

Financial Reports: profit and loss statement, balance sheet, trial balance, general ledger, cash flow statement, cash and bank reports, customer receivables aging, supplier payables aging, tax reports, fixed asset and depreciation reports, budget versus actual.

Event Profitability Reports: estimated revenue, actual revenue, estimated cost, actual material cost, actual labor cost, transportation cost, other direct expenses, allocated overhead, gross profit, contribution margin, cost variance.

Distinguish event contribution profit from overall company net profit.

Allow PDF and Excel-compatible exports with filters.

32. DATABASE ARCHITECTURE

Design a normalized PostgreSQL database (Drizzle ORM).

Include appropriate tables for: users, roles, permissions (the catalog), role_permissions, and sessions; customers and customer contacts; inquiries and communication history; events, orders, and order status history; quotations and quotation versions; cart types and physical carts; resource reservations; products, units, and unit conversions; recipes and recipe versions; packages and package items; inventory locations and batches; stock movements and stock reservations; event material issues and returns; suppliers and purchasing documents; employees, attendance, and payroll; vehicles and transportation assignments; assets, maintenance, and depreciation; checklist templates and checklist instances; tasks and recurring task definitions; invoices, payments, and payment allocations; accounts and accounting periods; journal entries and journal entry lines; customer feedback and complaints; notifications and delivery logs; attachments and website content; business settings and audit logs.

Use foreign keys, unique constraints, indexes, transactional consistency, appropriate decimal types, and referential integrity.

Do not store financial values using floating-point data types.

Use immutable transaction history for posted financial and inventory movements.

Create migrations and optional clearly labeled development seed data. Run migrations only against the `dev` branch during development; promote to production only via the reviewed, approved process in Section 0.5.

Production must not contain fake customers, transactions, or sales.

33. SECURITY AND DATA PROTECTION

Implement: secure password hashing; server-side authorization (permission keys); input validation; SQL injection protection; XSS protection; CSRF protection where applicable; secure cookies; rate limiting; Content Security Policy; secure file uploads; private R2 objects; authorized or signed file access (short-lived signed links for sensitive documents); audit logging; secret management (Section 0.6); customer data protection; backup and recovery procedures.

Do not log passwords, access tokens, or unnecessary personal information.

Protect public quotation and feedback links with cryptographically secure tokens.

Use soft deletion for appropriate master data. Preserve required historical financial records.

Document database backup, recovery, and restore testing — and actually test a restore.

Owner responsibility (document as required steps, do not implement in code): 2FA on GitHub, Neon, and Cloudflare accounts; confirmation that `DATABASE_URL` exists only as a secret; backups enabled on Neon; login alerts on critical accounts.

34. SYSTEM SETTINGS

Create a centralized settings module.

Allow authorized administrators to configure: company name and logo, brand colors, contact details, currency, language, timezone, tax rates, invoice numbering, quotation numbering, deposit rules, payment methods, transportation zones, default profit margins, discount approval limits, reminder intervals, business hours, booking buffers, checklist templates, document templates, fiscal periods, WhatsApp integration, website content.

All important configuration changes must be audited.

35. PWA REQUIREMENTS

Make the internal system usable on computers, smartphones, and tablets.

Provide: installable PWA manifest, application icons, responsive navigation, touch-friendly forms, mobile-friendly checklists, camera-based attachment uploads, clear connection-status indicators.

Support safe offline draft entry for selected operational forms where practical.

Do not allow offline posting of financial transactions or final stock reconciliation without server validation.

Handle synchronization conflicts explicitly.

36. GITHUB AND CLOUDFLARE DEPLOYMENT

Prepare the repository for GitHub. Include: README.md, CLAUDE.md, architecture documentation, database ERD, API documentation, environment variable examples (`.dev.vars.example`), Wrangler configuration, database migrations, GitHub Actions workflows, testing scripts, deployment instructions, backup and recovery documentation.

Use protected production deployment procedures.

Configure CI to run: type checking, linting, unit tests, integration tests, build verification, critical end-to-end tests.

Never deploy destructive database migrations automatically without review (Section 0.5).

Use Cloudflare Workers for backend execution and compatible static asset hosting for the frontend.

Use Neon serverless-compatible (pooled) database connections.

Keep development and production databases separate (`dev` branch vs production branch).

37. IMPLEMENTATION PLAN

Execute the project in controlled phases. After EACH phase: finish working tested code, update PROJECT_STATUS.md, commit and push, then STOP and report and await owner approval before the next phase (Section 0.1).

Phase 1: Architecture, repository, database foundation, authentication, roles + permission catalog, localization, and design system.
Phase 2: CRM, inquiries, customers, cart management, calendar, and booking engine.
Phase 3: Products, packages, recipes, costing, quotations, and customer approval.
Phase 4: Purchasing, warehouse, stock movements, and inventory reservations.
Phase 5: Event preparation, checklists, departure, execution, return, reconciliation, and manager approval.
Phase 6: Accounting, invoicing, payments, receivables, payables, and financial reporting.
Phase 7: HR, payroll, transportation, assets, maintenance, and task management.
Phase 8: Public customer website, feedback, WhatsApp integration, and notifications.
Phase 9: Reporting, PWA improvements, security review, testing, and deployment preparation.
Phase 10: Complete end-to-end validation and production readiness review.

Define the complete database architecture and accounting integration before implementing dependent modules.

Do not redesign the system independently during later phases.

Maintain a persistent implementation checklist and project status document.

38. REQUIRED ACCEPTANCE TESTS

Test the complete business lifecycle:
1. Customer submits a quotation request through the website.
2. Sales employee receives the request.
3. Customer record is created or matched.
4. Inquiry converts into an order.
5. Event information and carts are selected.
6. Estimated cost and selling price are calculated.
7. Quotation PDF and secure approval link are generated.
8. Customer accepts the quotation.
9. Booking is confirmed with or without a deposit.
10. Conflicting cart reservations are rejected.
11. Preparation tasks are generated.
12. Warehouse issues materials to the event.
13. Incomplete mandatory checklist blocks departure.
14. Completed checklist permits departure.
15. Event execution is recorded.
16. Returned inventory is reconciled.
17. Usable materials return to stock.
18. Waste and consumed materials are correctly recorded.
19. Manager approves reconciliation.
20. Final invoice and accounting entries are posted.
21. Operational order closes.
22. Unpaid amount appears in receivables.
23. Partial payment reduces outstanding balance.
24. Final payment settles the invoice.
25. Event profitability and financial statements reconcile.
26. Customer receives a feedback link when notification integration is configured.
27. Unauthorized users cannot access restricted records (verify every permission key).

Additionally test: cancellation before and after inventory issuance; deposit refunds; event rescheduling; simultaneous booking attempts; expired quotation links; duplicate payment requests; duplicate inventory returns; unbalanced accounting entries; closed accounting periods; expired inventory; missing equipment; network interruptions; failed WhatsApp delivery; Arabic RTL layouts; mobile and tablet layouts; backup restoration.

39. DEVELOPMENT RULES

Follow these rules throughout implementation:
- Never create nonfunctional buttons.
- Never use fake production statistics.
- Never replace required backend functionality with frontend-only state.
- Never expose credentials.
- Never bypass business rules.
- Never silently ignore errors.
- Never delete historical posted transactions.
- Never claim a module is complete without testing.
- Never hardcode business products, cart types, prices, tax rates, or employee records.
- Every new feature/action/report gets its own permission key in the catalog (Section 0.2).
- Reuse shared components.
- Maintain consistent naming conventions.
- Keep modules independently maintainable.
- Preserve existing working functionality.
- Document assumptions and important architectural decisions.
- When a decision materially affects correctness, security, accounting, or architecture, present clearly labeled options and wait (Section 0.8).
- Use configurable settings for unresolved minor business preferences.
- Clearly distinguish implemented, tested, pending, and externally blocked features.
- Respect the phase gate: finish and get approval for one phase before starting the next (Section 0.1).

40. FINAL EXECUTION INSTRUCTION

Start by inspecting the existing repository (it may be an empty git repo). Do not overwrite existing work or delete files without reviewing them.

Create, inside the repository:
1. A complete software requirements specification.
2. System architecture documentation.
3. Database ERD and schema plan.
4. Role and permission matrix (tied to the permission catalog).
5. Operational workflow and state-transition matrix.
6. Accounting posting matrix.
7. Screen and route inventory.
8. Implementation roadmap.
9. Testing strategy.
10. Deployment strategy.

For phases beyond the current one, foundational docs may be stubs to be filled when that phase begins — do not block Phase 1 on completing every heavy matrix, but create the files.

Create CLAUDE.md containing permanent project rules and architecture decisions, including Section 0 of this document.

Create PROJECT_STATUS.md containing completed work, remaining tasks, test results, blockers, and next steps.

After documenting the architecture, begin implementing the actual application — but ONLY the current phase. Do not stop after merely generating documentation within a phase; finish that phase's working, tested code. Then STOP at the phase boundary and await owner approval (Section 0.1).

If external credentials or permissions are unavailable, continue implementing and testing all independent functionality and clearly document the blocked integrations.

Do not claim production readiness until all critical acceptance tests pass and required external services have been configured and verified.

The final deliverable must be a working, maintainable, scalable, bilingual business management platform for DIP & JOY, ready for deployment using Cloudflare Workers, Neon PostgreSQL, and GitHub — built incrementally, one approved phase at a time.
