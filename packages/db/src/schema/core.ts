/**
 * DOMAIN A — Core: identity, roles & permission catalog, sessions, audit, settings,
 * numbering, attachments, generic approvals, idempotency and rate limiting.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, deletedAt, pk, tstz, updatedAt } from './_columns';

export const roleTier = pgEnum('role_tier', ['owner', 'manager', 'staff']);
export const localeEnum = pgEnum('locale', ['ar', 'en']);
export const overrideEffect = pgEnum('permission_override_effect', ['grant', 'deny']);
export const attachmentBucket = pgEnum('attachment_bucket', ['public', 'private', 'sensitive']);
export const approvalStatus = pgEnum('approval_status', ['pending', 'approved', 'rejected', 'cancelled']);

export const roles = pgTable(
  'roles',
  {
    id: pk(),
    key: text('key').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    descriptionAr: text('description_ar'),
    descriptionEn: text('description_en'),
    tier: roleTier('tier').notNull().default('staff'),
    isWildcard: boolean('is_wildcard').notNull().default(false),
    isSystem: boolean('is_system').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(100),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex('roles_key_uq').on(t.key),
    // Only an owner-tier role may be wildcard (Section 0.3: Owner is the sole wildcard).
    check('roles_wildcard_owner_only', sql`NOT ${t.isWildcard} OR ${t.tier} = 'owner'`),
  ],
);

export const permissions = pgTable('permissions', {
  key: text('key').primaryKey(),
  module: text('module').notNull(),
  phase: smallint('phase').notNull(),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  isSensitive: boolean('is_sensitive').notNull().default(false),
  firstCatalogVersion: integer('first_catalog_version').notNull(),
  deprecatedAt: tstz('deprecated_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** History of catalog syncs; used to verify the key count never silently shrinks. */
export const permissionCatalogVersions = pgTable('permission_catalog_versions', {
  version: integer('version').primaryKey(),
  keyCount: integer('key_count').notNull(),
  keys: jsonb('keys').$type<string[]>().notNull(),
  syncedAt: tstz('synced_at').notNull().defaultNow(),
});

