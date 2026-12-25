import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { LibraryUnitDto, ShelfLocationDto } from "@farabi/shared";
import {
  batchCreateShelvesGrid,
  createShelf,
  downloadShelfStickersPdf,
  listShelves,
  runShelfBulkAction,
  updateShelf,
} from "../lib/inventory-client";
import { DeleteShelvesDialog, EditShelvesDialog } from "./ShelfBulkDialogs";
import { filterShelves, ShelfList, type ShelfFilter } from "./ShelfList";

const ROW_LETTERS = Array.from({ length: 26 }, (_, i) =>
  String.fromCharCode(65 + i),
);

interface ShelvesPanelProps {
  units: LibraryUnitDto[];
  canMutate: boolean;
}

export function ShelvesPanel({ units, canMutate }: ShelvesPanelProps) {
  const [shelves, setShelves] = useState<ShelfLocationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const activeUnits = units.filter((u) => u.isActive);
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [startRow, setStartRow] = useState("A");
  const [endRow, setEndRow] = useState("D");
  const [startCol, setStartCol] = useState(1);
  const [endCol, setEndCol] = useState(4);
  const [labelPrefix, setLabelPrefix] = useState("");
  const [batching, setBatching] = useState(false);

  const [singleCode, setSingleCode] = useState("");
  const [singleLabel, setSingleLabel] = useState("");
  const [creatingSingle, setCreatingSingle] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const [filter, setFilter] = useState<ShelfFilter>("all");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** Shelves whose switch, or a bulk action, is waiting for the server. */
  const pending = useRef(new Set<string>());
  /** Set when shelves may leave the list, and with them the control that has the focus. */
  const keepFocus = useRef(false);

  // Only what is listed can be selected, so nothing out of sight is ever changed.
  const selected = filterShelves(shelves, filter).filter((shelf) =>
    selectedIds.has(shelf.id),
  );

  useLayoutEffect(() => {
    if (!keepFocus.current) return;
    keepFocus.current = false;
    if (document.activeElement === document.body) {
      listRef.current?.focus({ preventScroll: true });
    }
  }, [shelves]);

  useEffect(() => {
    if (!selectedUnitId && activeUnits.length > 0) {
      setSelectedUnitId(activeUnits[0]!.id);
    }
  }, [activeUnits, selectedUnitId]);

  const loadShelves = useCallback(async () => {
    try {
      const res = await listShelves({ includeInactive: true });
      keepFocus.current = true;
      setShelves(res.items);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Fiziksel raflar yüklenemedi.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadShelves();
  }, [loadShelves]);

  const handleBatchCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedUnitId) {
      setErrorMessage("Önce bir kütüphane birimi seçin.");
      return;
    }
    setBatching(true);
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const res = await batchCreateShelvesGrid({
        libraryUnitId: selectedUnitId,
        startRow,
        endRow,
        startCol,
        endCol,
        labelPrefix: labelPrefix.trim() || undefined,
      });
      setFeedbackMessage(
        `${res.createdCount} yeni raf oluşturuldu${res.skippedCount > 0 ? `, ${res.skippedCount} mevcut raf atlandı` : ""}.`,
      );
      setLabelPrefix("");
      await loadShelves();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Toplu raf dizisi oluşturulamadı.",
      );
    } finally {
      setBatching(false);
    }
  };

  const handleSingleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedUnitId) {
      setErrorMessage("Önce bir kütüphane birimi seçin.");
      return;
    }
    setCreatingSingle(true);
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      await createShelf({
        libraryUnitId: selectedUnitId,
        code: singleCode,
        label: singleLabel.trim() || null,
      });
      setSingleCode("");
      setSingleLabel("");
      setFeedbackMessage("Yeni raf eklendi.");
      await loadShelves();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Raf konumu eklenemedi.",
      );
    } finally {
      setCreatingSingle(false);
    }
  };

  const replaceShelf = (updated: ShelfLocationDto) => {
    keepFocus.current = true;
    setShelves((prev) =>
      prev.map((shelf) => (shelf.id === updated.id ? updated : shelf)),
    );
  };

  const handleSaveLabel = async (shelf: ShelfLocationDto, label: string) => {
    setErrorMessage(null);
    try {
      replaceShelf(await updateShelf(shelf.id, { label: label.trim() || null }));
      return true;
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Raf etiketi güncellenemedi.",
      );
      return false;
    }
  };

  const handleToggleActive = async (shelf: ShelfLocationDto) => {
    if (pending.current.has(shelf.id)) return;
    pending.current.add(shelf.id);
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const updated = await updateShelf(shelf.id, { isActive: !shelf.isActive });
      replaceShelf(updated);
      setFeedbackMessage(
        `${updated.code} rafı ${updated.isActive ? "aktife" : "pasife"} alındı.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Raf durumu değiştirilemedi.",
      );
    } finally {
      pending.current.delete(shelf.id);
    }
  };

  const handleBulkStatus = async (action: "activate" | "deactivate") => {
    if (pending.current.has("bulk")) return;
    pending.current.add("bulk");
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const { updatedIds } = await runShelfBulkAction({
        action,
        ids: selected.map((shelf) => shelf.id),
      });
      await loadShelves();
      setFeedbackMessage(
        `${updatedIds.length} raf ${action === "activate" ? "aktife" : "pasife"} alındı.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Rafların durumu değiştirilemedi.",
      );
    } finally {
      pending.current.delete("bulk");
    }
  };

  const handleDialogChanged = (message: string) => {
    setErrorMessage(null);
    setFeedbackMessage(message);
    void loadShelves();
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    setErrorMessage(null);
    try {
      const origin = window.location.origin;
      const { blob, filename } = await downloadShelfStickersPdf({
        baseUrl: origin,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedbackMessage("A4 QR raf etiketi PDF dosyası indirildi.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "QR PDF dosyası indirilemedi.",
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const selectedUnitName =
    activeUnits.find((u) => u.id === selectedUnitId)?.name ?? null;

  return (
    <section
      aria-label="Fiziksel Raflar ve QR Etiketler"
      data-testid="shelves-section"
      className="space-y-4 pt-4 border-t"
      style={{ borderColor: "var(--farabi-border)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold font-editorial tracking-tight">
            Raf Düzeni ve QR Etiketler
          </h2>
          <p className="text-xs mt-0.5" style={{ color: "var(--farabi-text-muted)" }}>
            Birimlere göre A1–D4 raf kodlarını oluşturun, nüshalara atayın ve A4
            QR raf etiketlerini indirin.
          </p>
        </div>

        {canMutate && (
          <button
            type="button"
            onClick={() => void handleDownloadPdf()}
            disabled={downloadingPdf || !shelves.some((s) => s.isActive)}
            data-testid="shelf-stickers-pdf-btn"
            className="farabi-btn-primary rounded px-3.5 py-2 text-xs font-bold cursor-pointer shrink-0"
          >
            {downloadingPdf
              ? "PDF Hazırlanıyor..."
              : "QR Raf Etiketi İndir (A4 PDF)"}
          </button>
        )}
      </div>

      {canMutate && activeUnits.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {/* Batch Grid Generator */}
          <form
            onSubmit={handleBatchCreate}
            className="farabi-sheet p-4 space-y-3"
          >
            <div className="text-sm font-bold">
              Toplu Raf Dizisi Oluştur (A1–D4)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
              <div className="col-span-2 sm:col-span-4">
                <label
                  htmlFor="shelf-unit-select"
                  className="block text-[11px] font-semibold mb-1"
                >
                  Birim
                </label>
                <select
                  id="shelf-unit-select"
                  value={selectedUnitId}
                  onChange={(e) => setSelectedUnitId(e.target.value)}
                  data-testid="shelf-unit-select"
                  className="farabi-input w-full rounded px-2.5 py-1.5 text-xs"
                >
                  {activeUnits.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="shelf-start-row-select"
                  className="block text-[11px] font-semibold mb-1"
                >
                  Başlangıç Harfi
                </label>
                <select
                  id="shelf-start-row-select"
                  value={startRow}
                  onChange={(e) => setStartRow(e.target.value)}
                  data-testid="shelf-start-row-select"
                  className="farabi-input w-full rounded px-2 py-1.5 text-xs"
                >
                  {ROW_LETTERS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="shelf-end-row-select"
                  className="block text-[11px] font-semibold mb-1"
                >
                  Bitiş Harfi
                </label>
                <select
                  id="shelf-end-row-select"
                  value={endRow}
                  onChange={(e) => setEndRow(e.target.value)}
                  data-testid="shelf-end-row-select"
                  className="farabi-input w-full rounded px-2 py-1.5 text-xs"
                >
                  {ROW_LETTERS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="shelf-start-col-input"
                  className="block text-[11px] font-semibold mb-1"
                >
                  İlk No
                </label>
                <input
                  id="shelf-start-col-input"
                  type="number"
                  min={1}
                  max={20}
                  value={startCol}
                  onChange={(e) => setStartCol(Number(e.target.value) || 1)}
                  data-testid="shelf-start-col-input"
                  className="farabi-input w-full rounded px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="shelf-end-col-input"
                  className="block text-[11px] font-semibold mb-1"
                >
                  Son No
                </label>
                <input
                  id="shelf-end-col-input"
                  type="number"
                  min={1}
                  max={20}
                  value={endCol}
                  onChange={(e) => setEndCol(Number(e.target.value) || 4)}
                  data-testid="shelf-end-col-input"
                  className="farabi-input w-full rounded px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <input
                type="text"
                aria-label="Etiket öneki (isteğe bağlı)"
                value={labelPrefix}
                onChange={(e) => setLabelPrefix(e.target.value)}
                placeholder="İsteğe bağlı etiket öneki (örn. Edebiyat)"
                className="farabi-input flex-1 min-w-40 rounded px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={batching}
                data-testid="shelf-batch-submit"
                className="farabi-btn-primary rounded px-3.5 py-1.5 text-xs font-bold cursor-pointer"
              >
                {batching ? "Oluşturuluyor..." : "Raf Dizisi Oluştur"}
              </button>
            </div>
          </form>

          {/* Single Shelf Quick Add */}
          <form
            onSubmit={handleSingleCreate}
            className="farabi-sheet p-4 flex flex-col justify-between gap-3"
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-sm font-bold">Tekil Raf Ekle</div>
                {selectedUnitName && (
                  <span
                    className="text-[11px]"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Birim: {selectedUnitName}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="shelf-single-code-input"
                    className="block text-[11px] font-semibold mb-1"
                  >
                    Raf Kodu *
                  </label>
                  <input
                    id="shelf-single-code-input"
                    type="text"
                    required
                    value={singleCode}
                    onChange={(e) => setSingleCode(e.target.value.toUpperCase())}
                    placeholder="Örn. TARIH-1 veya C3"
                    data-testid="shelf-single-code-input"
                    className="farabi-input w-full rounded px-2.5 py-1.5 text-xs font-mono uppercase tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="shelf-single-label-input"
                    className="block text-[11px] font-semibold mb-1"
                  >
                    Bölüm / Konu Etiketi
                  </label>
                  <input
                    id="shelf-single-label-input"
                    type="text"
                    value={singleLabel}
                    onChange={(e) => setSingleLabel(e.target.value)}
                    placeholder="Örn. Türk Edebiyatı"
                    data-testid="shelf-single-label-input"
                    className="farabi-input w-full rounded px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={creatingSingle}
                data-testid="shelf-single-submit"
                className="farabi-btn-secondary rounded px-3.5 py-1.5 text-xs font-bold cursor-pointer"
              >
                {creatingSingle ? "Ekleniyor..." : "+ Raf Ekle"}
              </button>
            </div>
          </form>
        </div>
      )}

      <ShelfList
        shelves={shelves}
        loading={loading}
        canMutate={canMutate}
        filter={filter}
        selectedIds={selectedIds}
        listRef={listRef}
        onFilterChange={(next) => {
          setFilter(next);
          setSelectedIds(new Set());
        }}
        onSelectionChange={setSelectedIds}
        onToggleActive={(shelf) => void handleToggleActive(shelf)}
        onSaveLabel={handleSaveLabel}
      />

      {/* Stays at the bottom of the screen, so messages and actions are in sight in a long list. */}
      <div className="sticky bottom-0 z-20 space-y-2">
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

        {feedbackMessage && (
          <div
            className="flex items-center justify-between gap-3 rounded border p-3 text-sm font-medium"
            style={{
              backgroundColor: "var(--farabi-teal-soft)",
              borderColor: "var(--farabi-teal)",
              color: "var(--farabi-teal-text)",
            }}
          >
            <span role="status" data-testid="shelves-feedback">
              {feedbackMessage}
            </span>
            <button
              type="button"
              aria-label="Bildirimi kapat"
              onClick={() => setFeedbackMessage(null)}
              className="shrink-0 rounded px-2 font-bold cursor-pointer"
            >
              ×
            </button>
          </div>
        )}

        {canMutate && selected.length > 0 && (
          <div
            role="group"
            aria-label="Seçili raflar için işlemler"
            data-testid="shelf-bulk-bar"
            className="flex flex-wrap items-center gap-2 rounded-md border-2 px-3 py-2.5 text-xs"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-primary)",
            }}
          >
            <span role="status" className="mr-auto text-sm font-bold tabular-nums">
              {`${selected.length} raf seçili`}
            </span>
            <BulkButton
              testId="shelf-bulk-activate"
              onClick={() => void handleBulkStatus("activate")}
            >
              Aktife Al
            </BulkButton>
            <BulkButton
              testId="shelf-bulk-deactivate"
              onClick={() => void handleBulkStatus("deactivate")}
            >
              Pasife Al
            </BulkButton>
            <BulkButton testId="shelf-bulk-edit" onClick={() => setDialog("edit")}>
              Toplu Düzenle
            </BulkButton>
            <BulkButton
              testId="shelf-bulk-delete"
              danger
              onClick={() => setDialog("delete")}
            >
              Sil
            </BulkButton>
            <BulkButton
              testId="shelf-bulk-clear"
              onClick={() => {
                setSelectedIds(new Set());
                listRef.current?.focus({ preventScroll: true });
              }}
            >
              Seçimi Kaldır
            </BulkButton>
          </div>
        )}
      </div>

      {dialog === "edit" && (
        <EditShelvesDialog
          shelves={selected}
          units={activeUnits}
          returnFocusRef={listRef}
          onClose={() => setDialog(null)}
          onChanged={handleDialogChanged}
        />
      )}
      {dialog === "delete" && (
        <DeleteShelvesDialog
          shelves={selected}
          returnFocusRef={listRef}
          onClose={() => setDialog(null)}
          onChanged={handleDialogChanged}
        />
      )}
    </section>
  );
}

function BulkButton({
  testId,
  danger = false,
  onClick,
  children,
}: {
  testId: string;
  danger?: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={`${danger ? "farabi-btn-danger" : "farabi-btn-secondary"} rounded px-3 py-1.5 font-bold cursor-pointer`}
    >
      {children}
    </button>
  );
}
