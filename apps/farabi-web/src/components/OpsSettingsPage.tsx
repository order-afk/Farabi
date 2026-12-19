import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AUDIT_ACTION_LABELS_TR,
  USER_ROLE_LABELS_TR,
  type AuditFeedItemDto,
  type SchoolPolicy,
  type UserRole,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTimeTr } from "../lib/date-format";
import {
  downloadSchoolBackupSnapshot,
  fetchAuditFeed,
  fetchSchoolPolicy,
  updateSchoolPolicy,
} from "../lib/reports-client";
import { triggerBrowserDownload } from "../lib/transfer-client";

interface OpsSettingsPageProps {
  userRole: UserRole;
}

export default function OpsSettingsPage({ userRole }: OpsSettingsPageProps) {
  const isSchoolAdmin = userRole === "school_admin";

  const [schoolName, setSchoolName] = useState("");
  const [schoolCode, setSchoolCode] = useState("");
  const [policy, setPolicy] = useState<SchoolPolicy>({
    maxActiveLoans: 3,
    loanPeriodDays: 14,
    maxRenewals: 1,
    reservationHoldHours: 48,
    blockCheckoutWhenOverdue: true,
  });
  const [auditItems, setAuditItems] = useState<AuditFeedItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const policySaveLockRef = useRef(false);
  const backupLockRef = useRef(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [policyRes, auditRes] = await Promise.all([
        fetchSchoolPolicy(),
        fetchAuditFeed(20),
      ]);
      setSchoolName(policyRes.schoolName);
      setSchoolCode(policyRes.schoolCode);
      setPolicy(policyRes.policy);
      setAuditItems(auditRes.items);
    } catch (err) {
      setError(formatApiError(err, "Ayarlar ve denetim kayıtları yüklenemedi."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSavePolicy = async (event: FormEvent) => {
    event.preventDefault();
    if (!isSchoolAdmin || policySaveLockRef.current) {
      return;
    }

    policySaveLockRef.current = true;
    setSavingPolicy(true);
    setError(null);
    setNotice(null);

    try {
      const updated = await updateSchoolPolicy({
        maxActiveLoans: Number(policy.maxActiveLoans),
        loanPeriodDays: Number(policy.loanPeriodDays),
        maxRenewals: Number(policy.maxRenewals),
        reservationHoldHours: Number(policy.reservationHoldHours),
        blockCheckoutWhenOverdue: policy.blockCheckoutWhenOverdue,
      });
      setPolicy(updated.policy);
      setNotice("Kütüphane dolaşım politikası güncellendi.");

      const auditRes = await fetchAuditFeed(20);
      setAuditItems(auditRes.items);
    } catch (err) {
      setError(formatApiError(err, "Dolaşım politikası kaydedilemedi."));
    } finally {
      policySaveLockRef.current = false;
      setSavingPolicy(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (!isSchoolAdmin || backupLockRef.current) {
      return;
    }

    backupLockRef.current = true;
    setDownloadingBackup(true);
    setError(null);
    setNotice(null);

    try {
      const file = await downloadSchoolBackupSnapshot();
      triggerBrowserDownload(file);
      setNotice(`KVKK uyumlu okul yedeği indirildi: ${file.filename}`);

      const auditRes = await fetchAuditFeed(20);
      setAuditItems(auditRes.items);
    } catch (err) {
      setError(formatApiError(err, "Okul yedek dosyası (.json) indirilemedi."));
    } finally {
      backupLockRef.current = false;
      setDownloadingBackup(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="ops-settings-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Ayarlar, Denetim ve Yedekleme</h2>
          <p
            className="text-sm mt-1"
            style={{ color: "var(--text-secondary)" }}
          >
            {schoolName
              ? `${schoolName} (${schoolCode}) için dolaşım politikaları ve güvenli işlem geçmişi.`
              : "Okul dolaşım politikaları, denetim kayıtları ve veri yedekleme."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
          style={{
            backgroundColor: "var(--surface-page)",
            borderColor: "var(--border-default)",
            color: "var(--text-primary)",
          }}
        >
          {loading ? "Yükleniyor..." : "Yenile"}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border px-3 py-2 text-sm font-medium"
          style={{
            backgroundColor: "var(--error-bg, #fef2f2)",
            borderColor: "var(--error-border, #dc2626)",
            color: "var(--error-fg, #991b1b)",
          }}
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded border px-3 py-2 text-sm font-medium"
          style={{
            backgroundColor: "var(--badge-bg)",
            borderColor: "var(--border-default)",
            color: "var(--badge-fg)",
          }}
        >
          {notice}
        </div>
      )}

      <section
        className="rounded border p-4 space-y-4"
        style={{
          backgroundColor: "var(--surface-page)",
          borderColor: "var(--border-default)",
        }}
      >
        <div>
          <h3 className="text-sm font-bold">Kütüphane Dolaşım Politikası</h3>
          {!isSchoolAdmin && (
            <p
              className="text-xs mt-1 font-medium"
              data-testid="policy-readonly-notice"
              style={{ color: "var(--text-secondary)" }}
            >
              Bu ayarlar salt okunurdur; değişiklik yalnızca Okul Yöneticisi tarafından yapılabilir.
            </p>
          )}
        </div>

        <form onSubmit={(e) => void handleSavePolicy(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1 text-sm">
              <span className="font-semibold">
                Maksimum Aktif Ödünç (1–10)
              </span>
              <input
                type="number"
                min={1}
                max={10}
                step={1}
                required
                data-testid="policy-max-active-loans"
                disabled={!isSchoolAdmin || loading || savingPolicy}
                value={policy.maxActiveLoans}
                onChange={(e) =>
                  setPolicy((prev) => ({
                    ...prev,
                    maxActiveLoans: Number(e.target.value),
                  }))
                }
                className="w-full rounded border px-3 py-1.5 text-sm disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="font-semibold">Ödünç Süresi / Gün (1–60)</span>
              <input
                type="number"
                min={1}
                max={60}
                step={1}
                required
                data-testid="policy-loan-period-days"
                disabled={!isSchoolAdmin || loading || savingPolicy}
                value={policy.loanPeriodDays}
                onChange={(e) =>
                  setPolicy((prev) => ({
                    ...prev,
                    loanPeriodDays: Number(e.target.value),
                  }))
                }
                className="w-full rounded border px-3 py-1.5 text-sm disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="font-semibold">
                Maksimum Süre Uzatma (0–5)
              </span>
              <input
                type="number"
                min={0}
                max={5}
                step={1}
                required
                data-testid="policy-max-renewals"
                disabled={!isSchoolAdmin || loading || savingPolicy}
                value={policy.maxRenewals}
                onChange={(e) =>
                  setPolicy((prev) => ({
                    ...prev,
                    maxRenewals: Number(e.target.value),
                  }))
                }
                className="w-full rounded border px-3 py-1.5 text-sm disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="font-semibold">
                Rezervasyon Bekletme / Saat (12–168)
              </span>
              <input
                type="number"
                min={12}
                max={168}
                step={1}
                required
                data-testid="policy-reservation-hold-hours"
                disabled={!isSchoolAdmin || loading || savingPolicy}
                value={policy.reservationHoldHours}
                onChange={(e) =>
                  setPolicy((prev) => ({
                    ...prev,
                    reservationHoldHours: Number(e.target.value),
                  }))
                }
                className="w-full rounded border px-3 py-1.5 text-sm disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </label>
          </div>

          <label className="inline-flex items-center gap-2 text-sm font-medium cursor-pointer">
            <input
              type="checkbox"
              data-testid="policy-block-overdue"
              disabled={!isSchoolAdmin || loading || savingPolicy}
              checked={policy.blockCheckoutWhenOverdue}
              onChange={(e) =>
                setPolicy((prev) => ({
                  ...prev,
                  blockCheckoutWhenOverdue: e.target.checked,
                }))
              }
            />
            <span>Gecikmiş kitabı bulunan öğrenciye yeni ödünç vermeyi engelle</span>
          </label>

          {isSchoolAdmin && (
            <div>
              <button
                type="submit"
                data-testid="policy-save-btn"
                disabled={loading || savingPolicy}
                className="rounded px-4 py-2 text-sm font-bold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--brand-bg)",
                  color: "var(--brand-fg)",
                }}
              >
                {savingPolicy ? "Kaydediliyor..." : "Politikayı Kaydet"}
              </button>
            </div>
          )}
        </form>
      </section>

      <section
        className="rounded border p-4 space-y-3"
        style={{
          backgroundColor: "var(--surface-page)",
          borderColor: "var(--border-default)",
        }}
      >
        <h3 className="text-sm font-bold">Okul Veri Yedeği (JSON)</h3>
        {isSchoolAdmin ? (
          <>
            <p
              className="text-sm"
              style={{ color: "var(--text-secondary)" }}
            >
              Bu anlık yedek yalnızca kendi okulunuza ait birimleri, aktif eser ve
              nüshaları, temel öğrenci listesini, ödünç ve rezervasyon geçmişini
              içerir. KVKK güvenliği gereği parola özetleri, oturum belirteçleri ve
              ham öğrenci kart kodları dışa aktarıma dahil edilmez.
            </p>
            <div>
              <button
                type="button"
                data-testid="backup-download-btn"
                disabled={downloadingBackup}
                onClick={() => void handleDownloadBackup()}
                className="rounded px-4 py-2 text-sm font-bold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--brand-bg)",
                  color: "var(--brand-fg)",
                }}
              >
                {downloadingBackup
                  ? "Yedek Hazırlanıyor..."
                  : "Okul Yedeği İndir (.json)"}
              </button>
            </div>
          </>
        ) : (
          <p
            className="text-sm"
            data-testid="backup-restricted-notice"
            style={{ color: "var(--text-secondary)" }}
          >
            Okul veri yedeği indirme işlemi yalnızca Okul Yöneticisi rolüne açıktır.
          </p>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-bold">Son Denetim Kayıtları</h3>
        <div
          className="overflow-x-auto rounded border"
          data-testid="audit-feed-table"
          style={{ borderColor: "var(--border-default)" }}
        >
          <table className="w-full text-sm text-left border-collapse">
            <thead style={{ backgroundColor: "var(--surface-page)" }}>
              <tr
                className="border-b"
                style={{ borderColor: "var(--border-default)" }}
              >
                <th className="px-3 py-2 font-bold">Tarih</th>
                <th className="px-3 py-2 font-bold">İşlem</th>
                <th className="px-3 py-2 font-bold">Kullanıcı</th>
                <th className="px-3 py-2 font-bold">Özet</th>
              </tr>
            </thead>
            <tbody>
              {loading && auditItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-3 py-4 text-center"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    Denetim kayıtları yükleniyor...
                  </td>
                </tr>
              ) : auditItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-3 py-4 text-center"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    Henüz kaydedilmiş bir denetim olayı bulunmuyor.
                  </td>
                </tr>
              ) : (
                auditItems.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b last:border-b-0"
                    style={{ borderColor: "var(--border-default)" }}
                  >
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-xs">
                      {formatDateTimeTr(item.createdAt)}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {AUDIT_ACTION_LABELS_TR[item.action] ?? item.action}
                    </td>
                    <td className="px-3 py-2">
                      {item.actorName ?? "Sistem"}
                      {item.actorRole ? (
                        <span
                          className="block text-xs"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          {USER_ROLE_LABELS_TR[item.actorRole]}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">{item.safeSummary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
