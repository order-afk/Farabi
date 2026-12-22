import { describe, expect, it } from "vitest";
import {
  checkoutRequestSchema,
  checkoutResponseSchema,
  closeLoanAsLostRequestSchema,
  createReservationSchema,
  loansListQuerySchema,
  renewLoanRequestSchema,
  reservationsListQuerySchema,
  returnRequestSchema,
  returnResponseSchema,
} from "./circulation-schemas";

const SAMPLE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const SAMPLE_UUID_2 = "22222222-2222-4222-8222-222222222222";
const SAMPLE_UUID_3 = "33333333-3333-4333-8333-333333333333";
const SAMPLE_UUID_4 = "44444444-4444-4444-8444-444444444444";
const VALID_CARD_CODE = "frb_card_AbCdEfGhIjKlMnOp1234";

describe("checkoutRequestSchema", () => {
  it("accepts 2-scan studentCardCode + lowercase assetNumber and normalizes assetNumber to uppercase", () => {
    const parsed = checkoutRequestSchema.parse({
      studentCardCode: `  ${VALID_CARD_CODE}\n`,
      assetNumber: " frb-000042 ",
      notes: "  Nöbetçi masa teslimi  ",
    });

    expect(parsed).toEqual({
      studentId: undefined,
      studentCardCode: VALID_CARD_CODE,
      schoolNumber: undefined,
      copyId: undefined,
      assetNumber: "FRB-000042",
      notes: "Nöbetçi masa teslimi",
    });
  });

  it("accepts studentId + copyId or schoolNumber + assetNumber", () => {
    const byIds = checkoutRequestSchema.parse({
      studentId: SAMPLE_UUID_1,
      copyId: SAMPLE_UUID_2,
    });
    expect(byIds.studentId).toBe(SAMPLE_UUID_1);
    expect(byIds.copyId).toBe(SAMPLE_UUID_2);

    const bySchoolNumber = checkoutRequestSchema.parse({
      schoolNumber: " 2026101 ",
      assetNumber: "frb-1",
    });
    expect(bySchoolNumber.schoolNumber).toBe("2026101");
    expect(bySchoolNumber.assetNumber).toBe("FRB-1");
  });

  it("rejects missing or ambiguous student/copy identifiers and invalid barcodes", () => {
    expect(
      checkoutRequestSchema.safeParse({
        copyId: SAMPLE_UUID_2,
      }).success,
    ).toBe(false);

    expect(
      checkoutRequestSchema.safeParse({
        studentId: SAMPLE_UUID_1,
        schoolNumber: "101",
        copyId: SAMPLE_UUID_2,
      }).success,
    ).toBe(false);

    expect(
      checkoutRequestSchema.safeParse({
        studentId: SAMPLE_UUID_1,
        copyId: SAMPLE_UUID_2,
        assetNumber: "FRB-01",
      }).success,
    ).toBe(false);

    expect(
      checkoutRequestSchema.safeParse({
        studentCardCode: "FRB-000001",
        assetNumber: "FRB-000002",
      }).success,
    ).toBe(false);

    // ISBN-13 cannot be passed as an assetNumber
    expect(
      checkoutRequestSchema.safeParse({
        studentId: SAMPLE_UUID_1,
        assetNumber: "9789750802942",
      }).success,
    ).toBe(false);
  });

  it("accepts a teacher instead of a student, never both", () => {
    const assetNumber = "FRB-000001";
    expect(
      checkoutRequestSchema.parse({ teacherUserId: SAMPLE_UUID_1, assetNumber }),
    ).toMatchObject({ teacherUserId: SAMPLE_UUID_1 });
    for (const borrower of [
      { teacherUserId: "öğretmen" },
      { teacherUserId: SAMPLE_UUID_1, studentId: SAMPLE_UUID_2 },
      { teacherUserId: SAMPLE_UUID_1, schoolNumber: "1042" },
    ]) {
      expect(
        checkoutRequestSchema.safeParse({ ...borrower, assetNumber }).success,
      ).toBe(false);
    }
  });
});

