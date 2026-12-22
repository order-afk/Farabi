import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  MATERIAL_TYPES,
  MATERIAL_TYPE_LABELS_TR,
  type MaterialSummaryDto,
  type MaterialType,
  type PaginatedMeta,
} from "@farabi/shared";
import { createMaterial, searchCatalog } from "../lib/inventory-client";
import { getDeweyBadgeInfo } from "../lib/dewey-badge";
import { materialCoverUrl } from "../lib/cover-url";
import { BookCover } from "./BookCover";
import CameraBarcodeScannerModal from "./CameraBarcodeScannerModal";
import { CameraIcon, CatalogIcon, SearchIcon } from "./Icons";
import StudentDiscoverSection from "./StudentDiscoverSection";

interface CatalogPageProps {
  canMutate: boolean;
  isStudent?: boolean;
  onSelectMaterial: (schoolMaterialId: string) => void;
}

const DEFAULT_LIMIT = 25;

export default function CatalogPage({
  canMutate,
  isStudent = false,
  onSelectMaterial,
}: CatalogPageProps) {
  const [queryText, setQueryText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [materialType, setMaterialType] = useState<string>("");
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<MaterialSummaryDto[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta>({
    page: 1,
    limit: DEFAULT_LIMIT,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Create Material form state (Librarian / School Admin only)
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newAuthor, setNewAuthor] = useState("");
  const [newIsbn, setNewIsbn] = useState("");
  const [newPublisher, setNewPublisher] = useState("");
  const [newYear, setNewYear] = useState("");
  const [newEdition, setNewEdition] = useState("");
  const [newDewey, setNewDewey] = useState("");
  const [newPageCount, setNewPageCount] = useState("");
  const [newMaterialType, setNewMaterialType] = useState<MaterialType>("book");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [cameraTarget, setCameraTarget] = useState<"search" | "isbn" | null>(
    null,
  );

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await searchCatalog({
        page,
        limit: DEFAULT_LIMIT,
        q: appliedQuery || undefined,
        materialType: materialType || undefined,
      });
      setItems(response.items);
      setMeta(response.meta);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Katalog verileri yüklenemedi.",
      );
    } finally {
      setLoading(false);
    }
  }, [page, appliedQuery, materialType]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setAppliedQuery(queryText.trim());
  };

  const handleCreateSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createMaterial({
        title: newTitle.trim(),
        author: newAuthor.trim(),
        isbn: newIsbn.trim() || undefined,
        publisher: newPublisher.trim() || undefined,
        publicationYear: newYear.trim() ? Number(newYear.trim()) : undefined,
        editionNumber: newEdition.trim()
          ? Number(newEdition.trim())
          : undefined,
        deweyCode: newDewey.trim() || undefined,
        pageCount: newPageCount.trim() ? Number(newPageCount.trim()) : undefined,
        materialType: newMaterialType,
        language: "tr",
      });
      setNewTitle("");
      setNewAuthor("");
      setNewIsbn("");
      setNewPublisher("");
      setNewYear("");
      setNewEdition("");
      setNewDewey("");
      setNewPageCount("");
      setNewMaterialType("book");
      setShowCreateForm(false);
      setPage(1);
      await loadCatalog();
      onSelectMaterial(created.schoolMaterialId);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Materyal kaydedilemedi.",
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <section aria-label="Katalog">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h1 className="text-lg font-bold">
            {isStudent ? "Katalog ve Keşif" : "Katalog"}
          </h1>
          <p className="text-xs tabular-nums" style={{ color: "var(--farabi-text-muted)" }}>
            {isStudent
              ? `Okul kütüphanesinde ${meta.total} aktif materyal`
              : `Toplam ${meta.total} aktif materyal`}
          </p>
        </div>
        {canMutate && (
          <button
            type="button"
            onClick={() => setShowCreateForm((prev) => !prev)}
            data-testid="new-material-button"
            className="rounded px-3 py-1.5 text-sm font-semibold cursor-pointer"
            style={{
              backgroundColor: "var(--brand-bg)",
              color: "var(--brand-fg)",
            }}
          >
            {showCreateForm ? "Formu Kapat" : "+ Yeni Materyal"}
          </button>
        )}
      </div>

      {canMutate && showCreateForm && (
        <form
          onSubmit={handleCreateSubmit}
          data-testid="create-material-form"
          className="rounded border p-4 mb-5 space-y-3"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border-default)",
          }}
        >
          <h2 className="text-sm font-bold">Yeni Materyal Ekle</h2>
          {createError && (
            <div
              role="alert"
              className="rounded border p-2.5 text-sm"
              style={{
                backgroundColor: "var(--alert-bg)",
                borderColor: "var(--alert-border)",
                color: "var(--alert-fg)",
              }}
            >
              {createError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">
                Kitap Başlığı *
              </label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                data-testid="material-title-input"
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
                Yazar *
              </label>
              <input
                type="text"
                required
                value={newAuthor}
                onChange={(e) => setNewAuthor(e.target.value)}
                data-testid="material-author-input"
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
                ISBN (İsteğe bağlı, ISBN-10 veya ISBN-13)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newIsbn}
                  onChange={(e) => setNewIsbn(e.target.value)}
                  data-testid="material-isbn-input"
                  placeholder="978..."
                  className="flex-1 min-w-0 rounded border px-3 py-1.5 text-sm"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setCameraTarget("isbn")}
                  data-testid="material-isbn-camera-button"
                  className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer shrink-0"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                >
                  Kamera
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                Materyal Türü
              </label>
              <select
                value={newMaterialType}
                onChange={(e) =>
                  setNewMaterialType(e.target.value as MaterialType)
                }
                data-testid="material-type-select"
                className="w-full rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                {MATERIAL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {MATERIAL_TYPE_LABELS_TR[type]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                Yayınevi
              </label>
              <input
                type="text"
                value={newPublisher}
                onChange={(e) => setNewPublisher(e.target.value)}
                data-testid="material-publisher-input"
                className="w-full rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Basım Yılı
                </label>
                <input
                  type="number"
                  min={1450}
                  max={2100}
                  value={newYear}
                  onChange={(e) => setNewYear(e.target.value)}
                  className="w-full rounded border px-2 py-1.5 text-sm"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Basım No
                </label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={newEdition}
                  onChange={(e) => setNewEdition(e.target.value)}
                  className="w-full rounded border px-2 py-1.5 text-sm"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Dewey
                </label>
                <input
                  type="text"
                  value={newDewey}
                  onChange={(e) => setNewDewey(e.target.value)}
                  placeholder="813"
                  className="w-full rounded border px-2 py-1.5 text-sm"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Sayfa Sayısı
                </label>
                <input
                  type="number"
                  min={1}
                  max={20000}
                  value={newPageCount}
                  onChange={(e) => setNewPageCount(e.target.value)}
                  placeholder="232"
                  data-testid="material-page-count-input"
                  className="w-full rounded border px-2 py-1.5 text-sm tabular-nums"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={creating}
              data-testid="create-material-submit"
              className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--brand-bg)",
                color: "var(--brand-fg)",
              }}
            >
              {creating ? "Kaydediliyor..." : "Materyali Kaydet"}
            </button>
          </div>
        </form>
      )}

      {isStudent && !appliedQuery && !materialType && (
        <StudentDiscoverSection onSelectMaterial={onSelectMaterial} />
      )}

      <form
        onSubmit={handleSearchSubmit}
        className="flex flex-wrap items-center gap-2 mb-3"
      >
        <div className="relative w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-52">
          <span
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            <SearchIcon width={16} height={16} />
          </span>
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Başlık, yazar, ISBN veya Dewey kodu ara..."
            aria-label="Katalog arama"
            data-testid="catalog-search"
            className="w-full rounded border pl-9 pr-3 py-2 sm:py-1.5 text-sm min-h-[44px] sm:min-h-0"
            style={{
              backgroundColor: "var(--surface-page)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          />
        </div>
        {!isStudent && (
          <select
            value={materialType}
            onChange={(e) => {
              setMaterialType(e.target.value);
              setPage(1);
            }}
            aria-label="Materyal türü filtresi"
            data-testid="catalog-type-filter"
            className="flex-1 sm:flex-none rounded border px-3 py-2 sm:py-1.5 text-sm min-h-[44px] sm:min-h-0"
            style={{
              backgroundColor: "var(--surface-page)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            <option value="">Tüm Türler</option>
            {MATERIAL_TYPES.map((type) => (
              <option key={type} value={type}>
                {MATERIAL_TYPE_LABELS_TR[type]}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={() => setCameraTarget("search")}
          data-testid="catalog-search-camera-button"
          className="inline-flex items-center justify-center gap-1.5 rounded border px-3 py-2 sm:py-1.5 text-sm font-semibold cursor-pointer min-h-[44px] sm:min-h-0 shrink-0 whitespace-nowrap"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-text)",
          }}
        >
          <CameraIcon width={15} height={15} />
          <span>Kamera</span>
        </button>
        <button
          type="submit"
          data-testid="catalog-search-submit"
          className="rounded px-4 py-2 sm:px-3.5 sm:py-1.5 text-sm font-semibold cursor-pointer min-h-[44px] sm:min-h-0 shrink-0"
          style={
            isStudent
              ? {
                  backgroundColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }
              : {
                  backgroundColor: "var(--farabi-surface-subtle)",
                  border: "1px solid var(--farabi-border-strong)",
                  color: "var(--farabi-text)",
                }
          }
        >
          Ara
        </button>
      </form>

      {isStudent && (
        <div
          role="group"
          aria-label="Materyal türü filtresi"
          data-testid="catalog-type-pills"
          className="flex flex-wrap gap-1.5 mb-4"
        >
          <button
            type="button"
            aria-pressed={materialType === ""}
            onClick={() => {
              setMaterialType("");
              setPage(1);
            }}
            className="rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer min-h-[36px] whitespace-nowrap"
            style={
              materialType === ""
                ? {
                    backgroundColor: "var(--farabi-primary)",
                    borderColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }
                : {
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text-muted)",
                  }
            }
          >
            Tümü
          </button>
          {MATERIAL_TYPES.map((type) => {
            const active = materialType === type;
            return (
              <button
                key={type}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setMaterialType(type);
                  setPage(1);
                }}
                className="rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer min-h-[36px] whitespace-nowrap"
                style={
                  active
                    ? {
                        backgroundColor: "var(--farabi-primary)",
                        borderColor: "var(--farabi-primary)",
                        color: "var(--farabi-on-primary)",
                      }
                    : {
                        backgroundColor: "var(--farabi-surface)",
                        borderColor: "var(--farabi-border)",
                        color: "var(--farabi-text-muted)",
                      }
                }
              >
                {MATERIAL_TYPE_LABELS_TR[type]}
              </button>
            );
          })}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded border p-3 mb-4 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {isStudent ? (
        <div data-testid="catalog-table" className="w-full min-w-0">
          {loading ? (
            <div
              className="rounded-lg border p-8 text-center text-sm"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text-muted)",
              }}
            >
              Katalog yükleniyor...
            </div>
          ) : items.length === 0 ? (
            <div
              className="rounded-lg border p-8 text-center flex flex-col items-center justify-center gap-2.5"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
              }}
            >
              <span
                className="inline-flex h-11 w-11 items-center justify-center rounded-full"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  border: "1px solid var(--farabi-border)",
                  color: "var(--farabi-text-muted)",
                }}
              >
                <CatalogIcon width={20} height={20} />
              </span>
              <p
                className="text-sm font-semibold"
                style={{ color: "var(--farabi-text)" }}
              >
                Aradığın kitap şu an rafta görünmüyor.
              </p>
              <p
                className="text-xs max-w-xs"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Farklı bir başlık, yazar ya da türle yeniden bakabilirsin.
              </p>
              {(appliedQuery || materialType) && (
                <button
                  type="button"
                  onClick={() => {
                    setQueryText("");
                    setAppliedQuery("");
                    setMaterialType("");
                    setPage(1);
                  }}
                  className="mt-1 rounded border px-3.5 py-2 text-xs font-semibold cursor-pointer min-h-[44px]"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                >
                  Filtreleri Temizle
                </button>
              )}
            </div>
          ) : (
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {items.map((item) => {
                const hasAvailable = item.availableCopies > 0;
                return (
                  <li
                    key={item.schoolMaterialId}
                    data-testid="discovery-book-card"
                    className="rounded-lg border p-3.5 flex gap-3.5 min-w-0"
                    style={{
                      backgroundColor: "var(--farabi-surface)",
                      borderColor: "var(--farabi-border)",
                    }}
                  >
                    <BookCover
                      title={item.title}
                      author={item.author}
                      deweyCode={item.deweyCode}
                      materialType={item.materialType}
                      coverUrl={materialCoverUrl(item.schoolMaterialId, item)}
                      size="md"
                    />

                    <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
                      <div className="min-w-0">
                        <h2
                          className="font-editorial font-bold text-[16px] leading-snug break-words"
                          style={{ color: "var(--farabi-text)" }}
                        >
                          {item.title}
                        </h2>
                        <p
                          className="text-xs mt-0.5 break-words"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          {item.author ?? "Yazar belirtilmemiş"}
                          {item.publisher ? ` • ${item.publisher}` : ""}
                          {item.publicationYear
                            ? ` (${item.publicationYear})`
                            : ""}
                        </p>
                        <div
                          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1.5 text-[11px] tabular-nums"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          <span>
                            {MATERIAL_TYPE_LABELS_TR[item.materialType]}
                          </span>
                          {item.isbn && (
                            <span className="font-mono">• {item.isbn}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: "var(--farabi-border)" }}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            data-testid="material-availability-badge"
                            className="inline-block rounded px-2 py-0.5 text-xs font-bold whitespace-nowrap tabular-nums"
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
                            Müsait: {item.availableCopies}/{item.totalCopies}
                          </span>
                          {item.shelfSummary && item.shelfSummary.length > 0 && (
                            <span
                              className="inline-block rounded px-2 py-0.5 text-[11px] font-bold font-mono"
                              style={{
                                backgroundColor: "var(--farabi-surface-subtle)",
                                color: "var(--farabi-text)",
                              }}
                            >
                              Raf: {item.shelfSummary.map((s) => s.code).join(", ")}
                            </span>
                          )}
                          {!item.isLoanable && (
                            <span
                              className="text-[11px]"
                              style={{ color: "var(--farabi-text-muted)" }}
                            >
                              Ödünç verilmez
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onSelectMaterial(item.schoolMaterialId)
                          }
                          data-testid="material-detail-button"
                          className="rounded border px-3.5 py-2 sm:py-1.5 text-xs font-semibold cursor-pointer min-h-[44px] sm:min-h-0"
                          style={{
                            backgroundColor: hasAvailable
                              ? "var(--farabi-surface-subtle)"
                              : "var(--farabi-primary-soft)",
                            borderColor: "var(--farabi-border-strong)",
                            color: hasAvailable
                              ? "var(--farabi-text)"
                              : "var(--farabi-primary-text)",
                          }}
                        >
                          {hasAvailable ? "Detay" : "Detay / Rezerve"}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div
          className="overflow-x-auto rounded border"
          style={{
            borderColor: "var(--farabi-border)",
            backgroundColor: "var(--farabi-surface)",
          }}
        >
          <table
            data-testid="catalog-table"
            className="w-full text-left text-sm border-collapse"
          >
            <thead>
              <tr
                className="border-b text-xs uppercase tracking-wider"
                style={{
                  backgroundColor: "var(--farabi-surface-subtle)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text-muted)",
                }}
              >
                <th className="px-3 py-2.5 font-bold">Başlık / Yazar</th>
                <th className="hidden sm:table-cell px-3 py-2.5 font-bold">
                  ISBN / Tür
                </th>
                <th className="px-2 sm:px-3 py-2.5 font-bold">Müsaitlik</th>
                <th className="px-2 sm:px-3 py-2.5 font-bold text-right">
                  İşlem
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-3 py-6 text-center text-sm"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Katalog yükleniyor...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-3 py-6 text-center text-sm"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Arama kriterlerine uygun materyal bulunamadı.
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const dewey = getDeweyBadgeInfo(item.deweyCode);
                  const hasAvailable = item.availableCopies > 0;
                  return (
                    <tr
                      key={item.schoolMaterialId}
                      className="border-t"
                      style={{ borderColor: "var(--farabi-border)" }}
                    >
                      <td className="px-3 py-2.5 min-w-0">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            className={dewey.className}
                            title={`Dewey: ${item.deweyCode ?? "Belirtilmemiş"} (${dewey.groupName})`}
                          >
                            {dewey.label}
                          </span>
                          <div className="min-w-0 break-words">
                            <p
                              className="font-semibold leading-snug"
                              style={{ color: "var(--farabi-text)" }}
                            >
                              {item.title}
                            </p>
                            <p
                              className="text-xs mt-0.5"
                              style={{ color: "var(--farabi-text-muted)" }}
                            >
                              {item.author ?? "Yazar belirtilmemiş"}
                              {item.publisher ? ` • ${item.publisher}` : ""}
                              {item.publicationYear
                                ? ` (${item.publicationYear})`
                                : ""}
                            </p>
                            <p
                              className="sm:hidden text-xs mt-0.5 tabular-nums"
                              style={{ color: "var(--farabi-text-muted)" }}
                            >
                              {MATERIAL_TYPE_LABELS_TR[item.materialType]}
                              {item.isbn ? ` • ${item.isbn}` : ""}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden sm:table-cell px-3 py-2.5 text-xs">
                        <p className="font-mono tabular-nums font-medium">
                          {item.isbn ?? "—"}
                        </p>
                        <p style={{ color: "var(--farabi-text-muted)" }}>
                          {MATERIAL_TYPE_LABELS_TR[item.materialType]}
                          {item.deweyCode ? ` • ${item.deweyCode}` : ""}
                        </p>
                      </td>
                      <td className="px-2 sm:px-3 py-2.5">
                        <span
                          data-testid="material-availability-badge"
                          className="inline-block rounded px-2 py-0.5 text-xs font-bold whitespace-nowrap tabular-nums"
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
                          Müsait: {item.availableCopies}/{item.totalCopies}
                        </span>
                        {item.shelfSummary && item.shelfSummary.length > 0 && (
                          <span
                            className="block text-[11px] font-bold font-mono mt-1"
                            style={{ color: "var(--farabi-text-muted)" }}
                          >
                            Raf: {item.shelfSummary.map((s) => s.code).join(", ")}
                          </span>
                        )}
                        {!item.isLoanable && (
                          <span
                            className="block text-xs mt-1"
                            style={{ color: "var(--farabi-text-muted)" }}
                          >
                            Ödünç verilmez
                          </span>
                        )}
                      </td>
                      <td className="px-2 sm:px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectMaterial(item.schoolMaterialId)}
                          data-testid="material-detail-button"
                          className="rounded border px-3 py-2 sm:py-1 text-xs font-semibold cursor-pointer min-h-[44px] sm:min-h-0"
                          style={{
                            backgroundColor: "var(--farabi-surface)",
                            borderColor: "var(--farabi-border)",
                            color: "var(--farabi-text)",
                          }}
                        >
                          Detay
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {meta.totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 mt-4 text-sm">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border px-3 py-2 sm:py-1 text-xs font-semibold cursor-pointer disabled:opacity-50 min-h-[44px] sm:min-h-0"
            style={{
              backgroundColor: "var(--surface-page)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            Önceki
          </button>
          <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
            Sayfa {meta.page} / {meta.totalPages}
          </span>
          <button
            type="button"
            disabled={page >= meta.totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border px-3 py-2 sm:py-1 text-xs font-semibold cursor-pointer disabled:opacity-50 min-h-[44px] sm:min-h-0"
            style={{
              backgroundColor: "var(--surface-page)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            Sonraki
          </button>
        </div>
      )}
      <CameraBarcodeScannerModal
        open={cameraTarget !== null}
        title={
          cameraTarget === "isbn"
            ? "ISBN Barkodu Okut"
            : "Katalogda Barkod / ISBN Okut"
        }
        hint={
          cameraTarget === "isbn"
            ? "Kitabın arka kapağındaki EAN-13 ISBN barkodunu çerçeve içine hizalayın."
            : "EAN-13 ISBN veya demirbaş barkodunu çerçeve içine hizalayın."
        }
        onDetected={(value) => {
          const target = cameraTarget;
          setCameraTarget(null);
          if (target === "isbn") {
            setNewIsbn(value);
          } else {
            setQueryText(value);
            setPage(1);
            setAppliedQuery(value);
          }
        }}
        onClose={() => setCameraTarget(null)}
      />
    </section>
  );
}
