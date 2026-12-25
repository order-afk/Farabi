import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type {
  LoanDetailDto,
  LoanListStatus,
  PaginatedMeta,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { listLoans, renewLoan, returnCopy } from "../lib/circulation-client";
import { describeBorrower } from "../lib/loan-borrower";
import { formatDateTr } from "../lib/date-format";
import { DeskIcon } from "./Icons";
import { LostLoanDialog } from "./LostLoanDialog";

const DEFAULT_LIMIT = 25;

const STATUS_FILTERS: ReadonlyArray<{ id: LoanListStatus; label: string }> = [
  { id: "active", label: "Aktif" },
  { id: "overdue", label: "Gecikmiş" },
  { id: "returned", label: "İade Edilenler" },
  { id: "lost", label: "Kayıp" },
  { id: "all", label: "Tümü" },
];

interface LoansPageProps {
  onNavigateToCirculation?: () => void;
}

export default function LoansPage({ onNavigateToCirculation }: LoansPageProps) {
  const [statusFilter, setStatusFilter] = useState<LoanListStatus>("active");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<LoanDetailDto[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta>({
    page: 1,
    limit: DEFAULT_LIMIT,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = useState(true);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [lostLoan, setLostLoan] = useState<LoanDetailDto | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const latestLoadRef = useRef(0);

  const loadLoans = useCallback(async () => {
    // Answers can arrive out of order; only the newest request may change the list.
    const load = ++latestLoadRef.current;
    const isLatest = () => load === latestLoadRef.current;
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await listLoans({
        page,
        limit: DEFAULT_LIMIT,
        status: statusFilter,
        q: appliedSearch || undefined,
      });
      if (!isLatest()) return;
      setItems(response.items);
      setMeta(response.meta);
    } catch (err) {
      if (!isLatest()) return;
      setErrorMessage(formatApiError(err, "Ödünç kayıtları yüklenemedi."));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [appliedSearch, page, statusFilter]);

  useEffect(() => {
    void loadLoans();
  }, [loadLoans]);

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const handleRenew = async (loan: LoanDetailDto) => {
    setActionBusyId(loan.id);
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const result = await renewLoan(loan.id);
      setFeedbackMessage(
        `${result.loan.materialTitle} (${result.loan.assetNumber}) süresi uzatıldı. Yeni son teslim tarihi: ${formatDateTr(result.loan.dueAt)}.`,
      );
      await loadLoans();
    } catch (err) {
      setErrorMessage(formatApiError(err, "Süre uzatılamadı."));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReturn = async (loan: LoanDetailDto) => {
    setActionBusyId(loan.id);
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const result = await returnCopy({
        copyId: loan.copyId,
        condition: "good",
      });
      const holdNote = result.promotedReservation
        ? ` Sıradaki öğrenci (${result.promotedReservation.studentFullName}) için rezerve edildi.`
        : "";
      setFeedbackMessage(
        `${result.loan.materialTitle} (${result.copy.assetNumber}) iade alındı.${holdNote}`,
      );
      await loadLoans();
    } catch (err) {
      setErrorMessage(formatApiError(err, "İade işlemi başarısız oldu."));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleLostLoanClosed = (loan: LoanDetailDto) => {
    setLostLoan(null);
    setErrorMessage(null);
    setFeedbackMessage(
      `${loan.materialTitle} (${loan.assetNumber}) kayıp olarak kapatıldı.`,
    );
    // The button that opened the dialog leaves the list together with its row.
    searchRef.current?.focus();
    void loadLoans();
  };

  const renderStatusBadge = (loan: LoanDetailDto) => {
    if (loan.status === "returned") {
      return (
        <span
          className="inline-block rounded px-2 py-0.5 text-xs font-bold"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            color: "var(--farabi-teal-text)",
          }}
        >
          İade Edildi
        </span>
      );
    }
    if (loan.status === "lost") {
      return (
        <span
          className="inline-block rounded border px-2 py-0.5 text-xs font-bold"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border-strong)",
            color: "var(--farabi-text)",
          }}
        >
          Kayıp
        </span>
      );
    }
    if (loan.isOverdue || loan.status === "overdue") {
      return (
        <span
          className="inline-block rounded px-2 py-0.5 text-xs font-bold tabular-nums"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            color: "var(--farabi-danger-text)",
          }}
        >
          Gecikmiş ({loan.overdueDays} gün)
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
        Aktif
      </span>
    );
  };

  return (
    <section aria-label="Ödünçler" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b" style={{ borderColor: "var(--farabi-border)" }}>
        <h1 className="text-xl font-bold font-editorial tracking-tight">
          Ödünçler
        </h1>
        <p className="text-xs tabular-nums" style={{ color: "var(--farabi-text-muted)" }}>
          Toplam {meta.total} kayıt
        </p>
      </div>

      {/* Filter & search toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Durum filtresi">
          {STATUS_FILTERS.map((filter) => {
            const active = statusFilter === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                data-testid={`loans-filter-${filter.id}`}
                aria-pressed={active}
                onClick={() => {
                  setStatusFilter(filter.id);
                  setPage(1);
                }}
                className={`${active ? "farabi-btn-primary" : "farabi-btn-secondary"} rounded px-3 py-1 text-xs font-semibold cursor-pointer`}
              >
                {filter.label}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={handleSearchSubmit}
          className="flex flex-wrap items-center gap-2 flex-1 min-w-56 max-w-md"
        >
          <input
            ref={searchRef}
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Ad, okul no, eser veya demirbaş ara..."
            aria-label="Ödünç kayıtlarında ara"
            data-testid="loans-search"
            className="farabi-input flex-1 min-w-44 rounded px-3 py-1.5 text-sm"
          />
          <button
            type="submit"
            data-testid="loans-search-submit"
            className="farabi-btn-secondary rounded px-3 py-1.5 text-sm font-semibold cursor-pointer"
          >
            Ara
          </button>
        </form>
      </div>

      {feedbackMessage && (
        <div
          role="status"
          data-testid="loans-feedback"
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
          data-testid="loans-table"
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
              <th className="px-3 py-2 font-bold">Ödünç Alan</th>
              <th className="px-3 py-2 font-bold">Eser ve Demirbaş</th>
              <th className="px-3 py-2 font-bold">Veriliş / Son Teslim</th>
              <th className="px-3 py-2 font-bold">Durum</th>
              <th className="px-3 py-2 font-bold text-right">İşlemler</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-3 py-6 text-center text-sm"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Ödünç kayıtları yükleniyor...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center">
                  <div className="flex flex-col items-center justify-center gap-2.5 max-w-sm mx-auto">
                    <p
                      className="text-sm font-semibold"
                      style={{ color: "var(--farabi-text)" }}
                    >
                      Seçili filtreye uygun ödünç kaydı bulunamadı.
                    </p>
                    {onNavigateToCirculation && (
                      <button
                        type="button"
                        onClick={onNavigateToCirculation}
                        data-testid="loans-goto-circulation-btn"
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
              items.map((loan) => {
                const isBusy = actionBusyId === loan.id;
                const isOpen = loan.returnedAt === null;
                const borrower = describeBorrower(loan);
                return (
                  <tr
                    key={loan.id}
                    className="border-t"
                    style={{ borderColor: "var(--farabi-border)" }}
                  >
                    <td className="px-3 py-2.5">
                      <p className="font-semibold">{borrower.name}</p>
                      <p
                        className="text-xs tabular-nums"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        {borrower.detail}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold">{loan.materialTitle}</p>
                      <p
                        className="text-xs font-mono tabular-nums"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        {loan.assetNumber}
                        {loan.renewalCount > 0
                          ? ` · Uzatma: ${loan.renewalCount}`
                          : ""}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-xs tabular-nums">
                      <p>Veriliş: {formatDateTr(loan.loanedAt)}</p>
                      <p className="font-semibold">
                        Son Teslim: {formatDateTr(loan.dueAt)}
                      </p>
                      {loan.returnedAt && (
                        <p style={{ color: "var(--farabi-text-muted)" }}>
                          {loan.lostAt ? "Kayıp" : "İade"}:{" "}
                          {formatDateTr(loan.returnedAt)}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5">{renderStatusBadge(loan)}</td>
                    <td className="px-3 py-2.5 text-right">
                      {isOpen ? (
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRenew(loan)}
                            data-testid="loan-renew-button"
                            className="farabi-btn-secondary rounded px-2.5 py-1 text-xs font-semibold cursor-pointer"
                          >
                            Süre Uzat
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReturn(loan)}
                            data-testid="loan-return-button"
                            className="farabi-btn-primary rounded px-2.5 py-1 text-xs font-semibold cursor-pointer"
                          >
                            İade Al
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setFeedbackMessage(null);
                              setLostLoan(loan);
                            }}
                            data-testid="loan-lost-button"
                            className="farabi-btn-secondary rounded px-2.5 py-1 text-xs font-semibold cursor-pointer"
                          >
                            Kayıp
                          </button>
                        </div>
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

      {lostLoan && (
        <LostLoanDialog
          loan={lostLoan}
          returnFocusRef={searchRef}
          onCancel={() => setLostLoan(null)}
          onAlreadyClosed={() => void loadLoans()}
          onClosed={() => handleLostLoanClosed(lostLoan)}
        />
      )}
    </section>
  );
}