describe("returnRequestSchema", () => {
  it("normalizes assetNumber and accepts physical condition values while rejecting 'lost'", () => {
    const parsed = returnRequestSchema.parse({
      assetNumber: "frb-000099",
      condition: "damaged",
      notes: " Arka kapak yıpranmış ",
    });

    expect(parsed).toEqual({
      copyId: undefined,
      assetNumber: "FRB-000099",
      condition: "damaged",
      notes: "Arka kapak yıpranmış",
    });

    expect(
      returnRequestSchema.safeParse({
        copyId: SAMPLE_UUID_1,
        condition: "lost",
      }).success,
    ).toBe(false);

    expect(returnRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe("renewLoanRequestSchema, loansListQuerySchema, and reservation schemas", () => {
  it("defaults renewLoanRequestSchema when body is undefined or empty", () => {
    expect(renewLoanRequestSchema.parse(undefined)).toEqual({});
    expect(renewLoanRequestSchema.parse({ notes: "  Ek süre  " })).toEqual({
      notes: "Ek süre",
    });
  });

  it("enforces pagination limit <= 100 and default 25 on loansListQuerySchema and reservationsListQuerySchema", () => {
    const defaultLoansQuery = loansListQuerySchema.parse({});
    expect(defaultLoansQuery).toEqual({
      page: 1,
      limit: 25,
      status: undefined,
      studentId: undefined,
      q: undefined,
    });

    const filteredLoansQuery = loansListQuerySchema.parse({
      page: "2",
      limit: "50",
      status: "overdue",
      studentId: SAMPLE_UUID_1,
      q: "  Çalıkuşu ",
    });
    expect(filteredLoansQuery).toEqual({
      page: 2,
      limit: 50,
      status: "overdue",
      studentId: SAMPLE_UUID_1,
      q: "Çalıkuşu",
    });

    expect(loansListQuerySchema.safeParse({ limit: "101" }).success).toBe(
      false,
    );

    const reservationsQuery = reservationsListQuerySchema.parse({
      status: "ready",
      schoolMaterialId: SAMPLE_UUID_2,
    });
    expect(reservationsQuery.limit).toBe(25);
    expect(reservationsQuery.status).toBe("ready");
    expect(reservationsQuery.schoolMaterialId).toBe(SAMPLE_UUID_2);
  });

  it("validates createReservationSchema and response DTOs", () => {
    expect(
      createReservationSchema.parse({
        schoolMaterialId: SAMPLE_UUID_1,
      }),
    ).toEqual({
      schoolMaterialId: SAMPLE_UUID_1,
      studentId: undefined,
    });

    const sampleLoan = {
      id: SAMPLE_UUID_1,
      copyId: SAMPLE_UUID_2,
      assetNumber: "FRB-000001",
      schoolMaterialId: SAMPLE_UUID_3,
      materialTitle: "Çalıkuşu",
      materialAuthor: "Reşat Nuri Güntekin",
      materialIsbn: "9789751026064",
      studentId: SAMPLE_UUID_4,
      studentFullName: "Deniz Yılmaz",
      studentSchoolNumber: "1042",
      studentGrade: "10",
      studentSection: "A",
      teacherUserId: null,
      teacherFullName: null,
      checkedOutBy: SAMPLE_UUID_1,
      returnedTo: null,
      academicYear: "2026-2027",
      loanedAt: "2026-12-01T08:00:00.000Z",
      dueAt: "2026-12-16T08:00:00.000Z",
      returnedAt: null,
      lostAt: null,
      renewalCount: 0,
      status: "active" as const,
      isOverdue: false,
      overdueDays: 0,
    };

    expect(
      checkoutResponseSchema.parse({
        loan: sampleLoan,
        fulfilledReservationId: null,
      }).loan.assetNumber,
    ).toBe("FRB-000001");

    const returned = returnResponseSchema.parse({
      loan: {
        ...sampleLoan,
        returnedTo: SAMPLE_UUID_1,
        returnedAt: "2026-12-10T09:00:00.000Z",
        lostAt: null,
        status: "returned",
      },
      copy: {
        id: SAMPLE_UUID_2,
        schoolMaterialId: SAMPLE_UUID_3,
        unitId: SAMPLE_UUID_4,
        assetNumber: "FRB-000001",
        loanStatus: "reserved",
        condition: "good",
        updatedAt: "2026-12-10T09:00:00.000Z",
      },
      promotedReservation: {
        id: SAMPLE_UUID_1,
        schoolMaterialId: SAMPLE_UUID_3,
        materialTitle: "Çalıkuşu",
        materialAuthor: "Reşat Nuri Güntekin",
        materialIsbn: "9789751026064",
        studentId: SAMPLE_UUID_4,
        studentFullName: "Ece Demir",
        studentSchoolNumber: "1043",
        assignedCopyId: SAMPLE_UUID_2,
        assignedCopyAssetNumber: "FRB-000001",
        queuePosition: 1,
        status: "ready",
        expiresAt: "2026-12-12T09:00:00.000Z",
        createdAt: "2026-12-05T09:00:00.000Z",
      },
    });
    expect(returned.promotedReservation?.status).toBe("ready");
  });

  it("refuses a lost-loan note with an ID or phone number, but not one with an ISBN", () => {
    const accepts = (notes: string) =>
      closeLoanAsLostRequestSchema.safeParse({ notes }).success;
    for (const note of ["12345678901", "Tel:05555555555", "0555 555 55-55"]) {
      expect(accepts(note), note).toBe(false);
    }
    for (const note of ["9789750718533", "978-975-07-1853-3", "21.12.2026, 9/A"]) {
      expect(accepts(note), note).toBe(true);
    }
    expect(closeLoanAsLostRequestSchema.parse(undefined)).toEqual({});
    expect(closeLoanAsLostRequestSchema.parse({ notes: "  " }).notes).toBeUndefined();
  });
});
