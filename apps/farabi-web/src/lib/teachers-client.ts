import {
  paginatedTeacherAccountsResponseSchema,
  teacherAccountDtoSchema,
  teacherCredentialsResponseSchema,
  type CreateTeacherInput,
  type PaginatedTeacherAccountsResponse,
  type TeacherAccountDto,
  type TeacherAccountsListQuery,
  type TeacherCredentialsResponse,
} from "@farabi/shared";
import { requestJson, toQueryString } from "./api-client";

export function listTeacherAccounts(
  query: Partial<TeacherAccountsListQuery> = {},
): Promise<PaginatedTeacherAccountsResponse> {
  return requestJson(
    `/api/v1/teachers${toQueryString(query)}`,
    paginatedTeacherAccountsResponseSchema,
    "Öğretmen listesi yüklenemedi.",
  );
}

export function createTeacher(
  input: CreateTeacherInput,
): Promise<TeacherCredentialsResponse> {
  return requestJson(
    "/api/v1/teachers",
    teacherCredentialsResponseSchema,
    "Öğretmen hesabı oluşturulamadı.",
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function setTeacherActive(
  userId: string,
  isActive: boolean,
): Promise<TeacherAccountDto> {
  return requestJson(
    `/api/v1/teachers/${encodeURIComponent(userId)}`,
    teacherAccountDtoSchema,
    "Öğretmen hesabı güncellenemedi.",
    { method: "PATCH", body: JSON.stringify({ isActive }) },
  );
}

export function resetTeacherPassword(
  userId: string,
): Promise<TeacherCredentialsResponse> {
  return requestJson(
    `/api/v1/teachers/${encodeURIComponent(userId)}/reset-password`,
    teacherCredentialsResponseSchema,
    "Öğretmen parolası sıfırlanamadı.",
    { method: "POST" },
  );
}
