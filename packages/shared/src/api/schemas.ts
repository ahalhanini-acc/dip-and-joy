import { z } from 'zod';

export const LOCALES = ['ar', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH)
  .refine((v) => /[A-Za-z؀-ۿ]/.test(v) && /\d/.test(v), { message: 'WEAK_PASSWORD' });

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: passwordSchema,
});

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  locale: z.enum(LOCALES).optional(),
});

export const phoneSchema = z
  .string()
  .trim()
  .max(32)
  .regex(/^[+0-9٠-٩\s()-]*$/);

export const createUserSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(2).max(120),
  phone: phoneSchema.optional().or(z.literal('')),
  roleId: z.uuid(),
  locale: z.enum(LOCALES).default('ar'),
});

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: phoneSchema.optional().or(z.literal('')),
  roleId: z.uuid().optional(),
  locale: z.enum(LOCALES).optional(),
});

export const permissionOverrideSchema = z.object({
  permissionKey: z.string().min(1).max(100),
  effect: z.enum(['grant', 'deny']),
  reason: z.string().trim().min(3).max(500),
});

export const setUserOverridesSchema = z.object({
  overrides: z.array(permissionOverrideSchema).max(500),
});

export const setRolePermissionsSchema = z.object({
  permissionKeys: z.array(z.string().min(1).max(100)).max(1000),
  reason: z.string().trim().min(3).max(500),
});

export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const mfaVerifySchema = z.object({ mfaToken: z.string().min(20).max(300), code: z.string().trim().regex(/^\d{6}$/) });
export const mfaCodeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/) });
