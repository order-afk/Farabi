import type {
  BarcodeCopyDto,
  CheckoutResponse,
  CopyDetailDto,
  DeskLoanDto,
  LoanDetailDto,
  ReturnResponse,
  StudentCardDeskSummary,
} from "@farabi/shared";

/**
 * What a duty student (student_assistant) sees of a scan, checkout or return.
 * Fields are listed one by one, so a column added to a full DTO stays hidden until someone adds it here.
 */
export function toAssistantCopyView(copy: CopyDetailDto): BarcodeCopyDto {
  return {
    id: copy.id,
    schoolMaterialId: copy.schoolMaterialId,
    unitName: copy.unitName,
    shelfLocation: copy.shelfLocation,
    assetNumber: copy.assetNumber,
    loanStatus: copy.loanStatus,
    condition: copy.condition,
    materialTitle: copy.materialTitle,
    materialAuthor: copy.materialAuthor,
    materialIsbn: copy.materialIsbn,
    materialType: copy.materialType,
    isLoanable: copy.isLoanable,
  };
}

export function toAssistantStudentView(
  student: StudentCardDeskSummary,
): StudentCardDeskSummary {
  return {
    id: student.id,
    schoolNumber: student.schoolNumber,
    fullName: student.fullName,
    isActive: student.isActive,
  };
}

function toLoanWithoutPeople(loan: LoanDetailDto): DeskLoanDto {
  return {
    id: loan.id,
    copyId: loan.copyId,
    assetNumber: loan.assetNumber,
    schoolMaterialId: loan.schoolMaterialId,
    materialTitle: loan.materialTitle,
    materialAuthor: loan.materialAuthor,
    materialIsbn: loan.materialIsbn,
    academicYear: loan.academicYear,
    loanedAt: loan.loanedAt,
    dueAt: loan.dueAt,
    returnedAt: loan.returnedAt,
    lostAt: loan.lostAt,
    renewalCount: loan.renewalCount,
    status: loan.status,
    isOverdue: loan.isOverdue,
    overdueDays: loan.overdueDays,
  };
}

/** The student was just identified at the desk, so their name and number are confirmed back. */
export function toAssistantCheckoutView(
  result: CheckoutResponse & { loan: LoanDetailDto },
): CheckoutResponse {
  return {
    loan: {
      ...toLoanWithoutPeople(result.loan),
      studentId: result.loan.studentId,
      studentFullName: result.loan.studentFullName,
      studentSchoolNumber: result.loan.studentSchoolNumber,
    },
    fulfilledReservationId: result.fulfilledReservationId,
  };
}

/**
 * Only a book was scanned, so neither the borrower nor the next student in the queue is named.
 * `copy.loanStatus === "reserved"` still tells the desk to set the book aside.
 */
export function toAssistantReturnView(
  result: ReturnResponse & { loan: LoanDetailDto },
): ReturnResponse {
  return {
    loan: toLoanWithoutPeople(result.loan),
    copy: result.copy,
    promotedReservation: null,
  };
}
