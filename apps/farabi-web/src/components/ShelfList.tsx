import { useMemo, useState, type RefObject } from "react";
import type { ShelfLocationDto } from "@farabi/shared";

/** The library PC cannot draw hundreds of rows with controls at once. */
const PAGE_SIZE = 100;

const FILTERS = [
  { id: "all", label: "Tümü" },
  { id: "active", label: "Aktif" },
  { id: "inactive", label: "Pasif" },
] as const;

export type ShelfFilter = (typeof FILTERS)[number]["id"];

export function filterShelves(shelves: ShelfLocationDto[], filter: ShelfFilter) {
  return filter === "all"
    ? shelves
    : shelves.filter((shelf) => shelf.isActive === (filter === "active"));
}

interface ShelfListProps {
  shelves: ShelfLocationDto[];
  loading: boolean;
  canMutate: boolean;
  filter: ShelfFilter;
  selectedIds: ReadonlySet<string>;
  /** Gets the focus when the control that had it has left the list. */
  listRef: RefObject<HTMLDivElement | null>;
  onFilterChange: (filter: ShelfFilter) => void;
  onSelectionChange: (ids: Set<string>) => void;
  onToggleActive: (shelf: ShelfLocationDto) => void;
  onSaveLabel: (shelf: ShelfLocationDto, label: string) => Promise<boolean>;
}

const fieldColors = {
  backgroundColor: "var(--surface-card)",
  borderColor: "var(--border-default)",
  color: "var(--text-primary)",
};

