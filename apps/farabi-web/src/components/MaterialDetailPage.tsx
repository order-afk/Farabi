import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  COPY_CONDITION_LABELS_TR,
  COPY_LOAN_STATUS_LABELS_TR,
  MATERIAL_TYPE_LABELS_TR,
  READING_SHELVES,
  READING_SHELF_ACTION_LABELS_TR,
  type LibraryUnitDto,
  type MaterialDetailDto,
  type ReadingShelf,
  type ShelfLocationDto,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { createReservation } from "../lib/circulation-client";
import { compressBookCoverFile } from "../lib/image-compress";
import {
  createCopy,
  deleteCopy,
  deleteMaterial,
  deleteMaterialCover,
  fetchMaterialCoverByIsbn,
  getMaterialDetail,
  listShelves,
  listUnits,
  updateCopy,
  uploadMaterialCover,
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
import { materialCoverUrl } from "../lib/cover-url";

/** Uploading and removing both keep the server from changing the cover later. */
const COVER_BY_STAFF = { status: "manual", source: null, queued: false } as const;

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
  const [shelves, setShelves] = useState<ShelfLocationDto[]>([]);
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
  const [selectedShelfId, setSelectedShelfId] = useState("");
  const [assetNumberInput, setAssetNumberInput] = useState("");
  const [notesInput, setNotesInput] = useState("");
  const [donorNoteInput, setDonorNoteInput] = useState("");
  const [submittingCopy, setSubmittingCopy] = useState(false);

  // Restoring a lost copy
  const [restoringCopyId, setRestoringCopyId] = useState<string | null>(null);
  const actionResultRef = useRef<HTMLDivElement>(null);

  // Book cover upload state
  const [savingCover, setSavingCover] = useState(false);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);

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
        const [unitsResp, shelvesResp] = await Promise.all([
          listUnits(),
          listShelves({ includeInactive: false }),
        ]);
        const activeUnits = unitsResp.items.filter((u) => u.isActive);
        setUnits(activeUnits);
        setShelves(shelvesResp.items);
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
        shelfLocationId: selectedShelfId || null,
        assetNumber: assetNumberInput.trim() || undefined,
        notes: notesInput.trim() || undefined,
        donorNote: donorNoteInput.trim() || undefined,
      });
      setAssetNumberInput("");
      setSelectedShelfId("");
      setNotesInput("");
      setDonorNoteInput("");
      await loadData();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Nüsha eklenemedi.",
      );
    } finally {
      setSubmittingCopy(false);
    }
  };

  const handleCopyShelfChange = async (
    copyId: string,
    shelfLocationId: string,
  ) => {
    setActionError(null);
    try {
      await updateCopy(copyId, { shelfLocationId: shelfLocationId || null });
      await loadData();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Raf konumu güncellenemedi.",
      );
    }
  };

  const handleCoverFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setSavingCover(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const compressed = await compressBookCoverFile(file);
      const res = await uploadMaterialCover(schoolMaterialId, compressed);
      setMaterial((prev) =>
        prev ? { ...prev, ...res, coverOrigin: COVER_BY_STAFF } : prev,
      );
      setActionSuccess("Kitap kapağı güncellendi.");
    } catch (err) {
      setActionError(formatApiError(err, "Kitap kapağı yüklenemedi."));
    } finally {
      setSavingCover(false);
    }
  };

  const handleRemoveCover = async () => {
    setSavingCover(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await deleteMaterialCover(schoolMaterialId);
      setMaterial((prev) =>
        prev ? { ...prev, ...res, coverOrigin: COVER_BY_STAFF } : prev,
      );
      setActionSuccess("Kitap kapağı kaldırıldı.");
    } catch (err) {
      setActionError(formatApiError(err, "Kitap kapağı kaldırılamadı."));
    } finally {
      setSavingCover(false);
    }
  };

  const handleFetchCoverByIsbn = async () => {
    setSavingCover(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetchMaterialCoverByIsbn(schoolMaterialId);
      setMaterial((prev) =>
        prev
          ? {
              ...prev,
              ...res,
              coverOrigin: { status: "fetched", source: null, queued: false },
            }
          : prev,
      );
      setActionSuccess("ISBN üzerinden kitap kapağı getirildi ve kaydedildi.");
    } catch (err) {
      setActionError(
        formatApiError(err, "ISBN üzerinden kapak getirilemedi."),
      );
    } finally {
      setSavingCover(false);
    }
  };

  const handleCopyFound = async (copyId: string, assetNumber: string) => {
    setRestoringCopyId(copyId);
    setActionError(null);
    setActionSuccess(null);
    let success: string | null = null;
    let failure: string | null = null;
    try {
      const copy = await updateCopy(copyId, { loanStatus: "available" });
      success =
        copy.loanStatus === "reserved"
          ? `${assetNumber} bulundu ve sıradaki öğrenci için ayrıldı.`
          : `${assetNumber} bulundu ve kayıp durumundan çıkarıldı.`;
    } catch (err) {
      failure = formatApiError(err, "Nüsha kayıp durumundan çıkarılamadı.");
    }
    // After a refusal too: a colleague may have restored the copy first.
    const latest = await getMaterialDetail(schoolMaterialId).catch(() => null);
    flushSync(() => {
      if (latest) setMaterial(latest);
      setActionSuccess(success);
      setActionError(failure);
      setRestoringCopyId(null);
    });
    // The button is gone with the lost status, and the message is far above a long list.
    actionResultRef.current?.focus();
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
          ref={actionResultRef}
          tabIndex={-1}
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
          ref={actionResultRef}
          tabIndex={-1}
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
        const donatedCopyCount = (material.copies ?? []).filter(
          (c) => Boolean(c.donorNote && c.donorNote.trim().length > 0),
        ).length;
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
                <div className="flex flex-col items-center gap-2 shrink-0">
                  <BookCover
                    title={material.title}
                    author={material.author}
                    deweyCode={material.deweyCode}
                    materialType={material.materialType}
                    coverUrl={materialCoverUrl(
                      material.schoolMaterialId,
                      material,
                    )}
                    size="lg"
                  />
                  {canMutate && (
                    <div className="flex flex-col items-center gap-1 w-32">
                      <input
                        ref={coverFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        data-testid="material-cover-upload-input"
                        onChange={handleCoverFileChange}
                        className="sr-only"
                      />
                      <button
                        type="button"
                        disabled={savingCover}
                        onClick={() => coverFileInputRef.current?.click()}
                        data-testid="material-cover-upload-button"
                        className="w-full rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                        style={{
                          backgroundColor: "var(--farabi-surface)",
                          borderColor: "var(--farabi-border)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        {savingCover ? "Kaydediliyor..." : "Kapak Yükle"}
                      </button>
                      <button
                        type="button"
                        disabled={savingCover || !material.isbn}
                        title={
                          material.isbn
                            ? "ISBN ile internette bulunan kapağı indirip yerel olarak kaydeder."
                            : "Bu materyalde kayıtlı ISBN kodu yok."
                        }
                        onClick={() => void handleFetchCoverByIsbn()}
                        data-testid="material-cover-fetch-isbn-btn"
                        className="w-full rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        style={{
                          backgroundColor: "var(--farabi-primary-soft)",
                          borderColor: "var(--farabi-primary)",
                          color: "var(--farabi-primary-text)",
                        }}
                      >
                        ISBN'den Kapak Getir
                      </button>
                      {material.hasCover && (
                        <button
                          type="button"
                          disabled={savingCover}
                          onClick={handleRemoveCover}
                          data-testid="material-cover-remove-button"
                          className="w-full rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                          style={{
                            backgroundColor: "var(--alert-bg)",
                            borderColor: "var(--alert-border)",
                            color: "var(--alert-fg)",
                          }}
                        >
                          Kapağı Kaldır
                        </button>
                      )}
                      {(material.coverOrigin?.status === "fetched" ||
                        material.coverOrigin?.queued) && (
                        <p
                          data-testid="material-cover-origin"
                          className="text-[11px] text-center"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          {material.hasCover
                            ? "Kapak internetten eklendi. Yanlışsa kaldırın veya yenisini yükleyin."
                            : "Kapak internette aranacak."}
                        </p>
                      )}
                    </div>
                  )}
                </div>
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
                  {donatedCopyCount > 0 && (
                    <span
                      data-testid="material-donor-badge"
                      className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold mt-2"
                      style={{
                        backgroundColor: "var(--farabi-gold-soft)",
                        color: "var(--farabi-gold-text)",
                      }}
                    >
                      Bağış Nüshası ({donatedCopyCount})
                    </span>
                  )}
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
                    onChange={(e) => {
                      setSelectedUnitId(e.target.value);
                      setSelectedShelfId("");
                    }}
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
                    Raf Konumu (Opsiyonel)
                  </label>
                  <select
                    value={selectedShelfId}
                    onChange={(e) => setSelectedShelfId(e.target.value)}
                    data-testid="copy-shelf-select"
                    className="w-full rounded border px-3 py-1.5 text-sm"
                    style={{
                      backgroundColor: "var(--surface-card)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  >
                    <option value="">Raf atanmadı</option>
                    {shelves
                      .filter((s) => !selectedUnitId || s.libraryUnitId === selectedUnitId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code}
                          {s.label ? ` — ${s.label}` : ""}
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

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Bağışlayan Notu (İsteğe bağlı)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={donorNoteInput}
                  onChange={(e) => setDonorNoteInput(e.target.value)}
                  placeholder="Örn. 10-B'den Ayşe K. bağışı veya Anonim — telefon/T.C. yazmayınız"
                  data-testid="copy-donor-note-input"
                  className="w-full rounded border px-3 py-1.5 text-sm"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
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
                      <td className="px-3 py-2">
                        <div className="font-mono font-semibold">
                          {copy.assetNumber}
                        </div>
                        {copy.donorNote && (
                          <span
                            className="inline-block mt-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: "var(--farabi-gold-soft)",
                              color: "var(--farabi-gold-text)",
                            }}
                          >
                            Bağış: {copy.donorNote}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div>{copy.unitName}</div>
                        {copy.shelfLocation && (
                          <span
                            data-testid="copy-shelf-badge"
                            className="inline-block mt-0.5 rounded px-1.5 py-0.5 text-[11px] font-bold font-mono"
                            style={{
                              backgroundColor: "var(--farabi-teal-soft)",
                              color: "var(--farabi-teal-text)",
                            }}
                          >
                            Raf: {copy.shelfLocation.code}
                          </span>
                        )}
                        {canMutate && shelves.length > 0 && (
                          <div className="mt-1">
                            <select
                              aria-label={`${copy.assetNumber} raf konumu`}
                              value={copy.shelfLocationId ?? ""}
                              onChange={(e) =>
                                void handleCopyShelfChange(
                                  copy.id,
                                  e.target.value,
                                )
                              }
                              className="rounded border px-1.5 py-0.5 text-[11px]"
                              style={{
                                backgroundColor: "var(--surface-card)",
                                borderColor: "var(--border-default)",
                                color: "var(--text-primary)",
                              }}
                            >
                              <option value="">Rafsız</option>
                              {/* `shelves` has active ones only; the copy may be on another. */}
                              {copy.shelfLocation &&
                                !shelves.some(
                                  (s) =>
                                    s.id === copy.shelfLocationId &&
                                    s.libraryUnitId === copy.unitId,
                                ) && (
                                  <option value={copy.shelfLocation.id}>
                                    {copy.shelfLocation.code}
                                    {shelves.some((s) => s.id === copy.shelfLocationId)
                                      ? ""
                                      : " (pasif)"}
                                  </option>
                                )}
                              {shelves
                                .filter((s) => s.libraryUnitId === copy.unitId)
                                .map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.code}
                                    {s.label ? ` (${s.label})` : ""}
                                  </option>
                                ))}
                            </select>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {COPY_LOAN_STATUS_LABELS_TR[copy.loanStatus]}
                      </td>
                      <td className="px-3 py-2">
                        {COPY_CONDITION_LABELS_TR[copy.condition]}
                      </td>
                      {canMutate && (
                        <td className="px-3 py-2 text-right space-x-1.5 whitespace-nowrap">
                          {copy.loanStatus === "lost" && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyFound(copy.id, copy.assetNumber)
                              }
                              disabled={restoringCopyId !== null}
                              aria-label={`${copy.assetNumber} bulundu`}
                              data-testid="copy-found-button"
                              className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-60"
                              style={{
                                backgroundColor: "var(--success-bg)",
                                borderColor: "var(--success-border)",
                                color: "var(--success-fg)",
                              }}
                            >
                              Bulundu
                            </button>
                          )}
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
