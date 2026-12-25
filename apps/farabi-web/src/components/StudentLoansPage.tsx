import { useCallback, useEffect, useState } from "react";
import {
  MEB_DEFAULT_SETTINGS,
  RESERVATION_STATUS_LABELS_TR,
  type LoanDetailDto,
  type ReservationDto,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import {
  cancelReservation,
  listLoans,
  listReservations,
  renewLoan,
} from "../lib/circulation-client";
import {
  formatDateTimeTr,
  formatDateTr,
  getDueDateStatus,
} from "../lib/date-format";
import { BookCover } from "./BookCover";
import { CatalogIcon } from "./Icons";
import { StudentSummaryStrip } from "./StudentSummaryStrip";

const DEFAULT_LIMIT = 25;

interface StudentLoansPageProps {
  studentFullName?: string;
  onNavigate?: (sectionId: "my-loans" | "my-card") => void;
  onNavigateToCatalog?: () => void;
}

export default function StudentLoansPage({
  studentFullName,
  onNavigate,
  onNavigateToCatalog,
}: StudentLoansPageProps) {
  const [loans, setLoans] = useState<LoanDetailDto[]>([]);
  const [reservations, setReservations] = useState<ReservationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [loansRes, reservationsRes] = await Promise.all([
        listLoans({ page: 1, limit: DEFAULT_LIMIT, status: "all" }),
        listReservations({ page: 1, limit: DEFAULT_LIMIT }),
      ]);
      setLoans(loansRes.items);
      setReservations(reservationsRes.items);
    } catch (err) {
      setErrorMessage(
        formatApiError(err, "Ödünç ve rezervasyon bilgileri yüklenemedi."),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRenew = async (loan: LoanDetailDto) => {
    setBusyId(loan.id);
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const result = await renewLoan(loan.id);
      setFeedbackMessage(
        `"${result.loan.materialTitle}" kitabının süresi uzatıldı. Yeni son teslim tarihi: ${formatDateTr(result.loan.dueAt)}.`,
      );
      await loadData();
    } catch (err) {
      setErrorMessage(formatApiError(err, "Süre uzatma işlemi başarısız oldu."));
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelReservation = async (reservation: ReservationDto) => {
    setBusyId(reservation.id);
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      await cancelReservation(reservation.id);
      setFeedbackMessage(
        `"${reservation.materialTitle}" rezervasyonunuz iptal edildi.`,
      );
      await loadData();
    } catch (err) {
      setErrorMessage(formatApiError(err, "Rezervasyon iptal edilemedi."));
    } finally {
      setBusyId(null);
    }
  };

  const activeReservations = reservations.filter(
    (r) => r.status === "waiting" || r.status === "ready",
  );

  if (loading) {
    return (
      <p className="text-sm py-4" style={{ color: "var(--farabi-text-muted)" }}>
        Ödünç ve rezervasyon bilgileriniz yükleniyor...
      </p>
    );
  }

  return (
    <section aria-label="Ödünçlerim ve Rezervasyonlarım" className="space-y-5">
      {studentFullName && onNavigate && (
        <StudentSummaryStrip
          fullName={studentFullName}
          onNavigate={onNavigate}
          externalData={{ loans, reservations }}
        />
      )}
      <div
        className="border-b pb-3"
        style={{ borderColor: "var(--farabi-border)" }}
      >
        <h1 className="text-xl font-bold font-editorial tracking-tight">
          Ödünçlerim ve Rezervasyonlarım
        </h1>
        <p
          className="text-xs sm:text-sm mt-0.5"
          style={{ color: "var(--farabi-text-muted)" }}
        >
          Teslim sürelerini izleyin, uygun ödünçlerin süresini uzatın ve
          rezervasyon sıranızı görün.
        </p>
      </div>

      {feedbackMessage && (
        <div
          role="status"
          data-testid="student-loans-feedback"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            borderColor: "var(--farabi-teal)",
            color: "var(--farabi-teal-text)",
          }}
        >
          {feedbackMessage}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            borderColor: "var(--farabi-danger)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {/* Loans List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold">Ödünç Aldığım Kitaplar</h2>
          <span
            className="text-xs font-semibold tabular-nums"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            {loans.length} kayıt
          </span>
        </div>

        {loans.length === 0 ? (
          <div className="farabi-sheet p-5 text-center space-y-2.5">
            <p
              className="text-sm font-semibold"
              style={{ color: "var(--farabi-text)" }}
            >
              Üzerinizde kayıtlı ödünç kitap yok.
            </p>
            <p
              className="text-xs max-w-sm mx-auto"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Katalogdan uygun kitapları inceleyip kütüphaneden ödünç
              alabilirsiniz.
            </p>
            {onNavigateToCatalog && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onNavigateToCatalog}
                  data-testid="student-empty-explore-cta"
                  className="farabi-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs min-h-[44px]"
                >
                  <CatalogIcon width={15} height={15} />
                  <span>Kataloğu Keşfet</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <ul data-testid="student-loans-list" className="space-y-3">
            {loans.map((loan) => {
              const isOpen = loan.returnedAt === null;
              const dueStatus = getDueDateStatus(
                loan.dueAt,
                loan.isOverdue,
                loan.overdueDays,
              );
              const canRenew =
                isOpen &&
                !loan.isOverdue &&
                loan.renewalCount < MEB_DEFAULT_SETTINGS.maxRenewals;

              const statusStyle =
                !isOpen
                  ? {
                      backgroundColor: "var(--farabi-surface-subtle)",
                      color: "var(--farabi-text-muted)",
                      border: "1px solid var(--farabi-border)",
                    }
                  : dueStatus.kind === "overdue"
                    ? {
                        backgroundColor: "var(--farabi-danger-soft)",
                        color: "var(--farabi-danger-text)",
                        border: "1px solid var(--farabi-danger)",
                      }
                    : dueStatus.kind === "due-soon"
                      ? {
                          backgroundColor: "var(--farabi-gold-soft)",
                          color: "var(--farabi-gold-text)",
                          border: "1px solid var(--farabi-gold)",
                        }
                      : {
                          backgroundColor: "var(--farabi-teal-soft)",
                          color: "var(--farabi-teal-text)",
                          border: "1px solid var(--farabi-teal)",
                        };

              return (
                <li
                  key={loan.id}
                  className="farabi-sheet p-3.5 sm:p-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <BookCover
                      title={loan.materialTitle}
                      author={loan.materialAuthor}
                      size="sm"
                    />
                    <div className="min-w-0 break-words">
                      <p
                        className="font-editorial font-bold text-[15px] leading-snug"
                        style={{ color: "var(--farabi-text)" }}
                      >
                        {loan.materialTitle}
                      </p>
                      {loan.materialAuthor && (
                        <p
                          className="text-xs mt-0.5 truncate"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          {loan.materialAuthor}
                        </p>
                      )}
                      <p
                        className="text-xs mt-1 break-words tabular-nums"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        Demirbaş:{" "}
                        <span
                          className="font-mono font-semibold"
                          style={{ color: "var(--farabi-text)" }}
                        >
                          {loan.assetNumber}
                        </span>{" "}
                        · Veriliş: {formatDateTr(loan.loanedAt)} · Son Teslim:{" "}
                        <strong style={{ color: "var(--farabi-text)" }}>
                          {formatDateTr(loan.dueAt)}
                        </strong>
                        {loan.returnedAt
                          ? ` · ${loan.lostAt ? "Kayıp" : "İade"}: ${formatDateTr(loan.returnedAt)}`
                          : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      data-testid="student-loan-status-badge"
                      className="rounded px-2.5 py-1 text-xs font-bold whitespace-nowrap tabular-nums"
                      style={statusStyle}
                    >
                      {isOpen
                        ? dueStatus.label
                        : loan.lostAt
                          ? "Kayıp"
                          : "İade Edildi"}
                    </span>

                    {canRenew && (
                      <button
                        type="button"
                        disabled={busyId === loan.id}
                        onClick={() => handleRenew(loan)}
                        data-testid="student-renew-button"
                        className="farabi-btn-secondary px-3.5 py-2 sm:py-1.5 text-xs min-h-[44px] sm:min-h-0"
                      >
                        {busyId === loan.id ? "Uzatılıyor..." : "Süre Uzat"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Active Reservations List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold">Aktif Rezervasyonlarım</h2>
          <span
            className="text-xs font-semibold tabular-nums"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            {activeReservations.length} kayıt
          </span>
        </div>

        {activeReservations.length === 0 ? (
          <div className="farabi-sheet p-5 text-center space-y-2.5">
            <p
              className="text-sm font-semibold"
              style={{ color: "var(--farabi-text)" }}
            >
              Bekleyen rezervasyonunuz yok.
            </p>
            <p
              className="text-xs max-w-sm mx-auto"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Tüm nüshaları ödünçte olan bir eser için katalogdan sıraya
              girebilirsiniz.
            </p>
            {onNavigateToCatalog && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onNavigateToCatalog}
                  className="farabi-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs min-h-[44px]"
                >
                  <CatalogIcon width={15} height={15} />
                  <span>Kataloğu Keşfet</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <ul data-testid="student-reservations-list" className="space-y-3">
            {activeReservations.map((res) => (
              <li
                key={res.id}
                className="farabi-sheet p-3.5 sm:p-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3"
                style={{
                  borderColor:
                    res.status === "ready"
                      ? "var(--farabi-teal)"
                      : "var(--farabi-border)",
                }}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <BookCover
                    title={res.materialTitle}
                    author={res.materialAuthor}
                    size="sm"
                  />
                  <div className="min-w-0 break-words">
                    <div className="flex flex-wrap items-center gap-2">
                      <p
                        className="font-editorial font-bold text-[15px] leading-snug"
                        style={{ color: "var(--farabi-text)" }}
                      >
                        {res.materialTitle}
                      </p>
                      <span
                        className="rounded px-2 py-0.5 text-[11px] font-bold tabular-nums"
                        style={{
                          backgroundColor: "var(--farabi-primary-soft)",
                          color: "var(--farabi-primary-text)",
                        }}
                      >
                        Sıra: #{res.queuePosition}
                      </span>
                    </div>
                    {res.materialAuthor && (
                      <p
                        className="text-xs mt-0.5 truncate"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        {res.materialAuthor}
                      </p>
                    )}
                    <p
                      className="text-xs mt-1 break-words tabular-nums"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {res.status === "ready"
                        ? `Teslime Hazır · Son alım: ${formatDateTimeTr(res.expiresAt)}`
                        : "Bekleme sırasında"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="rounded px-2.5 py-1 text-xs font-bold whitespace-nowrap"
                    style={
                      res.status === "ready"
                        ? {
                            backgroundColor: "var(--farabi-teal-soft)",
                            color: "var(--farabi-teal-text)",
                            border: "1px solid var(--farabi-teal)",
                          }
                        : {
                            backgroundColor: "var(--farabi-gold-soft)",
                            color: "var(--farabi-gold-text)",
                            border: "1px solid var(--farabi-gold)",
                          }
                    }
                  >
                    {res.status === "ready"
                      ? "Teslime Hazır"
                      : RESERVATION_STATUS_LABELS_TR[res.status]}
                  </span>
                  <button
                    type="button"
                    disabled={busyId === res.id}
                    onClick={() => handleCancelReservation(res)}
                    data-testid="student-cancel-reservation-button"
                    className="farabi-btn-secondary px-3.5 py-2 sm:py-1.5 text-xs min-h-[44px] sm:min-h-0"
                  >
                    {busyId === res.id
                      ? "İptal ediliyor..."
                      : "Rezervasyonu İptal Et"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
