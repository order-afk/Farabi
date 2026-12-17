import { z } from "zod";
import { USER_ROLES, type UserRole } from "./constants";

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
  role: z.enum(USER_ROLES, { error: "Geçersiz kullanıcı rolü." }),
  permissions: z.record(z.string(), z.boolean()),
});

export type AuthUser = z.infer<typeof authUserSchema>;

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
