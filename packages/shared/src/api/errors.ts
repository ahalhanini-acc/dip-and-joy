/**
 * Stable API error codes. The backend returns `{ error: { code, message?, details? } }`;
 * the frontend translates `code` via the i18n resources (errors.<CODE>). Never send raw internals.
 */
export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'CSRF_REJECTED',
  'RATE_LIMITED',
  'INVALID_CREDENTIALS',
  'ACCOUNT_DISABLED',
  'ACCOUNT_LOCKED',
  'PASSWORD_CHANGE_REQUIRED',
  'PASSWORD_REUSE',
  'WEAK_PASSWORD',
  'CURRENT_PASSWORD_INCORRECT',
  'EMAIL_TAKEN',
  'ROLE_NOT_FOUND',
  'UNKNOWN_PERMISSION_KEY',
  'DEPRECATED_PERMISSION_KEY',
  'SELF_ACTION_FORBIDDEN',
  'PRIVILEGED_ACCOUNT_OWNER_ONLY',
  'PRIVILEGED_ROLE_OWNER_ONLY',
  'WILDCARD_ROLE_IMMUTABLE',
  'PERMISSION_ESCALATION_FORBIDDEN',
  'LAST_OWNER_PROTECTED',
  'SETTING_READ_ONLY',
  'UNKNOWN_SETTING',
  'CONFLICT',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: { code: ErrorCode; message?: string; details?: unknown };
}
