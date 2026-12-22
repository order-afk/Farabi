import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { TeacherAccountDto, TeacherAccountsListQuery } from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { listTeacherAccounts, setTeacherActive } from "../lib/teachers-client";
import { CreateTeacherDialog } from "./CreateTeacherDialog";
import { DeactivateTeacherDialog } from "./DeactivateTeacherDialog";
import { ResetTeacherPasswordDialog } from "./ResetTeacherPasswordDialog";

const PAGE_SIZE = 25;

const secondaryStyle = {
  backgroundColor: "var(--surface-page)",
  borderColor: "var(--border-default)",
  color: "var(--text-primary)",
};

const primaryStyle = {
  backgroundColor: "var(--brand-bg)",
  color: "var(--brand-fg)",
};

export default function TeachersPage() {
  const [teachers, setTeachers] = useState<TeacherAccountDto[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [statusFilter, setStatusFilter] =
    useState<TeacherAccountsListQuery["isActive"]>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [deactivating, setDeactivating] = useState<TeacherAccountDto | null>(null);
  const [resetting, setResetting] = useState<TeacherAccountDto | null>(null);
  const [reactivatingId, setReactivatingId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const latestLoadRef = useRef(0);

  const load = useCallback(async () => {
    latestLoadRef.current += 1;
    const load = latestLoadRef.current;
    setLoading(true);
    try {
      const response = await listTeacherAccounts({
        page,
        limit: PAGE_SIZE,
        q: appliedQuery || undefined,
        isActive: statusFilter,
      });
      if (load !== latestLoadRef.current) return;
      setTeachers(response.items);
      setTotal(response.meta.total);
      setTotalPages(response.meta.totalPages);
      if (page > 1 && page > response.meta.totalPages) {
        // The last row of the last page has just left the filtered list.
        setPage(Math.max(1, response.meta.totalPages));
      }
    } catch (err) {
      if (load !== latestLoadRef.current) return;
      setError(formatApiError(err, "Öğretmen listesi yüklenemedi."));
    } finally {
      if (load === latestLoadRef.current) setLoading(false);
    }
  }, [page, appliedQuery, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const clearMessages = () => {
    setError(null);
    setNotice(null);
  };

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    clearMessages();
    setPage(1);
    setAppliedQuery(searchInput.trim());
  };

  const handleReactivate = async (teacher: TeacherAccountDto) => {
    if (reactivatingId) {
      return;
    }
    clearMessages();
    setReactivatingId(teacher.userId);
    try {
      await setTeacherActive(teacher.userId, true);
      setNotice(
        `${teacher.fullName} hesabı yeniden etkinleştirildi. Önceki parolasıyla giriş yapabilir.`,
      );
      await load();
    } catch (err) {
      setError(formatApiError(err, "Öğretmen hesabı etkinleştirilemedi."));
    } finally {
      setReactivatingId(null);
    }
  };

  return (
    <section aria-label="Öğretmen Hesapları" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold">Öğretmenler</h1>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            Öğretmen giriş hesapları. Etkin öğretmenlere Dolaşım Masası’ndan
            kitap ödünç verilir.
          </p>
        </div>
        <button
          type="button"
          data-testid="new-teacher-button"
          onClick={() => {
            clearMessages();
            setCreating(true);
          }}
          className="rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer"
          style={primaryStyle}
        >
          + Yeni Öğretmen
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          data-testid="teachers-status"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--success-bg)",
            borderColor: "var(--success-border)",
            color: "var(--success-fg)",
          }}
        >
          {notice}
        </div>
      )}

      <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2">
        <input
          ref={searchRef}
          type="search"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          maxLength={200}
          placeholder="Ad soyad veya kullanıcı adı..."
          aria-label="Öğretmenlerde ara"
          data-testid="teachers-search"
          className="min-w-0 flex-1 basis-48 rounded border px-3 py-1.5 text-sm"
          style={secondaryStyle}
        />
        <select
          aria-label="Hesap durumu"
          data-testid="teachers-status-filter"
          value={statusFilter}
          onChange={(event) => {
            clearMessages();
            setPage(1);
            setStatusFilter(
              event.target.value as TeacherAccountsListQuery["isActive"],
            );
          }}
          className="rounded border px-2.5 py-1.5 text-sm"
          style={secondaryStyle}
        >
          <option value="all">Tümü</option>
          <option value="true">Aktif</option>
          <option value="false">Pasif</option>
        </select>
        <button
          type="submit"
          className="rounded px-3.5 py-1.5 text-sm font-semibold cursor-pointer"
          style={primaryStyle}
        >
          Ara
        </button>
      </form>

      <div
        className="overflow-x-auto rounded border"
        style={{ borderColor: "var(--border-default)" }}
      >
        <table
          data-testid="teachers-table"
          aria-busy={loading}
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
              <th className="px-3 py-2 font-bold">Ad Soyad</th>
              <th className="px-3 py-2 font-bold">Kullanıcı Adı</th>
              <th className="px-3 py-2 font-bold">Aktif Ödünç</th>
              <th className="px-3 py-2 font-bold">Durum</th>
              <th className="px-3 py-2 font-bold text-right">İşlem</th>
            </tr>
          </thead>
          <tbody>
            {teachers.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {loading
                    ? "Öğretmenler yükleniyor..."
                    : appliedQuery || statusFilter !== "all"
                      ? "Kriterlere uygun öğretmen bulunamadı."
                      : "Henüz öğretmen hesabı yok."}
                </td>
              </tr>
            ) : (
              teachers.map((teacher) => (
                <tr
                  key={teacher.userId}
                  className="border-t"
                  style={{ borderColor: "var(--border-default)" }}
                >
                  <td className="px-3 py-2.5 font-semibold">{teacher.fullName}</td>
                  <td className="px-3 py-2.5 font-mono text-xs">
                    {teacher.username}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {teacher.activeLoanCount}
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className="rounded px-1.5 py-0.5 text-xs font-semibold"
                      style={
                        teacher.isActive
                          ? {
                              backgroundColor: "var(--success-bg)",
                              color: "var(--success-fg)",
                            }
                          : {
                              backgroundColor: "var(--farabi-gold-soft)",
                              color: "var(--farabi-gold-text)",
                            }
                      }
                    >
                      {teacher.isActive ? "Aktif" : "Pasif"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {teacher.isActive ? (
                      <span className="inline-flex gap-2">
                        <button
                          type="button"
                          aria-label={`Parola Sıfırla: ${teacher.fullName}`}
                          onClick={() => {
                            clearMessages();
                            setResetting(teacher);
                          }}
                          className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                          style={secondaryStyle}
                        >
                          Parola Sıfırla
                        </button>
                        <button
                          type="button"
                          aria-label={`Pasife Al: ${teacher.fullName}`}
                          onClick={() => {
                            clearMessages();
                            setDeactivating(teacher);
                          }}
                          className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                          style={secondaryStyle}
                        >
                          Pasife Al
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Yeniden Etkinleştir: ${teacher.fullName}`}
                        disabled={reactivatingId !== null}
                        onClick={() => void handleReactivate(teacher)}
                        className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-50"
                        style={secondaryStyle}
                      >
                        Yeniden Etkinleştir
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span style={{ color: "var(--text-secondary)" }}>
          Toplam {total} öğretmen • Sayfa {page} / {Math.max(1, totalPages)}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((current) => current - 1)}
            className="rounded border px-3 py-1 font-semibold cursor-pointer disabled:opacity-50"
            style={secondaryStyle}
          >
            Önceki
          </button>
          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((current) => current + 1)}
            className="rounded border px-3 py-1 font-semibold cursor-pointer disabled:opacity-50"
            style={secondaryStyle}
          >
            Sonraki
          </button>
        </div>
      </div>

      {creating && (
        <CreateTeacherDialog
          onCancel={() => setCreating(false)}
          onCreated={(fullName) => {
            setNotice(`${fullName} için öğretmen hesabı oluşturuldu.`);
            void load();
          }}
          onClose={() => setCreating(false)}
        />
      )}
      {resetting && (
        <ResetTeacherPasswordDialog
          teacher={resetting}
          onClose={() => setResetting(null)}
        />
      )}
      {deactivating && (
        <DeactivateTeacherDialog
          teacher={deactivating}
          returnFocusRef={searchRef}
          onCancel={() => setDeactivating(null)}
          onDeactivated={() => {
            setNotice(`${deactivating.fullName} hesabı pasife alındı.`);
            setDeactivating(null);
            void load();
          }}
        />
      )}
    </section>
  );
}
