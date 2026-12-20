import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  READING_JOURNAL_TYPE_LABELS_TR,
  READING_SHELVES,
  READING_SHELF_LABELS_TR,
  type ReadingDashboardDto,
  type ReadingEntryDto,
  type ReadingJournalDto,
  type ReadingJournalType,
  type ReadingShelf,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTr } from "../lib/date-format";
import {
  createReadingEntry,
  createReadingJournal,
  deleteReadingEntry,
  deleteReadingJournal,
  fetchReadingDashboard,
  fetchReadingEntries,
  fetchReadingJournals,
  updateReadingEntry,
} from "../lib/reading-api";
import { BookCover } from "./BookCover";
import { CloseIcon, JournalIcon, PlusIcon, StarIcon } from "./Icons";

export default function StudentLibraryPage() {
  const [activeShelf, setActiveShelf] =
    useState<ReadingShelf>("currently_reading");
  const [dashboard, setDashboard] = useState<ReadingDashboardDto | null>(null);
  const [entries, setEntries] = useState<ReadingEntryDto[]>([]);
  const [shelfCounts, setShelfCounts] = useState({
    currentlyReading: 0,
    wantToRead: 0,
    read: 0,
    dnf: 0,
  });
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Add personal book modal
  const [showAddBookModal, setShowAddBookModal] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customAuthor, setCustomAuthor] = useState("");
  const [customTotalPages, setCustomTotalPages] = useState("");
  const [customShelf, setCustomShelf] = useState<ReadingShelf>("want_to_read");
  const [savingCustom, setSavingCustom] = useState(false);

  // Private journal drawer/modal
  const [journalTarget, setJournalTarget] = useState<ReadingEntryDto | null>(
    null,
  );
  const [journals, setJournals] = useState<ReadingJournalDto[]>([]);
  const [loadingJournals, setLoadingJournals] = useState(false);
  const [newJournalType, setNewJournalType] =
    useState<ReadingJournalType>("note");
  const [newJournalPage, setNewJournalPage] = useState("");
  const [newJournalContent, setNewJournalContent] = useState("");
  const [savingJournal, setSavingJournal] = useState(false);

  const loadData = useCallback(async (shelf: ReadingShelf) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [dashData, listData] = await Promise.all([
        fetchReadingDashboard(),
        fetchReadingEntries(shelf),
      ]);
      setDashboard(dashData);
      setEntries(listData.items);
      setShelfCounts(listData.shelfCounts);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitaplık rafları yüklenemedi."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(activeShelf);
  }, [activeShelf, loadData]);

  const handleShelfChange = async (
    entryId: string,
    nextShelf: ReadingShelf,
  ) => {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await updateReadingEntry(entryId, { shelf: nextShelf });
      setStatusMessage(
        `Kitap "${READING_SHELF_LABELS_TR[nextShelf]}" rafına taşındı.`,
      );
      await loadData(activeShelf);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Raf güncellenemedi."));
    }
  };

  const handleRatingChange = async (entryId: string, rating: number) => {
    setErrorMessage(null);
    try {
      await updateReadingEntry(entryId, { rating });
      await loadData(activeShelf);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Puan kaydedilemedi."));
    }
  };

  const handleDeleteEntry = async (entryId: string) => {
    setErrorMessage(null);
    try {
      await deleteReadingEntry(entryId);
      setStatusMessage("Kitap kitaplığından kaldırıldı.");
      await loadData(activeShelf);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitap kaldırılamadı."));
    }
  };

  const handleAddCustomBook = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingCustom(true);
    setErrorMessage(null);
    try {
      const total = customTotalPages.trim()
        ? Number(customTotalPages.trim())
        : undefined;
      await createReadingEntry({
        customTitle: customTitle.trim(),
        customAuthor: customAuthor.trim() || null,
        totalPages:
          total !== undefined && Number.isFinite(total) ? total : null,
        shelf: customShelf,
        currentPage: 0,
      });
      setCustomTitle("");
      setCustomAuthor("");
      setCustomTotalPages("");
      setShowAddBookModal(false);
      setActiveShelf(customShelf);
      setStatusMessage("Evden kitap kişisel kitaplığına eklendi.");
      await loadData(customShelf);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitap eklenemedi."));
    } finally {
      setSavingCustom(false);
    }
  };

  const openJournalsModal = async (entry: ReadingEntryDto) => {
    setJournalTarget(entry);
    setLoadingJournals(true);
    setNewJournalContent("");
    setNewJournalPage(entry.currentPage > 0 ? String(entry.currentPage) : "");
    setNewJournalType("note");
    try {
      const resp = await fetchReadingJournals(entry.id);
      setJournals(resp.items);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Günlük notları yüklenemedi."));
    } finally {
      setLoadingJournals(false);
    }
  };

  const handleAddJournal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!journalTarget) return;
    setSavingJournal(true);
    try {
      const pageNum = newJournalPage.trim()
        ? Number(newJournalPage.trim())
        : undefined;
      const created = await createReadingJournal(journalTarget.id, {
        entryType: newJournalType,
        pageNumber:
          pageNum !== undefined && Number.isFinite(pageNum) ? pageNum : null,
        content: newJournalContent.trim(),
      });
      setJournals((prev) => [created, ...prev]);
      setNewJournalContent("");
      await loadData(activeShelf);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Günlük notu kaydedilemedi."));
    } finally {
      setSavingJournal(false);
    }
  };

  const handleDeleteJournal = async (journalId: string) => {
    try {
      await deleteReadingJournal(journalId);
      setJournals((prev) => prev.filter((j) => j.id !== journalId));
      await loadData(activeShelf);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Günlük notu silinemedi."));
    }
  };

  const getCountForShelf = (shelf: ReadingShelf): number => {
    if (shelf === "currently_reading") return shelfCounts.currentlyReading;
    if (shelf === "want_to_read") return shelfCounts.wantToRead;
    if (shelf === "read") return shelfCounts.read;
    return shelfCounts.dnf;
  };

  return (
    <section
      aria-label="Kitaplığım"
      data-testid="student-library-page"
      className="space-y-5 min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-editorial text-xl sm:text-2xl font-bold leading-snug">
            Kitaplığım
          </h1>
          <p
            className="text-xs sm:text-sm mt-0.5"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Kişisel rafların, yıldız puanların ve gizli okuma günlüğün.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCustomShelf(activeShelf);
            setShowAddBookModal(true);
          }}
          data-testid="library-add-custom-book-btn"
          className="inline-flex items-center gap-1.5 rounded px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer min-h-[44px] sm:min-h-0"
          style={{
            backgroundColor: "var(--farabi-primary)",
            color: "var(--farabi-on-primary)",
          }}
        >
          <PlusIcon width={16} height={16} />
          <span>Evden Kitap Ekle</span>
        </button>
      </div>

      {/* All-Time Reading Stats Strip */}
      <div
        data-testid="library-all-time-stats"
        className="grid grid-cols-3 gap-2.5 sm:gap-3.5"
      >
        <div
          className="rounded-lg border p-3 text-center"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <p className="text-lg sm:text-xl font-bold tabular-nums">
            {dashboard?.statsAllTime.totalBooksRead ?? 0}
          </p>
          <p
            className="text-[11px] font-semibold"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Okunan Kitap
          </p>
        </div>
        <div
          className="rounded-lg border p-3 text-center"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <p className="text-lg sm:text-xl font-bold tabular-nums">
            {dashboard?.statsAllTime.totalPagesRead ?? 0}
          </p>
          <p
            className="text-[11px] font-semibold"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Toplam Sayfa
          </p>
        </div>
        <div
          className="rounded-lg border p-3 text-center"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <p className="text-lg sm:text-xl font-bold tabular-nums">
            {dashboard?.statsAllTime.totalJournalEntries ?? 0}
          </p>
          <p
            className="text-[11px] font-semibold"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Günlük Notu
          </p>
        </div>
      </div>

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

      {statusMessage && (
        <div
          role="status"
          className="rounded border p-3 text-sm font-medium"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            borderColor: "var(--farabi-teal)",
            color: "var(--farabi-teal-text)",
          }}
        >
          {statusMessage}
        </div>
      )}

      {/* 4 Shelf Filter Tabs */}
      <div
        role="tablist"
        aria-label="Kitaplık rafları"
        className="flex gap-2 overflow-x-auto pb-1"
      >
        {(
          ["currently_reading", "want_to_read", "read", "dnf"] as const
        ).map((shelf) => {
          const selected = activeShelf === shelf;
          const count = getCountForShelf(shelf);
          return (
            <button
              key={shelf}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveShelf(shelf)}
              data-testid={`shelf-tab-${shelf}`}
              className="shrink-0 rounded-full border px-3.5 py-2 text-xs font-semibold cursor-pointer tabular-nums min-h-[40px]"
              style={
                selected
                  ? {
                      backgroundColor: "var(--farabi-primary-soft)",
                      borderColor: "var(--farabi-primary)",
                      color: "var(--farabi-primary-text)",
                    }
                  : {
                      backgroundColor: "var(--farabi-surface)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }
              }
            >
              {READING_SHELF_LABELS_TR[shelf]} ({count})
            </button>
          );
        })}
      </div>

      {/* Books List */}
      {loading ? (
        <p className="text-sm" style={{ color: "var(--farabi-text-muted)" }}>
          Raflar yükleniyor...
        </p>
      ) : entries.length === 0 ? (
        <div
          data-testid="shelf-empty-state"
          className="rounded-lg border p-6 text-center text-sm"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-text-muted)",
          }}
        >
          "{READING_SHELF_LABELS_TR[activeShelf]}" rafında henüz kitap yok.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {entries.map((entry) => (
            <article
              key={entry.id}
              data-testid={`library-entry-card-${entry.id}`}
              className="rounded-lg border p-4 flex gap-3.5 min-w-0"
              style={{
                backgroundColor: "var(--farabi-surface)",
                borderColor: "var(--farabi-border)",
              }}
            >
              <BookCover
                title={entry.title}
                author={entry.author}
                deweyCode={entry.deweyCode}
                materialType={entry.materialType ?? undefined}
                size="sm"
              />
              <div className="flex-1 min-w-0 space-y-2">
                <div className="min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-editorial text-base font-bold leading-snug line-clamp-2 break-words">
                      {entry.title}
                    </h2>
                    {entry.isCustom && (
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--farabi-gold-soft)",
                          color: "var(--farabi-gold-text)",
                        }}
                      >
                        Evden
                      </span>
                    )}
                  </div>
                  <p
                    className="text-xs truncate"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {entry.author ?? "Yazar belirtilmemiş"}
                  </p>
                </div>

                {/* Progress Bar */}
                {entry.effectiveTotalPages !== null && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold tabular-nums">
                      Sayfa {entry.currentPage} / {entry.effectiveTotalPages} · %
                      {entry.progressPercent ?? 0}
                    </p>
                    <div
                      className="h-1.5 w-full rounded-full overflow-hidden"
                      style={{ backgroundColor: "var(--farabi-border)" }}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${entry.progressPercent ?? 0}%`,
                          backgroundColor: "var(--farabi-teal)",
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Star Rating */}
                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => void handleRatingChange(entry.id, star)}
                      aria-label={`${star} yıldız`}
                      className="p-0.5 cursor-pointer"
                      style={{
                        color:
                          entry.rating !== null && star <= entry.rating
                            ? "var(--farabi-gold)"
                            : "var(--farabi-text-muted)",
                      }}
                    >
                      <StarIcon
                        width={18}
                        height={18}
                        filled={entry.rating !== null && star <= entry.rating}
                      />
                    </button>
                  ))}
                </div>

                {/* Controls */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <select
                    value={entry.shelf}
                    onChange={(e) =>
                      void handleShelfChange(
                        entry.id,
                        e.target.value as ReadingShelf,
                      )
                    }
                    aria-label="Rafı değiştir"
                    className="rounded border px-2 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    {READING_SHELVES.map((s) => (
                      <option key={s} value={s}>
                        {READING_SHELF_LABELS_TR[s]}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => void openJournalsModal(entry)}
                    data-testid="open-journals-btn"
                    className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                    style={{
                      backgroundColor: "var(--farabi-surface-subtle)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    <JournalIcon width={14} height={14} />
                    <span>Günlüğüm ({entry.journalCount})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDeleteEntry(entry.id)}
                    className="rounded border px-2 py-1 text-xs font-semibold cursor-pointer"
                    style={{
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-danger-text)",
                    }}
                  >
                    Kaldır
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Private Journals Modal */}
      {journalTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(19, 21, 26, 0.6)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Okuma Günlüğüm"
            data-testid="library-journals-modal"
            className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-lg border p-5 space-y-4"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border-strong)",
              color: "var(--farabi-text)",
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold">Okuma Günlüğüm</h3>
                <p
                  className="text-xs truncate"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  {journalTarget.title} · Yalnızca sana özel
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJournalTarget(null)}
                aria-label="Kapat"
                className="rounded border p-1 cursor-pointer"
                style={{
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                <CloseIcon width={16} height={16} />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleAddJournal(e)}
              className="space-y-2.5 rounded border p-3"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
              }}
            >
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newJournalType}
                  onChange={(e) =>
                    setNewJournalType(e.target.value as ReadingJournalType)
                  }
                  className="rounded border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <option value="note">Not</option>
                  <option value="quote">Alıntı</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={20000}
                  value={newJournalPage}
                  onChange={(e) => setNewJournalPage(e.target.value)}
                  placeholder="Sayfa No"
                  className="rounded border px-2 py-1 text-xs tabular-nums"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
              </div>
              <textarea
                required
                rows={3}
                maxLength={1500}
                value={newJournalContent}
                onChange={(e) => setNewJournalContent(e.target.value)}
                placeholder="Not veya alıntı ekle..."
                className="w-full rounded border px-2.5 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              />
              <button
                type="submit"
                disabled={savingJournal}
                className="rounded px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }}
              >
                {savingJournal ? "Kaydediliyor..." : "Not Ekle"}
              </button>
            </form>

            {loadingJournals ? (
              <p
                className="text-xs"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Notlar yükleniyor...
              </p>
            ) : journals.length === 0 ? (
              <p
                className="text-xs"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Bu kitap için henüz özel bir not veya alıntı eklemedin.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {journals.map((j) => (
                  <li
                    key={j.id}
                    className="rounded border p-3 space-y-1.5 text-sm"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold">
                        {READING_JOURNAL_TYPE_LABELS_TR[j.entryType]}
                        {j.pageNumber ? ` · s. ${j.pageNumber}` : ""}
                      </span>
                      <div className="flex items-center gap-2">
                        <span
                          className="tabular-nums"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          {formatDateTr(j.createdAt)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteJournal(j.id)}
                          className="font-semibold cursor-pointer"
                          style={{ color: "var(--farabi-danger-text)" }}
                        >
                          Sil
                        </button>
                      </div>
                    </div>
                    <p
                      className={
                        j.entryType === "quote"
                          ? "italic whitespace-pre-wrap break-words"
                          : "whitespace-pre-wrap break-words"
                      }
                    >
                      {j.entryType === "quote" ? `“${j.content}”` : j.content}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Add Personal Book Modal */}
      {showAddBookModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(19, 21, 26, 0.6)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Evden Kitap Ekle"
            data-testid="library-add-custom-modal"
            className="w-full max-w-md rounded-lg border p-5 space-y-4"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border-strong)",
              color: "var(--farabi-text)",
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold">Evden Kitap Ekle</h3>
              <button
                type="button"
                onClick={() => setShowAddBookModal(false)}
                aria-label="Kapat"
                className="rounded border p-1 cursor-pointer"
                style={{
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                <CloseIcon width={16} height={16} />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleAddCustomBook(e)}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Kitap Adı *
                </label>
                <input
                  type="text"
                  required
                  maxLength={240}
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  className="w-full rounded border px-3 py-1.5 text-sm"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Yazar
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={customAuthor}
                  onChange={(e) => setCustomAuthor(e.target.value)}
                  className="w-full rounded border px-3 py-1.5 text-sm"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Sayfa Sayısı
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20000}
                    value={customTotalPages}
                    onChange={(e) => setCustomTotalPages(e.target.value)}
                    className="w-full rounded border px-3 py-1.5 text-sm tabular-nums"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Raf
                  </label>
                  <select
                    value={customShelf}
                    onChange={(e) =>
                      setCustomShelf(e.target.value as ReadingShelf)
                    }
                    className="w-full rounded border px-2.5 py-1.5 text-sm"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    {READING_SHELVES.map((s) => (
                      <option key={s} value={s}>
                        {READING_SHELF_LABELS_TR[s]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddBookModal(false)}
                  className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer"
                  style={{
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={savingCustom}
                  className="rounded px-3.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }}
                >
                  {savingCustom ? "Ekleniyor..." : "Kitaplığıma Ekle"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
