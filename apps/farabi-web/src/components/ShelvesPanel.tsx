import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { LibraryUnitDto, ShelfLocationDto } from "@farabi/shared";
import {
  batchCreateShelvesGrid,
  createShelf,
  downloadShelfStickersPdf,
  listShelves,
  updateShelf,
} from "../lib/inventory-client";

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

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");

  useEffect(() => {
    if (!selectedUnitId && activeUnits.length > 0) {
      setSelectedUnitId(activeUnits[0]!.id);
    }
  }, [activeUnits, selectedUnitId]);

  const loadShelves = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await listShelves({ includeInactive: false });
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

  const handleSaveLabel = async (shelfId: string) => {
    setErrorMessage(null);
    try {
      await updateShelf(shelfId, { label: editingLabel.trim() || null });
      setEditingId(null);
      setEditingLabel("");
      await loadShelves();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Raf etiketi güncellenemedi.",
      );
    }
  };

  const handleDeactivate = async (shelf: ShelfLocationDto) => {
    setErrorMessage(null);
    try {
      await updateShelf(shelf.id, { isActive: false });
      await loadShelves();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Raf pasife alınamadı.",
      );
    }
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
      setFeedbackMessage("A4 Raf QR Sticker PDF dosyası indirildi.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "QR PDF dosyası indirilemedi.",
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <section
      aria-label="Fiziksel Raflar ve QR Etiketler"
      data-testid="shelves-section"
      className="space-y-4 pt-4 border-t"
      style={{ borderColor: "var(--border-default)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">
            Fiziksel Raflar & QR Etiketler (D&amp;R Sistemi)
          </h2>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            A1–D4 tarzı raf kodlarını tek tıkla oluşturun, kitap nüshalarına
            atayın ve taranabilir A4 QR raf etiketlerini yazdırın.
          </p>
        </div>

        {canMutate && (
          <button
            type="button"
            onClick={() => void handleDownloadPdf()}
            disabled={downloadingPdf || shelves.length === 0}
            data-testid="shelf-stickers-pdf-btn"
            className="rounded px-3.5 py-2 text-xs font-bold cursor-pointer disabled:opacity-60 shrink-0"
            style={{
              backgroundColor: "var(--farabi-primary)",
              color: "var(--farabi-on-primary)",
            }}
          >
            {downloadingPdf
              ? "PDF Hazırlanıyor..."
              : "Raf QR Sticker PDF İndir (A4)"}
          </button>
        )}
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {feedbackMessage && (
        <div
          role="status"
          className="rounded border p-3 text-sm font-medium"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-teal-text)",
          }}
        >
          {feedbackMessage}
        </div>
      )}

      {canMutate && activeUnits.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Batch Grid Generator */}
          <form
            onSubmit={handleBatchCreate}
            className="rounded border p-4 space-y-3"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-default)",
            }}
          >
            <div className="text-sm font-bold">
              Toplu Raf Dizisi Oluştur (A1–D4)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
              <div className="col-span-2 sm:col-span-2">
                <label className="block text-[11px] font-semibold mb-1">
                  Birim
                </label>
                <select
                  value={selectedUnitId}
                  onChange={(e) => setSelectedUnitId(e.target.value)}
                  data-testid="shelf-unit-select"
                  className="w-full rounded border px-2.5 py-1.5 text-xs"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                >
                  {activeUnits.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Başlangıç Harf
                </label>
                <select
                  value={startRow}
                  onChange={(e) => setStartRow(e.target.value)}
                  data-testid="shelf-start-row-select"
                  className="w-full rounded border px-2 py-1.5 text-xs"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                >
                  {ROW_LETTERS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Bitiş Harf
                </label>
                <select
                  value={endRow}
                  onChange={(e) => setEndRow(e.target.value)}
                  data-testid="shelf-end-row-select"
                  className="w-full rounded border px-2 py-1.5 text-xs"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                >
                  {ROW_LETTERS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-1">
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold mb-1">
                    Min
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={startCol}
                    onChange={(e) => setStartCol(Number(e.target.value) || 1)}
                    data-testid="shelf-start-col-input"
                    className="w-full rounded border px-1.5 py-1.5 text-xs"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  />
                </div>
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold mb-1">
                    Max
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={endCol}
                    onChange={(e) => setEndCol(Number(e.target.value) || 4)}
                    data-testid="shelf-end-col-input"
                    className="w-full rounded border px-1.5 py-1.5 text-xs"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <input
                type="text"
                value={labelPrefix}
                onChange={(e) => setLabelPrefix(e.target.value)}
                placeholder="Opsiyonel etiket öneki (ör. Edebiyat)"
                className="flex-1 min-w-40 rounded border px-2.5 py-1.5 text-xs"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
              <button
                type="submit"
                disabled={batching}
                data-testid="shelf-batch-submit"
                className="rounded px-3.5 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--brand-bg)",
                  color: "var(--brand-fg)",
                }}
              >
                {batching ? "Oluşturuluyor..." : "Raf Dizisi Oluştur"}
              </button>
            </div>
          </form>

          {/* Single Shelf Quick Add */}
          <form
            onSubmit={handleSingleCreate}
            className="rounded border p-4 space-y-3"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-default)",
            }}
          >
            <div className="text-sm font-bold">Tekil Raf Ekle</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Raf Kodu *
                </label>
                <input
                  type="text"
                  required
                  value={singleCode}
                  onChange={(e) => setSingleCode(e.target.value.toUpperCase())}
                  placeholder="Örn. TARIH-1 veya C3"
                  data-testid="shelf-single-code-input"
                  className="w-full rounded border px-2.5 py-1.5 text-xs font-mono uppercase"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Bölüm / Konu Etiketi
                </label>
                <input
                  type="text"
                  value={singleLabel}
                  onChange={(e) => setSingleLabel(e.target.value)}
                  placeholder="Örn. Türk Edebiyatı"
                  data-testid="shelf-single-label-input"
                  className="w-full rounded border px-2.5 py-1.5 text-xs"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={creatingSingle}
                data-testid="shelf-single-submit"
                className="rounded border px-3.5 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                {creatingSingle ? "Ekleniyor..." : "+ Raf Ekle"}
              </button>
            </div>
          </form>
        </div>
      )}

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
              <th className="px-3 py-2 font-bold">Raf Kodu</th>
              <th className="px-3 py-2 font-bold">Birim</th>
              <th className="px-3 py-2 font-bold">Konu / Etiket</th>
              <th className="px-3 py-2 font-bold text-right">Nüsha</th>
              {canMutate && (
                <th className="px-3 py-2 font-bold text-right">İşlem</th>
              )}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={canMutate ? 5 : 4}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Raflar yükleniyor...
                </td>
              </tr>
            ) : shelves.length === 0 ? (
              <tr>
                <td
                  colSpan={canMutate ? 5 : 4}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Henüz fiziksel raf oluşturulmadı. Yukarıdan A1–D4 raf dizisi
                  oluşturabilirsiniz.
                </td>
              </tr>
            ) : (
              shelves.map((shelf) => (
                <tr
                  key={shelf.id}
                  className="border-t"
                  style={{ borderColor: "var(--border-default)" }}
                >
                  <td className="px-3 py-2">
                    <span
                      className="rounded px-2 py-0.5 text-xs font-extrabold font-mono"
                      style={{
                        backgroundColor: "var(--farabi-primary)",
                        color: "var(--farabi-on-primary)",
                      }}
                    >
                      {shelf.code}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-xs">{shelf.libraryUnitName}</td>
                  <td className="px-3 py-2 text-xs">
                    {editingId === shelf.id ? (
                      <div className="flex gap-1.5 items-center">
                        <input
                          type="text"
                          value={editingLabel}
                          onChange={(e) => setEditingLabel(e.target.value)}
                          className="rounded border px-2 py-1 text-xs"
                          style={{
                            backgroundColor: "var(--surface-card)",
                            borderColor: "var(--border-default)",
                            color: "var(--text-primary)",
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveLabel(shelf.id)}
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
                          onClick={() => setEditingId(null)}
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
                  <td className="px-3 py-2 text-right font-mono text-xs">
                    {shelf.copyCount}
                  </td>
                  {canMutate && (
                    <td className="px-3 py-2 text-right">
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(shelf.id);
                            setEditingLabel(shelf.label ?? "");
                          }}
                          className="rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer"
                          style={{ borderColor: "var(--farabi-border)" }}
                        >
                          Etiket
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeactivate(shelf)}
                          className="rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer"
                          style={{ borderColor: "var(--farabi-border)" }}
                        >
                          Pasife Al
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
