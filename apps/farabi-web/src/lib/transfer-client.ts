import {
  mebImportCommitResponseSchema,
  mebImportPreviewResponseSchema,
  type LabelPdfRequest,
  type MebImportCommitRequest,
  type MebImportCommitResponse,
  type MebImportPreviewResponse,
} from "@farabi/shared";
import { authorizedFetch, extractError, requestJson } from "./api-client";

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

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

export function triggerBrowserDownload(file: DownloadedFile): void {
  const objectUrl = URL.createObjectURL(file.blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = file.filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Defer revocation briefly so browsers finish starting the download stream.
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 5_000);
}

export async function previewMebExcel(
  file: File,
): Promise<MebImportPreviewResponse> {
  const formData = new FormData();
  formData.append("file", file);

  const res = await authorizedFetch("/api/v1/meb/import/preview", {
    method: "POST",
    body: formData,
  });

  if (!res.ok) {
    throw await extractError(res, "Excel önizlemesi oluşturulamadı.");
  }

  const json: unknown = await res.json();
  return mebImportPreviewResponseSchema.parse(json);
}

export function commitMebExcelImport(
  input: MebImportCommitRequest,
): Promise<MebImportCommitResponse> {
  return requestJson(
    "/api/v1/meb/import/commit",
    mebImportCommitResponseSchema,
    "Excel içe aktarım işlemi tamamlanamadı.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function downloadMebExcelExport(): Promise<DownloadedFile> {
  const res = await authorizedFetch("/api/v1/meb/export", {
    method: "GET",
  });
  if (!res.ok) {
    throw await extractError(res, "MEB Excel envanter dosyası indirilemedi.");
  }
  const blob = await res.blob();
  const filename = parseContentDispositionFilename(
    res.headers.get("content-disposition"),
    "farabi-meb-envanter.xlsx",
  );
  return { blob, filename };
}

export async function downloadLabelsPdf(
  input: LabelPdfRequest = {},
): Promise<DownloadedFile> {
  const res = await authorizedFetch("/api/v1/labels/pdf", {
    method: "POST",
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw await extractError(res, "Barkod ve sırt etiketi PDF'i oluşturulamadı.");
  }
  const blob = await res.blob();
  const filename = parseContentDispositionFilename(
    res.headers.get("content-disposition"),
    "farabi-etiketler.pdf",
  );
  return { blob, filename };
}
