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
        className="border-b px-4 py-3"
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
                  Teneffüs Kitap & Raf Bulucu
                </span>
              </div>
              <p
                className="text-xs"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Giriş yapmadan yalnızca kitap, müsaitlik ve raf konumunu
                görüntüleyin (KVKK güvenli).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle compact />
            <button
              type="button"
              onClick={onExit}
              data-testid="kiosk-exit-btn"
              className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: "var(--farabi-bg)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text)",
              }}
            >
              Giriş Ekranına Dön
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-6 space-y-5">
        {loadingOverview ? (
          <div
            className="rounded border p-8 text-center text-sm"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text-muted)",
            }}
            role="status"
          >
            Kiosk ekranı hazırlanıyor...
          </div>
        ) : overviewError ? (
          <div
            data-testid="kiosk-disabled-notice"
            role="alert"
            className="rounded border p-6 max-w-xl mx-auto text-center space-y-3"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
            }}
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
              className="rounded px-4 py-2 text-sm font-semibold cursor-pointer"
              style={{
                backgroundColor: "var(--farabi-primary)",
                color: "var(--farabi-on-primary)",
              }}
            >
              Giriş Ekranına Dön
            </button>
          </div>
        ) : (
          <>
            {/* Search Box */}
            <form
              onSubmit={handleSubmit}
              className="rounded border p-4 space-y-3"
              style={{
                backgroundColor: "var(--farabi-surface)",
                borderColor: "var(--farabi-border)",
              }}
            >
              <label
                htmlFor="kiosk-search-input"
                className="block text-sm font-semibold"
              >
                Aradığınız kitabın adını, yazarını, ISBN numarasını veya raf QR
                kodunu girin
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
                  className="flex-1 min-w-0 rounded border px-4 py-3 text-base"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
                <div className="flex gap-2 shrink-0">
                  <button
                    type="submit"
                    data-testid="kiosk-search-submit"
                    className="rounded px-5 py-3 text-sm font-bold cursor-pointer"
                    style={{
                      backgroundColor: "var(--farabi-primary)",
                      color: "var(--farabi-on-primary)",
                    }}
                  >
                    Ara
                  </button>
                  <button
                    type="button"
                    onClick={handleClear}
                    data-testid="kiosk-clear-btn"
                    className="rounded border px-4 py-3 text-sm font-semibold cursor-pointer"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    Temizle
                  </button>
                </div>
              </div>

              {/* Shelf Quick-Filter Chips */}
              {overview && overview.shelves.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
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
                    className="rounded border px-3 py-1 text-xs font-bold cursor-pointer"
                    style={
                      selectedShelf === ""
                        ? {
                            backgroundColor: "var(--farabi-primary)",
                            borderColor: "var(--farabi-primary)",
                            color: "var(--farabi-on-primary)",
                          }
                        : {
                            backgroundColor: "var(--farabi-bg)",
                            borderColor: "var(--farabi-border)",
                            color: "var(--farabi-text)",
                          }
                    }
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
                        className="rounded border px-3 py-1 text-xs font-bold cursor-pointer"
                        style={
                          active
                            ? {
                                backgroundColor: "var(--farabi-primary)",
                                borderColor: "var(--farabi-primary)",
                                color: "var(--farabi-on-primary)",
                              }
                            : {
                                backgroundColor: "var(--farabi-bg)",
                                borderColor: "var(--farabi-border)",
                                color: "var(--farabi-text)",
                              }
                        }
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
                  backgroundColor: "var(--alert-bg)",
                  borderColor: "var(--alert-border)",
                  color: "var(--alert-fg)",
                }}
              >
                {searchError}
              </div>
            )}

            {/* Results Meta */}
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span style={{ color: "var(--farabi-text-muted)" }}>
                {searching
                  ? "Kitaplar aranıyor..."
                  : results?.kind === "shelf"
                    ? `${results.data.shelfCode} rafı: ${results.data.available.total} kitap rafta, ${results.data.onLoan.total} kitap ödünçte.`
                    : results
                      ? `Toplam ${results.data.total} eser listeleniyor.`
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
                className="rounded border p-8 text-center text-sm"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text-muted)",
                }}
              >
                Arama kriterlerinize uygun kitap bulunamadı. Farklı bir kelime
                deneyin veya raf filtresini temizleyin.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {results.data.items.map((item) => {
                  const primaryShelf = item.shelves[0] ?? null;
                  const isAvailable = item.availableCopies > 0;
                  return (
                    <article
                      key={item.materialId}
                      data-testid="kiosk-result-card"
                      className="rounded border p-4 flex gap-3 min-w-0"
                      style={{
                        backgroundColor: "var(--farabi-surface)",
                        borderColor: "var(--farabi-border)",
                      }}
                    >
                      <BookCover
                        title={item.title}
                        author={item.author}
                        coverUrl={kioskCoverUrl(schoolCode, item)}
                        publicCover
                        size="md"
                      />
                      <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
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
                              className="rounded px-2 py-0.5 text-[11px] font-bold"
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

                        {/* Giant High-Contrast Shelf Badge */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t"
                          style={{ borderColor: "var(--farabi-border)" }}
                        >
                          {primaryShelf ? (
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                data-testid="kiosk-shelf-badge"
                                className="rounded px-2.5 py-1 text-base font-extrabold tracking-wide shrink-0"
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
                              className="text-xs font-medium"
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
