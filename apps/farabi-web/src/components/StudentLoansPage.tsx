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
import { formatDateTimeTr, formatDateTr } from "../lib/date-format";

const DEFAULT_LIMIT = 25;

export default function StudentLoansPage() {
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
      <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
        Ödünç ve rezervasyon bilgileriniz yükleniyor...
      </p>
    );
  }

  return (
    <section aria-label="Ödünçlerim ve Rezervasyonlarım" className="space-y-6">
      <div>
        <h1 className="text-lg font-bold">Ödünçlerim ve Rezervasyonlarım</h1>
        <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
          Üzerinizdeki kitapları takip edebilir, uygun olanların süresini
          uzatabilir ve rezervasyon sıranızı görebilirsiniz.
        </p>
      </div>

      {feedbackMessage && (
        <div
          role="status"
          data-testid="student-loans-feedback"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--success-bg)",
            borderColor: "var(--success-border)",
            color: "var(--success-fg)",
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
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {/* Loans List */}
      <div className="space-y-3">
        <h2 className="text-base font-bold">Ödünç Aldığım Kitaplar</h2>
        {loans.length === 0 ? (
          <p
            className="text-sm rounded border p-4"
            style={{
              color: "var(--text-secondary)",
              borderColor: "var(--border-default)",
            }}
          >
            Henüz kayıtlı bir ödünç kitabınız bulunmuyor.
          </p>
        ) : (
          <ul data-testid="student-loans-list" className="space-y-2.5">
            {loans.map((loan) => {
              const isOpen = loan.status !== "returned";
              const canRenew =
                isOpen &&
                !loan.isOverdue &&
                loan.renewalCount < MEB_DEFAULT_SETTINGS.maxRenewals;
              return (
                <li
                  key={loan.id}
                  className="rounded border p-3.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-default)",
                  }}
                >
                  <div className="min-w-0 break-words">
                    <p className="font-bold text-sm">{loan.materialTitle}</p>
                    <p
                      className="text-xs mt-0.5 break-words"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      Demirbaş: <span className="font-mono">{loan.assetNumber}</span>{" "}
                      • Veriliş: {formatDateTr(loan.loanedAt)} • Son Teslim:{" "}
                      <strong>{formatDateTr(loan.dueAt)}</strong>
                      {loan.returnedAt
                        ? ` • İade: ${formatDateTr(loan.returnedAt)}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {loan.status === "returned" ? (
                      <span
                        className="rounded px-2 py-0.5 text-xs font-bold"
                        style={{
                          backgroundColor: "var(--success-bg)",
                          color: "var(--success-fg)",
                        }}
                      >
                        İade Edildi
                      </span>
                    ) : loan.isOverdue ? (
                      <span
                        className="rounded px-2 py-0.5 text-xs font-bold"
                        style={{
                          backgroundColor: "var(--alert-bg)",
                          color: "var(--alert-fg)",
                        }}
                      >
                        Gecikmiş ({loan.overdueDays} gün)
                      </span>
                    ) : (
                      <span
                        className="rounded px-2 py-0.5 text-xs font-bold"
                        style={{
                          backgroundColor: "var(--badge-bg)",
                          color: "var(--badge-fg)",
                        }}
                      >
                        Aktif
                      </span>
                    )}

                    {canRenew && (
                      <button
                        type="button"
                        disabled={busyId === loan.id}
                        onClick={() => handleRenew(loan)}
                        data-testid="student-renew-button"
                        className="rounded border px-3 py-2 sm:py-1 text-xs font-semibold cursor-pointer disabled:opacity-60 min-h-[44px] sm:min-h-0"
                        style={{
                          backgroundColor: "var(--surface-card)",
                          borderColor: "var(--border-default)",
                          color: "var(--text-primary)",
                        }}
                      >
                        Süre Uzat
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
        <h2 className="text-base font-bold">Aktif Rezervasyonlarım</h2>
        {activeReservations.length === 0 ? (
          <p
            className="text-sm rounded border p-4"
            style={{
              color: "var(--text-secondary)",
              borderColor: "var(--border-default)",
            }}
          >
            Aktif rezervasyonunuz bulunmuyor.
          </p>
        ) : (
          <ul data-testid="student-reservations-list" className="space-y-2.5">
            {activeReservations.map((res) => (
              <li
                key={res.id}
                className="rounded border p-3.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border-default)",
                }}
              >
                <div className="min-w-0 break-words">
                  <p className="font-bold text-sm">{res.materialTitle}</p>
                  <p
                    className="text-xs mt-0.5 break-words"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {res.status === "ready"
                      ? `Teslime Hazır (Son: ${formatDateTimeTr(res.expiresAt)})`
                      : `Bekliyor • Sıra: #${res.queuePosition}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="rounded px-2 py-0.5 text-xs font-bold"
                    style={
                      res.status === "ready"
                        ? {
                            backgroundColor: "var(--warning-bg)",
                            color: "var(--warning-fg)",
                          }
                        : {
                            backgroundColor: "var(--badge-bg)",
                            color: "var(--badge-fg)",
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
                    className="rounded border px-3 py-2 sm:py-1 text-xs font-semibold cursor-pointer disabled:opacity-60 min-h-[44px] sm:min-h-0"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  >
                    Rezervasyonu İptal Et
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
