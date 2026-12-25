# Running the Playwright E2E suite in CI (temporary Neon branch)

**Status (2026-12-01): the `e2e` job is in `.github/workflows/ci.yml` and SKIPS CLEANLY** (shown as "skipped") until the
owner adds the variable and secrets below. The `verify` job (typecheck, lint, catalog guard, all Vitest tests, PWA build,
Worker dry-run) runs on every pull request and needs no secret. Creating a temporary Neon branch from GitHub needs a
**Neon API key**, which only the owner can create. The CI-only `.dev.vars` is written by
`scripts/ci-write-dev-vars.ts` (tested in `packages/db/test/protection.test.ts`).

## What the owner does (once, ~10 minutes)

1. **Neon console → Account settings → API keys → Create key** (name it `github-ci-e2e`).
   Prefer an *organization/project-scoped* key if your plan offers it.
2. **GitHub → repository → Settings → Secrets and variables → Actions**:
   - Secret `NEON_API_KEY` — the key from step 1.
   - Secret `E2E_PASSWORD` — any long random string (only for throwaway CI accounts).
   - Secret `E2E_TOTP_SECRET` — a base32 string (e.g. 32 chars `A–Z2–7`), only for CI accounts.
   - Secret `CI_MFA_ENCRYPTION_KEY` — any long random string (CI only).
   - Variable `NEON_PROJECT_ID` — the project id shown in Neon → Project settings.
   - Variable `NEON_CI_PARENT_BRANCH` — **`dev`** (the parent must be the DEV branch, never production).
3. Nothing else: the next pull request runs the E2E job automatically.

## How the job works (safe by design)

- Runs **after** the `verify` job, on pull requests only.
- Creates a branch `ci-e2e-<run id>` from the **dev** branch (`neondatabase/create-branch-action`), with a
  short expiry, and **always deletes it** at the end (`delete-branch-action`, `if: always()`).
- Writes a CI-only `.dev.vars` from the secrets plus the new branch's pooled URL, sets `DB_TARGET="dev"` and computes
  `DEV_DB_FINGERPRINT` for that branch, so every guard in `packages/db/src/guards.ts` (scripts and Worker) still
  applies — a production endpoint would be refused.
- Runs `npm run db:migrate -- --confirm` (only against the temporary branch), `npm run db:seed`, then
  `npm run test:e2e` with `npx playwright install --with-deps chrome`.
- Uploads the Playwright report as an artifact. **No deploy step exists in CI.**

```yaml
  e2e:
    needs: verify
    if: github.event_name == 'pull_request' && vars.NEON_PROJECT_ID != ''
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - id: branch
        uses: neondatabase/create-branch-action@v6
        with:
          project_id: ${{ vars.NEON_PROJECT_ID }}
          parent_branch: ${{ vars.NEON_CI_PARENT_BRANCH }}
          branch_name: ci-e2e-${{ github.run_id }}
          api_key: ${{ secrets.NEON_API_KEY }}
      - name: Write CI-only .dev.vars (never echoed)
        env:
          URL: ${{ steps.branch.outputs.db_url_pooled }}
          E2E_PASSWORD: ${{ secrets.E2E_PASSWORD }}
          E2E_TOTP_SECRET: ${{ secrets.E2E_TOTP_SECRET }}
          MFA_KEY: ${{ secrets.CI_MFA_ENCRYPTION_KEY }}
        run: npx tsx scripts/ci-write-dev-vars.ts   # refuses production / non-dev parent; computes DEV_DB_FINGERPRINT
      - run: npm run db:migrate -- --confirm && npm run db:seed
      - run: npx playwright install --with-deps chrome
      - run: npm run test:e2e
      - if: always()
        uses: actions/upload-artifact@v5
        with: { name: playwright-report, path: playwright-report, retention-days: 7 }
      - if: always()
        uses: neondatabase/delete-branch-action@v3
        with:
          project_id: ${{ vars.NEON_PROJECT_ID }}
          branch: ci-e2e-${{ github.run_id }}
          api_key: ${{ secrets.NEON_API_KEY }}
```

## Note on timing

The E2E checks wait up to 5 s for each screen update. On 2026-11-28 the local runs against Neon DEV showed
100–250 ms per database round trip from the office network, and the write-heavy flows (goods receipt, booking hold,
invoice payment) took 3.5–4.5 s per request. Eight specs timed out — including on unchanged `main` — while all
read-only and permission specs passed. A CI runner in the same region as the Neon branch (eu-central-1) should
not see this; if it does, the right fix is fewer round trips per request, not longer test timeouts.
