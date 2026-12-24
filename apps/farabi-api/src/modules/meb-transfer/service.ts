import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { readSheet, type CellValue, type SheetData } from "read-excel-file/node";
import writeXlsxFile, { type Row } from "write-excel-file/node";
import {
  MEB_DEFAULT_SETTINGS,
  MEB_IMPORT_MAX_ROWS,
  MEB_TRANSFER_HEADERS,
  isValidAssetCode,
  mebNormalizedRowSchema,
  resolveMebColumnKey,
  type MebColumnKey,
  type MebImportCommitParsed,
  type MebImportCommitResponse,
  type MebImportPreviewResponse,
  type MebImportPreviewRow,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  libraryUnits,
  schoolMaterials,
  schools,
  type FarabiDatabase,
} from "../../db/index";
import { transactionWithDeadlockRetry } from "../../db/transaction";
import { AppError } from "../../errors";
import {
  lockSchoolMaterialsInTx,
  offerAvailableCopiesToQueueInTx,
} from "../circulation/service";
import { coverSearchFor } from "../covers/cover-status";
import { writeAuditLog } from "../inventory-helpers";

/**
 * Neutralizes spreadsheet formula injection by prefixing risky leading characters
 * with a single quote so Excel/LibreOffice treat the cell strictly as text.
 */
