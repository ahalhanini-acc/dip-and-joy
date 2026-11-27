import { execFileSync } from 'node:child_process';

/** Reset the DEV-ONLY e2e accounts to a known state before every run (guarded by DB_TARGET=dev). */
export default function globalSetup() {
  execFileSync('npm', ['run', 'db:seed:e2e'], { stdio: 'inherit' });
}
