import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  type ReadingDashboardDto,
  type ReadingEntryDto,
  type ReadingJournalType,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTr } from "../lib/date-format";
import { getDailyLiteraryQuote } from "../lib/literary-quotes";
import {
  createReadingEntry,
  createReadingJournal,
  fetchReadingDashboard,
  updateReadingEntry,
  upsertReadingGoal,
} from "../lib/reading-api";
import { materialCoverUrl } from "../lib/cover-url";
import { BookCover } from "./BookCover";
import AddPersonalBookModal from "./AddPersonalBookModal";
import EditPersonalBookModal from "./EditPersonalBookModal";
import {
  CardIcon,
  CloseIcon,
  JournalIcon,
  PlusIcon,
  StarIcon,
  TargetIcon,
} from "./Icons";
import StudentSocialPanel from "./StudentSocialPanel";

interface StudentReadingHomePageProps {
  fullName: string;
  onNavigate: (sectionId: string) => void;
}

const CURRENT_YEAR = new Date().getUTCFullYear();

export default function StudentReadingHomePage({
  fullName,
  onNavigate,
}: StudentReadingHomePageProps) {
  const dailyQuote = useMemo(() => getDailyLiteraryQuote(), []);
  const [dashboard, setDashboard] = useState<ReadingDashboardDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Progress update modal state
  const [progressEntry, setProgressEntry] = useState<ReadingEntryDto | null>(
    null,
  );
  const [progressPageInput, setProgressPageInput] = useState("");
  const [progressTotalInput, setProgressTotalInput] = useState("");
  const [markAsRead, setMarkAsRead] = useState(false);
  const [progressRating, setProgressRating] = useState<number | null>(null);
  const [savingProgress, setSavingProgress] = useState(false);

  // Journal note modal state
  const [journalEntry, setJournalEntry] = useState<ReadingEntryDto | null>(
    null,
  );
  const [journalType, setJournalType] = useState<ReadingJournalType>("note");
  const [journalPageInput, setJournalPageInput] = useState("");
  const [journalContent, setJournalContent] = useState("");
  const [savingJournal, setSavingJournal] = useState(false);

  // Annual goal inline edit state
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalTargetInput, setGoalTargetInput] = useState("20");
  const [savingGoal, setSavingGoal] = useState(false);
  const [showDonationHint, setShowDonationHint] = useState(false);

  // Add/Edit personal book modal state
  const [showAddBookModal, setShowAddBookModal] = useState(false);
  const [editTarget, setEditTarget] = useState<ReadingEntryDto | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const data = await fetchReadingDashboard(CURRENT_YEAR);
      setDashboard(data);
      setGoalTargetInput(String(data.goal?.targetBooks ?? 20));
    } catch (err) {
      setErrorMessage(
        formatApiError(err, "Okuma alanı bilgileri yüklenemedi."),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const openProgressModal = (entry: ReadingEntryDto) => {
    setProgressEntry(entry);
    setProgressPageInput(String(entry.currentPage));
    setProgressTotalInput(
      entry.effectiveTotalPages ? String(entry.effectiveTotalPages) : "",
    );
    setMarkAsRead(false);
    setProgressRating(entry.rating);
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const openJournalModal = (entry: ReadingEntryDto) => {
    setJournalEntry(entry);
    setJournalType("note");
    setJournalPageInput(entry.currentPage > 0 ? String(entry.currentPage) : "");
    setJournalContent("");
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleSaveProgress = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!progressEntry) return;
    setSavingProgress(true);
    setErrorMessage(null);
    try {
      const parsedTotal = progressTotalInput.trim()
        ? Number(progressTotalInput.trim())
        : undefined;
      const parsedCurrent = progressPageInput.trim()
        ? Number(progressPageInput.trim())
        : 0;

      await updateReadingEntry(progressEntry.id, {
        ...(parsedTotal !== undefined && Number.isFinite(parsedTotal)
          ? { totalPages: parsedTotal }
          : {}),
        currentPage: Number.isFinite(parsedCurrent) ? parsedCurrent : 0,
        ...(markAsRead ? { shelf: "read" as const } : {}),
        ...(progressRating !== null ? { rating: progressRating } : {}),
      });

      const finishedPersonalBook =
        markAsRead && progressEntry.schoolMaterialId === null;
      setProgressEntry(null);
      setSuccessMessage(
        markAsRead
          ? "Tebrikler! Kitap bitirdiklerim rafına taşındı."
          : "Okuma ilerlemen güncellendi.",
      );
      if (finishedPersonalBook) {
        setShowDonationHint(true);
      }
      await loadDashboard();
    } catch (err) {
      setErrorMessage(formatApiError(err, "İlerleme güncellenemedi."));
    } finally {
      setSavingProgress(false);
    }
  };

  const handleSaveJournal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!journalEntry) return;
    setSavingJournal(true);
    setErrorMessage(null);
    try {
      const pageNum = journalPageInput.trim()
        ? Number(journalPageInput.trim())
        : undefined;
      await createReadingJournal(journalEntry.id, {
        entryType: journalType,
        pageNumber:
          pageNum !== undefined && Number.isFinite(pageNum) ? pageNum : null,
        content: journalContent.trim(),
      });
      setJournalEntry(null);
      setJournalContent("");
      setSuccessMessage("Özel günlük notun kaydedildi.");
      await loadDashboard();
    } catch (err) {
      setErrorMessage(formatApiError(err, "Günlük notu kaydedilemedi."));
    } finally {
      setSavingJournal(false);
    }
  };

  const handleSaveGoal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = Number(goalTargetInput.trim());
    if (!Number.isInteger(target) || target < 1 || target > 500) {
      setErrorMessage("Hedef 1 ile 500 arasında bir tam sayı olmalıdır.");
      return;
    }
    setSavingGoal(true);
    setErrorMessage(null);
    try {
      await upsertReadingGoal(CURRENT_YEAR, target);
      setEditingGoal(false);
      setSuccessMessage(`${CURRENT_YEAR} okuma hedefin güncellendi.`);
      await loadDashboard();
    } catch (err) {
      setErrorMessage(formatApiError(err, "Okuma hedefi kaydedilemedi."));
    } finally {
      setSavingGoal(false);
    }
  };

  const handleCompleteReturnedBook = async (
    schoolMaterialId: string,
    rating?: number,
  ) => {
    setErrorMessage(null);
    try {
      await createReadingEntry({
        schoolMaterialId,
        shelf: "read",
        ...(rating ? { rating } : {}),
      });
      setSuccessMessage("İade edilen kitap bitirdiklerim rafına eklendi.");
      await loadDashboard();
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitap güncellenemedi."));
    }
  };

  const firstName = fullName.trim().split(/\s+/)[0] || fullName;

  if (loading && !dashboard) {
    return (
      <p className="text-sm" style={{ color: "var(--farabi-text-muted)" }}>
        Okuma alanın yükleniyor...
      </p>
    );
  }

  const goal = dashboard?.goal ?? null;
  const completedThisYear = dashboard?.completedBooksThisYear ?? 0;

  return (
    <section
      aria-label="Okuma Alanım"
      data-testid="student-reading-home"
      className="space-y-5 min-w-0"
    >
      {/* Greeting Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-editorial text-xl sm:text-2xl font-bold leading-snug">
              Hoş geldin, {firstName}
            </h1>
            {dashboard?.topActiveClassThisMonth && (
              <span
                data-testid="top-active-class-badge"
                className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums"
                style={{
                  backgroundColor: "var(--farabi-gold-soft)",
                  color: "var(--farabi-gold-text)",
                }}
              >
                Bu Ayın En Aktif Sınıfı:{" "}
                {dashboard.topActiveClassThisMonth.grade}
                {dashboard.topActiveClassThisMonth.section
                  ? `-${dashboard.topActiveClassThisMonth.section}`
                  : ""}{" "}
                ({dashboard.topActiveClassThisMonth.completedLoans} kitap)
              </span>
            )}
          </div>
          <p
            className="text-xs sm:text-sm mt-0.5"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Kişisel okuma alanın, sayfa ilerlemen ve yalnızca sana özel notların.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddBookModal(true)}
            data-testid="reading-add-custom-book-btn"
            className="inline-flex items-center gap-1.5 rounded px-3 py-2 text-xs sm:text-sm font-semibold cursor-pointer min-h-[44px] sm:min-h-0"
            style={{
              backgroundColor: "var(--farabi-primary)",
              color: "var(--farabi-on-primary)",
            }}
          >
            <PlusIcon width={16} height={16} />
            <span>Evden Kitap Ekle</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate("my-card")}
            className="inline-flex items-center gap-1.5 rounded border px-3 py-2 text-xs sm:text-sm font-semibold cursor-pointer min-h-[44px] sm:min-h-0"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text)",
            }}
          >
            <CardIcon width={16} height={16} />
            <span>Dijital Kartım</span>
          </button>
        </div>
      </div>

      {showDonationHint && (
        <div
          role="status"
          data-testid="donation-encouragement-banner"
          className="rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          style={{
            backgroundColor: "var(--farabi-gold-soft)",
            borderColor: "var(--farabi-gold)",
            color: "var(--farabi-gold-text)",
          }}
        >
          <p className="text-xs sm:text-sm font-medium">
            Bu kitabı bitirdin! Okul kütüphanesine bağışlayarak başka
            arkadaşlarının da okumasını ister misin?
          </p>
          <button
            type="button"
            onClick={() => setShowDonationHint(false)}
            className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text)",
            }}
          >
            Kapat
          </button>
        </div>
      )}

      {/* Offline Daily Literary Quote */}
      <blockquote
        data-testid="daily-literary-quote"
        className="rounded-r border-l-2 px-4 py-2.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 sm:gap-4"
        style={{
          backgroundColor: "var(--farabi-surface-subtle)",
          borderLeftColor: "var(--farabi-primary)",
          color: "var(--farabi-text)",
        }}
      >
        <p className="font-editorial italic text-sm leading-relaxed">
          “{dailyQuote.text}”
        </p>
        <footer
          className="text-[11px] font-semibold shrink-0 whitespace-nowrap"
          style={{ color: "var(--farabi-text-muted)" }}
        >
          — {dailyQuote.author}
          {dailyQuote.work ? `, ${dailyQuote.work}` : ""}
        </footer>
      </blockquote>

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

      {successMessage && (
        <div
          role="status"
          data-testid="reading-home-status"
          className="rounded border p-3 text-sm font-medium"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            borderColor: "var(--farabi-teal)",
            color: "var(--farabi-teal-text)",
          }}
        >
          {successMessage}
        </div>
      )}

      {/* Summary Grid: Monthly Stats + Annual Reading Goal */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div
          data-testid="reading-monthly-stats"
          className="rounded-lg border p-4 space-y-1.5"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <p
            className="text-[11px] font-bold uppercase tracking-wider"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Bu Ayki İstatistikler
          </p>
          <p className="text-base sm:text-lg font-bold tabular-nums">
            {dashboard?.statsThisMonth.booksFinished ?? 0} kitap ·{" "}
            {dashboard?.statsThisMonth.pagesRead ?? 0} sayfa
          </p>
          <p
            className="text-xs tabular-nums"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Toplamda {dashboard?.statsAllTime.totalBooksRead ?? 0} kitap bitirdin,{" "}
            {dashboard?.statsAllTime.totalJournalEntries ?? 0} günlük notun var.
          </p>
        </div>

        <div
          data-testid="reading-annual-goal-card"
          className="rounded-lg border p-4 space-y-2.5"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <TargetIcon
                width={16}
                height={16}
                style={{ color: "var(--farabi-teal-text)" }}
              />
              <p
                className="text-[11px] font-bold uppercase tracking-wider truncate"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                {CURRENT_YEAR} Okuma Hedefim
              </p>
            </div>
            {!editingGoal && (
              <button
                type="button"
                onClick={() => setEditingGoal(true)}
                data-testid="edit-reading-goal-btn"
                className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                {goal ? "Düzenle" : "Hedef Belirle"}
              </button>
            )}
          </div>

          {editingGoal ? (
            <form
              onSubmit={(e) => void handleSaveGoal(e)}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="number"
                min={1}
                max={500}
                required
                value={goalTargetInput}
                onChange={(e) => setGoalTargetInput(e.target.value)}
                aria-label="Yıllık kitap hedefi"
                data-testid="reading-goal-input"
                className="w-24 rounded border px-2.5 py-1.5 text-sm tabular-nums"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              />
              <span className="text-xs">kitap</span>
              <button
                type="submit"
                disabled={savingGoal}
                data-testid="reading-goal-save-btn"
                className="rounded px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }}
              >
                {savingGoal ? "Kaydediliyor..." : "Kaydet"}
              </button>
              <button
                type="button"
                onClick={() => setEditingGoal(false)}
                className="rounded border px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                İptal
              </button>
            </form>
          ) : goal ? (
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 tabular-nums">
                <span className="text-base sm:text-lg font-bold">
                  {goal.completedBooksThisYear} / {goal.targetBooks} kitap
                </span>
                <span
                  className="text-xs font-bold"
                  style={{ color: "var(--farabi-teal-text)" }}
                >
                  %{goal.progressPercent}
                </span>
              </div>
              <div
                className="h-2.5 w-full rounded-full overflow-hidden"
                style={{ backgroundColor: "var(--farabi-border)" }}
                role="progressbar"
                aria-valuenow={goal.progressPercent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${goal.progressPercent}%`,
                    backgroundColor: "var(--farabi-teal)",
                  }}
                />
              </div>
            </div>
          ) : (
            <p className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
              Bu yıl {completedThisYear} kitap bitirdin. Kendine yıllık bir
              okuma hedefi belirle!
            </p>
          )}
        </div>
      </div>

      {/* Opt-In Peer Activity Feed & Classmates (KVKK-safe, hidden when school disables) */}
      <StudentSocialPanel />

      {/* Currently Reading Section (Hardcover Centerpiece) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold">Şu An Okuyorum</h2>
          <button
            type="button"
            onClick={() => onNavigate("my-library")}
            className="text-xs font-semibold cursor-pointer underline-offset-2 hover:underline"
            style={{ color: "var(--farabi-primary-text)" }}
          >
            Tüm Raflarım →
          </button>
        </div>

        {!dashboard || dashboard.currentlyReading.length === 0 ? (
          <div
            data-testid="currently-reading-empty"
            className="rounded-lg border p-6 text-center space-y-3"
            style={{
              backgroundColor: "var(--farabi-surface-subtle)",
              borderColor: "var(--farabi-border)",
            }}
          >
            <p className="text-sm font-semibold">
              Şu an okuduğun bir kitap ekli değil.
            </p>
            <p
              className="text-xs max-w-md mx-auto"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Okul kütüphanesinden ödünç aldığın kitaplar otomatik olarak burada
              görünür. İstersen kataloğu keşfedebilir veya evden okuduğun bir
              kitabı ekleyebilirsin.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNavigate("browse")}
                className="rounded border px-3.5 py-2 text-xs font-semibold cursor-pointer min-h-[44px] sm:min-h-0"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                Kataloğu Keşfet
              </button>
              <button
                type="button"
                onClick={() => setShowAddBookModal(true)}
                className="rounded px-3.5 py-2 text-xs font-semibold cursor-pointer min-h-[44px] sm:min-h-0"
                style={{
                  backgroundColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }}
              >
                + Evden Kitap Ekle
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {dashboard.currentlyReading.map((entry) => (
              <article
                key={entry.id}
                data-testid={`currently-reading-card-${entry.id}`}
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
                  coverUrl={materialCoverUrl(entry.schoolMaterialId, entry)}
                  size="md"
                />
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
                  <div className="space-y-0.5 min-w-0">
                    <h3 className="font-editorial text-base font-bold leading-snug line-clamp-2 break-words">
                      {entry.title}
                    </h3>
                    <p
                      className="text-xs truncate"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {entry.author ?? "Yazar belirtilmemiş"}
                    </p>
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="font-semibold">
                        {entry.effectiveTotalPages
                          ? `Sayfa ${entry.currentPage} / ${entry.effectiveTotalPages} · %${entry.progressPercent ?? 0}`
                          : `Sayfa ${entry.currentPage}`}
                      </span>
                      {entry.journalCount > 0 && (
                        <span
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold"
                          style={{
                            backgroundColor: "var(--farabi-gold-soft)",
                            color: "var(--farabi-gold-text)",
                          }}
                        >
                          <JournalIcon width={12} height={12} />
                          {entry.journalCount}
                        </span>
                      )}
                    </div>
                    {entry.effectiveTotalPages !== null && (
                      <div
                        className="h-2 w-full rounded-full overflow-hidden"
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
                    )}
                  </div>

                  {/* Quick Actions */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openProgressModal(entry)}
                      data-testid="update-progress-btn"
                      className="rounded px-3 py-1.5 text-xs font-semibold cursor-pointer min-h-[40px] sm:min-h-0"
                      style={{
                        backgroundColor: "var(--farabi-primary)",
                        color: "var(--farabi-on-primary)",
                      }}
                    >
                      İlerleme Güncelle
                    </button>
                    <button
                      type="button"
                      onClick={() => openJournalModal(entry)}
                      data-testid="add-journal-note-btn"
                      className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer min-h-[40px] sm:min-h-0"
                      style={{
                        backgroundColor: "var(--farabi-surface-subtle)",
                        borderColor: "var(--farabi-border)",
                        color: "var(--farabi-text)",
                      }}
                    >
                      Günlük Notu Ekle
                    </button>
                    {entry.schoolMaterialId === null && (
                      <button
                        type="button"
                        onClick={() => setEditTarget(entry)}
                        data-testid="edit-reading-entry-btn"
                        className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer min-h-[40px] sm:min-h-0"
                        style={{
                          backgroundColor: "var(--farabi-surface)",
                          borderColor: "var(--farabi-border)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        Düzenle
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Returned Book Gentle Completion Prompt */}
      {dashboard && dashboard.recentlyReturnedPrompts.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-base font-bold">İade Edilen Kitaplar</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {dashboard.recentlyReturnedPrompts.map((prompt) => (
              <div
                key={prompt.schoolMaterialId}
                className="rounded-lg border p-3.5 flex gap-3 min-w-0"
                style={{
                  backgroundColor: "var(--farabi-surface-subtle)",
                  borderColor: "var(--farabi-border)",
                }}
              >
                <BookCover
                  title={prompt.title}
                  author={prompt.author}
                  deweyCode={prompt.deweyCode}
                  materialType={prompt.materialType}
                  size="sm"
                />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <p className="font-editorial text-sm font-bold leading-snug line-clamp-2">
                    {prompt.title}
                  </p>
                  <p
                    className="text-[11px] tabular-nums"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {formatDateTr(prompt.returnedAt)} tarihinde iade edildi
                    — Bitirdin mi?
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCompleteReturnedBook(prompt.schoolMaterialId)
                      }
                      className="rounded px-2.5 py-1 text-xs font-semibold cursor-pointer"
                      style={{
                        backgroundColor: "var(--farabi-teal)",
                        color: "#ffffff",
                      }}
                    >
                      Bitirdim
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Progress Update Modal */}
      {progressEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(19, 21, 26, 0.6)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="İlerleme Güncelle"
            data-testid="progress-update-modal"
            className="w-full max-w-md rounded-lg border p-5 space-y-4"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border-strong)",
              color: "var(--farabi-text)",
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold">İlerleme Güncelle</h3>
                <p
                  className="text-xs truncate"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  {progressEntry.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProgressEntry(null)}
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
              onSubmit={(e) => void handleSaveProgress(e)}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Mevcut Sayfa
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={20000}
                    required
                    value={progressPageInput}
                    onChange={(e) => setProgressPageInput(e.target.value)}
                    data-testid="progress-current-page-input"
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
                    Toplam Sayfa
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20000}
                    value={progressTotalInput}
                    onChange={(e) => setProgressTotalInput(e.target.value)}
                    placeholder="İsteğe bağlı"
                    data-testid="progress-total-pages-input"
                    className="w-full rounded border px-3 py-1.5 text-sm tabular-nums"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={markAsRead}
                  onChange={(e) => setMarkAsRead(e.target.checked)}
                  data-testid="progress-mark-read-checkbox"
                />
                <span>Bitirdim olarak işaretle</span>
              </label>

              {markAsRead && (
                <div className="space-y-1">
                  <p className="text-xs font-semibold">Puanın (İsteğe bağlı)</p>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setProgressRating(star)}
                        data-testid={`progress-star-${star}`}
                        aria-label={`${star} yıldız`}
                        className="p-1 cursor-pointer"
                        style={{
                          color:
                            progressRating !== null && star <= progressRating
                              ? "var(--farabi-gold)"
                              : "var(--farabi-text-muted)",
                        }}
                      >
                        <StarIcon
                          width={22}
                          height={22}
                          filled={
                            progressRating !== null && star <= progressRating
                          }
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setProgressEntry(null)}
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
                  disabled={savingProgress}
                  data-testid="progress-save-btn"
                  className="rounded px-3.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }}
                >
                  {savingProgress ? "Kaydediliyor..." : "Kaydet"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Journal Note Modal */}
      {journalEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(19, 21, 26, 0.6)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Günlük Notu Ekle"
            data-testid="journal-note-modal"
            className="w-full max-w-md rounded-lg border p-5 space-y-4"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border-strong)",
              color: "var(--farabi-text)",
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold">Günlük Notu Ekle</h3>
                <p
                  className="text-xs truncate"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  {journalEntry.title} · Yalnızca sana özel
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJournalEntry(null)}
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
              onSubmit={(e) => void handleSaveJournal(e)}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Tür
                  </label>
                  <select
                    value={journalType}
                    onChange={(e) =>
                      setJournalType(e.target.value as ReadingJournalType)
                    }
                    data-testid="journal-type-select"
                    className="w-full rounded border px-2.5 py-1.5 text-sm"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    <option value="note">Not</option>
                    <option value="quote">Alıntı</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Sayfa No
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20000}
                    value={journalPageInput}
                    onChange={(e) => setJournalPageInput(e.target.value)}
                    placeholder="İsteğe bağlı"
                    data-testid="journal-page-input"
                    className="w-full rounded border px-2.5 py-1.5 text-sm tabular-nums"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Not / Alıntı *
                </label>
                <textarea
                  required
                  rows={4}
                  maxLength={1500}
                  value={journalContent}
                  onChange={(e) => setJournalContent(e.target.value)}
                  placeholder="Düşüncelerini veya sevdiğin bir alıntıyı yaz..."
                  data-testid="journal-content-input"
                  className="w-full rounded border px-3 py-2 text-sm"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
                <p
                  className="text-[11px] mt-1"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Bu notlar gizlidir; kütüphaneci dahil başka hiç kimse göremez.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setJournalEntry(null)}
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
                  disabled={savingJournal}
                  data-testid="journal-save-btn"
                  className="rounded px-3.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }}
                >
                  {savingJournal ? "Kaydediliyor..." : "Kaydet"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Personal Book Modal (with offline ISBN camera scan & catalog lookup) */}
      <AddPersonalBookModal
        open={showAddBookModal}
        defaultShelf="currently_reading"
        onClose={() => setShowAddBookModal(false)}
        onAdded={(_shelf, message) => {
          setSuccessMessage(message);
          void loadDashboard();
        }}
      />

      {/* Edit Personal Book Modal */}
      <EditPersonalBookModal
        entry={editTarget}
        onClose={() => setEditTarget(null)}
        onSaved={() => {
          setEditTarget(null);
          setSuccessMessage("Kitap bilgileri güncellendi.");
          void loadDashboard();
        }}
      />
    </section>
  );
}