export function sanitizeExcelFormulaCell(value: string): string {
  if (value.length === 0) {
    return value;
  }
  if (/^[\t\r]|^\s*[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function extractCellText(value: CellValue | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return "";
}

function normalizeTextKey(value: string | null | undefined): string {
  if (!value) {
    return "";
  }
  return value.trim().toLocaleLowerCase("tr-TR").replace(/\s+/g, " ");
}

function buildMaterialDedupeKey(fields: {
  isbn?: string | null;
  title: string;
  author?: string | null;
  publisher?: string | null;
  publicationYear?: number | null;
}): string {
  return [
    fields.isbn ? fields.isbn.trim() : "",
    normalizeTextKey(fields.title),
    normalizeTextKey(fields.author),
    normalizeTextKey(fields.publisher),
    fields.publicationYear != null ? String(fields.publicationYear) : "",
  ].join("\u0000");
}

function sanitizeAssetPrefix(rawPrefix: string): string {
  const sanitized = rawPrefix
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return sanitized || "FRB";
}

function formatIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

interface RawMappedRow {
  rowNumber: number;
  assetNumber: string;
  isbn: string;
  title: string;
  author: string;
  publisher: string;
  publicationYear: string | number;
}

export async function previewMebWorkbook(
  db: FarabiDatabase,
  schoolId: string,
  buffer: Buffer,
): Promise<MebImportPreviewResponse> {
  let sheetRows: SheetData;
  try {
    sheetRows = await readSheet(buffer);
  } catch {
    throw new AppError(
      400,
      "INVALID_FILE_TYPE",
      "Yüklenen dosya geçerli bir .xlsx Excel dosyası olarak okunamadı.",
    );
  }

  if (sheetRows.length < 1) {
    throw new AppError(
      400,
      "EMPTY_WORKBOOK",
      "Excel dosyasında okunabilir bir çalışma sayfası bulunamadı.",
    );
  }

  const headerRow = sheetRows[0] ?? [];
  const columnMap = new Map<MebColumnKey, number>();

  for (let colIdx = 0; colIdx < headerRow.length; colIdx += 1) {
    const key = resolveMebColumnKey(extractCellText(headerRow[colIdx]));
    if (key && !columnMap.has(key)) {
      columnMap.set(key, colIdx);
    }
  }

  const missingHeaders: string[] = [];
  if (!columnMap.has("title")) {
    missingHeaders.push("Eser Adı");
  }
  if (!columnMap.has("author")) {
    missingHeaders.push("Yazar");
  }
  if (missingHeaders.length > 0) {
    throw new AppError(
      422,
      "MISSING_REQUIRED_COLUMNS",
      `Eksik zorunlu MEB sütun başlığı: ${missingHeaders.join(", ")}.`,
    );
  }

  const rawRows: RawMappedRow[] = [];

  for (let idx = 1; idx < sheetRows.length; idx += 1) {
    const row = sheetRows[idx] ?? [];
    const getCol = (key: MebColumnKey): CellValue | null | undefined => {
      const col = columnMap.get(key);
      return col !== undefined ? row[col] : undefined;
    };

    const assetNumber = extractCellText(getCol("assetNumber")).trim();
    const isbn = extractCellText(getCol("isbn")).trim();
    const title = extractCellText(getCol("title")).trim();
    const author = extractCellText(getCol("author")).trim();
    const publisher = extractCellText(getCol("publisher")).trim();
    const rawYearCell = getCol("publicationYear");
    const publicationYearText = extractCellText(rawYearCell).trim();
    const publicationYear: string | number =
      typeof rawYearCell === "number" ? rawYearCell : publicationYearText;

    const isBlankRow =
      assetNumber === "" &&
      isbn === "" &&
      title === "" &&
      author === "" &&
      publisher === "" &&
      publicationYearText === "";

    if (isBlankRow) {
      continue;
    }

    rawRows.push({
      rowNumber: idx + 1,
      assetNumber,
      isbn,
      title,
      author,
      publisher,
      publicationYear,
    });

    if (rawRows.length > MEB_IMPORT_MAX_ROWS) {
      throw new AppError(
        422,
        "ROW_LIMIT_EXCEEDED",
        `Excel dosyası en fazla ${MEB_IMPORT_MAX_ROWS} veri satırı içerebilir.`,
      );
    }
  }

  // First pass: validate rows and collect candidate asset numbers for collision lookup.
  const candidateAssets = new Set<string>();
  const parsedResults = rawRows.map((raw) => {
    const result = mebNormalizedRowSchema.safeParse({
      assetNumber: raw.assetNumber,
      isbn: raw.isbn,
      title: raw.title,
      author: raw.author,
      publisher: raw.publisher,
      publicationYear: raw.publicationYear,
    });
    if (result.success && result.data.assetNumber) {
      candidateAssets.add(result.data.assetNumber);
    }
    return { raw, result };
  });

  const existingAssetSet = new Set<string>();
  if (candidateAssets.size > 0) {
    const existingRows = await db
      .select({ assetNumber: copies.assetNumber })
      .from(copies)
      .where(
        and(
          eq(copies.schoolId, schoolId),
          inArray(copies.assetNumber, [...candidateAssets]),
          isNull(copies.deletedAt),
        ),
      );
    for (const row of existingRows) {
      existingAssetSet.add(row.assetNumber);
    }
  }

  const seenAssetsInFile = new Set<string>();
  const previewRows: MebImportPreviewRow[] = [];
  let validRows = 0;
  let warningRows = 0;
  let errorRows = 0;

  for (const { raw, result } of parsedResults) {
    if (!result.success) {
      const messages = result.error.issues.map((issue) => issue.message);
      errorRows += 1;
      previewRows.push({
        rowNumber: raw.rowNumber,
        status: "error",
        assetNumber: raw.assetNumber ? raw.assetNumber.toUpperCase() : null,
        isbn: raw.isbn || null,
        title: raw.title,
        author: raw.author,
        publisher: raw.publisher || null,
        publicationYear:
          typeof raw.publicationYear === "number" &&
          Number.isInteger(raw.publicationYear)
            ? raw.publicationYear
            : null,
        messages,
      });
      continue;
    }

    const normalized = result.data;
    const messages: string[] = [];
    let isDuplicateAsset = false;

    if (!normalized.assetNumber) {
      messages.push(
        "Demirbaş numarası boş; içe aktarımda otomatik üretilecektir.",
      );
    } else if (existingAssetSet.has(normalized.assetNumber)) {
      isDuplicateAsset = true;
      messages.push(
        `Bu demirbaş numarası (${normalized.assetNumber}) okulunuzda zaten kayıtlı; içe aktarımda atlanacaktır.`,
      );
    } else if (seenAssetsInFile.has(normalized.assetNumber)) {
      isDuplicateAsset = true;
      messages.push(
        `Bu demirbaş numarası (${normalized.assetNumber}) dosya içinde birden fazla satırda geçiyor; mükerrer satır atlanacaktır.`,
      );
    } else {
      seenAssetsInFile.add(normalized.assetNumber);
    }

    if (isDuplicateAsset) {
      warningRows += 1;
      previewRows.push({
        rowNumber: raw.rowNumber,
        status: "warning",
        assetNumber: normalized.assetNumber ?? null,
        isbn: normalized.isbn ?? null,
        title: normalized.title,
        author: normalized.author,
        publisher: normalized.publisher ?? null,
        publicationYear: normalized.publicationYear ?? null,
        messages,
        isDuplicateAsset: true,
      });
    } else {
      validRows += 1;
      previewRows.push({
        rowNumber: raw.rowNumber,
        status: "valid",
        assetNumber: normalized.assetNumber ?? null,
        isbn: normalized.isbn ?? null,
        title: normalized.title,
        author: normalized.author,
        publisher: normalized.publisher ?? null,
        publicationYear: normalized.publicationYear ?? null,
        messages,
      });
    }
  }

  return {
    totalRows: previewRows.length,
    validRows,
    warningRows,
    errorRows,
    truncated: false,
    rows: previewRows,
  };
}

export async function commitMebImport(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
  input: MebImportCommitParsed,
): Promise<MebImportCommitResponse> {
  const { schoolId, userId } = auth;

  return transactionWithDeadlockRetry(db, async (tx) => {
    const [unit] = await tx
      .select({ id: libraryUnits.id, isActive: libraryUnits.isActive })
      .from(libraryUnits)
      .where(
        and(
          eq(libraryUnits.id, input.unitId),
          eq(libraryUnits.schoolId, schoolId),
        ),
      )
      .limit(1);

    if (!unit) {
      throw new AppError(
        404,
        "UNIT_NOT_FOUND",
        "Seçilen kütüphane birimi okulunuzda bulunamadı.",
      );
    }
    if (!unit.isActive) {
      throw new AppError(
        422,
        "UNIT_INACTIVE",
        "Pasif durumdaki bir kütüphane birimine toplu aktarım yapılamaz.",
      );
    }

    const needsAutoAsset = input.rows.some((r) => !r.assetNumber);
    let prefix = MEB_DEFAULT_SETTINGS.defaultAssetPrefix as string;
    let nextSeq = 0;
    let seqChanged = false;

    if (needsAutoAsset) {
      const [schoolRow] = await tx
        .select({
          id: schools.id,
          assetSequence: schools.assetSequence,
          settingsJson: schools.settingsJson,
        })
        .from(schools)
        .where(eq(schools.id, schoolId))
        // Not a full FOR UPDATE, which would deadlock with a checkout of an imported title.
        .for("no key update")
        .limit(1);

      if (!schoolRow) {
        throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
      }

      prefix = sanitizeAssetPrefix(
        schoolRow.settingsJson?.defaultAssetPrefix ??
          MEB_DEFAULT_SETTINGS.defaultAssetPrefix,
      );
      nextSeq = schoolRow.assetSequence;
    }

    // Load active asset numbers scoped to this school that appear in the payload.
    const explicitAssets = [
      ...new Set(
        input.rows
          .map((r) => r.assetNumber)
          .filter((a): a is string => Boolean(a)),
      ),
    ];

    const knownAssets = new Set<string>();
    if (explicitAssets.length > 0) {
      const existingAssets = await tx
        .select({ assetNumber: copies.assetNumber })
        .from(copies)
        .where(
          and(
            eq(copies.schoolId, schoolId),
            inArray(copies.assetNumber, explicitAssets),
            isNull(copies.deletedAt),
          ),
        );
      for (const row of existingAssets) {
        knownAssets.add(row.assetNumber);
      }
    }

    // Preload existing school materials for Material != Copy deduplication.
    const existingMaterials = await tx
      .select({
        schoolMaterialId: schoolMaterials.id,
        isbn: catalogRecords.isbn,
        title: catalogRecords.title,
        author: catalogRecords.author,
        publisher: catalogRecords.publisher,
        publicationYear: catalogRecords.publicationYear,
      })
      .from(schoolMaterials)
      .innerJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .where(
        and(
          eq(schoolMaterials.schoolId, schoolId),
          isNull(schoolMaterials.deletedAt),
        ),
      );

    const materialMap = new Map<string, string>();
    for (const mat of existingMaterials) {
      const key = buildMaterialDedupeKey(mat);
      if (!materialMap.has(key)) {
        materialMap.set(key, mat.schoolMaterialId);
      }
    }

    const lockedMaterials = await lockSchoolMaterialsInTx(tx, schoolId, [
      ...new Set(
        input.rows.flatMap((row) => {
          const materialId = materialMap.get(buildMaterialDedupeKey(row));
          return materialId ? [materialId] : [];
        }),
      ),
    ]);

    const insertedCopies: (typeof copies.$inferSelect)[] = [];
    let createdMaterials = 0;
    let reusedMaterials = 0;
    let createdCopies = 0;
    let skippedRows = 0;

    for (const row of input.rows) {
      if (row.assetNumber && knownAssets.has(row.assetNumber)) {
        if (input.skipDuplicates) {
          skippedRows += 1;
          continue;
        }
        throw new AppError(
          409,
          "ASSET_NUMBER_ALREADY_EXISTS",
          `Demirbaş numarası (${row.assetNumber}) zaten mevcut.`,
        );
      }

      let resolvedAssetNumber = row.assetNumber;
      if (!resolvedAssetNumber) {
        let candidate = "";
        let found = false;
        for (let attempt = 0; attempt < 10_000; attempt += 1) {
          nextSeq += 1;
          candidate = `${prefix}-${String(nextSeq).padStart(6, "0")}`;
          if (!isValidAssetCode(candidate) || knownAssets.has(candidate)) {
            continue;
          }
          const [collision] = await tx
            .select({ id: copies.id })
            .from(copies)
            .where(
              and(
                eq(copies.schoolId, schoolId),
                eq(copies.assetNumber, candidate),
                isNull(copies.deletedAt),
              ),
            )
            .limit(1);
          if (!collision) {
            found = true;
            break;
          }
        }
        if (!found) {
          throw new AppError(
            409,
            "ASSET_SEQUENCE_EXHAUSTED",
            "Otomatik demirbaş numarası üretilemedi.",
          );
        }
        resolvedAssetNumber = candidate;
        seqChanged = true;
      }

      const key = buildMaterialDedupeKey(row);
      let schoolMaterialId = materialMap.get(key);

      if (schoolMaterialId) {
        reusedMaterials += 1;
      } else {
        const [catalog] = await tx
          .insert(catalogRecords)
          .values({
            isbn: row.isbn ?? null,
            title: row.title,
            author: row.author,
            publisher: row.publisher ?? null,
            publicationYear: row.publicationYear ?? null,
            materialType: "book",
            language: "tr",
          })
          .returning({ id: catalogRecords.id });

        if (!catalog) {
          throw new AppError(
            500,
            "MATERIAL_CREATE_FAILED",
            "Katalog kaydı oluşturulamadı.",
          );
        }

        const [material] = await tx
          .insert(schoolMaterials)
          .values({
            schoolId,
            catalogRecordId: catalog.id,
            isLoanable: true,
            ...coverSearchFor(row.isbn),
          })
          .returning({ id: schoolMaterials.id });

        if (!material) {
          throw new AppError(
            500,
            "MATERIAL_CREATE_FAILED",
            "Okul materyali oluşturulamadı.",
          );
        }

        schoolMaterialId = material.id;
        materialMap.set(key, schoolMaterialId);
        createdMaterials += 1;
      }

      insertedCopies.push(
        ...(await tx
          .insert(copies)
          .values({
            schoolId,
            schoolMaterialId,
            unitId: input.unitId,
            assetNumber: resolvedAssetNumber,
            loanStatus: "available",
            condition: "good",
          })
          .returning()),
      );

      knownAssets.add(resolvedAssetNumber);
      createdCopies += 1;
    }

    if (seqChanged) {
      await tx
        .update(schools)
        .set({ assetSequence: nextSeq, updatedAt: new Date() })
        .where(eq(schools.id, schoolId));
    }

    await offerAvailableCopiesToQueueInTx(tx, {
      schoolId,
      actorUserId: userId,
      lockedMaterials,
      copies: insertedCopies,
      trigger: "meb_import",
    });

    await writeAuditLog(tx, {
      schoolId,
      actorUserId: userId,
      action: "MEB_EXCEL_IMPORT",
      entityType: "school",
      entityId: schoolId,
      metadataJson: {
        unitId: input.unitId,
        totalSubmitted: input.rows.length,
        createdMaterials,
        reusedMaterials,
        createdCopies,
        skippedRows,
        skipDuplicates: input.skipDuplicates,
      },
    });

    return {
      createdMaterials,
      reusedMaterials,
      createdCopies,
      skippedRows,
    };
  });
}

export async function exportMebWorkbook(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
): Promise<{ buffer: Buffer; filename: string; rowCount: number }> {
  const { schoolId, userId } = auth;

  const rows = await db.transaction(async (tx) => {
    const data = await tx
      .select({
        assetNumber: copies.assetNumber,
        isbn: catalogRecords.isbn,
        title: catalogRecords.title,
        author: catalogRecords.author,
        publisher: catalogRecords.publisher,
        publicationYear: catalogRecords.publicationYear,
      })
      .from(copies)
      .innerJoin(
        schoolMaterials,
        and(
          eq(schoolMaterials.id, copies.schoolMaterialId),
          eq(schoolMaterials.schoolId, copies.schoolId),
        ),
      )
      .innerJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .where(and(eq(copies.schoolId, schoolId), isNull(copies.deletedAt)))
      .orderBy(asc(copies.assetNumber));

    await writeAuditLog(tx, {
      schoolId,
      actorUserId: userId,
      action: "MEB_EXCEL_EXPORT",
      entityType: "school",
      entityId: schoolId,
      metadataJson: { rowCount: data.length },
    });

    return data;
  });

  const headerRow: Row = MEB_TRANSFER_HEADERS.map((header) => ({
    value: header,
    type: String,
    fontWeight: "bold",
  }));

  const dataRows: Row[] = rows.map((row) => [
    {
      value: sanitizeExcelFormulaCell(row.assetNumber),
      type: String,
    },
    {
      value: row.isbn ? sanitizeExcelFormulaCell(row.isbn) : "",
      type: String,
    },
    {
      value: sanitizeExcelFormulaCell(row.title),
      type: String,
    },
    {
      value: row.author ? sanitizeExcelFormulaCell(row.author) : "",
      type: String,
    },
    {
      value: row.publisher ? sanitizeExcelFormulaCell(row.publisher) : "",
      type: String,
    },
    row.publicationYear !== null && row.publicationYear !== undefined
      ? { value: row.publicationYear, type: Number }
      : { value: "", type: String },
  ]);

  const buffer = await writeXlsxFile([headerRow, ...dataRows], {
    sheet: "MEB Envanter",
    stickyRowsCount: 1,
    columns: [
      { width: 20 },
      { width: 18 },
      { width: 40 },
      { width: 28 },
      { width: 24 },
      { width: 14 },
    ],
  }).toBuffer();

  const filename = `farabi-meb-envanter-${formatIsoDate(new Date())}.xlsx`;

  return { buffer, filename, rowCount: rows.length };
}
