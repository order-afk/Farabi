const trDateFormatter = new Intl.DateTimeFormat("tr-TR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const trDateTimeFormatter = new Intl.DateTimeFormat("tr-TR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/**
 * Formats an ISO timestamp as `DD.MM.YYYY` using Turkish locale rules.
 */
export function formatDateTr(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return trDateFormatter.format(date);
}

/** Formats a calendar day (`YYYY-MM-DD`) as `DD.MM.YYYY`, the same in every time zone. */
export function formatCalendarDateTr(day: string): string {
  return day.split("-").reverse().join(".");
}

/**
 * Formats an ISO timestamp as `DD.MM.YYYY HH:mm` using Turkish locale rules.
 */
export function formatDateTimeTr(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return trDateTimeFormatter.format(date);
}

export interface DueDateStatus {
  kind: "overdue" | "due-soon" | "ok";
  days: number;
  label: string;
}

const MS_PER_DAY = 86_400_000;

/**
 * Pure O(1) calendar-day countdown between today (local) and a loan's due date.
 * Zero regexes, zero third-party date libraries.
 */
export function getDueDateStatus(
  dueAtIso: string | null | undefined,
  isOverdue = false,
  overdueDays = 0,
): DueDateStatus {
  if (!dueAtIso) {
    return { kind: "ok", days: 0, label: "Aktif" };
  }

  const dueDate = new Date(dueAtIso);
  if (Number.isNaN(dueDate.getTime())) {
    return { kind: "ok", days: 0, label: "Aktif" };
  }

  const now = new Date();
  const todayMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const dueMidnight = new Date(
    dueDate.getFullYear(),
    dueDate.getMonth(),
    dueDate.getDate(),
  ).getTime();

  const diffDays = Math.round((dueMidnight - todayMidnight) / MS_PER_DAY);

  if (isOverdue || diffDays < 0) {
    const days = Math.max(1, overdueDays > 0 ? overdueDays : Math.abs(diffDays));
    return {
      kind: "overdue",
      days,
      label: `Gecikti (${days} gün)`,
    };
  }

  if (diffDays === 0) {
    return {
      kind: "due-soon",
      days: 0,
      label: "Bugün son gün",
    };
  }

  if (diffDays <= 3) {
    return {
      kind: "due-soon",
      days: diffDays,
      label: `Son ${diffDays} gün`,
    };
  }

  return {
    kind: "ok",
    days: diffDays,
    label: `${diffDays} gün kaldı`,
  };
}

