import { z } from "zod";
import { USER_ROLES, type UserRole } from "./constants";
import { containsPersonalNumber } from "./personal-number";

/**
 * Turkish user-facing role labels used across web and mobile shells.
 */
export const USER_ROLE_LABELS_TR: Record<UserRole, string> = {
  school_admin: "Okul Yöneticisi",
  librarian: "Kütüphaneci",
  student_assistant: "Görevli Öğrenci",
  teacher: "Öğretmen",
  student: "Öğrenci",
} as const;

export const loginRequestSchema = z.object({
  username: z
    .string({ error: "Kullanıcı adı zorunludur." })
    .trim()
    .min(3, "Kullanıcı adı en az 3 karakter olmalıdır.")
    .max(64, "Kullanıcı adı en fazla 64 karakter olabilir."),
  password: z
    .string({ error: "Şifre zorunludur." })
    .min(8, "Şifre en az 8 karakter olmalıdır.")
    .max(128, "Şifre en fazla 128 karakter olabilir."),
  schoolCode: z
    .string({ error: "Okul kodu geçerli bir metin olmalıdır." })
    .trim()
    .min(1, "Okul kodu boş bırakılamaz.")
    .max(64, "Okul kodu en fazla 64 karakter olabilir.")
    .optional(),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authUserSchema = z.object({
  id: z.string({ error: "Kullanıcı kimliği zorunludur." }).uuid("Geçersiz kullanıcı kimliği."),
  username: z
    .string({ error: "Kullanıcı adı zorunludur." })
    .trim()
    .min(3, "Kullanıcı adı en az 3 karakter olmalıdır.")
    .max(64, "Kullanıcı adı en fazla 64 karakter olabilir."),
  fullName: z
    .string({ error: "Ad soyad alanı zorunludur." })
    .trim()
    .min(1, "Ad soyad alanı boş olamaz."),
  schoolId: z.string({ error: "Okul kimliği zorunludur." }).uuid("Geçersiz okul kimliği."),
  schoolCode: z
    .string({ error: "Okul kodu zorunludur." })
    .trim()
    .min(1, "Okul kodu boş olamaz."),
  schoolName: z
    .string({ error: "Okul adı zorunludur." })
    .trim()
    .min(1, "Okul adı boş olamaz."),
  schoolLogoDataUrl: z.string().nullable().optional(),
  role: z.enum(USER_ROLES, { error: "Geçersiz kullanıcı rolü." }),
  permissions: z.record(z.string(), z.boolean()),
  /** Staff handed out this password; the API refuses everything else until the user changes it. */
  mustChangePassword: z.boolean({
    error: "Parola değiştirme durumu zorunludur.",
  }),
});

export type AuthUser = z.infer<typeof authUserSchema>;

/** The error code of every request refused because of `mustChangePassword`. */
export const PASSWORD_CHANGE_REQUIRED = "PASSWORD_CHANGE_REQUIRED";

export const authResponseSchema = z.object({
  accessToken: z
    .string({ error: "Erişim anahtarı zorunludur." })
    .min(1, "Erişim anahtarı boş olamaz."),
  user: authUserSchema,
});

export type AuthResponse = z.infer<typeof authResponseSchema>;

export const authMeResponseSchema = z.object({
  user: authUserSchema,
});

export type AuthMeResponse = z.infer<typeof authMeResponseSchema>;

/**
 * Checks password complexity using a single linear O(n) pass (zero backtracking regexes).
 */
export function isStrongPassword(password: string): boolean {
  if (password.length < 8 || password.length > 128) {
    return false;
  }
  let hasUpper = false;
  let hasLower = false;
  let hasDigit = false;
  let hasSymbol = false;

  for (let i = 0; i < password.length; i += 1) {
    const code = password.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      hasUpper = true;
    } else if (code >= 97 && code <= 122) {
      hasLower = true;
    } else if (code >= 48 && code <= 57) {
      hasDigit = true;
    } else if (code > 32 && code <= 126) {
      hasSymbol = true;
    } else {
      // Allow non-ASCII printable characters (e.g. Turkish letters) as letters
      const ch = password[i]!;
      if (ch.toLocaleLowerCase("tr-TR") !== ch) {
        hasUpper = true;
      } else if (ch.toLocaleUpperCase("tr-TR") !== ch) {
        hasLower = true;
      }
    }
  }

  return hasUpper && hasLower && hasDigit && hasSymbol;
}

/** The name a new account signs in with. */
export const newUsernameSchema = z
  .string({ error: "Kullanıcı adı zorunludur." })
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9._-]{2,63}$/,
    "Kullanıcı adı 3-64 karakter olmalı; yalnızca İngilizce harf, rakam, nokta, tire ve alt çizgi içerebilir.",
  )
  .refine(
    (value) => !containsPersonalNumber(value),
    "Kullanıcı adında T.C. kimlik numarası veya telefon numarası kullanılamaz.",
  );

export const strongPasswordSchema = z
  .string({ error: "Parola zorunludur." })
  .min(8, "Parola en az 8 karakter olmalıdır.")
  .max(128, "Parola en fazla 128 karakter olabilir.")
  .refine(isStrongPassword, {
    message:
      "Parola en az bir büyük harf, bir küçük harf, bir rakam ve bir sembol (!@#$% vb.) içermelidir.",
  });

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z
      .string({ error: "Mevcut parola zorunludur." })
      .min(1, "Mevcut parola boş bırakılamaz.")
      .max(128, "Mevcut parola en fazla 128 karakter olabilir."),
    newPassword: strongPasswordSchema,
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: "Yeni parola mevcut paroladan farklı olmalıdır.",
    path: ["newPassword"],
  });

export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

