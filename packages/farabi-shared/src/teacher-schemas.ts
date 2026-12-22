import { z } from "zod";
import { newUsernameSchema } from "./auth-schemas";
import {
  teacherSummaryDtoSchema,
  teachersListQuerySchema,
} from "./circulation-schemas";
import { paginatedMetaSchema } from "./inventory-schemas";
import { containsPersonalNumber } from "./personal-number";
import { activeFilterSchema } from "./student-schemas";

/** Teacher accounts of the school, inactive ones included. */
export const teacherAccountsListQuerySchema = teachersListQuerySchema.extend({
  isActive: activeFilterSchema,
});

export type TeacherAccountsListQuery = z.infer<
  typeof teacherAccountsListQuerySchema
>;

export const createTeacherSchema = z.strictObject({
  fullName: z
    .string({ error: "Ad soyad zorunludur." })
    .trim()
    .transform((value) => value.replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(2, "Ad soyad en az 2 karakter olmalıdır.")
        .max(120, "Ad soyad en fazla 120 karakter olabilir.")
        .regex(/^\P{Cc}*$/u, "Ad soyad geçersiz karakter içeriyor.")
        .refine(
          (value) => !containsPersonalNumber(value),
          "Ad soyad alanına T.C. kimlik numarası veya telefon numarası yazılamaz.",
        ),
    ),
  username: newUsernameSchema,
});

export type CreateTeacherInput = z.infer<typeof createTeacherSchema>;

export const updateTeacherSchema = z.strictObject({
  isActive: z.boolean({ error: "Aktiflik durumu doğru/yanlış olmalıdır." }),
});

export type UpdateTeacherInput = z.infer<typeof updateTeacherSchema>;

export const teacherAccountDtoSchema = teacherSummaryDtoSchema.extend({
  isActive: z.boolean(),
  activeLoanCount: z.number().int().min(0),
});

export type TeacherAccountDto = z.infer<typeof teacherAccountDtoSchema>;

export const paginatedTeacherAccountsResponseSchema = z.object({
  items: z.array(teacherAccountDtoSchema),
  meta: paginatedMetaSchema,
});

export type PaginatedTeacherAccountsResponse = z.infer<
  typeof paginatedTeacherAccountsResponseSchema
>;

/** Login details of a new account or after a password reset. */
export const teacherCredentialsResponseSchema = z.object({
  teacher: teacherAccountDtoSchema,
  schoolCode: z.string().min(1),
  /** Shown once; the teacher replaces it at the next login. */
  temporaryPassword: z.string().min(8).max(128),
});

export type TeacherCredentialsResponse = z.infer<
  typeof teacherCredentialsResponseSchema
>;
