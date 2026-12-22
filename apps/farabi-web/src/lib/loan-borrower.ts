import type { LoanDetailDto } from "@farabi/shared";

/** How a loan's borrower, a student or a teacher, is shown to library staff. */
export function describeBorrower(loan: LoanDetailDto): {
  name: string;
  detail: string;
} {
  if (loan.teacherUserId !== null) {
    return { name: loan.teacherFullName ?? "Öğretmen", detail: "Öğretmen" };
  }
  const classSection =
    loan.studentGrade && loan.studentSection
      ? ` • ${loan.studentGrade}/${loan.studentSection}`
      : "";
  return {
    name: loan.studentFullName ?? "Öğrenci",
    detail: `${loan.studentSchoolNumber ?? "—"}${classSection}`,
  };
}
