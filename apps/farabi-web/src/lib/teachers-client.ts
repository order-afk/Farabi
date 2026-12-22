import {
  createTeacherResponseSchema,
  paginatedTeacherAccountsResponseSchema,
  teacherAccountDtoSchema,
  type CreateTeacherInput,
  type CreateTeacherResponse,
  type PaginatedTeacherAccountsResponse,
  type TeacherAccountDto,
  type TeacherAccountsListQuery,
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
): Promise<CreateTeacherResponse> {
  return requestJson(
    "/api/v1/teachers",
    createTeacherResponseSchema,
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
