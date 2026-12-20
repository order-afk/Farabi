import { useCallback, useEffect, useState } from "react";
import {
  formatGradeSection,
  type MonthlyReadersReportDto,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import {
  downloadMonthlyReadersPdf,
  fetchMonthlyReadersReport,
} from "../lib/reports-client";
import { triggerBrowserDownload } from "../lib/transfer-client";

function getCurrentYearMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export default function MonthlyReadersTab() {
  const [month, setMonth] = useState<string>(getCurrentYearMonth);
  const [report, setReport] = useState<MonthlyReadersReportDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);

  const load = useCallback(async (selectedMonth: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchMonthlyReadersReport(selectedMonth);
      setReport(data);
    } catch (err) {
      setError(formatApiError(err, "Ayın okurları raporu yüklenemedi."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(month);
  }, [month, load]);

  const handleDownloadPdf = async () => {
    setDownloading(true);
    setError(null);
    setDownloadMessage(null);
    try {
      const file = await downloadMonthlyReadersPdf(month);
      triggerBrowserDownload(file);
      setDownloadMessage(`"${file.filename}" ödül özeti PDF dosyası indirildi.`);
    } catch (err) {
      setError(formatApiError(err, "Ödül özeti PDF dosyası indirilemedi."));
    } finally {
      setDownloading(false);
    }
  };

  const topClass = report?.topClasses[0] ?? null;

  return (
    <section
      role="tabpanel"
      aria-label="Ayın Okurları ve Ödül Özeti"
      data-testid="monthly-readers-panel"
      className="space-y-5 min-w-0"
    >
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="monthly-readers-month-input"
            className="text-xs font-semibold"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Dönem (Ay):
          </label>
          <input
            id="monthly-readers-month-input"
            type="month"
            data-testid="monthly-readers-month-input"
            value={month}
            onChange={(e) => {
              if (e.target.value) {
                setMonth(e.target.value);
              }
            }}
            className="rounded border px-3 py-1.5 text-sm font-medium"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text)",
            }}
          />
        </div>

        <button
          type="button"
          onClick={handleDownloadPdf}
          disabled={downloading}
          data-testid="monthly-readers-pdf-btn"
          className="rounded px-4 py-2 text-sm font-semibold cursor-pointer disabled:opacity-60 min-h-[44px] sm:min-h-0"
          style={{
            backgroundColor: "var(--farabi-primary)",
            color: "var(--farabi-on-primary)",
          }}
        >
          {downloading
            ? "PDF Hazırlanıyor..."
            : "Ödül Özeti PDF İndir (A4)"}
        </button>
      </div>

      {downloadMessage && (
        <div
          role="status"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            borderColor: "var(--farabi-teal)",
            color: "var(--farabi-teal-text)",
          }}
        >
          {downloadMessage}
        </div>
      )}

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

      {loading && !report ? (
        <p className="text-sm" style={{ color: "var(--farabi-text-muted)" }}>
          Ayın okurları raporu yükleniyor...
        </p>
      ) : (
        <>
          {/* Summary KPI strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div
              className="rounded-lg border p-4"
              style={{
                backgroundColor: "var(--farabi-surface)",
                borderColor: "var(--farabi-border)",
              }}
            >
              <p
                className="text-xs font-semibold"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Ay İçinde İade Edilen Kitap
              </p>
              <p className="text-2xl font-bold tabular-nums mt-1">
                {report?.totalReturnedBooks ?? 0}
              </p>
            </div>

            <div
              className="rounded-lg border p-4"
              style={{
                backgroundColor: "var(--farabi-surface)",
                borderColor: "var(--farabi-border)",
              }}
            >
              <p
                className="text-xs font-semibold"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Aktif Okur Sayısı
              </p>
              <p className="text-2xl font-bold tabular-nums mt-1">
                {report?.activeReadersCount ?? 0}
              </p>
            </div>

            <div
              className="rounded-lg border p-4"
              style={{
                backgroundColor: "var(--farabi-surface)",
                borderColor: "var(--farabi-border)",
              }}
            >
              <p
                className="text-xs font-semibold"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Ayın En Aktif Sınıfı
              </p>
              <p className="text-2xl font-bold tabular-nums mt-1">
                {topClass
                  ? formatGradeSection(topClass.grade, topClass.section)
                  : "—"}
              </p>
            </div>
          </div>

          {/* Top 5 Classes */}
          <div className="space-y-2.5">
            <h3 className="text-sm font-bold">En Aktif Sınıflar (İlk 5)</h3>
            {!report || report.topClasses.length === 0 ? (
              <div
                className="rounded-lg border p-4 text-sm"
                style={{
                  backgroundColor: "var(--farabi-surface-subtle)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text-muted)",
                }}
              >
                {report?.monthLabelTr ?? month} ayı için henüz doğrulanmış kitap
                iadesi bulunmamaktadır.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                {report.topClasses.map((cls) => (
                  <div
                    key={`${cls.grade}-${cls.section}`}
                    className="rounded-lg border p-3.5 space-y-1"
                    style={{
                      backgroundColor: "var(--farabi-surface)",
                      borderColor:
                        cls.rank === 1
                          ? "var(--farabi-gold)"
                          : "var(--farabi-border)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="text-[11px] font-bold tabular-nums"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        #{cls.rank}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[11px] font-bold tabular-nums"
                        style={{
                          backgroundColor: "var(--farabi-primary-soft)",
                          color: "var(--farabi-primary-text)",
                        }}
                      >
                        {cls.returnedBooksCount} kitap
                      </span>
                    </div>
                    <p className="font-editorial text-lg font-bold">
                      {formatGradeSection(cls.grade, cls.section)}
                    </p>
                    <p
                      className="text-[11px] tabular-nums"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {cls.uniqueReadersCount} aktif öğrenci
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Top 10 Students Table */}
          <div className="space-y-2.5">
            <h3 className="text-sm font-bold">
              En Çok Okuyan Öğrenciler (İlk 10)
            </h3>
            <div
              className="overflow-x-auto rounded-lg border"
              style={{ borderColor: "var(--farabi-border)" }}
            >
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr
                    className="border-b text-xs uppercase"
                    style={{
                      backgroundColor: "var(--farabi-surface-subtle)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text-muted)",
                    }}
                  >
                    <th className="px-3 py-2 font-bold">Sıra</th>
                    <th className="px-3 py-2 font-bold">Öğrenci</th>
                    <th className="px-3 py-2 font-bold">Sınıf / Şube</th>
                    <th className="px-3 py-2 font-bold">Okul No</th>
                    <th className="px-3 py-2 font-bold text-right">
                      İade Kitap
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {!report || report.topStudents.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-3 py-6 text-center text-sm"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        Bu ay için listelenecek öğrenci okuma kaydı bulunamadı.
                      </td>
                    </tr>
                  ) : (
                    report.topStudents.map((st) => (
                      <tr
                        key={st.studentId}
                        className="border-t"
                        style={{ borderColor: "var(--farabi-border)" }}
                      >
                        <td className="px-3 py-2 font-bold tabular-nums">
                          {st.rank}.
                        </td>
                        <td className="px-3 py-2 font-semibold">
                          {st.fullName}
                        </td>
                        <td className="px-3 py-2">
                          {formatGradeSection(st.grade, st.section)}
                        </td>
                        <td className="px-3 py-2 font-mono text-xs tabular-nums">
                          {st.schoolNumber}
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums">
                          {st.returnedBooksCount} kitap
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
