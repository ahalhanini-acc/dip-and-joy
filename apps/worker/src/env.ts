import type { Database } from '@dj/db';
import type { Actor, RoleTier } from '@dj/shared';

/** Worker bindings. Secrets (DATABASE_URL) come from .dev.vars locally and Cloudflare secrets in production. */
export interface Env {
  DATABASE_URL: string;
  APP_ENV: 'development' | 'staging' | 'production';
  /** Optional comma-separated extra origins allowed for state-changing requests (e.g. Vite dev server). */
  ALLOWED_ORIGINS?: string;
  ASSETS?: Fetcher;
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
}

export type AppEnv = { Bindings: Env; Variables: Vars };
