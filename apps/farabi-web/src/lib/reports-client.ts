import {
  auditFeedResponseSchema,
  backupStatusResponseSchema,
  clearanceReportResponseSchema,
  monthlyReadersReportDtoSchema,
  reportsOverviewResponseSchema,
  schoolLogoResponseSchema,
  schoolPolicyResponseSchema,
  type AuditFeedResponse,
  type BackupStatusResponse,
  type ClearanceReportQuery,
  type ClearanceReportResponse,
  type MonthlyReadersReportDto,
  type ReportsOverviewResponse,
  type ReportsPeriod,
  type SchoolLogoResponse,
  type SchoolPolicyResponse,
  type UpdateSchoolPolicyInput,
} from "@farabi/shared";
import {
  authorizedFetch,
  extractError,
  requestJson,
  toQueryString,
} from "./api-client";
import type { DownloadedFile } from "./transfer-client";

function parseFilename(header: string | null, fallback: string): string {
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

export function fetchReportsOverview(
  period: ReportsPeriod,
): Promise<ReportsOverviewResponse> {
  return requestJson(
    `/api/v1/reports/overview${toQueryString({ period })}`,
    reportsOverviewResponseSchema,
    "Rapor özeti yüklenemedi.",
    { method: "GET" },
  );
}

export async function downloadOverdueReportExcel(): Promise<DownloadedFile> {
  const res = await authorizedFetch("/api/v1/reports/overdue/export", {
    method: "GET",
  });
  if (!res.ok) {
    throw await extractError(res, "Gecikme raporu (.xlsx) indirilemedi.");
  }
  const blob = await res.blob();
  const filename = parseFilename(
    res.headers.get("content-disposition"),
    "farabi-gecikmis-oduncler.xlsx",
  );
  return { blob, filename };
}

export function fetchClearanceReport(
  query: Partial<ClearanceReportQuery> = {},
): Promise<ClearanceReportResponse> {
  const qs = toQueryString({
    gradeSection: query.gradeSection,
    onlyPending:
      query.onlyPending === undefined ? true : String(query.onlyPending),
  });
  return requestJson(
    `/api/v1/reports/clearance${qs}`,
    clearanceReportResponseSchema,
    "İlişik kesme raporu yüklenemedi.",
    { method: "GET" },
  );
}

export async function downloadClearanceReportExcel(
  query: Partial<ClearanceReportQuery> = {},
): Promise<DownloadedFile> {
  const qs = toQueryString({
    gradeSection: query.gradeSection,
    onlyPending:
      query.onlyPending === undefined ? true : String(query.onlyPending),
  });
  const res = await authorizedFetch(`/api/v1/reports/clearance/export${qs}`, {
    method: "GET",
  });
  if (!res.ok) {
    throw await extractError(res, "İlişik kesme raporu (.xlsx) indirilemedi.");
  }
  const blob = await res.blob();
  const filename = parseFilename(
    res.headers.get("content-disposition"),
    "farabi-ilisik-kesme.xlsx",
  );
  return { blob, filename };
}

export function fetchSchoolPolicy(): Promise<SchoolPolicyResponse> {
  return requestJson(
    "/api/v1/ops/policy",
    schoolPolicyResponseSchema,
    "Okul dolaşım politikası yüklenemedi.",
    { method: "GET" },
  );
}

export function updateSchoolPolicy(
  input: UpdateSchoolPolicyInput,
): Promise<SchoolPolicyResponse> {
  return requestJson(
    "/api/v1/ops/policy",
    schoolPolicyResponseSchema,
    "Okul dolaşım politikası güncellenemedi.",
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export function fetchAuditFeed(limit = 20): Promise<AuditFeedResponse> {
  return requestJson(
    `/api/v1/ops/audit-logs${toQueryString({ limit })}`,
    auditFeedResponseSchema,
    "Denetim kayıtları yüklenemedi.",
    { method: "GET" },
  );
}

export function fetchBackupStatus(): Promise<BackupStatusResponse> {
  return requestJson(
    "/api/v1/ops/backup/status",
    backupStatusResponseSchema,
    "Sunucu yedeği durumu yüklenemedi.",
    { method: "GET" },
  );
}

export async function downloadSchoolBackupSnapshot(): Promise<DownloadedFile> {
  const res = await authorizedFetch("/api/v1/ops/backup/snapshot", {
    method: "GET",
  });
  if (!res.ok) {
    throw await extractError(res, "Okul yedek dosyası (.json) indirilemedi.");
  }
  const blob = await res.blob();
  const filename = parseFilename(
    res.headers.get("content-disposition"),
    "farabi-okul-yedek.json",
  );
  return { blob, filename };
}

export function uploadSchoolLogo(dataUrl: string): Promise<SchoolLogoResponse> {
  return requestJson(
    "/api/v1/ops/school-logo",
    schoolLogoResponseSchema,
    "Okul logosu yüklenemedi.",
    {
      method: "PUT",
      body: JSON.stringify({ dataUrl }),
    },
  );
}

export function deleteSchoolLogo(): Promise<SchoolLogoResponse> {
  return requestJson(
    "/api/v1/ops/school-logo",
    schoolLogoResponseSchema,
    "Okul logosu kaldırılamadı.",
    {
      method: "DELETE",
    },
  );
}

export function fetchMonthlyReadersReport(
  month?: string,
): Promise<MonthlyReadersReportDto> {
  const qs = month ? toQueryString({ month }) : "";
  return requestJson(
    `/api/v1/reports/monthly-readers${qs}`,
    monthlyReadersReportDtoSchema,
    "Ayın okurları raporu yüklenemedi.",
    { method: "GET" },
  );
}

export async function downloadMonthlyReadersPdf(
  month?: string,
): Promise<DownloadedFile> {
  const qs = month ? toQueryString({ month }) : "";
  const res = await authorizedFetch(`/api/v1/reports/monthly-readers/pdf${qs}`, {
    method: "GET",
  });
  if (!res.ok) {
    throw await extractError(res, "Ayın okurları PDF özeti indirilemedi.");
  }
  const blob = await res.blob();
  const fallback = month
    ? `farabi-ayin-okurlari-${month}.pdf`
    : "farabi-ayin-okurlari.pdf";
  const filename = parseFilename(res.headers.get("content-disposition"), fallback);
  return { blob, filename };
}
