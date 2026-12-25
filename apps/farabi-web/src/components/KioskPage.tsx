import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  MATERIAL_TYPE_LABELS_TR,
  parseShelfQrPayload,
  type KioskOverviewDto,
  type KioskSearchResponse,
  type KioskShelfResponse,
} from "@farabi/shared";
import {
  fetchKioskOverview,
  fetchKioskShelf,
  kioskCoverUrl,
  searchKioskMaterials,
} from "../lib/kiosk-client";
import { BookCover } from "./BookCover";
import { KioskShelfView } from "./KioskShelfView";
import { SchoolLogoBadge } from "./SchoolLogoBadge";
import { ThemeToggle } from "./ThemeToggle";

type KioskResults =
  | { kind: "titles"; data: KioskSearchResponse }
  | { kind: "shelf"; data: KioskShelfResponse };

interface KioskPageProps {
  schoolCode: string;
  initialShelf?: string;
  onExit: () => void;
}

export function KioskPage({
  schoolCode,
  initialShelf,
  onExit,
}: KioskPageProps) {
  const [overview, setOverview] = useState<KioskOverviewDto | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  const [queryInput, setQueryInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [selectedShelf, setSelectedShelf] = useState<string>(
    initialShelf ? initialShelf.trim().toUpperCase() : "",
  );
  const [results, setResults] = useState<KioskResults | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingOverview(true);
    setOverviewError(null);
    void fetchKioskOverview(schoolCode)
      .then((data) => {
        if (!active) return;
        setOverview(data);
        try {
          window.localStorage.setItem("farabi_last_kiosk_school", data.schoolCode);
        } catch {
          // ignore storage errors
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setOverview(null);
        setOverviewError(
          err instanceof Error
            ? err.message
            : "Kiosk raf bulucu bu okul için aktif değil.",
        );
      })
      .finally(() => {
        if (active) setLoadingOverview(false);
      });
    return () => {
      active = false;
    };
  }, [schoolCode]);

  useEffect(() => {
    if (!overview) return;
    // An answer that arrives after another shelf or text was chosen is dropped.
    let active = true;
    const load = async (): Promise<KioskResults> =>
      selectedShelf
        ? {
            kind: "shelf",
            data: await fetchKioskShelf(schoolCode, selectedShelf, {
              q: activeQuery,
            }),
          }
        : {
            kind: "titles",
            data: await searchKioskMaterials(schoolCode, { q: activeQuery }),
          };
    setSearching(true);
    setSearchError(null);
    void load()
      .then((loaded) => {
        if (active) setResults(loaded);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setResults(null);
        setSearchError(
          err instanceof Error ? err.message : "Arama sırasında bir hata oluştu.",
        );
      })
      .finally(() => {
        if (active) setSearching(false);
      });
    return () => {
      active = false;
    };
  }, [overview, schoolCode, activeQuery, selectedShelf]);

  useEffect(() => {
    if (overview && inputRef.current) {
      inputRef.current.focus();
    }
  }, [overview]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = queryInput.trim();
    const qrShelf = parseShelfQrPayload(trimmed);
    if (qrShelf) {
      setSelectedShelf(qrShelf.shelfCode);
      setQueryInput("");
      setActiveQuery("");
      return;
    }
    setActiveQuery(trimmed);
  };

  const handleClear = () => {
    setQueryInput("");
    setActiveQuery("");
    setSelectedShelf("");
    inputRef.current?.focus();
  };

  return (
    <div
      data-testid="kiosk-page"
      className="min-h-screen flex flex-col"
      style={{
        backgroundColor: "var(--farabi-bg)",
        color: "var(--farabi-text)",
      }}
    >
      {/* Top Bar */}
      <header
        className="no-print border-b px-4 py-3"
        style={{
          backgroundColor: "var(--farabi-surface)",
          borderColor: "var(--farabi-border)",
        }}
      >
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <SchoolLogoBadge
              logoDataUrl={overview?.schoolLogoDataUrl ?? null}
              schoolName={overview?.schoolName ?? schoolCode}
              size="md"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-editorial text-lg font-bold truncate">
                  {overview?.schoolName ?? schoolCode}
                </h1>
                <span
                  className="rounded px-2 py-0.5 text-xs font-bold shrink-0"
                  style={{
                    backgroundColor: "var(--farabi-teal-soft)",
                    color: "var(--farabi-teal-text)",
                  }}
                >
                  Teneffüs Kitap &amp; Raf Bulucu
                </span>
              </div>
              <p
                className="text-xs"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Giriş yapmadan kitap, müsaitlik ve raf konumunu görüntüleyin.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle compact />
            <button
              type="button"
              onClick={onExit}
              data-testid="kiosk-exit-btn"
              className="farabi-btn-secondary rounded px-3 py-1.5 text-xs font-semibold cursor-pointer"
            >
              Giriş Ekranına Dön
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-5 space-y-5">
        {loadingOverview ? (
          <div
            className="farabi-sheet p-8 text-center text-sm"
            style={{ color: "var(--farabi-text-muted)" }}
            role="status"
          >
            Kiosk ekranı hazırlanıyor...
          </div>
        ) : overviewError ? (
          <div
            data-testid="kiosk-disabled-notice"
            role="alert"
            className="farabi-sheet p-6 max-w-xl mx-auto text-center space-y-3"
          >
            <h2 className="font-editorial text-lg font-bold">
              Teneffüs Raf Bulucu Kullanılamıyor
            </h2>
            <p className="text-sm" style={{ color: "var(--farabi-text-muted)" }}>
              {overviewError}
            </p>
            <button
              type="button"
              onClick={onExit}
              className="farabi-btn-primary rounded px-4 py-2 text-sm font-semibold cursor-pointer"
            >
              Giriş Ekranına Dön
            </button>
          </div>
        ) : (
          <>
            {/* Search Box */}
            <form
              onSubmit={handleSubmit}
              className="farabi-sheet p-4 space-y-3"
            >
              <label
                htmlFor="kiosk-search-input"
                className="block text-sm font-semibold"
              >
                Kitap adı, yazar, ISBN veya raf kodu arayın
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  ref={inputRef}
                  id="kiosk-search-input"
                  type="search"
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  placeholder="Kitap adı, yazar, ISBN veya barkod okutun..."
                  data-testid="kiosk-search-input"
                  className="farabi-input flex-1 min-w-0 rounded px-4 py-3 text-base"
                />
                <div className="flex gap-2 shrink-0">
                  <button
                    type="submit"
                    data-testid="kiosk-search-submit"
                    className="farabi-btn-primary rounded px-5 py-3 text-sm font-bold cursor-pointer"
                  >
                    Ara
                  </button>
                  <button
                    type="button"
                    onClick={handleClear}
                    data-testid="kiosk-clear-btn"
                    className="farabi-btn-secondary rounded px-4 py-3 text-sm font-semibold cursor-pointer"
                  >
                    Temizle
                  </button>
                </div>
              </div>

              {/* Shelf Quick-Filter Chips */}
              {overview && overview.shelves.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span
                    className="text-xs font-semibold mr-1"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Raflar:
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedShelf("")}
                    data-testid="kiosk-shelf-chip-all"
                    className={`${selectedShelf === "" ? "farabi-btn-primary" : "farabi-btn-secondary"} rounded px-3 py-1 text-xs font-bold cursor-pointer tabular-nums`}
                  >
                    Tümü ({overview.totalActiveMaterials})
                  </button>
                  {overview.shelves.map((shelf) => {
                    const active = selectedShelf === shelf.code;
                    return (
                      <button
                        key={shelf.id}
                        type="button"
                        onClick={() => setSelectedShelf(shelf.code)}
                        data-testid={`kiosk-shelf-chip-${shelf.code}`}
                        className={`${active ? "farabi-btn-primary" : "farabi-btn-secondary"} rounded px-3 py-1 text-xs font-bold font-mono cursor-pointer tabular-nums`}
                      >
                        {shelf.code}
                        {shelf.bookCount > 0 ? ` (${shelf.bookCount})` : ""}
                      </button>
                    );
                  })}
                </div>
              )}
            </form>

            {searchError && (
              <div
                role="alert"
                className="rounded border p-3 text-sm"
                style={{
                  backgroundColor: "var(--farabi-danger-soft)",
                  borderColor: "var(--farabi-danger)",
                  color: "var(--farabi-danger-text)",
                }}
              >
                {searchError}
              </div>
            )}

            {/* Results Meta */}
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums"
            >
              <span style={{ color: "var(--farabi-text-muted)" }}>
                {searching
                  ? "Kitaplar aranıyor..."
                  : results?.kind === "shelf"
                    ? `${results.data.shelfCode} rafı · ${results.data.available.total} kitap rafta, ${results.data.onLoan.total} kitap ödünçte`
                    : results
                      ? `Toplam ${results.data.total} eser`
                      : ""}
              </span>
            </div>

            {/* Result Cards */}
            {results === null ? null : results.kind === "shelf" ? (
              <KioskShelfView
                key={results.data.shelfCode}
                schoolCode={schoolCode}
                shelf={results.data}
              />
            ) : !searching && results.data.items.length === 0 ? (
              <div
                className="farabi-sheet p-8 text-center text-sm"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Aramanızla eşleşen kitap bulunamadı. Farklı bir sözcük deneyin
                veya raf filtresini temizleyin.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {results.data.items.map((item) => {
                  const primaryShelf = item.shelves[0] ?? null;
                  const isAvailable = item.availableCopies > 0;
                  return (
                    <article
                      key={item.materialId}
                      data-testid="kiosk-result-card"
                      className="farabi-sheet p-4 flex gap-3.5 min-w-0"
                    >
                      <BookCover
                        title={item.title}
                        author={item.author}
                        coverUrl={kioskCoverUrl(schoolCode, item)}
                        publicCover
                        size="md"
                      />
                      <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
                        <div className="space-y-1 min-w-0">
                          <h2 className="font-editorial text-base font-bold leading-snug line-clamp-2">
                            {item.title}
                          </h2>
                          <p
                            className="text-xs truncate"
                            style={{ color: "var(--farabi-text-muted)" }}
                          >
                            {item.author ?? "Yazar belirtilmemiş"}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span
                              className="rounded px-2 py-0.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: "var(--farabi-surface-subtle)",
                                color: "var(--farabi-text-muted)",
                              }}
                            >
                              {MATERIAL_TYPE_LABELS_TR[item.materialType]}
                            </span>
                            <span
                              className="rounded px-2 py-0.5 text-[11px] font-bold tabular-nums"
                              style={
                                isAvailable
                                  ? {
                                      backgroundColor: "var(--farabi-teal-soft)",
                                      color: "var(--farabi-teal-text)",
                                    }
                                  : {
                                      backgroundColor: "var(--farabi-gold-soft)",
                                      color: "var(--farabi-gold-text)",
                                    }
                              }
                            >
                              {isAvailable
                                ? `Rafta: ${item.availableCopies}/${item.totalCopies}`
                                : item.totalCopies > 0
                                  ? "Ödünçte"
                                  : "Nüsha Yok"}
                            </span>
                          </div>
                        </div>

                        {/* High-Contrast Shelf Badge for stand-back kiosk readability */}
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t"
                          style={{ borderColor: "var(--farabi-border)" }}
                        >
                          {primaryShelf ? (
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                data-testid="kiosk-shelf-badge"
                                className="rounded px-2.5 py-1 text-base font-extrabold font-mono tracking-wide tabular-nums shrink-0"
                                style={{
                                  backgroundColor: "var(--farabi-primary)",
                                  color: "var(--farabi-on-primary)",
                                }}
                              >
                                {primaryShelf.code}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold truncate">
                                  {primaryShelf.unitName}
                                </div>
                                {primaryShelf.label && (
                                  <div
                                    className="text-[11px] truncate"
                                    style={{ color: "var(--farabi-text-muted)" }}
                                  >
                                    {primaryShelf.label}
                                  </div>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span
                              className="text-xs font-medium tabular-nums"
                              style={{ color: "var(--farabi-text-muted)" }}
                            >
                              {item.deweyCode
                                ? `Dewey: ${item.deweyCode}`
                                : "Raf atanmamış"}
                            </span>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
