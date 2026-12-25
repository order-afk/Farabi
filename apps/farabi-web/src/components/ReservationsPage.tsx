import { useCallback, useEffect, useState } from "react";
import {
  RESERVATION_STATUSES,
  RESERVATION_STATUS_LABELS_TR,
  type PaginatedMeta,
  type ReservationDto,
  type ReservationStatus,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import {
  cancelReservation,
  listReservations,
} from "../lib/circulation-client";
import { formatDateTimeTr, formatDateTr } from "../lib/date-format";
import { DeskIcon } from "./Icons";

const DEFAULT_LIMIT = 25;

interface ReservationsPageProps {
  onNavigateToCirculation?: () => void;
}

export default function ReservationsPage({
  onNavigateToCirculation,
}: ReservationsPageProps) {
  const [statusFilter, setStatusFilter] = useState<ReservationStatus | "all">(
    "all",
  );
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<ReservationDto[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta>({
    page: 1,
    limit: DEFAULT_LIMIT,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const loadReservations = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await listReservations({
        page,
        limit: DEFAULT_LIMIT,
        status: statusFilter === "all" ? undefined : statusFilter,
      });
      setItems(response.items);
      setMeta(response.meta);
    } catch (err) {
      setErrorMessage(
        formatApiError(err, "Rezervasyon listesi yüklenemedi."),
      );
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => {
    void loadReservations();
  }, [loadReservations]);

  const handleCancel = async (reservation: ReservationDto) => {
    setBusyId(reservation.id);
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const result = await cancelReservation(reservation.id);
      const promotedNote = result.promotedReservation
        ? ` Sıradaki öğrenci (${result.promotedReservation.studentFullName}) için ayrıldı.`
        : "";
      setFeedbackMessage(
        `${reservation.materialTitle} rezervasyonu iptal edildi.${promotedNote}`,
      );
      await loadReservations();
    } catch (err) {
      setErrorMessage(formatApiError(err, "Rezervasyon iptal edilemedi."));
    } finally {
      setBusyId(null);
    }
  };

  const renderStatusBadge = (status: ReservationStatus) => {
    const label = RESERVATION_STATUS_LABELS_TR[status];
    if (status === "ready") {
      return (
        <span
          className="inline-block rounded px-2 py-0.5 text-xs font-bold"
          style={{
            backgroundColor: "var(--farabi-gold-soft)",
            color: "var(--farabi-gold-text)",
          }}
        >
          {label}
        </span>
      );
    }
    if (status === "fulfilled") {
      return (
        <span
          className="inline-block rounded px-2 py-0.5 text-xs font-bold"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            color: "var(--farabi-teal-text)",
          }}
        >
          {label}
        </span>
      );
    }
    if (status === "cancelled" || status === "expired") {
      return (
        <span
          className="inline-block rounded px-2 py-0.5 text-xs font-bold"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {label}
        </span>
      );
    }
    return (
      <span
        className="inline-block rounded px-2 py-0.5 text-xs font-bold"
        style={{
          backgroundColor: "var(--farabi-primary-soft)",
          color: "var(--farabi-primary-text)",
        }}
      >
        {label}
      </span>
    );
  };

  return (
    <section aria-label="Rezervasyonlar" className="space-y-4">
      <div
        className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b"
        style={{ borderColor: "var(--farabi-border)" }}
      >
        <h1 className="text-xl font-bold font-editorial tracking-tight">
          Rezervasyonlar
        </h1>
        <p className="text-xs tabular-nums" style={{ color: "var(--farabi-text-muted)" }}>
          Bekleme sırası · Toplam {meta.total} kayıt
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Durum filtresi">
        <button
          type="button"
          data-testid="reservations-filter-all"
          aria-pressed={statusFilter === "all"}
          onClick={() => {
            setStatusFilter("all");
            setPage(1);
          }}
          className={`${statusFilter === "all" ? "farabi-btn-primary" : "farabi-btn-secondary"} rounded px-3 py-1 text-xs font-semibold cursor-pointer`}
        >
          Tümü
        </button>
        {RESERVATION_STATUSES.map((status) => {
          const active = statusFilter === status;
          return (
            <button
              key={status}
              type="button"
              data-testid={`reservations-filter-${status}`}
              aria-pressed={active}
              onClick={() => {
                setStatusFilter(status);
                setPage(1);
              }}
              className={`${active ? "farabi-btn-primary" : "farabi-btn-secondary"} rounded px-3 py-1 text-xs font-semibold cursor-pointer`}
            >
              {RESERVATION_STATUS_LABELS_TR[status]}
            </button>
          );
        })}
      </div>

      {feedbackMessage && (
        <div
          role="status"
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

      <div className="farabi-sheet overflow-x-auto">
        <table
          data-testid="reservations-table"
          className="w-full text-left text-sm border-collapse"
        >
          <thead>
            <tr
              className="border-b text-xs uppercase tracking-wide"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text-muted)",
              }}
            >
              <th className="px-3 py-2 font-bold">Sıra / Tarih</th>
              <th className="px-3 py-2 font-bold">Öğrenci</th>
              <th className="px-3 py-2 font-bold">Eser</th>
              <th className="px-3 py-2 font-bold">Ayrılan Nüsha / Son Alım</th>
              <th className="px-3 py-2 font-bold">Durum</th>
              <th className="px-3 py-2 font-bold text-right">İşlem</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-3 py-6 text-center text-sm"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Rezervasyonlar yükleniyor...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center">
                  <div className="flex flex-col items-center justify-center gap-2.5 max-w-sm mx-auto">
                    <p
                      className="text-sm font-semibold"
                      style={{ color: "var(--farabi-text)" }}
                    >
                      Seçili filtreye uygun rezervasyon bulunamadı.
                    </p>
                    {onNavigateToCirculation && (
                      <button
                        type="button"
                        onClick={onNavigateToCirculation}
                        data-testid="reservations-goto-circulation-btn"
                        className="farabi-btn-primary inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        <DeskIcon width={14} height={14} />
                        <span>Dolaşım Masasına Git</span>
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              items.map((res) => {
                const canCancel =
                  res.status === "waiting" || res.status === "ready";
                return (
                  <tr
                    key={res.id}
                    className="border-t"
                    style={{ borderColor: "var(--farabi-border)" }}
                  >
                    <td className="px-3 py-2.5 text-xs tabular-nums">
                      <p className="font-bold">#{res.queuePosition}</p>
                      <p style={{ color: "var(--farabi-text-muted)" }}>
                        {formatDateTr(res.createdAt)}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold">{res.studentFullName}</p>
                      <p
                        className="text-xs tabular-nums"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        {res.studentSchoolNumber}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold">{res.materialTitle}</p>
                      <p
                        className="text-xs"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        {res.materialAuthor ?? "Yazar belirtilmemiş"}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-xs tabular-nums">
                      {res.assignedCopyAssetNumber ? (
                        <p className="font-mono font-semibold">
                          {res.assignedCopyAssetNumber}
                        </p>
                      ) : (
                        <p style={{ color: "var(--farabi-text-muted)" }}>—</p>
                      )}
                      {res.expiresAt && (
                        <p style={{ color: "var(--farabi-text-muted)" }}>
                          Son: {formatDateTimeTr(res.expiresAt)}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {renderStatusBadge(res.status)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {canCancel ? (
                        <button
                          type="button"
                          disabled={busyId === res.id}
                          onClick={() => handleCancel(res)}
                          data-testid="reservation-cancel-button"
                          className="farabi-btn-secondary rounded px-2.5 py-1 text-xs font-semibold cursor-pointer"
                        >
                          İptal Et
                        </button>
                      ) : (
                        <span
                          className="text-xs"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          —
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {meta.totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 text-sm tabular-nums">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="farabi-btn-secondary rounded px-3 py-1 text-xs font-semibold cursor-pointer"
          >
            Önceki
          </button>
          <span className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
            Sayfa {meta.page} / {meta.totalPages}
          </span>
          <button
            type="button"
            disabled={page >= meta.totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="farabi-btn-secondary rounded px-3 py-1 text-xs font-semibold cursor-pointer"
          >
            Sonraki
          </button>
        </div>
      )}
    </section>
  );
}
