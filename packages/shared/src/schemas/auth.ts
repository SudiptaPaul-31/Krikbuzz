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

/** Login checks only presence and size: the password rules may change, old passwords still work. */
export const LoginBody = z.object({
  email: Email,
  password: z.string('Enter your password.').min(1, 'Enter your password.').max(PASSWORD_MAX),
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

export const DeleteMeBody = z.object({ password: CurrentPassword });
export type DeleteMeBody = z.output<typeof DeleteMeBody>;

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
