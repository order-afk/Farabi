/** Eleven digits in a row, spaced or not: a national ID or a phone number. An ISBN has thirteen. */
export function containsPersonalNumber(text: string): boolean {
  return (text.match(/\d(?:[ -]?\d)*/g) ?? []).some(
    (run) => run.replace(/\D/g, "").length === 11,
  );
}