export const users = pgTable(
  'users',
  {
    id: pk(),
    /** Always stored lower-case (enforced by check constraint). */
    email: text('email').notNull(),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    passwordHash: text('password_hash').notNull(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    locale: localeEnum('locale').notNull().default('ar'),
    isActive: boolean('is_active').notNull().default(true),
    mustChangePassword: boolean('must_change_password').notNull().default(true),
    passwordChangedAt: tstz('password_changed_at'),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    /** Encrypted TOTP secret (reserved for optional MFA). Never stored in plain text. */
    mfaSecretEncrypted: text('mfa_secret_encrypted'),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: tstz('locked_until'),
    lastLoginAt: tstz('last_login_at'),
    deactivatedAt: tstz('deactivated_at'),
    deactivatedBy: uuid('deactivated_by').references((): AnyPgColumn => users.id),
    deactivationReason: text('deactivation_reason'),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex('users_email_uq').on(t.email),
    index('users_role_idx').on(t.roleId),
    check('users_email_lowercase', sql`${t.email} = lower(${t.email})`),
  ],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionKey: text('permission_key')
      .notNull()
      .references(() => permissions.key),
    grantedBy: uuid('granted_by').references(() => users.id),
    grantedAt: tstz('granted_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })],
);

export const userPermissionOverrides = pgTable(
  'user_permission_overrides',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    permissionKey: text('permission_key')
      .notNull()
      .references(() => permissions.key),
    effect: overrideEffect('effect').notNull(),
    reason: text('reason').notNull(),
    grantedBy: uuid('granted_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.permissionKey] })],
);

export const sessions = pgTable(
  'sessions',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** SHA-256 of the random session token. The raw token only ever exists in the cookie. */
    tokenHash: text('token_hash').notNull(),
    createdAt: createdAt(),
    lastSeenAt: tstz('last_seen_at').notNull().defaultNow(),
    idleExpiresAt: tstz('idle_expires_at').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    revokedAt: tstz('revoked_at'),
    revokedBy: uuid('revoked_by').references(() => users.id),
    revokeReason: text('revoke_reason'),
  },
  (t) => [uniqueIndex('sessions_token_hash_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

export const loginEvents = pgTable(
  'login_events',
  {
    id: pk(),
    userId: uuid('user_id').references(() => users.id),
    emailAttempted: text('email_attempted').notNull(),
    success: boolean('success').notNull(),
    failureReason: text('failure_reason'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [
    index('login_events_email_time_idx').on(t.emailAttempted, t.createdAt),
    index('login_events_ip_time_idx').on(t.ip, t.createdAt),
    index('login_events_user_time_idx').on(t.userId, t.createdAt),
  ],
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    usedAt: tstz('used_at'),
    requestedIp: text('requested_ip'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('password_reset_tokens_hash_uq').on(t.tokenHash)],
);

/** Append-only audit trail. UPDATE/DELETE are blocked by a database trigger. */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: pk(),
    occurredAt: tstz('occurred_at').notNull().defaultNow(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    summary: text('summary'),
    before: jsonb('before'),
    after: jsonb('after'),
    metadata: jsonb('metadata'),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [
    index('audit_logs_entity_idx').on(t.entityType, t.entityId),
    index('audit_logs_time_idx').on(t.occurredAt),
    index('audit_logs_actor_idx').on(t.actorUserId, t.occurredAt),
  ],
);

export const businessSettings = pgTable('business_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

/** Gap-free document numbering (e.g. DJ-2026-000001), incremented inside the creating transaction. */
export const numberSequences = pgTable(
  'number_sequences',
  {
    sequenceKey: text('sequence_key').notNull(),
    period: text('period').notNull().default(''),
    prefix: text('prefix').notNull(),
    padding: smallint('padding').notNull().default(6),
    nextValue: bigint('next_value', { mode: 'bigint' }).notNull().default(sql`1`),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.sequenceKey, t.period] })],
);

export const attachments = pgTable(
  'attachments',
  {
    id: pk(),
    /** `sensitive` = separate private R2 bucket, short-lived signed links only (Section 0.10). */
    bucket: attachmentBucket('bucket').notNull().default('private'),
    objectKey: text('object_key').notNull(),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
    entityType: text('entity_type'),
    entityId: uuid('entity_id'),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: createdAt(),
    deletedAt: deletedAt(),
    deletedBy: uuid('deleted_by').references(() => users.id),
  },
  (t) => [
    uniqueIndex('attachments_object_uq').on(t.bucket, t.objectKey),
    index('attachments_entity_idx').on(t.entityType, t.entityId),
  ],
);

/** Generic approval workflow for sensitive actions (discounts, write-offs, adjustments, ...). */
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: pk(),
    requestType: text('request_type').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id'),
    status: approvalStatus('status').notNull().default('pending'),
    requiredPermission: text('required_permission')
      .notNull()
      .references(() => permissions.key),
    reason: text('reason').notNull(),
    payload: jsonb('payload'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    requestedAt: tstz('requested_at').notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: tstz('decided_at'),
    decisionNotes: text('decision_notes'),
  },
  (t) => [
    index('approval_requests_status_idx').on(t.status, t.requestType),
    index('approval_requests_entity_idx').on(t.entityType, t.entityId),
    check('approval_requests_no_self_approval', sql`${t.decidedBy} IS NULL OR ${t.decidedBy} <> ${t.requestedBy}`),
  ],
);

/** Idempotency for retried / duplicated API requests (payments, postings, returns). */
export const idempotencyKeys = pgTable('idempotency_keys', {
  key: text('key').primaryKey(),
  scope: text('scope').notNull(),
  userId: uuid('user_id').references(() => users.id),
  requestHash: text('request_hash').notNull(),
  responseStatus: integer('response_status'),
  responseBody: jsonb('response_body'),
  createdAt: createdAt(),
  expiresAt: tstz('expires_at').notNull(),
});

/** Fixed-window rate limiting buckets (public forms, login per IP). */
export const rateLimitBuckets = pgTable(
  'rate_limit_buckets',
  {
    bucketKey: text('bucket_key').notNull(),
    windowStart: tstz('window_start').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bucketKey, t.windowStart] })],
);
