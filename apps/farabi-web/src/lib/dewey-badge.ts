/**
 * Pure O(n) helper mapping a Dewey Decimal Classification code to a
 * compact vertical spine label and muted academic CSS badge class.
 * Zero backtracking regexes, zero runtime allocations beyond small strings.
 */
export interface DeweyBadgeInfo {
  label: string;
  className: string;
  groupName: string;
}

const DEWEY_GROUP_NAMES: Readonly<Record<string, string>> = {
  "0": "Genel Konular",
  "1": "Felsefe ve Psikoloji",
  "2": "Din",
  "3": "Sosyal Bilimler",
  "4": "Dil",
  "5": "Fen Bilimleri",
  "6": "Teknoloji",
  "7": "Sanat",
  "8": "Edebiyat",
  "9": "Tarih ve Coğrafya",
};

export function getDeweyBadgeInfo(
  rawCode: string | null | undefined,
): DeweyBadgeInfo {
  if (!rawCode) {
    return {
      label: "—",
      className: "dewey-badge dewey-badge-default",
      groupName: "Sınıflandırılmamış",
    };
  }

  const trimmed = rawCode.trim();
  if (trimmed.length === 0) {
    return {
      label: "—",
      className: "dewey-badge dewey-badge-default",
      groupName: "Sınıflandırılmamış",
    };
  }

  // Strictly linear scan: extract leading digits (up to 3) for the spine label
  let digits = "";
  for (let i = 0; i < trimmed.length && digits.length < 3; i += 1) {
    const ch = trimmed.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      digits += trimmed[i];
    } else if (digits.length > 0) {
      break;
    }
  }

  if (digits.length === 0) {
    const shortLabel = trimmed.slice(0, 3).toUpperCase();
    return {
      label: shortLabel,
      className: "dewey-badge dewey-badge-default",
      groupName: "Genel",
    };
  }

  const firstDigit = digits.length >= 3 ? digits[0]! : "0";
  const label = digits.padStart(3, "0");

  return {
    label,
    className: `dewey-badge dewey-badge-${firstDigit}`,
    groupName: DEWEY_GROUP_NAMES[firstDigit] ?? "Genel",
  };
}
