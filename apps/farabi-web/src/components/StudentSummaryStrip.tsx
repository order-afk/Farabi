import { useEffect, useMemo, useState } from "react";
import type { LoanDetailDto, ReservationDto } from "@farabi/shared";
import { listLoans, listReservations } from "../lib/circulation-client";
import { getDueDateStatus } from "../lib/date-format";
import { CardIcon, LoansIcon, ReserveIcon } from "./Icons";

interface StudentSummaryStripProps {
  fullName: string;
  onNavigate: (sectionId: "my-loans" | "my-card") => void;
  /**
   * Optional pre-fetched loans & reservations (e.g. from StudentLoansPage).
   * When provided, skips redundant API calls and stays live-synced after mutations.
   */
  externalData?: {
    loans: LoanDetailDto[];
    reservations: ReservationDto[];
  };
}

interface SummaryCounts {
  activeLoans: number;
  overdueLoans: number;
  dueSoonLoans: number;
  activeReservations: number;
  readyReservations: number;
}

function computeSummaryCounts(
  loans: LoanDetailDto[],
  reservations: ReservationDto[],
): SummaryCounts {
  const openLoans = loans.filter((loan) => loan.status !== "returned");
  let overdueLoans = 0;
  let dueSoonLoans = 0;
  for (const loan of openLoans) {
    const status = getDueDateStatus(
      loan.dueAt,
      loan.isOverdue,
      loan.overdueDays,
    );
    if (status.kind === "overdue") {
      overdueLoans += 1;
    } else if (status.kind === "due-soon") {
      dueSoonLoans += 1;
    }
  }
  const activeRes = reservations.filter(
    (r) => r.status === "waiting" || r.status === "ready",
  );
  const readyReservations = activeRes.filter(
    (r) => r.status === "ready",
  ).length;

  return {
    activeLoans: openLoans.length,
    overdueLoans,
    dueSoonLoans,
    activeReservations: activeRes.length,
    readyReservations,
  };
}

function getGreetingFirstName(fullName: string): string {
  const trimmed = fullName.trim();
  if (!trimmed) {
    return "Okuyucu";
  }
  const spaceIndex = trimmed.indexOf(" ");
  return spaceIndex > 0 ? trimmed.slice(0, spaceIndex) : trimmed;
}

/**
 * Lightweight editorial summary strip for students.
 * Reuses existing listLoans & listReservations endpoints (zero new API calls).
 */
export function StudentSummaryStrip({
  fullName,
  onNavigate,
  externalData,
}: StudentSummaryStripProps) {
  const [fetchedCounts, setFetchedCounts] = useState<SummaryCounts | null>(
    null,
  );

  useEffect(() => {
    if (externalData !== undefined) {
      return;
    }
    let cancelled = false;
    async function loadSummary() {
      try {
        const [loansRes, reservationsRes] = await Promise.all([
          listLoans({ page: 1, limit: 25, status: "all" }),
          listReservations({ page: 1, limit: 25 }),
        ]);
        if (cancelled) {
          return;
        }
        setFetchedCounts(
          computeSummaryCounts(loansRes.items, reservationsRes.items),
        );
      } catch {
        // Silent degradation: summary strip is supplementary and never blocks main views
      }
    }
    void loadSummary();
    return () => {
      cancelled = true;
    };
  }, [externalData]);

  const counts = useMemo(
    () =>
      externalData !== undefined
        ? computeSummaryCounts(externalData.loans, externalData.reservations)
        : fetchedCounts,
    [externalData, fetchedCounts],
  );

  const firstName = getGreetingFirstName(fullName);

  return (
    <section
      aria-label="Kişisel Kitaplık Özeti"
      data-testid="student-summary-strip"
      className="rounded-lg border p-3.5 sm:p-4 mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
      style={{
        backgroundColor: "var(--farabi-surface-subtle)",
        borderColor: "var(--farabi-border)",
      }}
    >
      <div className="min-w-0">
        <p
          className="text-[11px] font-bold uppercase tracking-wider"
          style={{ color: "var(--farabi-text-muted)" }}
        >
          Kişisel Kitaplık Özeti
        </p>
        <p
          className="font-editorial text-lg font-bold leading-snug mt-0.5 truncate"
          style={{ color: "var(--farabi-text)" }}
        >
          Merhaba, {firstName}
        </p>
        <p
          className="text-xs mt-0.5"
          style={{ color: "var(--farabi-text-muted)" }}
        >
          Rafta seni bekleyen bir kitap var — bugün birkaç sayfa başlamak ister misin?
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onNavigate("my-loans")}
          className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-semibold tabular-nums cursor-pointer min-h-[36px]"
          style={{
            backgroundColor: "var(--farabi-primary-soft)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-primary-text)",
          }}
        >
          <LoansIcon width={14} height={14} />
          <span>Aktif Ödünç: {counts ? counts.activeLoans : "—"}</span>
        </button>

        {counts && counts.overdueLoans > 0 ? (
          <button
            type="button"
            onClick={() => onNavigate("my-loans")}
            className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-bold tabular-nums cursor-pointer min-h-[36px]"
            style={{
              backgroundColor: "var(--farabi-danger-soft)",
              borderColor: "var(--farabi-danger)",
              color: "var(--farabi-danger-text)",
            }}
          >
            <span>Geciken: {counts.overdueLoans}</span>
          </button>
        ) : counts && counts.dueSoonLoans > 0 ? (
          <button
            type="button"
            onClick={() => onNavigate("my-loans")}
            className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-bold tabular-nums cursor-pointer min-h-[36px]"
            style={{
              backgroundColor: "var(--farabi-gold-soft)",
              borderColor: "var(--farabi-gold)",
              color: "var(--farabi-gold-text)",
            }}
          >
            <span>Yaklaşan: {counts.dueSoonLoans}</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => onNavigate("my-loans")}
          className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-semibold tabular-nums cursor-pointer min-h-[36px]"
          style={
            counts && counts.readyReservations > 0
              ? {
                  backgroundColor: "var(--farabi-teal-soft)",
                  borderColor: "var(--farabi-teal)",
                  color: "var(--farabi-teal-text)",
                }
              : {
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }
          }
        >
          <ReserveIcon width={14} height={14} />
          <span>
            {counts && counts.readyReservations > 0
              ? `Hazır: ${counts.readyReservations}`
              : `Rezervasyon: ${counts ? counts.activeReservations : "—"}`}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("my-card")}
          className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-semibold cursor-pointer min-h-[36px]"
          style={{
            backgroundColor: "var(--farabi-primary)",
            color: "var(--farabi-on-primary)",
          }}
        >
          <CardIcon width={14} height={14} />
          <span>Kartım</span>
        </button>
      </div>
    </section>
  );
}
