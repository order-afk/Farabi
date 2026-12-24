import type { ReactNode } from "react";
import type { KioskShelfCopy, KioskShelfResponse } from "@farabi/shared";
import { formatCalendarDateTr } from "../lib/date-format";
import { kioskCoverUrl } from "../lib/kiosk-client";
import { BookCover } from "./BookCover";

interface KioskShelfViewProps {
  schoolCode: string;
  shelf: KioskShelfResponse;
}

/** A shelf's books in two groups, so that nobody looks on the shelf for a book that is lent out. */
export function KioskShelfView({ schoolCode, shelf }: KioskShelfViewProps) {
  return (
    <div className="space-y-8">
      <ShelfSection
        testId="kiosk-shelf-available"
        title="Şu An Bu Rafta (Mevcut)"
        accent="teal"
        emptyText="Şu an bu rafta ödünç alınabilecek kitap yok."
        schoolCode={schoolCode}
        items={shelf.available.items}
        total={shelf.available.total}
      />
      <ShelfSection
        testId="kiosk-shelf-on-loan"
        title="Bu Rafın Ödünçteki Kitapları (Ödünçte)"
        accent="gold"
        emptyText="Bu rafın ödünçte olan kitabı yok."
        schoolCode={schoolCode}
        items={shelf.onLoan.items}
        total={shelf.onLoan.total}
        renderNote={(item) =>
          `Tahmini dönüş: ${formatCalendarDateTr(item.dueDate)}`
        }
      />
    </div>
  );
}

interface ShelfSectionProps<Item extends KioskShelfCopy> {
  testId: string;
  title: string;
  accent: "teal" | "gold";
  emptyText: string;
  schoolCode: string;
  items: Item[];
  /** All books of the group; `items` may hold only the first ones. */
  total: number;
  renderNote?: (item: Item) => ReactNode;
}

function ShelfSection<Item extends KioskShelfCopy>({
  testId,
  title,
  accent,
  emptyText,
  schoolCode,
  items,
  total,
  renderNote,
}: ShelfSectionProps<Item>) {
  const accentStyle = {
    backgroundColor: `var(--farabi-${accent}-soft)`,
    color: `var(--farabi-${accent}-text)`,
  };
  return (
    <details open data-testid={testId} className="space-y-4">
      <summary
        className="rounded border px-4 py-3 cursor-pointer"
        style={{
          backgroundColor: "var(--farabi-surface)",
          borderColor: "var(--farabi-border)",
        }}
      >
        <h2 className="inline font-editorial text-lg font-bold">{title}</h2>
        <span
          data-testid="kiosk-shelf-count"
          className="ml-2 inline-block rounded px-2 py-0.5 text-sm font-bold"
          style={accentStyle}
        >
          {`${total} kitap`}
        </span>
      </summary>

      {total === 0 ? (
        <p
          data-testid="kiosk-shelf-empty"
          className="rounded border p-6 text-center text-sm"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-text-muted)",
          }}
        >
          {emptyText}
        </p>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {items.map((item, index) => (
            <li
              // Two copies of a title look the same, so only the position tells them apart.
              key={`${item.materialId}-${index}`}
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
                  <h3 className="font-editorial text-base font-bold leading-snug line-clamp-2">
                    {item.title}
                  </h3>
                  <p
                    className="text-xs truncate"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {item.author ?? "Yazar belirtilmemiş"}
                  </p>
                </div>
                <div
                  className="flex flex-wrap items-center gap-2 pt-2 border-t"
                  style={{ borderColor: "var(--farabi-border)" }}
                >
                  <span
                    data-testid="kiosk-shelf-badge"
                    className="rounded px-2.5 py-1 text-base font-extrabold tracking-wide"
                    style={{
                      backgroundColor: "var(--farabi-primary)",
                      color: "var(--farabi-on-primary)",
                    }}
                  >
                    {item.shelfCode}
                  </span>
                  {renderNote && (
                    <span
                      className="rounded px-2 py-1 text-xs font-bold"
                      style={accentStyle}
                    >
                      {renderNote(item)}
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {items.length < total && (
        <p className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
          {`İlk ${items.length} kitap gösteriliyor. Diğerleri için yukarıdan kitap adı veya yazar arayın.`}
        </p>
      )}
    </details>
  );
}
