// Auth request and response schemas (API.md §4.2, AUTHENTICATION.md §6.4). Object schemas strip
// unknown keys, which is what makes `{"role":"admin"}` in a signup body harmless.
import { z } from 'zod';
import { Role } from './common.js';

/** C0/C1 control characters and bidi overrides: never wanted in a display name. */
const CONTROL_CHARS = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;
export const stripControlChars = (s: string): string => s.replace(CONTROL_CHARS, '');

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const NAME_MAX = 50;
export const EMAIL_MAX = 254;

export const Email = z
  .string('Enter a valid email address.')
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX, `Must be at most ${EMAIL_MAX} characters.`)
  .pipe(z.email('Enter a valid email address.'));

/** Never trimmed: spaces are part of the secret (AUTHENTICATION.md §4.1). */
export const Password = z
  .string('Enter a password.')
  .min(PASSWORD_MIN, `Must be at least ${PASSWORD_MIN} characters.`)
  .max(PASSWORD_MAX, `Must be at most ${PASSWORD_MAX} characters.`);

export const DisplayName = z
  .string('Enter your name.')
  .transform(stripControlChars)
  .pipe(
    z
      .string()
      .trim()
      .min(1, 'Enter your name.')
      .max(NAME_MAX, `Must be at most ${NAME_MAX} characters.`),
  );

export const SignupBody = z.object({ email: Email, password: Password, name: DisplayName });
export type SignupBody = z.output<typeof SignupBody>;

/** A 6-digit authenticator code or an `xxxx-xxxx` recovery code (AUTHENTICATION.md §19). */
export const TwoFactorCode = z
  .string('Enter the code.')
  .transform((s) => s.replace(/\s+/g, ''))
  .pipe(
    z
      .string()
      .regex(/^(\d{6}|[a-z0-9]{4}-?[a-z0-9]{4})$/i, 'Enter the 6-digit code or a recovery code.'),
  );

/**
 * Login checks only presence and size: the password rules may change, old passwords still work.
 * `code` is needed only when the account has two-step sign-in (401 TWO_FACTOR_REQUIRED without it).
 */
export const LoginBody = z.object({
  email: Email,
  password: z.string('Enter your password.').min(1, 'Enter your password.').max(PASSWORD_MAX),
  code: TwoFactorCode.optional(),
});
export type LoginBody = z.output<typeof LoginBody>;

/** The only user shape that leaves the server (API.md §3.1). */
export const PublicUser = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: Role,
});
export type PublicUser = z.output<typeof PublicUser>;

export const AuthResponse = z.strictObject({ token: z.string().min(1), user: PublicUser });
export type AuthResponse = z.output<typeof AuthResponse>;

export const MeResponse = z.strictObject({ user: PublicUser });
export type MeResponse = z.output<typeof MeResponse>;

// ---- Account management (API.md §4.2 and §4.11, version 1.1; AUTHENTICATION.md §8) ----

/** Only the name can change: email changes need verification, which isn't built (§8.2). */
export const UpdateMeBody = z.object({ name: DisplayName });
export type UpdateMeBody = z.output<typeof UpdateMeBody>;

/** The current password is checked like a login (presence and size only). */
const CurrentPassword = z
  .string('Enter your current password.')
  .min(1, 'Enter your current password.')
  .max(PASSWORD_MAX);

export const ChangePasswordBody = z.object({
  currentPassword: CurrentPassword,
  newPassword: Password,
});
export type ChangePasswordBody = z.output<typeof ChangePasswordBody>;

/**
 * A password account confirms with its password; a Google-only account (no password) types its
 * email instead (AUTHENTICATION.md §18.4).
 */
export const DeleteMeBody = z
  .object({ password: CurrentPassword.optional(), confirmEmail: Email.optional() })
  .refine((b) => b.password !== undefined || b.confirmEmail !== undefined, {
    message: 'Enter your password.',
    path: ['password'],
  });
export type DeleteMeBody = z.output<typeof DeleteMeBody>;

// ---- Sign-in methods and two-step sign-in (AUTHENTICATION.md §18–§19, API §4.2 version 1.2) ----

export const ProvidersResponse = z.strictObject({ google: z.boolean() });
export type ProvidersResponse = z.output<typeof ProvidersResponse>;

/** What the account page needs to show the right forms. Never secrets. */
export const SecurityResponse = z.strictObject({
  hasPassword: z.boolean(),
  google: z.boolean(),
  twoFactor: z.strictObject({ enabled: z.boolean(), recoveryCodesLeft: z.number().int().min(0) }),
});
export type SecurityResponse = z.output<typeof SecurityResponse>;

export const TwoFactorSetupBody = z.object({ password: CurrentPassword });
export type TwoFactorSetupBody = z.output<typeof TwoFactorSetupBody>;

/** Shown once, to put into an authenticator app. */
export const TwoFactorSetupResponse = z.strictObject({
  secret: z.string().min(16),
  otpauthUri: z.string().startsWith('otpauth://totp/'),
});
export type TwoFactorSetupResponse = z.output<typeof TwoFactorSetupResponse>;

export const TwoFactorEnableBody = z.object({
  code: z
    .string('Enter the 6-digit code.')
    .transform((s) => s.replace(/\s+/g, ''))
    .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.')),
});
export type TwoFactorEnableBody = z.output<typeof TwoFactorEnableBody>;

/** The recovery codes, shown once; only their hashes are stored. */
export const TwoFactorEnableResponse = z.strictObject({
  recoveryCodes: z.array(z.string()).length(8),
});
export type TwoFactorEnableResponse = z.output<typeof TwoFactorEnableResponse>;

export const TwoFactorDisableBody = z.object({ password: CurrentPassword, code: TwoFactorCode });
export type TwoFactorDisableBody = z.output<typeof TwoFactorDisableBody>;

/** The Google redirect hands over a short-lived cookie; this swaps it for a normal token. */
export const GoogleSessionResponse = z.strictObject({
  token: z.string().min(1),
  user: PublicUser,
  next: z.string().startsWith('/'),
});
export type GoogleSessionResponse = z.output<typeof GoogleSessionResponse>;

/** The first 5 hex characters of a password's SHA-1 (k-anonymity range lookup). */
export const PasswordRangeParams = z.object({
  prefix: z
    .string()
    .regex(/^[0-9a-fA-F]{5}$/, 'Must be 5 hex characters.')
    .transform((s) => s.toUpperCase()),
});

export const ADMIN_USERS_PAGE_MAX = 100;
export const ADMIN_USERS_PAGE_DEFAULT = 50;

export const AdminUsersQuery = z.object({
  /** Prefix of the email or the name, any case. */
  query: z.string().trim().max(EMAIL_MAX).optional(),
  /** The last id of the previous page (UUID v7 ids are time ordered, newest first). */
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(ADMIN_USERS_PAGE_MAX).default(ADMIN_USERS_PAGE_DEFAULT),
});
export type AdminUsersQuery = z.output<typeof AdminUsersQuery>;

export const AdminUser = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: Role,
  createdAt: z.string(),
});
export type AdminUser = z.output<typeof AdminUser>;

export const AdminUsersResponse = z.strictObject({
  users: z.array(AdminUser),
  nextCursor: z.uuid().nullable(),
});
export type AdminUsersResponse = z.output<typeof AdminUsersResponse>;
