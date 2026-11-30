import type { Database } from '@dj/db';
import type { Actor, RoleTier } from '@dj/shared';
import type { FilesDeps } from './lib/files';
import type { WhatsAppProvider } from './lib/whatsapp';
import type { DeliveryMessage, RetryQueue } from './lib/whatsapp-delivery';

/** Worker bindings. Secrets (DATABASE_URL) come from .dev.vars locally and Cloudflare secrets in production. */
export interface Env {
  DATABASE_URL: string;
  APP_ENV: 'development' | 'staging' | 'production';
  /** Pinned database fingerprint (sha256 host/path, 12 hex). REQUIRED for every non-production build (DJ-AUDIT-0001). */
  DEV_DB_FINGERPRINT?: string;
  /** Optional comma-separated extra origins allowed for state-changing requests (e.g. Vite dev server). */
  ALLOWED_ORIGINS?: string;
  ASSETS?: Fetcher;
  /** Private bucket for sensitive documents (Section 0.10). */
  SENSITIVE_FILES?: R2Bucket;
  /** Secret used to sign short-lived download links. */
  FILE_SIGNING_KEY?: string;
  /** WhatsApp Cloud API credentials (optional; integration shows as unconfigured without them). */
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  /** Retry queue for failed WhatsApp sends (Cloudflare Queues; DJ-AUDIT-0016). Optional: without it the scheduled job retries. */
  WHATSAPP_QUEUE?: Queue<DeliveryMessage>;
  /** Encrypts TOTP secrets and signs MFA challenges. Required for two-step verification. */
  MFA_ENCRYPTION_KEY?: string;
  /** Optional HTTPS webhook for error alerts (Slack/Discord/Teams/any). Secret; see lib/error-reporter.ts. */
  ALERT_WEBHOOK_URL?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  locale: 'ar' | 'en';
  mustChangePassword: boolean;
  roleId: string;
  roleKey: string;
  roleNameAr: string;
  roleNameEn: string;
  tier: RoleTier;
  wildcard: boolean;
  mfaEnabled: boolean;
}

export interface AuthContext {
  user: AuthUser;
  sessionId: string;
  actor: Actor;
}

export interface Vars {
  db: Database;
  auth: AuthContext;
  ip: string | null;
  userAgent: string | null;
  files: FilesDeps | null;
  whatsapp: WhatsAppProvider | null;
  whatsappQueue: RetryQueue | null;
  mfaKey: string | null;
  /** DJ-AUDIT-0015: production build without MFA secret → privileged (Owner/Manager) access is refused. */
  mfaFailClosed: boolean;
}

export type AppEnv = { Bindings: Env; Variables: Vars };