export function ShelfList({
  shelves,
  loading,
  canMutate,
  filter,
  selectedIds,
  listRef,
  onFilterChange,
  onSelectionChange,
  onToggleActive,
  onSaveLabel,
}: ShelfListProps) {
  const [page, setPage] = useState(1);
  const listed = useMemo(() => filterShelves(shelves, filter), [shelves, filter]);
  const pageCount = Math.max(1, Math.ceil(listed.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = listed.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const selectedCount = listed.filter((shelf) => selectedIds.has(shelf.id)).length;
  const columnCount = canMutate ? 7 : 5;

  const setSelected = (ids: string[], selected: boolean) => {
    const next = new Set(selectedIds);
    for (const id of ids) {
      if (selected) next.add(id);
      else next.delete(id);
    }
    onSelectionChange(next);
  };

  return (
    <div
      ref={listRef}
      tabIndex={-1}
      role="group"
      aria-label="Raf listesi"
      data-testid="shelves-list"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Raf durumu filtresi">
          {FILTERS.map(({ id, label }) => {
            const active = filter === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`shelf-filter-${id}`}
                aria-pressed={active}
                onClick={() => {
                  onFilterChange(id);
                  setPage(1);
                }}
                className="rounded border px-3 py-1 text-xs font-semibold cursor-pointer"
                style={
                  active
                    ? {
                        backgroundColor: "var(--brand-bg)",
                        borderColor: "var(--brand-bg)",
                        color: "var(--brand-fg)",
                      }
                    : {
                        backgroundColor: "var(--surface-page)",
                        borderColor: "var(--border-default)",
                        color: "var(--text-primary)",
                      }
                }
              >
                {`${label} (${filterShelves(shelves, id).length})`}
              </button>
            );
          })}
        </div>
        {canMutate && listed.length > 0 && (
          <GroupSelect shelves={listed} onAdd={(ids) => setSelected(ids, true)} />
        )}
      </div>

      <div
        className="overflow-x-auto rounded border"
        style={{ borderColor: "var(--border-default)" }}
      >
        <table
          data-testid="shelves-table"
          className="w-full text-left text-sm border-collapse"
        >
          <thead>
            <tr
              className="border-b text-xs uppercase"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-default)",
                color: "var(--text-secondary)",
              }}
            >
              {canMutate && (
                <th className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="Listelenen tüm rafları seç"
                    data-testid="shelf-select-all"
                    className="h-4 w-4 cursor-pointer"
                    disabled={listed.length === 0}
                    checked={listed.length > 0 && selectedCount === listed.length}
                    ref={(box) => {
                      if (box) {
                        box.indeterminate =
                          selectedCount > 0 && selectedCount < listed.length;
                      }
                    }}
                    onChange={(e) =>
                      setSelected(
                        listed.map((shelf) => shelf.id),
                        e.target.checked,
                      )
                    }
                  />
                </th>
              )}
              <th className="px-3 py-2 font-bold">Raf Kodu</th>
              <th className="px-3 py-2 font-bold">Birim</th>
              <th className="px-3 py-2 font-bold">Konu / Etiket</th>
              <th className="px-3 py-2 font-bold text-right">Nüsha</th>
              <th className="px-3 py-2 font-bold">Durum</th>
              {canMutate && (
                <th className="px-3 py-2 font-bold text-right">İşlem</th>
              )}
            </tr>
          </thead>
          <tbody>
            {loading || listed.length === 0 ? (
              <tr>
                <td
                  colSpan={columnCount}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {loading
                    ? "Raflar yükleniyor..."
                    : shelves.length === 0
                      ? "Henüz fiziksel raf oluşturulmadı. Yukarıdan A1–D4 raf dizisi oluşturabilirsiniz."
                      : filter === "active"
                        ? "Aktif raf yok."
                        : "Pasif raf yok."}
                </td>
              </tr>
            ) : (
              visible.map((shelf) => (
                <ShelfRow
                  key={shelf.id}
                  shelf={shelf}
                  canMutate={canMutate}
                  selected={selectedIds.has(shelf.id)}
                  onSelect={(selected) => setSelected([shelf.id], selected)}
                  onToggleActive={() => onToggleActive(shelf)}
                  onSaveLabel={(label) => onSaveLabel(shelf, label)}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {pageCount > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            disabled={currentPage === 1}
            onClick={() => setPage(currentPage - 1)}
            className="rounded border px-2.5 py-1 font-semibold cursor-pointer disabled:opacity-50"
            style={fieldColors}
          >
            Önceki
          </button>
          <span>{`Sayfa ${currentPage} / ${pageCount}`}</span>
          <button
            type="button"
            disabled={currentPage === pageCount}
            onClick={() => setPage(currentPage + 1)}
            className="rounded border px-2.5 py-1 font-semibold cursor-pointer disabled:opacity-50"
            style={fieldColors}
          >
            Sonraki
          </button>
        </div>
      )}
    </div>
  );
}

interface ShelfGroup {
  key: string;
  label: string;
  ids: string[];
}

/** Whole units, and the rows inside a unit: shelves whose codes start with the same letters. */
function groupShelves(shelves: ShelfLocationDto[]) {
  const units = new Map<string, ShelfGroup>();
  const rows = new Map<string, ShelfGroup>();
  const add = (
    groups: Map<string, ShelfGroup>,
    key: string,
    label: string,
    id: string,
  ) => {
    const group = groups.get(key) ?? { key, label, ids: [] };
    group.ids.push(id);
    groups.set(key, group);
  };
  for (const { id, code, libraryUnitId, libraryUnitName } of shelves) {
    add(units, `unit:${libraryUnitId}`, libraryUnitName, id);
    const letters = /^[A-Z]+/.exec(code)?.[0];
    if (letters) {
      add(
        rows,
        `row:${libraryUnitId}:${letters}`,
        `${libraryUnitName}: ${letters} sırası`,
        id,
      );
    }
  }
  return {
    units: [...units.values()],
    rows: [...rows.values()].filter((group) => group.ids.length > 1),
  };
}

function GroupSelect({
  shelves,
  onAdd,
}: {
  shelves: ShelfLocationDto[];
  onAdd: (ids: string[]) => void;
}) {
  const [key, setKey] = useState("");
  const { units, rows } = useMemo(() => groupShelves(shelves), [shelves]);
  const chosen = [...units, ...rows].find((group) => group.key === key);
  const option = ({ key, label, ids }: ShelfGroup) => (
    <option key={key} value={key}>
      {`${label} (${ids.length})`}
    </option>
  );

  return (
    <div className="flex items-center gap-2 min-w-0">
      <select
        aria-label="Raf grubu"
        data-testid="shelf-group-select"
        value={chosen?.key ?? ""}
        onChange={(e) => setKey(e.target.value)}
        className="min-w-0 max-w-64 rounded border px-2 py-1 text-xs"
        style={fieldColors}
      >
        <option value="">Birim veya sıra…</option>
        <optgroup label="Birimler">{units.map(option)}</optgroup>
        {rows.length > 0 && (
          <optgroup label="Raf sıraları">{rows.map(option)}</optgroup>
        )}
      </select>
      <button
        type="button"
        disabled={!chosen}
        onClick={() => chosen && onAdd(chosen.ids)}
        data-testid="shelf-group-add"
        className="shrink-0 rounded border px-3 py-1 text-xs font-semibold cursor-pointer disabled:opacity-50"
        style={fieldColors}
      >
        Grubu Seç
      </button>
    </div>
  );
}

function ShelfRow({
  shelf,
  canMutate,
  selected,
  onSelect,
  onToggleActive,
  onSaveLabel,
}: {
  shelf: ShelfLocationDto;
  canMutate: boolean;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onToggleActive: () => void;
  onSaveLabel: (label: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <tr
      data-testid={`shelf-row-${shelf.code}`}
      className="border-t"
      style={{
        borderColor: "var(--border-default)",
        ...(selected ? { backgroundColor: "var(--surface-subtle)" } : {}),
      }}
    >
      {canMutate && (
        <td className="px-3 py-2">
          <input
            type="checkbox"
            aria-label={`${shelf.code} rafını seç`}
            className="h-4 w-4 cursor-pointer"
            checked={selected}
            onChange={(e) => onSelect(e.target.checked)}
          />
        </td>
      )}
      <td className="px-3 py-2">
        <span
          className="rounded px-2 py-0.5 text-xs font-extrabold font-mono"
          style={
            shelf.isActive
              ? {
                  backgroundColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }
              : {
                  backgroundColor: "var(--farabi-surface-subtle)",
                  color: "var(--farabi-text-muted)",
                }
          }
        >
          {shelf.code}
        </span>
      </td>
      <td className="px-3 py-2 text-xs">{shelf.libraryUnitName}</td>
      <td className="px-3 py-2 text-xs">
        {draft !== null ? (
          <div className="flex gap-1.5 items-center">
            <input
              type="text"
              aria-label={`${shelf.code} rafının etiketi`}
              value={draft}
              maxLength={120}
              onChange={(e) => setDraft(e.target.value)}
              className="rounded border px-2 py-1 text-xs"
              style={fieldColors}
            />
            <button
              type="button"
              onClick={() =>
                void onSaveLabel(draft).then((saved) => {
                  if (saved) setDraft(null);
                })
              }
              className="rounded px-2 py-1 text-[11px] font-bold cursor-pointer"
              style={{
                backgroundColor: "var(--farabi-primary)",
                color: "var(--farabi-on-primary)",
              }}
            >
              Kaydet
            </button>
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="rounded border px-2 py-1 text-[11px] cursor-pointer"
              style={{ borderColor: "var(--border-default)" }}
            >
              İptal
            </button>
          </div>
        ) : (
          <span>{shelf.label ?? "—"}</span>
        )}
      </td>
      <td className="px-3 py-2 text-right font-mono text-xs">{shelf.copyCount}</td>
      <td className="px-3 py-2 text-xs font-semibold">
        {canMutate ? (
          <button
            type="button"
            role="switch"
            aria-checked={shelf.isActive}
            aria-label={`${shelf.code} rafı aktif`}
            onClick={onToggleActive}
            className="flex items-center gap-2 rounded py-1 cursor-pointer"
          >
            <span
              aria-hidden="true"
              className="relative block h-5 w-9 shrink-0 rounded-full border"
              style={{
                backgroundColor: shelf.isActive
                  ? "var(--farabi-teal)"
                  : "var(--farabi-surface-subtle)",
                borderColor: shelf.isActive
                  ? "var(--farabi-teal)"
                  : "var(--farabi-text-muted)",
              }}
            >
              <span
                className="absolute top-0.5 h-3.5 w-3.5 rounded-full"
                style={{
                  left: shelf.isActive ? "18px" : "2px",
                  backgroundColor: shelf.isActive
                    ? "var(--farabi-surface)"
                    : "var(--farabi-text-muted)",
                }}
              />
            </span>
            <span className="w-8 text-left">{shelf.isActive ? "Aktif" : "Pasif"}</span>
          </button>
        ) : shelf.isActive ? (
          "Aktif"
        ) : (
          "Pasif"
        )}
      </td>
      {canMutate && (
        <td className="px-3 py-2 text-right">
          <button
            type="button"
            aria-label={`${shelf.code} rafının etiketini düzenle`}
            onClick={() => setDraft(shelf.label ?? "")}
            className="rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer"
            style={{ borderColor: "var(--farabi-border)" }}
          >
            Etiket
          </button>
        </td>
      )}
    </tr>
  );
}
