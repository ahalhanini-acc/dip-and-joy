# UI test report

**Date:** 2026-11-28 · **Database:** Neon **DEV** branch only (`ep-wild-shadow-bhvi3vox`, fingerprint pinned ✓). Production was never touched. Nothing was deployed.

## Final result

| Check | Result |
|---|---|
| Browser tests (Playwright, real Google Chrome, headless) | ✅ **30 of 30 passed** (11.5 minutes) |
| Unit and API tests (Vitest, real Postgres) | ✅ **256 of 256 passed** |
| TypeScript, lint, permission catalog (172 keys) | ✅ all clean |
| Database matches the code (drift check) | ✅ 133 tables match |

Every browser test was recorded: **30 traces, 28 videos** (the 2 API-only tests have no page to film), **36 screenshots**.

## What was tested

The browser tests use the real app: the built website, the real server (`wrangler dev`) and the DEV database.

- **Signing in:** Arabic right-to-left by default, instant switch to English, the two-step code for Owner and Managers (a wrong code is refused), the session cookie can't be read by scripts, and sign-out.
- **Administration:** the sidebar remembers if it is collapsed, the 10 roles, the Owner role cannot be edited, and settings show JOD, 3 decimals and Asia/Amman as fixed.
- **Permissions:** a driver sees no admin menu and the server refuses them; a manager can't control another manager; anonymous requests are refused.
- **Business screens, one by one:** customers, inquiries, orders and bookings (a double booking is refused); quotations and the customer's approval page (no costs shown); purchasing and receiving stock; event execution with returns and a second person approving; invoices with partial and final payment; employees with a private document; the task board; the public website request reaching staff; reports with CSV export; a half-filled form surviving a page reload.
- **The whole business story in one test:** website request → order → quotation accepted → deposit → event run in the Events screen → returns → second manager approves → invoice paid in two parts → order closed and fully paid → profit report correct → accounts balance → feedback link → a driver can't see any of it.
- **Phone and tablet, in Arabic:** 17 staff screens and 5 public website pages. Each must open as a real page (not "page not found") and must not scroll sideways. Also tested: the phone menu drawer, and that the app installs as a phone app (PWA).

## Pass / fail per spec and device

| Spec | Desktop | Phone (Pixel 7) | Tablet (820×1180) |
|---|---|---|---|
| admin.spec (3 tests) | ✅ 3/3 | — | — |
| auth.spec (3) | ✅ 3/3 | — | — |
| rbac.spec (3) | ✅ 3/3 | — | — |
| phase2.spec – CRM & booking (2) | ✅ 2/2 | — | — |
| phase3.spec – quotations (1) | ✅ | — | — |
| phase4.spec – purchasing & stock (1) | ✅ | — | — |
| phase5.spec – event execution (1) | ✅ | — | — |
| phase6.spec – invoices & payments (1) | ✅ | — | — |
| phase7.spec – employees & tasks (2) | ✅ 2/2 | — | — |
| phase8.spec – public website (1) | ✅ | — | — |
| phase9.spec – two-step code, reports, drafts (3) | ✅ 3/3 | — | — |
| lifecycle.spec – the whole business story (1) | ✅ | — | — |
| layout.spec – Arabic layouts (2) | — | ✅ 2/2 | ✅ 2/2 |
| mobile.spec – phone menu & app install (2) | — | ✅ 2/2 | — |
| **Total** | **22/22** | **4/4** | **4/4** |

A dash means the spec isn't meant for that device. Desktop runs the business tests; phone and tablet run the layout tests.

## Problems found and what was fixed

1. **The first full run failed 28 of 30 tests in under a second each.** This was not an app bug. Recording video needs Playwright's small ffmpeg program, and it had never been installed: this Mac uses its own Google Chrome, and Playwright refuses to install ffmpeg on macOS 13. **Fix:** installed Playwright's official ffmpeg build through its documented platform setting (`PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=mac14`). Only ffmpeg was installed, no browsers. After that, every test passed.
2. **The layout test checked a "page not found" screen without noticing.** Its list said `/settings`, but the real Settings screen is `/admin/settings`. The test only measured page width, so it passed while looking at the 404 page. **Fix:** corrected the address, and the test now **fails** if any screen shows "page not found". This makes it stricter: it now really covers Settings.
3. **Sidebar grouping.** "Events" and "Checklist templates" were under "Purchasing & warehouse". **Fix:** moved them to "Operations", next to Carts.
4. **Public website header on phones.** The links and the "Request a quote" button wrapped onto three rows and took a big part of the screen. **Fix:** on phones the header is now one row (logo, language, "Request a quote") with the page links in one row below it that you can swipe sideways. Tablet and desktop are unchanged.
5. **New helper file `playwright.artifacts.config.ts`.** It runs the same suite with trace, screenshots and video turned on for every test. The normal configuration and the tests' assertions are unchanged.

No test was skipped or weakened.

## UI review (from screenshots and a code scan)

- **Arabic right-to-left:** ✅ Every Arabic screen opens right-to-left. The logo, menu and headings sit on the right; numbers, phones and codes stay left-to-right where they should. No screen scrolls sideways on phone or tablet. The code uses start/end spacing, not left/right, so the direction flips correctly.
- **Colours vs brand tokens:** ✅ Cream background, Berry headings and primary buttons, Rose soft surfaces, Pistachio accent, wood tones for borders and soft badges. The code scan found **no** default Tailwind colours and no hand-typed colours in screens. The only hex values are inside the logo drawing, and they are the exact brand colours (Berry #8E2C48, Cream #FBF6EF, Pistachio #A9BB8E).
- **Fonts:** ✅ El Messiri for all Arabic text and headings, and for English UI text. **Fraunces italic (variable, optical size)** appears only in the "DIP & JOY" brand name (logo and website footer), as the brand rules require.
- **Small things noticed, not changed:**
  - Date and time boxes show the browser's own hint (`dd/mm/yyyy`, `--:--`) in English digits, even in Arabic. These are built-in phone/browser controls; Latin digits match your decision G1.
  - The logo is still the temporary one until the official logo is supplied.
  - On a slow first load, lists show grey loading bars for a moment, which is expected.

## Where the evidence is

- **HTML report:** `playwright-report/full/index.html`. To open it: `npx playwright show-report playwright-report/full`. I didn't open it.
- **Videos, traces and screenshots:** the `test-results/` folder, one folder per test.
- **⚠️ Private:** traces and videos of sign-in steps show the DEV test password and the 6-digit codes. Both folders are git-ignored and stay on this Mac only. Don't share them.
