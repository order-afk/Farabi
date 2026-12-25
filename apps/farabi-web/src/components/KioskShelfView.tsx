import { useId, useState, type ReactNode } from "react";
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
    <div className="space-y-6">
      <ShelfSection
        testId="kiosk-shelf-available"
        title="Bu Rafta Mevcut"
        accent="teal"
        emptyText="Bu rafta şu an ödünç alınabilecek kitap yok."
        schoolCode={schoolCode}
        items={shelf.available.items}
        total={shelf.available.total}
      />
      <ShelfSection
        testId="kiosk-shelf-on-loan"
        title="Ödünçte"
        accent="gold"
        emptyText="Bu raftan ödünçte olan kitap yok."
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
  const [expanded, setExpanded] = useState(true);
  const panelId = useId();
  const accentStyle = {
    backgroundColor: `var(--farabi-${accent}-soft)`,
    color: `var(--farabi-${accent}-text)`,
  };
  return (
    <section data-testid={testId} className="space-y-3.5">
      <div className="farabi-sheet px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <h2 className="font-editorial text-lg sm:text-xl font-bold tracking-tight">
            {title}
          </h2>
          <span
            data-testid="kiosk-shelf-count"
            className="inline-block rounded px-2.5 py-0.5 text-sm font-bold tabular-nums"
            style={accentStyle}
          >
            {`${total} kitap`}
          </span>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded((prev) => !prev)}
          className="farabi-btn-secondary rounded px-2.5 py-1 text-xs font-semibold cursor-pointer shrink-0"
        >
          {expanded ? "Gizle" : "Göster"}
        </button>
      </div>

      {expanded && (
        <div id={panelId} className="space-y-3">
          {total === 0 ? (
            <p
              data-testid="kiosk-shelf-empty"
              className="farabi-sheet p-6 text-center text-sm"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              {emptyText}
            </p>
          ) : (
            <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {items.map((item, index) => (
                <li
                  // Two copies of a title look the same, so only the position tells them apart.
                  key={`${item.materialId}-${index}`}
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
                        className="rounded px-2.5 py-1 text-base font-extrabold font-mono tracking-wide tabular-nums"
                        style={{
                          backgroundColor: "var(--farabi-primary)",
                          color: "var(--farabi-on-primary)",
                        }}
                      >
                        {item.shelfCode}
                      </span>
                      {renderNote && (
                        <span
                          className="rounded px-2 py-1 text-xs font-bold tabular-nums"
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
            <p className="text-xs tabular-nums" style={{ color: "var(--farabi-text-muted)" }}>
              {`İlk ${items.length} kitap gösteriliyor. Diğerleri için yukarıdan kitap adı veya yazar arayın.`}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
