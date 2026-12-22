import { describe, expect, it } from "vitest";
import {
  AUDIT_ACTION_LABELS_TR,
  CLEARANCE_REPORT_HEADERS,
  DEFAULT_SCHOOL_POLICY,
  OVERDUE_REPORT_HEADERS,
  auditFeedItemDtoSchema,
  auditFeedQuerySchema,
  clearanceReportQuerySchema,
  clearanceReportResponseSchema,
  formatClearanceStatusLabel,
  formatUnreturnedBooksSummary,
  formatYearMonthLabelTr,
  isValidYearMonthKey,
  monthlyReadersQuerySchema,
  monthlyReadersReportDtoSchema,
  normalizeGradeSectionFilter,
  reportsOverviewQuerySchema,
  reportsOverviewResponseSchema,
  schoolPolicySchema,
  updateSchoolPolicySchema,
} from "./reports-schemas";
import { schoolSettingsSchema } from "./schemas";

describe("reports-schemas", () => {
  it("defaults overview query period to 90d and accepts valid periods", () => {
    expect(reportsOverviewQuerySchema.parse({})).toEqual({ period: "90d" });
    for (const period of ["30d", "90d", "180d", "365d", "all"] as const) {
      expect(reportsOverviewQuerySchema.parse({ period })).toEqual({ period });
    }
    expect(
      reportsOverviewQuerySchema.safeParse({ period: "7d" }).success,
    ).toBe(false);
  });

  it("validates reports overview response structure including 6-month trend length", () => {
    const validPayload = {
      period: "90d",
      generatedAt: "2026-12-18T12:00:00.000Z",
      summary: {
        totalMaterials: 3,
        totalCopies: 4,
        availableCopies: 2,
        loanedCopies: 1,
        reservedCopies: 1,
        damagedOrRepairCopies: 0,
        activeStudents: 3,
        activeLoans: 1,
        overdueLoans: 1,
        waitingReservations: 0,
        readyReservations: 1,
        loansInPeriod: 2,
        returnsInPeriod: 1,
      },
      monthlyTrend: [
        { monthKey: "2026-07", label: "Tem 2026", checkoutCount: 0, returnCount: 0 },
        { monthKey: "2026-08", label: "Ağu 2026", checkoutCount: 1, returnCount: 0 },
        { monthKey: "2026-09", label: "Eyl 2026", checkoutCount: 0, returnCount: 1 },
        { monthKey: "2026-10", label: "Eki 2026", checkoutCount: 0, returnCount: 0 },
        { monthKey: "2026-11", label: "Kas 2026", checkoutCount: 1, returnCount: 0 },
        { monthKey: "2026-12", label: "Ara 2026", checkoutCount: 2, returnCount: 1 },
      ],
      topMaterials: [
        {
          schoolMaterialId: "11111111-1111-4111-8111-111111111111",
          title: "Yunus Emre Divanı",
          author: "Yunus Emre",
          isbn: "9789750800016",
          loanCount: 2,
          availableCopies: 1,
          totalCopies: 2,
        },
      ],
      overdueItems: [
        {
          loanId: "22222222-2222-4222-8222-222222222222",
          studentId: "33333333-3333-4333-8333-333333333333",
          studentFullName: "Sentetik Öğrenci",
          schoolNumber: "SYN-0901",
          grade: "9",
          section: "A",
          teacherFullName: null,
          title: "Yunus Emre Divanı",
          assetNumber: "FRB-000001",
          dueAt: "2026-12-10T12:00:00.000Z",
          overdueDays: 8,
        },
      ],
    };

    expect(reportsOverviewResponseSchema.safeParse(validPayload).success).toBe(
      true,
    );
    expect(
      reportsOverviewResponseSchema.safeParse({
        ...validPayload,
        monthlyTrend: validPayload.monthlyTrend.slice(0, 5),
      }).success,
    ).toBe(false);
  });

  it("accepts 1 to 100 loans for a teacher, as the stored school settings do", () => {
    expect(DEFAULT_SCHOOL_POLICY.maxTeacherLoans).toBe(5);
    for (const [maxTeacherLoans, accepted] of [
      [0, false],
      [1, true],
      [100, true],
      [101, false],
      [2.5, false],
    ] as const) {
      expect(
        updateSchoolPolicySchema.safeParse({ maxTeacherLoans }).success,
        String(maxTeacherLoans),
      ).toBe(accepted);
      expect(schoolSettingsSchema.safeParse({ maxTeacherLoans }).success).toBe(
        accepted,
      );
    }
  });

  it("enforces strict bounds on schoolPolicySchema and updateSchoolPolicySchema", () => {
    expect(schoolPolicySchema.parse(DEFAULT_SCHOOL_POLICY)).toEqual(
      DEFAULT_SCHOOL_POLICY,
    );

    expect(
      schoolPolicySchema.safeParse({
        ...DEFAULT_SCHOOL_POLICY,
        maxActiveLoans: 0,
      }).success,
    ).toBe(false);
    expect(
      schoolPolicySchema.safeParse({
        ...DEFAULT_SCHOOL_POLICY,
        maxActiveLoans: 11,
      }).success,
    ).toBe(false);
    expect(
      schoolPolicySchema.safeParse({
        ...DEFAULT_SCHOOL_POLICY,
        loanPeriodDays: 61,
      }).success,
    ).toBe(false);
    expect(
      schoolPolicySchema.safeParse({
        ...DEFAULT_SCHOOL_POLICY,
        maxRenewals: 6,
      }).success,
    ).toBe(false);
    expect(
      schoolPolicySchema.safeParse({
        ...DEFAULT_SCHOOL_POLICY,
        reservationHoldHours: 11,
      }).success,
    ).toBe(false);
    expect(
      schoolPolicySchema.safeParse({
        ...DEFAULT_SCHOOL_POLICY,
        reservationHoldHours: 169,
      }).success,
    ).toBe(false);

    expect(updateSchoolPolicySchema.safeParse({}).success).toBe(false);
    expect(
      updateSchoolPolicySchema.parse({ loanPeriodDays: 21 }),
    ).toEqual({ loanPeriodDays: 21 });
    expect(
      updateSchoolPolicySchema.safeParse({
        loanPeriodDays: 21,
        unexpectedKey: true,
      }).success,
    ).toBe(false);
  });

  it("validates audit feed query bounds and DTO shape", () => {
    expect(auditFeedQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(auditFeedQuerySchema.parse({ limit: "35" })).toEqual({ limit: 35 });
    expect(auditFeedQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(auditFeedQuerySchema.safeParse({ limit: 51 }).success).toBe(false);

    expect(
      auditFeedItemDtoSchema.safeParse({
        id: "44444444-4444-4444-8444-444444444444",
        action: "SCHOOL_POLICY_UPDATED",
        entityType: "school",
        createdAt: "2026-12-18T12:00:00.000Z",
        actorName: "Sentetik Yönetici",
        safeSummary: "Dolaşım politikası güncellendi.",
      }).success,
    ).toBe(true);
  });

  it("defines the exact 8 Turkish overdue Excel column headers", () => {
    expect(OVERDUE_REPORT_HEADERS).toEqual([
      "Okul No",
      "Ad Soyad",
      "Sınıf / Şube",
      "Eser Adı",
      "Demirbaş No",
      "Veriliş Tarihi",
      "Son Teslim Tarihi",
      "Gecikme (Gün)",
    ]);
  });

  it("validates clearanceReportQuerySchema and normalizes gradeSection linearly", () => {
    expect(clearanceReportQuerySchema.parse({})).toEqual({
      gradeSection: undefined,
      onlyPending: true,
    });
    expect(
      clearanceReportQuerySchema.parse({
        gradeSection: "  10/A  ",
        onlyPending: "false",
      }),
    ).toEqual({
      gradeSection: "10/A",
      onlyPending: false,
    });
    expect(
      clearanceReportQuerySchema.parse({
        gradeSection: "   ",
        onlyPending: "true",
      }),
    ).toEqual({
      gradeSection: undefined,
      onlyPending: true,
    });
    expect(
      clearanceReportQuerySchema.safeParse({
        gradeSection: "A".repeat(33),
      }).success,
    ).toBe(false);
    expect(normalizeGradeSectionFilter("  9   A  ")).toBe("9 A");
  });

  it("formats clearance statuses and unreturned books summary", () => {
    expect(CLEARANCE_REPORT_HEADERS).toEqual([
      "Okul No",
      "Ad Soyad",
      "Sınıf / Şube",
      "İlişik Durumu",
      "Aktif Kitap Sayısı",
      "Geciken Kitap Sayısı",
      "Üzerindeki Kitaplar",
    ]);
    expect(formatClearanceStatusLabel("pending")).toBe("İlişiği Kesilemez");
    expect(formatClearanceStatusLabel("cleared")).toBe("İlişiksiz");
    expect(formatUnreturnedBooksSummary([])).toBe("");
    expect(
      formatUnreturnedBooksSummary([
        {
          copyBarcode: "FRB-000001",
          title: "Yunus Emre Divanı",
          dueAtTr: "20.12.2026",
        },
        {
          copyBarcode: "FRB-000002",
          title: "Safahat",
          dueAtTr: "25.12.2026",
        },
      ]),
    ).toBe(
      "FRB-000001 - Yunus Emre Divanı (Son Tarih: 20.12.2026); FRB-000002 - Safahat (Son Tarih: 25.12.2026)",
    );

    const responseSample = {
      summary: {
        totalStudents: 2,
        clearedStudents: 1,
        pendingStudents: 1,
        totalActiveLoans: 1,
        totalOverdueLoans: 0,
      },
      availableGradeSections: ["9/A", "10/B"],
      items: [
        {
          studentId: "11111111-1111-4111-8111-111111111111",
          schoolNumber: "1001",
          fullName: "Sentetik Öğrenci",
          gradeSection: "9/A",
          clearanceStatus: "pending" as const,
          activeLoanCount: 1,
          overdueLoanCount: 0,
          unreturnedBooks: [
            {
              loanId: "22222222-2222-4222-8222-222222222222",
              copyBarcode: "FRB-000001",
              title: "Yunus Emre Divanı",
              dueAt: "2026-12-20T12:00:00.000Z",
              isOverdue: false,
              overdueDays: 0,
            },
          ],
        },
      ],
    };
    expect(clearanceReportResponseSchema.parse(responseSample)).toEqual(
      responseSample,
    );
  });

  it("maps all emitted API audit actions to non-empty Turkish labels", () => {
    const requiredActions = [
      "AUTH_LOGIN",
      "AUTH_LOGOUT",
      "AUTH_REFRESH_REUSE_DETECTED",
      "auth.password_changed",
      "UNIT_CREATED",
      "UNIT_UPDATED",
      "MATERIAL_CREATED",
      "MATERIAL_UPDATED",
      "MATERIAL_DELETED",
      "COPY_CREATED",
      "COPY_UPDATED",
      "COPY_DELETED",
      "STUDENT_CREATED",
      "STUDENT_UPDATED",
      "STUDENT_BULK_IMPORT",
      "LIBRARY_CARD_ISSUED",
      "LIBRARY_CARD_REVOKED",
      "STUDENT_CARDS_PDF_GENERATED",
      "student.password_reset",
      "MEB_EXCEL_IMPORT",
      "MEB_EXCEL_EXPORT",
      "LABELS_PDF_GENERATED",
      "LOAN_CHECKOUT",
      "LOAN_RETURN",
      "LOAN_LOST",
      "LOAN_RENEWED",
      "RESERVATION_CREATED",
      "RESERVATION_READY",
      "RESERVATION_EXPIRED",
      "RESERVATION_CANCELLED",
      "OVERDUE_REPORT_EXPORTED",
      "CLEARANCE_REPORT_EXPORTED",
      "SCHOOL_POLICY_UPDATED",
      "SCHOOL_BACKUP_EXPORTED",
      "SCHOOL_LOGO_UPDATED",
      "SCHOOL_LOGO_REMOVED",
      "MATERIAL_COVER_UPDATED",
      "MATERIAL_COVER_REMOVED",
      "MONTHLY_READERS_PDF_GENERATED",
    ] as const;

    for (const action of requiredActions) {
      const label = AUDIT_ACTION_LABELS_TR[action];
      expect(label, `Missing Turkish label for ${action}`).toBeTruthy();
      expect(label).not.toBe(action);
    }
    expect(AUDIT_ACTION_LABELS_TR.AUTH_LOGIN).toBe("Oturum Açıldı");
    expect(AUDIT_ACTION_LABELS_TR.SCHOOL_LOGO_UPDATED).toBe(
      "Okul Logosu Güncellendi",
    );
    expect(AUDIT_ACTION_LABELS_TR.SCHOOL_LOGO_REMOVED).toBe(
      "Okul Logosu Kaldırıldı",
    );
    expect(AUDIT_ACTION_LABELS_TR.MATERIAL_COVER_UPDATED).toBe(
      "Kitap Kapağı Güncellendi",
    );
    expect(AUDIT_ACTION_LABELS_TR.MATERIAL_COVER_REMOVED).toBe(
      "Kitap Kapağı Kaldırıldı",
    );
    expect(AUDIT_ACTION_LABELS_TR.MONTHLY_READERS_PDF_GENERATED).toBe(
      "Ayın Okurları PDF Üretildi",
    );
  });

  it("validates monthly readers YYYY-MM queries and response schema", () => {
    expect(isValidYearMonthKey("2026-12")).toBe(true);
    expect(isValidYearMonthKey("2026-13")).toBe(false);
    expect(isValidYearMonthKey("2026-00")).toBe(false);
    expect(isValidYearMonthKey("26-12")).toBe(false);
    expect(formatYearMonthLabelTr("2026-12")).toBe("Aralık 2026");

    expect(monthlyReadersQuerySchema.safeParse({ month: "2026-12" }).success).toBe(true);
    expect(monthlyReadersQuerySchema.safeParse({ month: "invalid" }).success).toBe(false);

    const sampleReport = {
      month: "2026-12",
      monthLabelTr: "Aralık 2026",
      schoolName: "Farabi Anadolu Lisesi",
      totalReturnedBooks: 3,
      activeReadersCount: 2,
      topStudents: [
        {
          rank: 1,
          studentId: "11111111-1111-4111-8111-111111111111",
          fullName: "Sentetik Okur",
          grade: "10",
          section: "A",
          schoolNumber: "1001",
          returnedBooksCount: 2,
        },
      ],
      topClasses: [
        {
          rank: 1,
          grade: "10",
          section: "A",
          returnedBooksCount: 3,
          uniqueReadersCount: 2,
        },
      ],
    };
    expect(monthlyReadersReportDtoSchema.safeParse(sampleReport).success).toBe(true);
  });
});
