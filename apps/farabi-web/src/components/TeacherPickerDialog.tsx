import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { TeacherSummaryDto } from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { listTeachers } from "../lib/circulation-client";
import { ModalDialog } from "./ModalDialog";

const MAX_LISTED = 20;

interface TeacherPickerDialogProps {
  onSelect: (teacher: TeacherSummaryDto) => void;
  onCancel: () => void;
}

/** Teachers have no library card, so the desk picks them by name. */
export function TeacherPickerDialog({
  onSelect,
  onCancel,
}: TeacherPickerDialogProps) {
  const [searchInput, setSearchInput] = useState("");
  const [teachers, setTeachers] = useState<TeacherSummaryDto[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const latestLoadRef = useRef(0);

  const load = useCallback(async (q: string) => {
    latestLoadRef.current += 1;
    const load = latestLoadRef.current;
    setError(null);
    try {
      const response = await listTeachers({
        limit: MAX_LISTED,
        q: q || undefined,
      });
      if (load !== latestLoadRef.current) return;
      setTeachers(response.items);
      setTotal(response.meta.total);
    } catch (err) {
      if (load !== latestLoadRef.current) return;
      setTeachers(null);
      setError(formatApiError(err, "Öğretmen listesi yüklenemedi."));
    }
  }, []);

  useEffect(() => {
    searchRef.current?.focus();
    void load("");
  }, [load]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void load(searchInput.trim());
  };

  return (
    <ModalDialog
      labelledBy="teacher-picker-title"
      onClose={onCancel}
      testId="teacher-picker"
    >
      <h2 id="teacher-picker-title" className="text-base font-bold">
        Öğretmen Seç
      </h2>

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <input
          ref={searchRef}
          type="search"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          maxLength={200}
          placeholder="Öğretmen adı..."
          aria-label="Öğretmen adıyla ara"
          data-testid="teacher-picker-search"
          className="min-w-0 flex-1 rounded border px-3 py-2 text-sm"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border-strong)",
            color: "var(--farabi-text)",
          }}
        />
        <button
          type="submit"
          className="rounded px-3 py-2 text-xs font-semibold cursor-pointer shrink-0"
          style={{
            backgroundColor: "var(--farabi-primary)",
            color: "var(--farabi-on-primary)",
          }}
        >
          Ara
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="rounded border p-2.5 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {error}
        </div>
      )}

      {teachers && teachers.length > 0 && (
        <ul
          aria-label="Öğretmenler"
          className="max-h-72 overflow-y-auto rounded border"
          style={{ borderColor: "var(--farabi-border)" }}
        >
          {teachers.map((teacher) => (
            <li
              key={teacher.userId}
              className="border-b last:border-b-0"
              style={{ borderColor: "var(--farabi-border)" }}
            >
              <button
                type="button"
                onClick={() => onSelect(teacher)}
                className="w-full px-3 py-2 text-left cursor-pointer"
              >
                <span className="block text-sm font-semibold">
                  {teacher.fullName}
                </span>
                <span
                  className="block text-xs"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  {teacher.username}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <p
        role="status"
        className="text-xs"
        style={{ color: "var(--farabi-text-muted)" }}
      >
        {teachers === null
          ? error
            ? ""
            : "Öğretmenler yükleniyor..."
          : teachers.length === 0
            ? "Öğretmen bulunamadı. Hesaplar “Öğretmenler” sayfasından açılır."
            : total > teachers.length
              ? `${total} öğretmenden ilk ${teachers.length} tanesi listelendi. Aradığınızı görmüyorsanız adıyla arayın.`
              : `${total} öğretmen listelendi.`}
      </p>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer"
          style={{
            backgroundColor: "var(--surface-page)",
            borderColor: "var(--border-default)",
            color: "var(--text-primary)",
          }}
        >
          Vazgeç
        </button>
      </div>
    </ModalDialog>
  );
}
