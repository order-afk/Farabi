import { useCallback, useEffect, useRef, useState } from "react";
import {
  REPORTS_PERIODS,
  REPORTS_PERIOD_LABELS_TR,
  formatClearanceStatusLabel,
  type ClearanceReportResponse,
  type ReportsMonthlyTrendItem,
  type ReportsOverviewResponse,
  type ReportsPeriod,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTr } from "../lib/date-format";
import {
  downloadClearanceReportExcel,
  downloadOverdueReportExcel,
  fetchClearanceReport,
  fetchReportsOverview,
} from "../lib/reports-client";
import { triggerBrowserDownload } from "../lib/transfer-client";
import MonthlyReadersTab from "./MonthlyReadersTab";

function MonthlyTrendChart({ items }: { items: ReportsMonthlyTrendItem[] }) {
  const maxValue = Math.max(
    1,
    ...items.flatMap((item) => [item.checkoutCount, item.returnCount]),
  );

  const width = 620;
  const height = 210;
  const paddingLeft = 36;
  const paddingRight = 16;
  const paddingTop = 20;
  const paddingBottom = 42;
  const plotWidth = width - paddingLeft - paddingRight;
  const plotHeight = height - paddingTop - paddingBottom;
  const groupWidth = plotWidth / Math.max(1, items.length);
  const barWidth = Math.min(26, Math.floor(groupWidth * 0.3));
  const barGap = 4;

  const yTicks = [0, Math.ceil(maxValue / 2), maxValue];

  return (
    <div
      className="rounded border p-4 overflow-x-auto"
      data-testid="reports-trend-chart"
      style={{
        backgroundColor: "var(--surface-page)",
        borderColor: "var(--border-default)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-sm font-bold">Son 6 Ay Ödünç / İade Grafiği</h3>
        <div
          className="flex items-center gap-4 text-xs font-medium"
          style={{ color: "var(--farabi-text-muted)" }}
        >
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block w-3 h-3 rounded-sm"
              style={{ backgroundColor: "var(--farabi-primary)" }}
            />
            Ödünç
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block w-3 h-3 rounded-sm"
              style={{ backgroundColor: "var(--farabi-teal)" }}
            />
            İade
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto min-w-[420px] block"
        role="img"
        aria-label="Son 6 ay ödünç ve iade sayıları sütun grafiği"
      >
        {yTicks.map((tick, idx) => {
          const y = paddingTop + plotHeight - (tick / maxValue) * plotHeight;
          return (
            <g key={`tick-${idx}-${tick}`}>
              <line
                x1={paddingLeft}
                y1={y}
                x2={width - paddingRight}
                y2={y}
                stroke="var(--farabi-border)"
                strokeDasharray={tick === 0 ? undefined : "3 3"}
                strokeWidth="1"
              />
              <text
                x={paddingLeft - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--farabi-text-muted)"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {items.map((item, index) => {
          const groupCenter = paddingLeft + groupWidth * index + groupWidth / 2;
          const checkoutHeight = Math.round(
            (item.checkoutCount / maxValue) * plotHeight,
          );
          const returnHeight = Math.round(
            (item.returnCount / maxValue) * plotHeight,
          );
          const checkoutX = groupCenter - barWidth - barGap / 2;
          const returnX = groupCenter + barGap / 2;
          const baseY = paddingTop + plotHeight;

          return (
            <g key={item.monthKey}>
              <rect
                x={checkoutX}
                y={baseY - checkoutHeight}
                width={barWidth}
                height={Math.max(0, checkoutHeight)}
                rx="2"
                fill="var(--farabi-primary)"
              >
                <title>{`${item.label} — Ödünç: ${item.checkoutCount}`}</title>
              </rect>
              {item.checkoutCount > 0 && (
                <text
                  x={checkoutX + barWidth / 2}
                  y={baseY - checkoutHeight - 4}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="700"
                  fill="var(--farabi-text)"
                >
                  {item.checkoutCount}
                </text>
              )}

              <rect
                x={returnX}
                y={baseY - returnHeight}
                width={barWidth}
                height={Math.max(0, returnHeight)}
                rx="2"
                fill="var(--farabi-teal)"
              >
                <title>{`${item.label} — İade: ${item.returnCount}`}</title>
              </rect>
              {item.returnCount > 0 && (
                <text
                  x={returnX + barWidth / 2}
                  y={baseY - returnHeight - 4}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="700"
                  fill="var(--text-primary)"
                >
                  {item.returnCount}
                </text>
              )}

              <text
                x={groupCenter}
                y={baseY + 18}
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                fill="var(--text-secondary)"
              >
                {item.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

type ReportsTab = "overview" | "overdue" | "clearance" | "monthly-readers";

export default function ReportsPage() {
  const [activeTab, setActiveTab] = useState<ReportsTab>("overview");
  const [period, setPeriod] = useState<ReportsPeriod>("90d");
  const [data, setData] = useState<ReportsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const exportLockRef = useRef(false);

  // End-of-term clearance report state
  const [clearanceGradeSection, setClearanceGradeSection] = useState("");
  const [clearanceOnlyPending, setClearanceOnlyPending] = useState(true);
  const [clearanceData, setClearanceData] =
    useState<ClearanceReportResponse | null>(null);
  const [clearanceLoading, setClearanceLoading] = useState(true);
  const [clearanceError, setClearanceError] = useState<string | null>(null);
  const [clearanceExportMessage, setClearanceExportMessage] = useState<
    string | null
  >(null);
  const [clearanceExporting, setClearanceExporting] = useState(false);
  const clearanceExportLockRef = useRef(false);

  const loadReports = useCallback(async (selectedPeriod: ReportsPeriod) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetchReportsOverview(selectedPeriod);
      setData(response);
    } catch (err) {
      setError(formatApiError(err, "Rapor verileri alınamadı."));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadClearance = useCallback(
    async (gradeSection: string, onlyPending: boolean) => {
      setClearanceLoading(true);
      setClearanceError(null);
      try {
        const response = await fetchClearanceReport({
          gradeSection: gradeSection.trim() || undefined,
          onlyPending,
        });
        setClearanceData(response);
      } catch (err) {
        setClearanceError(
          formatApiError(err, "İlişik kesme raporu verileri alınamadı."),
        );
      } finally {
        setClearanceLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadReports(period);
  }, [loadReports, period]);

  useEffect(() => {
    void loadClearance(clearanceGradeSection, clearanceOnlyPending);
  }, [loadClearance, clearanceGradeSection, clearanceOnlyPending]);

  const handleOverdueExport = async () => {
    if (exportLockRef.current) {
      return;
    }
    exportLockRef.current = true;
    setExporting(true);
    setError(null);
    setExportMessage(null);

    try {
      const file = await downloadOverdueReportExcel();
      triggerBrowserDownload(file);
      setExportMessage(`Gecikme raporu indirildi: ${file.filename}`);
    } catch (err) {
      setError(formatApiError(err, "Gecikme raporu (.xlsx) indirilemedi."));
    } finally {
      exportLockRef.current = false;
      setExporting(false);
    }
  };

  const handleClearanceExport = async () => {
    if (clearanceExportLockRef.current) {
      return;
    }
    clearanceExportLockRef.current = true;
    setClearanceExporting(true);
    setClearanceError(null);
    setClearanceExportMessage(null);

    try {
      const file = await downloadClearanceReportExcel({
        gradeSection: clearanceGradeSection.trim() || undefined,
        onlyPending: clearanceOnlyPending,
      });
      triggerBrowserDownload(file);
      setClearanceExportMessage(
        `İlişik kesme raporu indirildi: ${file.filename}`,
      );
    } catch (err) {
      setClearanceError(
        formatApiError(err, "İlişik kesme raporu (.xlsx) indirilemedi."),
      );
    } finally {
      clearanceExportLockRef.current = false;
      setClearanceExporting(false);
    }
  };

  const summaryCards = data
    ? [
        {
          id: "kpi-total-materials",
          label: "Toplam Eser",
          value: data.summary.totalMaterials,
          detail: `Dönem ödünç: ${data.summary.loansInPeriod}`,
        },
        {
          id: "kpi-total-copies",
          label: "Toplam Nüsha",
          value: data.summary.totalCopies,
          detail: `Rafta: ${data.summary.availableCopies} • Hasarlı/Onarım: ${data.summary.damagedOrRepairCopies}`,
        },
        {
          id: "kpi-active-loans",
          label: "Aktif Ödünç",
          value: data.summary.activeLoans,
          detail: `Dönem iade: ${data.summary.returnsInPeriod}`,
        },
        {
          id: "kpi-overdue-loans",
          label: "Gecikmiş Ödünç",
          value: data.summary.overdueLoans,
          detail: data.summary.overdueLoans > 0 ? "Takip gerekiyor" : "Gecikme yok",
          highlight: data.summary.overdueLoans > 0,
        },
        {
          id: "kpi-waiting-reservations",
          label: "Bekleyen Rezervasyon",
          value: data.summary.waitingReservations,
          detail: `Teslime hazır: ${data.summary.readyReservations}`,
        },
        {
          id: "kpi-active-students",
          label: "Aktif Öğrenci",
          value: data.summary.activeStudents,
          detail: `Rezerve nüsha: ${data.summary.reservedCopies}`,
        },
      ]
    : [];

  return (
    <div className="space-y-5" data-testid="reports-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold font-editorial tracking-tight">
            Raporlar
          </h1>
          <p
            className="text-xs mt-0.5"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Koleksiyon, ödünç, iade ve gecikme özeti.
          </p>
        </div>

        {activeTab !== "clearance" && activeTab !== "monthly-readers" && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="reports-period-select" className="sr-only">
              Rapor dönemi
            </label>
            <select
              id="reports-period-select"
              data-testid="reports-period-select"
              value={period}
              onChange={(e) => setPeriod(e.target.value as ReportsPeriod)}
              className="farabi-input rounded px-3 py-1.5 text-sm font-medium"
            >
              {REPORTS_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {REPORTS_PERIOD_LABELS_TR[p]}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void loadReports(period)}
              disabled={loading}
              className="farabi-btn-secondary rounded px-3 py-1.5 text-sm font-semibold cursor-pointer"
            >
              {loading ? "Yükleniyor..." : "Yenile"}
            </button>
          </div>
        )}
      </div>

      {/* Accessible 4-tab navigation */}
      <div
        role="tablist"
        aria-label="Rapor sekmeleri"
        className="flex flex-wrap gap-1 border-b"
        style={{ borderColor: "var(--farabi-border)" }}
      >
        {(
          [
            { id: "overview", label: "Genel Bakış" },
            {
              id: "overdue",
              label: "Gecikmeler",
              badge: data?.summary.overdueLoans ?? 0,
              danger: (data?.summary.overdueLoans ?? 0) > 0,
            },
            {
              id: "clearance",
              label: "Dönem Sonu İlişik Kesme",
            },
            {
              id: "monthly-readers",
              label: "Ayın Okurları",
            },
          ] as const
        ).map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              data-testid={`reports-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold cursor-pointer border-b-2 -mb-px whitespace-nowrap"
              style={
                selected
                  ? {
                      borderBottomColor: "var(--farabi-primary)",
                      color: "var(--farabi-primary-text)",
                      backgroundColor: "var(--farabi-surface)",
                    }
                  : {
                      borderBottomColor: "transparent",
                      color: "var(--farabi-text-muted)",
                      backgroundColor: "transparent",
                    }
              }
            >
              <span>{tab.label}</span>
              {"badge" in tab && (
                <span
                  className="rounded px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none"
                  style={
                    tab.danger
                      ? {
                          backgroundColor: "var(--farabi-danger-soft)",
                          color: "var(--farabi-danger-text)",
                        }
                      : {
                          backgroundColor: "var(--farabi-surface-subtle)",
                          color: "var(--farabi-text-muted)",
                        }
                  }
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border px-3 py-2 text-sm font-medium"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            borderColor: "var(--farabi-danger)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {error}
        </div>
      )}

      {exportMessage && (
        <div
          role="status"
          className="rounded border px-3 py-2 text-sm font-medium"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            borderColor: "var(--farabi-teal)",
            color: "var(--farabi-teal-text)",
          }}
        >
          {exportMessage}
        </div>
      )}

      {activeTab !== "clearance" && loading && !data ? (
        <p className="text-sm" style={{ color: "var(--farabi-text-muted)" }}>
          Rapor verileri yükleniyor...
        </p>
      ) : null}

      {data && activeTab === "overview" && (
        <div className="space-y-5" role="tabpanel" aria-label="Genel Bakış">
          <div
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
            data-testid="reports-kpi-grid"
          >
            {summaryCards.map((card) => {
              const accentColor = card.highlight
                ? "var(--farabi-danger)"
                : card.id === "kpi-active-loans" ||
                    card.id === "kpi-total-copies"
                  ? "var(--farabi-teal)"
                  : card.id === "kpi-waiting-reservations"
                    ? "var(--farabi-gold)"
                    : "var(--farabi-primary)";
              return (
                <div
                  key={card.id}
                  data-testid={card.id}
                  className="farabi-sheet border-t-[3px] p-4"
                  style={{ borderTopColor: accentColor }}
                >
                  <p
                    className="text-xs font-bold uppercase tracking-wider"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {card.label}
                  </p>
                  <p
                    className="text-2xl font-bold mt-1 tabular-nums"
                    style={{
                      color: card.highlight
                        ? "var(--farabi-danger-text)"
                        : "var(--farabi-text)",
                    }}
                  >
                    {card.value}
                  </p>
                  <p
                    className="text-xs mt-1 tabular-nums"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {card.detail}
                  </p>
                </div>
              );
            })}
          </div>

          <MonthlyTrendChart items={data.monthlyTrend} />

          <section className="space-y-2">
            <h2 className="text-sm font-bold">
              En Çok Ödünç Alınan Eserler ({REPORTS_PERIOD_LABELS_TR[data.period]})
            </h2>
            <div className="farabi-sheet overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead style={{ backgroundColor: "var(--farabi-surface-subtle)" }}>
                  <tr
                    className="border-b text-xs uppercase tracking-wide"
                    style={{
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text-muted)",
                    }}
                  >
                    <th className="px-3 py-2 font-bold">Eser Adı</th>
                    <th className="px-3 py-2 font-bold">Yazar</th>
                    <th className="px-3 py-2 font-bold">ISBN</th>
                    <th className="px-3 py-2 font-bold text-right">Ödünç</th>
                    <th className="px-3 py-2 font-bold text-right">
                      Rafta / Toplam
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.topMaterials.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-3 py-4 text-center"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        Seçili dönemde ödünç alınan eser yok.
                      </td>
                    </tr>
                  ) : (
                    data.topMaterials.map((item) => (
                      <tr
                        key={item.schoolMaterialId}
                        className="border-b last:border-b-0"
                        style={{ borderColor: "var(--farabi-border)" }}
                      >
                        <td className="px-3 py-2 font-medium">{item.title}</td>
                        <td
                          className="px-3 py-2"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          {item.author ?? "—"}
                        </td>
                        <td
                          className="px-3 py-2 font-mono text-xs tabular-nums"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          {item.isbn ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums">
                          {item.loanCount}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {item.availableCopies} / {item.totalCopies}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {data && activeTab === "overdue" && (
        <section
          className="space-y-3"
          role="tabpanel"
          aria-label="Gecikmeler"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold tabular-nums">
              Gecikmiş Ödünçler ({data.summary.overdueLoans})
            </h2>
            <button
              type="button"
              data-testid="overdue-export-btn"
              onClick={() => void handleOverdueExport()}
              disabled={exporting}
              className="farabi-btn-primary rounded px-3 py-1.5 text-sm font-bold cursor-pointer"
            >
              {exporting ? "Hazırlanıyor..." : "Gecikme Raporu (.xlsx)"}
            </button>
          </div>

          <div className="farabi-sheet overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead style={{ backgroundColor: "var(--farabi-surface-subtle)" }}>
                <tr
                  className="border-b text-xs uppercase tracking-wider"
                  style={{
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text-muted)",
                  }}
                >
                  <th className="px-3 py-2.5 font-bold">Okul No</th>
                  <th className="px-3 py-2.5 font-bold">Ad Soyad</th>
                  <th className="px-3 py-2.5 font-bold">Sınıf</th>
                  <th className="px-3 py-2.5 font-bold">Eser Adı</th>
                  <th className="px-3 py-2.5 font-bold">Demirbaş No</th>
                  <th className="px-3 py-2.5 font-bold">Son Teslim</th>
                  <th className="px-3 py-2.5 font-bold text-right">Gecikme</th>
                </tr>
              </thead>
              <tbody>
                {data.overdueItems.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-3 py-6 text-center"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      Şu anda gecikmiş ödünç yok.
                    </td>
                  </tr>
                ) : (
                  data.overdueItems.map((item) => (
                    <tr
                      key={item.loanId}
                      className="border-b last:border-b-0"
                      style={{ borderColor: "var(--farabi-border)" }}
                    >
                      <td className="px-3 py-2 font-mono text-xs tabular-nums">
                        {item.schoolNumber ?? "—"}
                      </td>
                      <td className="px-3 py-2 font-medium">
                        {item.studentFullName ?? item.teacherFullName ?? "—"}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {item.teacherFullName !== null
                          ? "Öğretmen"
                          : item.grade && item.section
                            ? `${item.grade}/${item.section}`
                            : (item.grade ?? item.section ?? "—")}
                      </td>
                      <td className="px-3 py-2">{item.title}</td>
                      <td className="px-3 py-2 font-mono text-xs tabular-nums">
                        {item.assetNumber}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatDateTr(item.dueAt)}
                      </td>
                      <td
                        className="px-3 py-2 text-right font-bold tabular-nums"
                        style={{ color: "var(--farabi-danger-text)" }}
                      >
                        {item.overdueDays} gün
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === "clearance" && (
        <section
          role="tabpanel"
          className="space-y-4"
          data-testid="clearance-report-section"
          aria-label="Dönem Sonu İlişik Kesme"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold font-editorial">
                Dönem Sonu İlişik Kesme
              </h2>
              <p
                className="text-xs mt-0.5"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Üzerinde iade edilmemiş kitap bulunan öğrencileri listeleyin ve
                Excel olarak indirin.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="clearance-grade-select" className="sr-only">
                Sınıf / Şube
              </label>
              <select
                id="clearance-grade-select"
                data-testid="clearance-grade-select"
                value={clearanceGradeSection}
                onChange={(e) => setClearanceGradeSection(e.target.value)}
                className="farabi-input rounded px-3 py-1.5 text-sm font-medium"
              >
                <option value="">Tüm Okul</option>
                {(clearanceData?.availableGradeSections ?? []).map((gs) => (
                  <option key={gs} value={gs}>
                    {gs}
                  </option>
                ))}
              </select>

              <button
                type="button"
                data-testid="clearance-refresh-btn"
                onClick={() =>
                  void loadClearance(clearanceGradeSection, clearanceOnlyPending)
                }
                disabled={clearanceLoading}
                className="farabi-btn-secondary rounded px-3 py-1.5 text-sm font-semibold cursor-pointer"
              >
                {clearanceLoading ? "Yükleniyor..." : "Listeyi Yenile"}
              </button>

              <button
                type="button"
                data-testid="clearance-export-btn"
                onClick={() => void handleClearanceExport()}
                disabled={clearanceExporting}
                className="farabi-btn-primary rounded px-3 py-1.5 text-sm font-bold cursor-pointer"
              >
                {clearanceExporting ? "Hazırlanıyor..." : "Excel İndir (.xlsx)"}
              </button>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              data-testid="clearance-only-pending-toggle"
              checked={clearanceOnlyPending}
              onChange={(e) => setClearanceOnlyPending(e.target.checked)}
            />
            <span>Yalnızca üzerinde kitap bulunanları göster</span>
          </label>

          {clearanceError && (
            <div
              role="alert"
              className="rounded border px-3 py-2 text-sm font-medium"
              style={{
                backgroundColor: "var(--farabi-danger-soft)",
                borderColor: "var(--farabi-danger)",
                color: "var(--farabi-danger-text)",
              }}
            >
              {clearanceError}
            </div>
          )}

          {clearanceExportMessage && (
            <div
              role="status"
              data-testid="clearance-export-status"
              className="rounded border px-3 py-2 text-sm font-medium"
              style={{
                backgroundColor: "var(--farabi-teal-soft)",
                borderColor: "var(--farabi-teal)",
                color: "var(--farabi-teal-text)",
              }}
            >
              {clearanceExportMessage}
            </div>
          )}

          {clearanceData && (
            <div
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
              data-testid="clearance-summary-grid"
            >
              <div className="farabi-sheet p-3.5">
                <p
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Toplam Öğrenci
                </p>
                <p className="text-xl font-bold mt-1 tabular-nums">
                  {clearanceData.summary.totalStudents}
                </p>
              </div>
              <div className="farabi-sheet p-3.5">
                <p
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  İlişiksiz
                </p>
                <p
                  className="text-xl font-bold mt-1 tabular-nums"
                  style={{ color: "var(--farabi-teal-text)" }}
                >
                  {clearanceData.summary.clearedStudents}
                </p>
              </div>
              <div
                className="farabi-sheet p-3.5"
                style={{
                  borderColor:
                    clearanceData.summary.pendingStudents > 0
                      ? "var(--farabi-danger)"
                      : "var(--farabi-border)",
                }}
              >
                <p
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Kitap İadesi Bekleyen
                </p>
                <p
                  className="text-xl font-bold mt-1 tabular-nums"
                  style={{
                    color:
                      clearanceData.summary.pendingStudents > 0
                        ? "var(--farabi-danger-text)"
                        : "var(--farabi-text)",
                  }}
                >
                  {clearanceData.summary.pendingStudents}
                </p>
              </div>
              <div className="farabi-sheet p-3.5">
                <p
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Aktif / Geciken Kitap
                </p>
                <p className="text-xl font-bold mt-1 tabular-nums">
                  {clearanceData.summary.totalActiveLoans} /{" "}
                  <span
                    style={{
                      color:
                        clearanceData.summary.totalOverdueLoans > 0
                          ? "var(--farabi-danger-text)"
                          : "inherit",
                    }}
                  >
                    {clearanceData.summary.totalOverdueLoans}
                  </span>
                </p>
              </div>
            </div>
          )}

          <div className="farabi-sheet overflow-x-auto">
            <table
              className="w-full text-sm text-left border-collapse"
              data-testid="clearance-report-table"
            >
              <thead style={{ backgroundColor: "var(--farabi-surface-subtle)" }}>
                <tr
                  className="border-b text-xs uppercase tracking-wide"
                  style={{
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text-muted)",
                  }}
                >
                  <th className="px-3 py-2 font-bold">Okul No</th>
                  <th className="px-3 py-2 font-bold">Ad Soyad</th>
                  <th className="px-3 py-2 font-bold">Sınıf / Şube</th>
                  <th className="px-3 py-2 font-bold">Durum</th>
                  <th className="px-3 py-2 font-bold text-right">
                    Aktif / Geciken
                  </th>
                  <th className="px-3 py-2 font-bold">Üzerindeki Kitaplar</th>
                </tr>
              </thead>
              <tbody>
                {clearanceLoading && !clearanceData ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-4 text-center"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      İlişik kesme listesi yükleniyor...
                    </td>
                  </tr>
                ) : (clearanceData?.items.length ?? 0) === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-4 text-center"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {clearanceOnlyPending
                        ? "Üzerinde iade edilmemiş kitap bulunan öğrenci yok."
                        : "Aktif öğrenci kaydı bulunamadı."}
                    </td>
                  </tr>
                ) : (
                  clearanceData!.items.map((item) => {
                    const isPending = item.clearanceStatus === "pending";
                    return (
                      <tr
                        key={item.studentId}
                        className="border-b last:border-b-0 align-top"
                        style={{ borderColor: "var(--farabi-border)" }}
                      >
                        <td className="px-3 py-2 font-mono text-xs tabular-nums whitespace-nowrap">
                          {item.schoolNumber}
                        </td>
                        <td className="px-3 py-2 font-medium whitespace-nowrap">
                          {item.fullName}
                        </td>
                        <td className="px-3 py-2 tabular-nums whitespace-nowrap">
                          {item.gradeSection}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span
                            className="rounded px-2 py-0.5 text-xs font-bold"
                            style={
                              isPending
                                ? {
                                    backgroundColor: "var(--farabi-danger-soft)",
                                    color: "var(--farabi-danger-text)",
                                  }
                                : {
                                    backgroundColor: "var(--farabi-teal-soft)",
                                    color: "var(--farabi-teal-text)",
                                  }
                            }
                          >
                            {formatClearanceStatusLabel(item.clearanceStatus)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap font-semibold tabular-nums">
                          {item.activeLoanCount} /{" "}
                          <span
                            style={{
                              color:
                                item.overdueLoanCount > 0
                                  ? "var(--farabi-danger-text)"
                                  : "inherit",
                            }}
                          >
                            {item.overdueLoanCount}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {item.unreturnedBooks.length === 0 ? (
                            <span style={{ color: "var(--farabi-text-muted)" }}>
                              —
                            </span>
                          ) : (
                            <ul className="space-y-1">
                              {item.unreturnedBooks.map((book) => (
                                <li key={book.loanId}>
                                  <span className="font-mono font-semibold tabular-nums">
                                    {book.copyBarcode}
                                  </span>{" "}
                                  — {book.title}{" "}
                                  <span
                                    className="tabular-nums"
                                    style={{
                                      color: book.isOverdue
                                        ? "var(--farabi-danger-text)"
                                        : "var(--farabi-text-muted)",
                                    }}
                                  >
                                    (Son: {formatDateTr(book.dueAt)}
                                    {book.isOverdue
                                      ? `, ${book.overdueDays} gün gecikmiş`
                                      : ""}
                                    )
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === "monthly-readers" && <MonthlyReadersTab />}
    </div>
  );
}
