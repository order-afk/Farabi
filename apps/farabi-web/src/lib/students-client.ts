import {
  issuedCardResponseSchema,
  myLibraryCardResponseSchema,
  paginatedStudentsResponseSchema,
  revokeCardResponseSchema,
  studentDetailDtoSchema,
  studentImportCommitResponseSchema,
  studentImportPreviewResponseSchema,
  studentPasswordResetResponseSchema,
  studentProfileResponseSchema,
  type CreateStudentInput,
  type IssuedCardResponse,
  type MyLibraryCardResponse,
  type PaginatedStudentsResponse,
  type RevokeCardInput,
  type RevokeCardResponse,
  type StudentCardsPdfRequest,
  type StudentDetailDto,
  type StudentImportCommitRequest,
  type StudentImportCommitResponse,
  type StudentImportPreviewResponse,
  type StudentPasswordResetResponse,
  type StudentProfileResponse,
  type StudentsListQuery,
  type UpdateStudentInput,
} from "@farabi/shared";
import {
  authorizedFetch,
  extractError,
  requestJson,
  toQueryString,
} from "./api-client";
import type { DownloadedFile } from "./transfer-client";

function parseContentDispositionFilename(
  header: string | null,
  fallback: string,
): string {
  if (!header) {
    return fallback;
  }
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return fallback;
    }
  }
  const plainMatch = /filename="?([^";]+)"?/i.exec(header);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }
  return fallback;
}

export function listStudents(
  query: Partial<StudentsListQuery> = {},
): Promise<PaginatedStudentsResponse> {
  const qs = toQueryString({
    page: query.page,
    limit: query.limit,
    q: query.q,
    grade: query.grade,
    section: query.section,
    isActive: query.isActive,
  });
  return requestJson(
    `/api/v1/students${qs}`,
    paginatedStudentsResponseSchema,
    "Öğrenci listesi yüklenemedi.",
    { method: "GET" },
  );
}

export function getStudentProfile(
  studentId: string,
): Promise<StudentProfileResponse> {
  return requestJson(
    `/api/v1/students/${encodeURIComponent(studentId)}`,
    studentProfileResponseSchema,
    "Öğrenci detayları yüklenemedi.",
    { method: "GET" },
  );
}

export function createStudent(
  input: CreateStudentInput,
): Promise<StudentDetailDto> {
  return requestJson(
    "/api/v1/students",
    studentDetailDtoSchema,
    "Öğrenci kaydı oluşturulamadı.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function updateStudent(
  studentId: string,
  input: UpdateStudentInput,
): Promise<StudentDetailDto> {
  return requestJson(
    `/api/v1/students/${encodeURIComponent(studentId)}`,
    studentDetailDtoSchema,
    "Öğrenci bilgileri güncellenemedi.",
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export function issueStudentCard(
  studentId: string,
): Promise<IssuedCardResponse> {
  return requestJson(
    `/api/v1/students/${encodeURIComponent(studentId)}/cards/issue`,
    issuedCardResponseSchema,
    "Öğrenci kütüphane kartı üretilemedi.",
    { method: "POST" },
  );
}

export function revokeStudentCard(
  studentId: string,
  cardId: string,
  input: RevokeCardInput = {},
): Promise<RevokeCardResponse> {
  return requestJson(
    `/api/v1/students/${encodeURIComponent(studentId)}/cards/${encodeURIComponent(cardId)}/revoke`,
    revokeCardResponseSchema,
    "Öğrenci kütüphane kartı iptal edilemedi.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function downloadStudentCardsPdf(
  input: StudentCardsPdfRequest = {},
): Promise<DownloadedFile> {
  const qs = input.gradeSection
    ? toQueryString({ gradeSection: input.gradeSection })
    : "";
  const res = await authorizedFetch(`/api/v1/students/cards/pdf${qs}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw await extractError(
      res,
      "Öğrenci kütüphane kartı PDF dosyası oluşturulamadı.",
    );
  }
  const blob = await res.blob();
  const filename = parseContentDispositionFilename(
    res.headers.get("content-disposition"),
    "farabi-ogrenci-kartlari.pdf",
  );
  return { blob, filename };
}

export async function downloadStudentImportTemplate(): Promise<DownloadedFile> {
  const res = await authorizedFetch("/api/v1/students/import/template", {
    method: "GET",
  });
  if (!res.ok) {
    throw await extractError(res, "Örnek Excel şablonu indirilemedi.");
  }
  const blob = await res.blob();
  const filename = parseContentDispositionFilename(
    res.headers.get("content-disposition"),
    "farabi-ogrenci-aktarim-sablonu.xlsx",
  );
  return { blob, filename };
}

export async function previewStudentImportExcel(
  file: File,
): Promise<StudentImportPreviewResponse> {
  const formData = new FormData();
  formData.append("file", file);

  return requestJson(
    "/api/v1/students/import/preview",
    studentImportPreviewResponseSchema,
    "Excel önizlemesi oluşturulamadı.",
    {
      method: "POST",
      body: formData,
    },
  );
}

export function commitStudentImportExcel(
  input: StudentImportCommitRequest,
): Promise<StudentImportCommitResponse> {
  return requestJson(
    "/api/v1/students/import/commit",
    studentImportCommitResponseSchema,
    "Öğrenci Excel aktarımı tamamlanamadı.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

/**
 * Fetches the authenticated student's own digital library card strictly in memory.
 * Never persist the returned cardToken to localStorage or sessionStorage.
 */
export function getMyLibraryCard(): Promise<MyLibraryCardResponse> {
  return requestJson(
    "/api/v1/me/library-card",
    myLibraryCardResponseSchema,
    "Dijital kütüphane kartınız yüklenemedi.",
    { method: "GET" },
  );
}

/**
 * Requests a one-time temporary password reset (or initial student account activation).
 * Never persist the returned temporaryPassword to storage.
 */
export function resetStudentPassword(
  studentId: string,
): Promise<StudentPasswordResetResponse> {
  return requestJson(
    `/api/v1/students/${encodeURIComponent(studentId)}/reset-password`,
    studentPasswordResetResponseSchema,
    "Öğrenci parolası sıfırlanamadı.",
    { method: "POST" },
  );
}

