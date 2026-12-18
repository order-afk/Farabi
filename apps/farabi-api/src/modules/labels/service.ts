import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import bwipjs from "bwip-js";
import { and, asc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { PDFDocument, rgb } from "pdf-lib";
import {
  LABEL_PDF_MAX_COPIES,
  type LabelPdfLayout,
  type LabelPdfParsed,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  schoolMaterials,
  schools,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { writeAuditLog } from "../inventory-helpers";

const MM_TO_PT = 72 / 25.4;
const A4_WIDTH_PT = 210 * MM_TO_PT;
const A4_HEIGHT_PT = 297 * MM_TO_PT;

interface LayoutMetrics {
  cols: number;
  rows: number;
  labelWidthPt: number;
  labelHeightPt: number;
  marginLeftPt: number;
  marginTopPt: number;
  colGapPt: number;
  rowGapPt: number;
}

const LAYOUT_METRICS: Record<LabelPdfLayout, LayoutMetrics> = {
  // Standard A4 3x8 sticker sheet (70 x 37 mm labels)
  a4_3x8: {
    cols: 3,
    rows: 8,
    labelWidthPt: 70 * MM_TO_PT,
    labelHeightPt: 37 * MM_TO_PT,
    marginLeftPt: 0,
    marginTopPt: 0.5 * MM_TO_PT,
    colGapPt: 0,
    rowGapPt: 0,
  },
  // Larger A4 2x7 sticker sheet (99 x 38.1 mm labels)
  a4_2x7: {
    cols: 2,
    rows: 7,
    labelWidthPt: 99 * MM_TO_PT,
    labelHeightPt: 38.1 * MM_TO_PT,
    marginLeftPt: 6 * MM_TO_PT,
    marginTopPt: 15.15 * MM_TO_PT,
    colGapPt: 0,
    rowGapPt: 0,
  },
};

let cachedRegularFontBytes: Buffer | null = null;
let cachedBoldFontBytes: Buffer | null = null;

async function loadBundledFonts(): Promise<{
  regular: Buffer;
  bold: Buffer;
}> {
  if (cachedRegularFontBytes && cachedBoldFontBytes) {
    return { regular: cachedRegularFontBytes, bold: cachedBoldFontBytes };
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const fontsDir = path.resolve(currentDir, "../../../assets/fonts");

  const [regular, bold] = await Promise.all([
    fs.readFile(path.join(fontsDir, "DejaVuSans.ttf")),
    fs.readFile(path.join(fontsDir, "DejaVuSans-Bold.ttf")),
  ]);

  cachedRegularFontBytes = regular;
  cachedBoldFontBytes = bold;
  return { regular, bold };
}

function formatIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function extractAuthorCutter(author: string | null): string {
  if (!author) {
    return "---";
  }
  const tokens = author
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) {
    return "---";
  }
  const surname = tokens[tokens.length - 1]!.replace(/[^\p{L}]/gu, "");
  if (!surname) {
    return "---";
  }
  return surname.toLocaleUpperCase("tr-TR").slice(0, 3);
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) {
    return clean;
  }
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export async function generateLabelsPdf(
  db: FarabiDatabase,
  auth: { schoolId: string; userId: string },
  input: LabelPdfParsed,
): Promise<{ buffer: Buffer; filename: string; copyCount: number; pageCount: number }> {
  const { schoolId, userId } = auth;

  const { schoolRow, rows } = await db.transaction(async (tx) => {
    const [school] = await tx
      .select({ code: schools.code, name: schools.name })
      .from(schools)
      .where(eq(schools.id, schoolId))
      .limit(1);

    if (!school) {
      throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
    }

    const conditions: SQL[] = [
      eq(copies.schoolId, schoolId),
      isNull(copies.deletedAt),
    ];

    if (input.copyIds && input.copyIds.length > 0) {
      conditions.push(inArray(copies.id, input.copyIds));
    }
    if (input.schoolMaterialId) {
      conditions.push(eq(copies.schoolMaterialId, input.schoolMaterialId));
    }
    if (input.unitId) {
      conditions.push(eq(copies.unitId, input.unitId));
    }

    const data = await tx
      .select({
        id: copies.id,
        assetNumber: copies.assetNumber,
        title: catalogRecords.title,
        author: catalogRecords.author,
        deweyCode: catalogRecords.deweyCode,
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
      .where(and(...conditions))
      .orderBy(asc(copies.assetNumber))
      .limit(LABEL_PDF_MAX_COPIES);

    if (data.length === 0) {
      throw new AppError(
        404,
        "NO_COPIES_FOUND",
        "Etiket üretilecek aktif fiziksel nüsha bulunamadı.",
      );
    }

    await writeAuditLog(tx, {
      schoolId,
      actorUserId: userId,
      action: "LABELS_PDF_GENERATED",
      entityType: "school",
      entityId: schoolId,
      metadataJson: {
        copyCount: data.length,
        layout: input.layout,
        includeSpineLabel: input.includeSpineLabel,
        hasCopyIdFilter: Boolean(input.copyIds?.length),
        schoolMaterialId: input.schoolMaterialId ?? null,
        unitId: input.unitId ?? null,
      },
    });

    return { schoolRow: school, rows: data };
  });

  const { regular: regularBytes, bold: boldBytes } = await loadBundledFonts();
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle("FARABİ Barkod ve Sırt Etiketleri");
  pdfDoc.setCreator("FARABİ");

  const fontRegular = await pdfDoc.embedFont(regularBytes, { subset: true });
  const fontBold = await pdfDoc.embedFont(boldBytes, { subset: true });

  const metrics = LAYOUT_METRICS[input.layout];
  const perPage = metrics.cols * metrics.rows;
  const pageCount = Math.ceil(rows.length / perPage);

  const isCompact = input.layout === "a4_3x8";
  const schoolHeaderText = truncateText(
    `${schoolRow.code} • ${schoolRow.name}`,
    isCompact ? 34 : 48,
  );
  const titleMaxChars = isCompact
    ? input.includeSpineLabel
      ? 26
      : 34
    : input.includeSpineLabel
      ? 38
      : 48;
  const authorMaxChars = isCompact
    ? input.includeSpineLabel
      ? 24
      : 32
    : input.includeSpineLabel
      ? 36
      : 46;

  const borderColor = rgb(0.75, 0.78, 0.82);
  const textPrimary = rgb(0.08, 0.1, 0.13);
  const textMuted = rgb(0.32, 0.36, 0.42);
  const spineBg = rgb(0.95, 0.96, 0.98);

  let currentPage = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);

  for (let idx = 0; idx < rows.length; idx += 1) {
    const pageIndex = Math.floor(idx / perPage);
    if (pageIndex > 0 && idx % perPage === 0) {
      currentPage = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    }

    const slot = idx % perPage;
    const col = slot % metrics.cols;
    const row = Math.floor(slot / metrics.cols);

    const x =
      metrics.marginLeftPt + col * (metrics.labelWidthPt + metrics.colGapPt);
    const yTop =
      A4_HEIGHT_PT -
      metrics.marginTopPt -
      row * (metrics.labelHeightPt + metrics.rowGapPt);
    const y = yTop - metrics.labelHeightPt;

    // Cut-guide border
    currentPage.drawRectangle({
      x,
      y,
      width: metrics.labelWidthPt,
      height: metrics.labelHeightPt,
      borderColor,
      borderWidth: 0.5,
    });

    const pad = 6;
    const innerHeight = metrics.labelHeightPt - pad * 2;
    let bodyX = x + pad;
    let bodyWidth = metrics.labelWidthPt - pad * 2;

    const copy = rows[idx]!;

    if (input.includeSpineLabel) {
      const spineWidth = isCompact ? 38 : 48;
      currentPage.drawRectangle({
        x: bodyX,
        y: y + pad,
        width: spineWidth,
        height: innerHeight,
        color: spineBg,
        borderColor,
        borderWidth: 0.5,
      });

      const dewey = truncateText(copy.deweyCode ?? "---", 8);
      const cutter = extractAuthorCutter(copy.author);

      const deweySize = isCompact ? 8 : 9;
      const deweyWidth = fontBold.widthOfTextAtSize(dewey, deweySize);
      currentPage.drawText(dewey, {
        x: bodyX + (spineWidth - deweyWidth) / 2,
        y: y + pad + innerHeight / 2 + 5,
        size: deweySize,
        font: fontBold,
        color: textPrimary,
      });

      const cutterSize = isCompact ? 9 : 10.5;
      const cutterWidth = fontBold.widthOfTextAtSize(cutter, cutterSize);
      currentPage.drawText(cutter, {
        x: bodyX + (spineWidth - cutterWidth) / 2,
        y: y + pad + innerHeight / 2 - 10,
        size: cutterSize,
        font: fontBold,
        color: textPrimary,
      });

      bodyX += spineWidth + 6;
      bodyWidth -= spineWidth + 6;
    }

    // Header: School code & name
    currentPage.drawText(schoolHeaderText, {
      x: bodyX,
      y: yTop - pad - 6.5,
      size: 6,
      font: fontRegular,
      color: textMuted,
    });

    // Title (Turkish UTF-8 bold)
    currentPage.drawText(truncateText(copy.title, titleMaxChars), {
      x: bodyX,
      y: yTop - pad - 17,
      size: isCompact ? 7.5 : 8.5,
      font: fontBold,
      color: textPrimary,
    });

    // Author (Turkish UTF-8 regular)
    currentPage.drawText(
      truncateText(copy.author ?? "Yazar belirtilmemiş", authorMaxChars),
      {
        x: bodyX,
        y: yTop - pad - 26.5,
        size: isCompact ? 6.5 : 7.5,
        font: fontRegular,
        color: textMuted,
      },
    );

    // Code 128 barcode PNG via bwip-js
    const barcodePng = await bwipjs.toBuffer({
      bcid: "code128",
      text: copy.assetNumber,
      scale: 2,
      height: 10,
      includetext: false,
      backgroundcolor: "FFFFFF",
    });

    const barcodeImage = await pdfDoc.embedPng(barcodePng);
    const maxBarcodeWidth = bodyWidth;
    const barcodeHeight = isCompact ? 34 : 38;
    const aspectRatio = barcodeImage.width / barcodeImage.height;
    const drawWidth = Math.min(maxBarcodeWidth, barcodeHeight * aspectRatio);
    const drawHeight = drawWidth / aspectRatio;
    const barcodeX = bodyX + (bodyWidth - drawWidth) / 2;
    const barcodeY = y + pad + 11;

    currentPage.drawImage(barcodeImage, {
      x: barcodeX,
      y: barcodeY,
      width: drawWidth,
      height: drawHeight,
    });

    // Human-readable asset number centered under barcode
    const assetSize = isCompact ? 7.5 : 8.5;
    const assetWidth = fontBold.widthOfTextAtSize(copy.assetNumber, assetSize);
    currentPage.drawText(copy.assetNumber, {
      x: bodyX + (bodyWidth - assetWidth) / 2,
      y: y + pad + 1,
      size: assetSize,
      font: fontBold,
      color: textPrimary,
    });
  }

  const pdfBytes = await pdfDoc.save();
  const filename = `farabi-etiketler-${formatIsoDate(new Date())}.pdf`;

  return {
    buffer: Buffer.from(pdfBytes),
    filename,
    copyCount: rows.length,
    pageCount,
  };
}
