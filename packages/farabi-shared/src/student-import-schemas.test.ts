import { describe, expect, it } from "vitest";
import {
  STUDENT_IMPORT_HEADERS,
  formatGradeSection,
  hasFormulaInjectionPrefix,
  normalizeStudentImportHeader,
  parseGradeSection,
  resolveStudentImportColumnKey,
  studentImportCommitRequestSchema,
  studentImportRowSchema,
  validateStudentImportHeaders,
} from "./student-import-schemas";

describe("student-import-schemas", () => {
  describe("header normalization and resolution", () => {
    it("normalizes Turkish headers case-insensitively", () => {
      expect(normalizeStudentImportHeader("  OKUL   NO ")).toBe("okul no");
      expect(normalizeStudentImportHeader("SINIF / ŞUBE")).toBe("sinif sube");
      expect(normalizeStudentImportHeader("Sınıf/Şube")).toBe("sinif sube");
      expect(normalizeStudentImportHeader("SOYAD")).toBe("soyad");
      expect(normalizeStudentImportHeader("\uFEFFAd")).toBe("ad");
    });

    it("resolves all canonical headers and accepted Sınıf aliases", () => {
      expect(resolveStudentImportColumnKey("Okul No")).toBe("schoolNumber");
      expect(resolveStudentImportColumnKey("Ad")).toBe("firstName");
      expect(resolveStudentImportColumnKey("Soyad")).toBe("lastName");
      expect(resolveStudentImportColumnKey("Sınıf / Şube")).toBe(
        "gradeSection",
      );
      expect(resolveStudentImportColumnKey("Sınıf/Şube")).toBe("gradeSection");
      expect(resolveStudentImportColumnKey("Sınıf")).toBe("gradeSection");
      expect(resolveStudentImportColumnKey("Fazladan Sutun")).toBeNull();
    });
  });

  describe("validateStudentImportHeaders (strict KVKK 4-column allowlist)", () => {
    it("accepts exact canonical 4 columns in any order with trailing blanks", () => {
      const result = validateStudentImportHeaders([
        "Soyad",
        "Okul No",
        "Sınıf/Şube",
        "Ad",
        "",
        "   ",
      ]);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.columnMap).toEqual({
          schoolNumber: 1,
          firstName: 3,
          lastName: 0,
          gradeSection: 2,
        });
      }
    });

    it("rejects files containing any extra unrecognized column with KVKK error", () => {
      const result = validateStudentImportHeaders([
        ...STUDENT_IMPORT_HEADERS,
        "Ozel Bilgi",
      ]);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("KVKK_DISALLOWED_COLUMNS");
        expect(result.extraColumns).toEqual(["Ozel Bilgi"]);
        expect(result.message).toContain("KVKK");
        expect(result.message).toContain("4 sütun");
      }
    });

    it("rejects files missing any required column", () => {
      const result = validateStudentImportHeaders(["Okul No", "Ad", "Soyad"]);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("MISSING_REQUIRED_COLUMNS");
        expect(result.missingColumns).toEqual(["Sınıf / Şube"]);
      }
    });

    it("rejects duplicate mapped columns", () => {
      const result = validateStudentImportHeaders([
        "Okul No",
        "Ad",
        "Soyad",
        "Sınıf / Şube",
        "Sınıf",
      ]);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("DUPLICATE_COLUMNS");
      }
    });
  });

  describe("parseGradeSection and formatGradeSection", () => {
    it("parses common Turkish grade/section notations", () => {
      expect(parseGradeSection("9/A")).toEqual({ grade: "9", section: "A" });
      expect(parseGradeSection("10 - b")).toEqual({
        grade: "10",
        section: "B",
      });
      expect(parseGradeSection("11 C")).toEqual({ grade: "11", section: "C" });
      expect(parseGradeSection("12a")).toEqual({ grade: "12", section: "A" });
      expect(parseGradeSection("Hazırlık/ş")).toEqual({
        grade: "Hazırlık",
        section: "Ş",
      });
    });

    it("returns null for malformed or formula-injected class strings", () => {
      expect(parseGradeSection("")).toBeNull();
      expect(parseGradeSection("9")).toBeNull();
      expect(parseGradeSection("=9/A")).toBeNull();
      expect(parseGradeSection("9/")).toBeNull();
      expect(parseGradeSection("/A")).toBeNull();
      expect(parseGradeSection("9 A B")).toBeNull();
    });

    it("handles adversarial 10,000-space ReDoS inputs in linear time", () => {
      const start = performance.now();
      expect(parseGradeSection("a" + " ".repeat(10_000))).toBeNull();
      expect(parseGradeSection("a-" + " ".repeat(10_000))).toBeNull();
      expect(parseGradeSection("a" + " ".repeat(10_000) + "b")).toBeNull();
      expect(parseGradeSection("a-" + " ".repeat(10_000) + "b")).toBeNull();
      const elapsedMs = performance.now() - start;
      expect(elapsedMs).toBeLessThan(100);
    });

    it("formats grade and section cleanly", () => {
      expect(formatGradeSection("10", "A")).toBe("10/A");
      expect(formatGradeSection("9", "")).toBe("9");
    });
  });

  describe("studentImportRowSchema & commit schema", () => {
    it("normalizes whitespace and accepts valid synthetic rows", () => {
      const parsed = studentImportRowSchema.safeParse({
        schoolNumber: "  1001  ",
        firstName: "  Ayşe   Nur ",
        lastName: "  Çelik  ",
        gradeSection: " 9 / a ",
      });
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data).toEqual({
          schoolNumber: "1001",
          firstName: "Ayşe Nur",
          lastName: "Çelik",
          gradeSection: "9 / a",
        });
      }
    });

    it("rejects formula-injection prefixes", () => {
      expect(hasFormulaInjectionPrefix("=SUM(A1)")).toBe(true);
      expect(hasFormulaInjectionPrefix("+123")).toBe(true);
      expect(hasFormulaInjectionPrefix("-123")).toBe(true);
      expect(hasFormulaInjectionPrefix("@cmd")).toBe(true);
      expect(hasFormulaInjectionPrefix("1001")).toBe(false);

      const parsed = studentImportRowSchema.safeParse({
        schoolNumber: "=1001",
        firstName: "Örnek",
        lastName: "Öğrenci",
        gradeSection: "9/A",
      });
      expect(parsed.success).toBe(false);
    });

    it("defaults issueCardsForNew to true in commit request schema", () => {
      const parsed = studentImportCommitRequestSchema.parse({
        rows: [
          {
            schoolNumber: "1001",
            firstName: "Örnek",
            lastName: "Öğrenci",
            gradeSection: "9/A",
          },
        ],
      });
      expect(parsed.issueCardsForNew).toBe(true);
    });
  });
});
