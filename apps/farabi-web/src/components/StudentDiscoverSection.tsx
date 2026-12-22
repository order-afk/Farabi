import { useEffect, useState } from "react";
import type { DiscoverBookItemDto, ReadingDiscoverDto } from "@farabi/shared";
import { fetchReadingDiscover } from "../lib/reading-api";
import { materialCoverUrl } from "../lib/cover-url";
import { BookCover } from "./BookCover";

interface StudentDiscoverSectionProps {
  onSelectMaterial: (schoolMaterialId: string) => void;
}

type ShelfTab = "popular" | "recent";

function DiscoverCard({
  book,
  onSelect,
}: {
  book: DiscoverBookItemDto;
  onSelect: (id: string) => void;
}) {
  const isAuthorOrDewey =
    book.reasonLabel === "Aynı yazardan" || book.reasonLabel.startsWith("Dewey ");

  return (
    <button
      type="button"
      onClick={() => onSelect(book.materialId)}
      data-testid={`discover-card-${book.materialId}`}
      className="w-full text-left rounded-lg border p-3 flex gap-3 min-w-0 cursor-pointer transition-colors"
      style={{
        backgroundColor: "var(--farabi-surface)",
        borderColor: "var(--farabi-border)",
        color: "var(--farabi-text)",
      }}
    >
      <BookCover
        title={book.title}
        author={book.author}
        deweyCode={book.deweyCode}
        materialType={book.materialType}
        coverUrl={materialCoverUrl(book.materialId, book)}
        size="md"
      />
      <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <span
            className="inline-block max-w-full truncate rounded px-2 py-0.5 text-[10px] font-bold"
            style={
              isAuthorOrDewey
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
            {book.reasonLabel}
          </span>
          <h3 className="font-editorial text-sm font-bold leading-snug line-clamp-2 break-words">
            {book.title}
          </h3>
          <p
            className="text-xs truncate"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            {book.author ?? "Yazar belirtilmemiş"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
          <span
            className="rounded px-1.5 py-0.5"
            style={
              book.availableCopies > 0
                ? {
                    backgroundColor: "var(--farabi-teal-soft)",
                    color: "var(--farabi-teal-text)",
                  }
                : {
                    backgroundColor: "var(--farabi-surface-subtle)",
                    color: "var(--farabi-text-muted)",
                  }
            }
          >
            {book.availableCopies > 0
              ? `Rafta (${book.availableCopies})`
              : "Ödünçte"}
          </span>
          {book.pageCount !== null && (
            <span style={{ color: "var(--farabi-text-muted)" }}>
              {book.pageCount} s.
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

export default function StudentDiscoverSection({
  onSelectMaterial,
}: StudentDiscoverSectionProps) {
  const [data, setData] = useState<ReadingDiscoverDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [secondaryTab, setSecondaryTab] = useState<ShelfTab>("popular");

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchReadingDiscover()
      .then((res) => {
        if (active) {
          setData(res);
          if (res.popularInSchool.length === 0 && res.recentlyAdded.length > 0) {
            setSecondaryTab("recent");
          }
        }
      })
      .catch(() => {
        // Discovery is progressive enhancement; catalog remains usable if request fails
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading || !data) {
    return null;
  }

  const hasAny =
    data.personalized.length > 0 ||
    data.popularInSchool.length > 0 ||
    data.recentlyAdded.length > 0;

  if (!hasAny) {
    return null;
  }

  const secondaryItems =
    secondaryTab === "popular" ? data.popularInSchool : data.recentlyAdded;

  return (
    <section
      aria-label="Keşfet Önerileri"
      data-testid="student-discover-section"
      className="mb-6 space-y-5 min-w-0"
    >
      {data.personalized.length > 0 && (
        <div className="space-y-2.5 min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-editorial text-base font-bold">
              Sana Özel Öneriler
            </h2>
            <span
              className="text-[11px] font-medium"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Çevrimdışı · Yazar ve Dewey eşleşmesi
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.personalized.map((book) => (
              <DiscoverCard
                key={book.materialId}
                book={book}
                onSelect={onSelectMaterial}
              />
            ))}
          </div>
        </div>
      )}

      {(data.popularInSchool.length > 0 || data.recentlyAdded.length > 0) && (
        <div className="space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-editorial text-base font-bold">
              {secondaryTab === "popular"
                ? "Okulunda Popüler"
                : "Yeni Eklenenler"}
            </h2>
            <div className="flex items-center gap-1.5" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={secondaryTab === "popular"}
                onClick={() => setSecondaryTab("popular")}
                data-testid="discover-tab-popular"
                className="rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer min-h-[36px] whitespace-nowrap"
                style={
                  secondaryTab === "popular"
                    ? {
                        backgroundColor: "var(--farabi-primary-soft)",
                        borderColor: "var(--farabi-primary)",
                        color: "var(--farabi-primary-text)",
                      }
                    : {
                        backgroundColor: "var(--farabi-surface)",
                        borderColor: "var(--farabi-border)",
                        color: "var(--farabi-text-muted)",
                      }
                }
              >
                Okulunda Popüler
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={secondaryTab === "recent"}
                onClick={() => setSecondaryTab("recent")}
                data-testid="discover-tab-recent"
                className="rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer min-h-[36px] whitespace-nowrap"
                style={
                  secondaryTab === "recent"
                    ? {
                        backgroundColor: "var(--farabi-primary-soft)",
                        borderColor: "var(--farabi-primary)",
                        color: "var(--farabi-primary-text)",
                      }
                    : {
                        backgroundColor: "var(--farabi-surface)",
                        borderColor: "var(--farabi-border)",
                        color: "var(--farabi-text-muted)",
                      }
                }
              >
                Yeni Eklenenler
              </button>
            </div>
          </div>

          {secondaryItems.length === 0 ? (
            <p
              className="text-xs rounded border p-3"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text-muted)",
              }}
            >
              Bu rafta henüz yeterli hareket yok.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {secondaryItems.map((book) => (
                <DiscoverCard
                  key={book.materialId}
                  book={book}
                  onSelect={onSelectMaterial}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
