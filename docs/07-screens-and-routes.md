# 07 — Screen & route inventory

API routes are generated in [`api-routes.md`](api-routes.md). Phase 1 screens:

| Route | Screen | Permission (UI gate; API enforces independently) |
|---|---|---|
| `/login` | Sign in (Arabic default, language switch) | public |
| `/change-password` | Forced password change (new / reset accounts) | session |
| `/` | Dashboard — welcome + real system widgets | `dashboard.view` (+ `users.view` / `sessions.view` / `login_history.view` per widget) |
| `/admin/users` | Users list: search, status & role filters, pagination, "New user" | `users.view` (+ `users.create`) |
| `/admin/users/:id` | User: profile edit, deactivate/reactivate, reset password, end sessions, per-user overrides, sessions, login history | `users.view` (+ `users.edit`, `users.deactivate`, `users.reset_password`, `users.permissions.manage`, `sessions.view`, `sessions.revoke`, `login_history.view`) — and Section 0.3 hierarchy |
| `/admin/roles` | The 10 roles with tier, user and key counts | `roles.view` |
| `/admin/roles/:id` | Permission matrix by module, phase/active/sensitive badges, save with reason | `roles.view` (+ `roles.manage`) |
| `/admin/audit` | Audit log with expandable before/after | `audit.view` |
| `/admin/login-history` | All sign-in attempts | `login_history.view` |
| `/admin/settings` | Company, localization (JOD/3dp/Asia/Amman fixed), security settings | `settings.view` (+ `settings.edit`) |
| `/account` | My profile & language, change password, my sessions, my recent sign-ins | session |

Planned (by phase): customers, inquiries, calendar, carts, orders (kanban/table/calendar/timeline) — 2; products, packages, recipes, quotations, public quotation link — 3; purchasing, warehouse — 4; event execution, checklists — 5; accounting, invoices, payments, receivables — 6; HR, transport, assets, tasks — 7; website, feedback, notifications — 8; reports — 9.
