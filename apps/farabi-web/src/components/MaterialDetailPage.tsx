import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  COPY_CONDITION_LABELS_TR,
  COPY_LOAN_STATUS_LABELS_TR,
  MATERIAL_TYPE_LABELS_TR,
  READING_SHELVES,
  READING_SHELF_ACTION_LABELS_TR,
  type LibraryUnitDto,
  type MaterialDetailDto,
  type ReadingShelf,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { createReservation } from "../lib/circulation-client";
import {
  createCopy,
  deleteCopy,
  deleteMaterial,
  getMaterialDetail,
  listUnits,
} from "../lib/inventory-client";
import {
  createReadingEntry,
  fetchReadingEntries,
} from "../lib/reading-api";
import { BookCover } from "./BookCover";
import {
  downloadLabelsPdf,
  triggerBrowserDownload,
} from "../lib/transfer-client";

interface MaterialDetailPageProps {
  schoolMaterialId: string;
  isDeskRole: boolean;
  canMutate: boolean;
  isStudent?: boolean;
  onBack: () => void;
}

export default function MaterialDetailPage({
  schoolMaterialId,
  isDeskRole,
  canMutate,
  isStudent = false,
  onBack,
}: MaterialDetailPageProps) {
  const [material, setMaterial] = useState<MaterialDetailDto | null>(null);
  const [units, setUnits] = useState<LibraryUnitDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [reserving, setReserving] = useState(false);
  const [downloadingLabels, setDownloadingLabels] = useState(false);
  const [currentShelf, setCurrentShelf] = useState<ReadingShelf | "">("");
  const [savingShelf, setSavingShelf] = useState(false);

  // Add Copy form state
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [assetNumberInput, setAssetNumberInput] = useState("");
  const [notesInput, setNotesInput] = useState("");
  const [submittingCopy, setSubmittingCopy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const detail = await getMaterialDetail(schoolMaterialId);
      setMaterial(detail);

      if (isStudent) {
        try {
          const entriesResp = await fetchReadingEntries("all");
          const found = entriesResp.items.find(
            (e) => e.schoolMaterialId === schoolMaterialId,
          );
          setCurrentShelf(found?.shelf ?? "");
        } catch {
          // Non-fatal: student can still view material detail
        }
      }

      if (canMutate) {
        const unitsResp = await listUnits();
        const activeUnits = unitsResp.items.filter((u) => u.isActive);
        setUnits(activeUnits);
        setSelectedUnitId((current) =>
          current && activeUnits.some((u) => u.id === current)
            ? current
            : (activeUnits[0]?.id ?? ""),
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Materyal bilgileri yüklenemedi.",
      );
    } finally {
      setLoading(false);
    }
  }, [schoolMaterialId, canMutate, isStudent]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAddCopy = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedUnitId) {
      setActionError("Lütfen bir kütüphane birimi seçin.");
      return;
    }
    setSubmittingCopy(true);
    setActionError(null);
    try {
      await createCopy({
        schoolMaterialId,
        unitId: selectedUnitId,
        assetNumber: assetNumberInput.trim() || undefined,
        notes: notesInput.trim() || undefined,
      });
      setAssetNumberInput("");
      setNotesInput("");
      await loadData();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Nüsha eklenemedi.",
      );
    } finally {
      setSubmittingCopy(false);
    }
  };

  const handleSoftDeleteCopy = async (copyId: string) => {
    setActionError(null);
    try {
      await deleteCopy(copyId);
      await loadData();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Nüsha pasife alınamadı.",
      );
    }
  };

  const handleDeleteMaterial = async () => {
    setActionError(null);
    setActionSuccess(null);
    try {
      await deleteMaterial(schoolMaterialId);
      onBack();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Materyal silinemedi.",
      );
    }
  };

  const handleReserve = async () => {
    setReserving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const result = await createReservation({ schoolMaterialId });
      setActionSuccess(
        `Rezervasyon sırasına eklendiniz (Sıra: #${result.reservation.queuePosition}). Kitap iade edildiğinde sizin için ayrılacaktır.`,
      );
    } catch (err) {
      setActionError(formatApiError(err, "Rezervasyon oluşturulamadı."));
    } finally {
      setReserving(false);
    }
  };

  const handleShelfChange = async (nextShelf: ReadingShelf) => {
    setSavingShelf(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await createReadingEntry({
        schoolMaterialId,
        shelf: nextShelf,
      });
      setCurrentShelf(nextShelf);
      setActionSuccess(
        `Kitap "${READING_SHELF_ACTION_LABELS_TR[nextShelf]}" rafına eklendi.`,
      );
    } catch (err) {
      setActionError(formatApiError(err, "Raf seçimi kaydedilemedi."));
    } finally {
      setSavingShelf(false);
    }
  };

  const handleDownloadMaterialLabels = async () => {
    setDownloadingLabels(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const file = await downloadLabelsPdf({
        schoolMaterialId,
        layout: "a4_3x8",
        includeSpineLabel: true,
      });
      triggerBrowserDownload(file);
      setActionSuccess(`"${file.filename}" etiket PDF dosyası indirildi.`);
    } catch (err) {
      setActionError(formatApiError(err, "Etiket PDF dosyası indirilemedi."));
    } finally {
      setDownloadingLabels(false);
    }
  };

  if (loading) {
    return (
      <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
        Materyal detayları yükleniyor...
      </p>
    );
  }

  if (errorMessage || !material) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded border px-3 py-1 text-xs font-semibold cursor-pointer"
          style={{
            backgroundColor: "var(--surface-page)",
            borderColor: "var(--border-default)",
            color: "var(--text-primary)",
          }}
        >
          ← Kataloğa Dön
        </button>
        <div
          role="alert"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {errorMessage ?? "Materyal bulunamadı."}
        </div>
      </div>
    );
  }

  return (
    <section aria-label="Materyal Detayı" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          data-testid="back-to-catalog"
          className="rounded border px-3 py-2 sm:py-1 text-xs font-semibold cursor-pointer min-h-[44px] sm:min-h-0"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-text)",
          }}
        >
          ← Kataloğa Dön
        </button>
        {canMutate && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadMaterialLabels}
              disabled={downloadingLabels || material.totalCopies === 0}
              data-testid="material-labels-pdf-button"
              className="rounded border px-3 py-1 text-xs font-semibold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--surface-page)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            >
              {downloadingLabels ? "PDF Hazırlanıyor..." : "Etiket PDF İndir"}
            </button>
            <button
              type="button"
              onClick={handleDeleteMaterial}
              data-testid="delete-material-button"
              className="rounded border px-3 py-1 text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: "var(--alert-bg)",
                borderColor: "var(--alert-border)",
                color: "var(--alert-fg)",
              }}
            >
              Materyali Pasife Al
            </button>
          </div>
        )}
      </div>

      {actionSuccess && (
        <div
          role="status"
          data-testid="material-action-success"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--success-bg)",
            borderColor: "var(--success-border)",
            color: "var(--success-fg)",
          }}
        >
          {actionSuccess}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {actionError}
        </div>
      )}

      {/* Bibliographic Metadata Card (Material != Copy) */}
      {(() => {
        const hasAvailable = material.availableCopies > 0;
        return (
          <div
            className="rounded-lg border p-4 sm:p-5"
            style={{
              backgroundColor: "var(--farabi-surface-subtle)",
              borderColor: "var(--farabi-border)",
            }}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <BookCover
                  title={material.title}
                  author={material.author}
                  deweyCode={material.deweyCode}
                  materialType={material.materialType}
                  size="lg"
                />
                <div className="min-w-0">
                  <p
                    className="text-[11px] font-bold uppercase tracking-wider mb-1"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Bibliyografik Kayıt
                  </p>
                  <h1
                    className="font-editorial text-xl sm:text-2xl font-bold leading-snug break-words"
                    data-testid="material-detail-title"
                  >
                    {material.title}
                  </h1>
                  <p
                    className="text-sm mt-1"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {material.author ?? "Yazar belirtilmemiş"}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <span
                  data-testid="material-copy-count"
                  className="rounded px-2.5 py-1 text-xs font-bold tabular-nums"
                  style={{
                    backgroundColor: "var(--farabi-primary-soft)",
                    color: "var(--farabi-primary-text)",
                  }}
                >
                  {material.totalCopies} Nüsha
                </span>
                <span
                  className="rounded px-2.5 py-1 text-xs font-bold tabular-nums"
                  style={
                    hasAvailable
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
                  Müsait: {material.availableCopies}/{material.totalCopies}
                </span>
              </div>
            </div>

            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-xs">
              <div>
                <dt style={{ color: "var(--farabi-text-muted)" }}>ISBN-13</dt>
                <dd className="font-semibold font-mono tabular-nums mt-0.5">
                  {material.isbn ?? "—"}
                </dd>
              </div>
              <div>
                <dt style={{ color: "var(--farabi-text-muted)" }}>Tür</dt>
                <dd className="font-semibold mt-0.5">
                  {MATERIAL_TYPE_LABELS_TR[material.materialType]}
                </dd>
              </div>
              <div>
                <dt style={{ color: "var(--farabi-text-muted)" }}>
                  Yayınevi / Yıl
                </dt>
                <dd className="font-semibold tabular-nums mt-0.5">
                  {material.publisher ?? "—"}
                  {material.publicationYear
                    ? ` (${material.publicationYear})`
                    : ""}
                </dd>
              </div>
              <div>
                <dt style={{ color: "var(--farabi-text-muted)" }}>
                  Ödünç Durumu
                </dt>
                <dd className="font-semibold mt-0.5">
                  {material.isLoanable
                    ? "Ödünç Verilebilir"
                    : "Ödünç Verilmez"}
                </dd>
              </div>
              {material.pageCount != null && (
                <div>
                  <dt style={{ color: "var(--farabi-text-muted)" }}>
                    Sayfa Sayısı
                  </dt>
                  <dd className="font-semibold tabular-nums mt-0.5">
                    {material.pageCount}
                  </dd>
                </div>
              )}
            </dl>

            {isStudent && (
              <div
                className="mt-4 pt-3 border-t flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5"
                style={{ borderColor: "var(--farabi-border)" }}
              >
                <label
                  htmlFor="student-material-shelf"
                  className="text-xs font-semibold"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Kitaplığıma Ekle / Rafı Değiştir
                </label>
                <select
                  id="student-material-shelf"
                  data-testid="student-material-shelf-select"
                  disabled={savingShelf}
                  value={currentShelf}
                  onChange={(e) => {
                    const next = e.target.value as ReadingShelf | "";
                    if (next) void handleShelfChange(next);
                  }}
                  className="rounded border px-3 py-2 sm:py-1.5 text-sm font-semibold min-h-[44px] sm:min-h-0"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <option value="">Raf seçin...</option>
                  {READING_SHELVES.map((shelf) => (
                    <option key={shelf} value={shelf}>
                      {READING_SHELF_ACTION_LABELS_TR[shelf]}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isStudent && material.isLoanable && material.availableCopies === 0 && (
              <div
                className="mt-4 pt-3 border-t flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3"
                style={{ borderColor: "var(--farabi-border)" }}
              >
                <p
                  className="text-xs"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Şu anda tüm nüshalar ödünçtedir. Sıraya girerek kitap iade
                  edildiğinde öncelikli olarak teslim alabilirsiniz.
                </p>
                <button
                  type="button"
                  disabled={reserving}
                  onClick={handleReserve}
                  data-testid="student-reserve-button"
                  className="rounded px-4 py-2.5 sm:py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60 min-h-[44px] sm:min-h-0"
                  style={{
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }}
                >
                  {reserving ? "İşleniyor..." : "Sıraya Gir (Rezerve Et)"}
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* Physical Copies Section (Desk roles only) */}
      {isDeskRole && (
        <div className="space-y-4">
          <h2 className="text-base font-bold">Fiziksel Nüshalar</h2>

          {canMutate && (
            <form
              onSubmit={handleAddCopy}
              data-testid="add-copy-form"
              className="rounded border p-4 space-y-3"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-default)",
              }}
            >
              <h3 className="text-sm font-bold">+ Yeni Nüsha Ekle</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Kütüphane Birimi *
                  </label>
                  <select
                    required
                    value={selectedUnitId}
                    onChange={(e) => setSelectedUnitId(e.target.value)}
                    data-testid="copy-unit-select"
                    className="w-full rounded border px-3 py-1.5 text-sm"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  >
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Demirbaş Numarası (Opsiyonel)
                  </label>
                  <input
                    type="text"
                    value={assetNumberInput}
                    onChange={(e) => setAssetNumberInput(e.target.value)}
                    placeholder="Boş bırakılırsa otomatik üretilir"
                    data-testid="copy-asset-input"
                    className="w-full rounded border px-3 py-1.5 text-sm"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Notlar
                  </label>
                  <input
                    type="text"
                    value={notesInput}
                    onChange={(e) => setNotesInput(e.target.value)}
                    data-testid="copy-notes-input"
                    className="w-full rounded border px-3 py-1.5 text-sm"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submittingCopy || units.length === 0}
                data-testid="add-copy-submit"
                className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--brand-bg)",
                  color: "var(--brand-fg)",
                }}
              >
                {submittingCopy ? "Ekleniyor..." : "Nüsha Ekle"}
              </button>
            </form>
          )}

          <div
            className="overflow-x-auto rounded border"
            style={{ borderColor: "var(--border-default)" }}
          >
            <table
              data-testid="copies-table"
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
                  <th className="px-3 py-2 font-bold">Demirbaş</th>
                  <th className="px-3 py-2 font-bold">Birim</th>
                  <th className="px-3 py-2 font-bold">Ödünç Durumu</th>
                  <th className="px-3 py-2 font-bold">Kondisyon</th>
                  {canMutate && (
                    <th className="px-3 py-2 font-bold text-right">İşlem</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {!material.copies || material.copies.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canMutate ? 5 : 4}
                      className="px-3 py-5 text-center text-sm"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      Bu materyale ait henüz fiziksel nüsha eklenmemiş.
                    </td>
                  </tr>
                ) : (
                  material.copies.map((copy) => (
                    <tr
                      key={copy.id}
                      className="border-t"
                      style={{ borderColor: "var(--border-default)" }}
                    >
                      <td className="px-3 py-2 font-mono font-semibold">
                        {copy.assetNumber}
                      </td>
                      <td className="px-3 py-2">{copy.unitName}</td>
                      <td className="px-3 py-2">
                        {COPY_LOAN_STATUS_LABELS_TR[copy.loanStatus]}
                      </td>
                      <td className="px-3 py-2">
                        {COPY_CONDITION_LABELS_TR[copy.condition]}
                      </td>
                      {canMutate && (
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleSoftDeleteCopy(copy.id)}
                            className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                            style={{
                              backgroundColor: "var(--surface-page)",
                              borderColor: "var(--border-default)",
                              color: "var(--text-primary)",
                            }}
                          >
                            Pasife Al
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
