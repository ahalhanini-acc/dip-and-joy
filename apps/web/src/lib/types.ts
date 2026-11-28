export type RoleTier = 'owner' | 'manager' | 'staff';

export interface Me {
  /** Two-step verification state (decision D1). */
  mfa?: { enabled: boolean; enrollmentRequired: boolean; available: boolean };
  user: {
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
    mfaEnabled?: boolean;
  };
  permissions: string[];
  settings: {
    companyNameAr: string;
    companyNameEn: string;
    defaultLocale: 'ar' | 'en';
    latinDigits: boolean;
    timezone: string;
    currency: string;
    currencyDecimals: number;
  };
}

export interface RoleSummary {
  id: string;
  key: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  tier: RoleTier;
  isWildcard: boolean;
  permissionCount: number;
  activeUserCount: number;
  canEdit: boolean;
}

export interface UserRow {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  locale: 'ar' | 'en';
  isActive: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  deactivatedAt: string | null;
  deactivationReason: string | null;
  role: { id: string; key: string; nameAr: string; nameEn: string; tier: RoleTier; isWildcard: boolean };
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SessionRow {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
}

export interface LoginEventRow {
  id: string;
  emailAttempted?: string;
  success: boolean;
  failureReason: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface PermissionItem {
  key: string;
  module: string;
  phase: number;
  nameAr: string;
  nameEn: string;
  sensitive: boolean;
  deprecated: boolean;
  active: boolean;
}

export interface Catalog {
  catalogVersion: number;
  currentPhase: number;
  modules: Record<string, { ar: string; en: string }>;
  items: PermissionItem[];
}
