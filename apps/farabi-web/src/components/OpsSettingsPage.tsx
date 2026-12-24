import {
  type ChangeEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  MAX_TEACHER_LOANS_LIMIT,
  AUDIT_ACTION_LABELS_TR,
  SCHOOL_LOGO_MAX_BYTES,
  USER_ROLE_LABELS_TR,
  type AuditFeedItemDto,
  type BackupStatusResponse,
  type SchoolPolicy,
  type UserRole,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTimeTr } from "../lib/date-format";
import {
  deleteSchoolLogo,
  downloadSchoolBackupSnapshot,
  fetchAuditFeed,
  fetchBackupStatus,
  fetchSchoolPolicy,
  updateSchoolPolicy,
  uploadSchoolLogo,
} from "../lib/reports-client";
import { triggerBrowserDownload } from "../lib/transfer-client";
import { CoverBackfillPanel } from "./CoverBackfillPanel";
import { SchoolLogoBadge } from "./SchoolLogoBadge";

function formatAge(hours: number): string {
  if (hours < 1) {
    return "1 saatten kısa süre önce";
  }
  return hours < 48
    ? `${hours} saat önce`
    : `${Math.floor(hours / 24)} gün önce`;
}

function ServerBackupStatus({ backup }: { backup: BackupStatusResponse }) {
  const isFresh = backup.status === "fresh";
  return (
    <section
      data-testid="server-backup-status"
      data-status={backup.status}
      className="rounded border px-4 py-3 text-sm space-y-1"
      style={
        isFresh
          ? {
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
            }
          : {
              backgroundColor: "var(--warning-bg)",
              borderColor: "var(--warning-border)",
              color: "var(--warning-fg)",
            }
      }
    >
      <h3 className="font-bold">
        {backup.status === "missing"
          ? "Kayıtlı sunucu yedeği yok"
          : isFresh
            ? "Sunucu yedeği güncel"
            : "Sunucu yedeği gecikti"}
      </h3>
      {backup.lastBackupAt !== null && backup.ageHours !== null && (
        <p className="break-words">
          Son yedek: {formatDateTimeTr(backup.lastBackupAt)} (
          {formatAge(backup.ageHours)}) · {backup.fileName}
        </p>
      )}
      {!isFresh && (
        <p>
          Sunucudaki zamanlanmış yedeklemeyi ve{" "}
          <code>backups/farabi-backup.log</code> dosyasını kontrol edin.
        </p>
      )}
    </section>
  );
}

interface OpsSettingsPageProps {
  userRole: UserRole;
  schoolLogoDataUrl?: string | null;
  onSchoolLogoUpdated?: (dataUrl: string | null) => void;
}

export default function OpsSettingsPage({
  userRole,
  schoolLogoDataUrl = null,
  onSchoolLogoUpdated,
}: OpsSettingsPageProps) {
  const isSchoolAdmin = userRole === "school_admin";

  const [schoolName, setSchoolName] = useState("");
  const [schoolCode, setSchoolCode] = useState("");
  const [currentLogoUrl, setCurrentLogoUrl] = useState<string | null>(
    schoolLogoDataUrl,
  );
  const [pendingLogoUrl, setPendingLogoUrl] = useState<string | null>(null);
  const [savingLogo, setSavingLogo] = useState(false);
  const logoFileInputRef = useRef<HTMLInputElement>(null);
  const [policy, setPolicy] = useState<SchoolPolicy>({
    maxActiveLoans: 3,
    maxTeacherLoans: 5,
    loanPeriodDays: 14,
    maxRenewals: 1,
    reservationHoldHours: 48,
    blockCheckoutWhenOverdue: true,
    socialFeedEnabled: true,
    kioskEnabled: true,
  });
  const [backupStatus, setBackupStatus] = useState<BackupStatusResponse | null>(
    null,
  );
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
      const [policyRes, auditRes, backupRes] = await Promise.all([
        fetchSchoolPolicy(),
        fetchAuditFeed(20),
        isSchoolAdmin ? fetchBackupStatus() : null,
      ]);
      setBackupStatus(backupRes);
      setSchoolName(policyRes.schoolName);
      setSchoolCode(policyRes.schoolCode);
      setPolicy(policyRes.policy);
      setAuditItems(auditRes.items);
    } catch (err) {
      setError(formatApiError(err, "Ayarlar ve denetim kayıtları yüklenemedi."));
    } finally {
      setLoading(false);
    }
  }, [isSchoolAdmin]);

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
        maxTeacherLoans: Number(policy.maxTeacherLoans),
        loanPeriodDays: Number(policy.loanPeriodDays),
        maxRenewals: Number(policy.maxRenewals),
        reservationHoldHours: Number(policy.reservationHoldHours),
        blockCheckoutWhenOverdue: policy.blockCheckoutWhenOverdue,
        socialFeedEnabled: policy.socialFeedEnabled,
        kioskEnabled: policy.kioskEnabled,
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

  useEffect(() => {
    setCurrentLogoUrl(schoolLogoDataUrl);
  }, [schoolLogoDataUrl]);

  const handleLogoFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setNotice(null);
    const file = event.target.files?.[0];
    if (!file) {
      setPendingLogoUrl(null);
      return;
    }
    const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
    if (!allowed.has(file.type)) {
      setPendingLogoUrl(null);
      event.target.value = "";
      setError(
        "Yalnızca PNG, JPEG veya WebP formatında görsel seçebilirsiniz (SVG desteklenmez).",
      );
      return;
    }
    if (file.size > SCHOOL_LOGO_MAX_BYTES) {
      setPendingLogoUrl(null);
      event.target.value = "";
      setError("Logo dosyası en fazla 128 KB boyutunda olabilir.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPendingLogoUrl(reader.result);
      }
    };
    reader.onerror = () => {
      setError("Logo dosyası okunamadı.");
    };
    reader.readAsDataURL(file);
  };

  const handleSaveLogo = async () => {
    if (!isSchoolAdmin || !pendingLogoUrl || savingLogo) {
      return;
    }
    setSavingLogo(true);
    setError(null);
    setNotice(null);
    try {
      const res = await uploadSchoolLogo(pendingLogoUrl);
      setCurrentLogoUrl(res.schoolLogoDataUrl);
      setPendingLogoUrl(null);
      if (logoFileInputRef.current) {
        logoFileInputRef.current.value = "";
      }
      onSchoolLogoUpdated?.(res.schoolLogoDataUrl);
      setNotice("Okul logosu başarıyla güncellendi.");
      const auditRes = await fetchAuditFeed(20);
      setAuditItems(auditRes.items);
    } catch (err) {
      setError(formatApiError(err, "Okul logosu kaydedilemedi."));
    } finally {
      setSavingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    if (!isSchoolAdmin || savingLogo) {
      return;
    }
    setSavingLogo(true);
    setError(null);
    setNotice(null);
    try {
      const res = await deleteSchoolLogo();
      setCurrentLogoUrl(res.schoolLogoDataUrl);
      setPendingLogoUrl(null);
      if (logoFileInputRef.current) {
        logoFileInputRef.current.value = "";
      }
      onSchoolLogoUpdated?.(null);
      setNotice("Okul logosu kaldırıldı; monogram görünümüne dönüldü.");
      const auditRes = await fetchAuditFeed(20);
      setAuditItems(auditRes.items);
    } catch (err) {
      setError(formatApiError(err, "Okul logosu kaldırılamadı."));
    } finally {
      setSavingLogo(false);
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

      {backupStatus && <ServerBackupStatus backup={backupStatus} />}

      {isSchoolAdmin && (
        <section
          data-testid="school-logo-card"
          className="rounded border p-4 space-y-3"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <div className="flex flex-wrap items-center gap-4">
            <SchoolLogoBadge
              schoolName={schoolName || "Okul"}
              logoDataUrl={pendingLogoUrl ?? currentLogoUrl}
              size="lg"
            />
            <div className="flex-1 min-w-[200px] space-y-1">
              <h3 className="text-sm font-bold">Okul Logosu</h3>
              <p
                className="text-xs"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                PNG, JPEG veya WebP · En fazla 128 KB (SVG güvenlik nedeniyle desteklenmez).
                Logo kaldırıldığında okul adının baş harflerinden monogram gösterilir.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                <input
                  ref={logoFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoFileChange}
                  data-testid="school-logo-input"
                  aria-label="Okul logosu dosyası seç"
                  className="text-xs max-w-full"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveLogo()}
                  disabled={!pendingLogoUrl || savingLogo}
                  data-testid="school-logo-save-btn"
                  className="rounded px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }}
                >
                  {savingLogo ? "Kaydediliyor..." : "Logoyu Kaydet"}
                </button>
                {(currentLogoUrl || pendingLogoUrl) && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveLogo()}
                    disabled={savingLogo}
                    data-testid="school-logo-remove-btn"
                    className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--farabi-surface-subtle)",
                      borderColor: "var(--farabi-border-strong)",
                      color: "var(--farabi-danger-text)",
                    }}
                  >
                    Logoyu Kaldır
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      <CoverBackfillPanel canControl={isSchoolAdmin} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        <section
          className="rounded border p-4 space-y-4"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <div>
            <h3 className="text-sm font-bold">Kütüphane Dolaşım Politikası</h3>
            {!isSchoolAdmin && (
              <p
                className="text-xs mt-1 font-medium"
                data-testid="policy-readonly-notice"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Bu ayarlar salt okunurdur; değişiklik yalnızca Okul Yöneticisi
                tarafından yapılabilir.
              </p>
            )}
          </div>

          <form
            onSubmit={(e) => void handleSavePolicy(e)}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1 text-xs">
                <span className="font-semibold">
                  Öğrenci Ödünç Limiti (1–10)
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
                  className="w-full rounded border px-3 py-1.5 text-sm tabular-nums disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="font-semibold">
                  Öğretmen Ödünç Limiti (1–{MAX_TEACHER_LOANS_LIMIT})
                </span>
                <input
                  type="number"
                  min={1}
                  max={MAX_TEACHER_LOANS_LIMIT}
                  step={1}
                  required
                  data-testid="policy-max-teacher-loans"
                  disabled={!isSchoolAdmin || loading || savingPolicy}
                  value={policy.maxTeacherLoans}
                  onChange={(e) =>
                    setPolicy((prev) => ({
                      ...prev,
                      maxTeacherLoans: Number(e.target.value),
                    }))
                  }
                  className="w-full rounded border px-3 py-1.5 text-sm tabular-nums disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                />
              </label>

              <label className="block space-y-1 text-xs">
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
                  className="w-full rounded border px-3 py-1.5 text-sm tabular-nums disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                />
              </label>

              <label className="block space-y-1 text-xs">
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
                  className="w-full rounded border px-3 py-1.5 text-sm tabular-nums disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                />
              </label>

              <label className="block space-y-1 text-xs">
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
                  className="w-full rounded border px-3 py-1.5 text-sm tabular-nums disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                />
              </label>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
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
                <span>
                  Gecikmiş kitabı bulunan öğrenciye veya öğretmene yeni ödünç vermeyi engelle
                </span>
              </label>

              <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  data-testid="policy-social-feed-checkbox"
                  disabled={!isSchoolAdmin || loading || savingPolicy}
                  checked={policy.socialFeedEnabled}
                  onChange={(e) =>
                    setPolicy((prev) => ({
                      ...prev,
                      socialFeedEnabled: e.target.checked,
                    }))
                  }
                />
                <span>
                  Öğrenci okuma akışı ve arkadaş takibine izin ver (isteğe
                  bağlı, yorumsuz/mesajlaşmasız)
                </span>
              </label>

              <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  data-testid="policy-kiosk-enabled-checkbox"
                  disabled={!isSchoolAdmin || loading || savingPolicy}
                  checked={policy.kioskEnabled}
                  onChange={(e) =>
                    setPolicy((prev) => ({
                      ...prev,
                      kioskEnabled: e.target.checked,
                    }))
                  }
                />
                <span>
                  Girişsiz Teneffüs Raf Bulucu (Kiosk) ekranına izin ver
                  (yalnızca katalog &amp; raf bilgisi, sıfır öğrenci verisi)
                </span>
              </label>
            </div>

            {isSchoolAdmin && (
              <div>
                <button
                  type="submit"
                  data-testid="policy-save-btn"
                  disabled={loading || savingPolicy}
                  className="rounded px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }}
                >
                  {savingPolicy ? "Kaydediliyor..." : "Politikayı Kaydet"}
                </button>
              </div>
            )}
          </form>
        </section>

        <section
          className="rounded border p-4 flex flex-col justify-between gap-4"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <div className="space-y-2.5">
            <h3 className="text-sm font-bold">Okul Veri Yedeği (JSON)</h3>
            {isSchoolAdmin ? (
              <p
                className="text-sm leading-relaxed"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Bu anlık yedek yalnızca kendi okulunuza ait birimleri, aktif
                eser ve nüshaları, temel öğrenci listesini, ödünç ve rezervasyon
                geçmişini içerir.
              </p>
            ) : (
              <p
                className="text-sm"
                data-testid="backup-restricted-notice"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Okul veri yedeği indirme işlemi yalnızca Okul Yöneticisi rolüne
                açıktır.
              </p>
            )}
            {isSchoolAdmin && (
              <div
                className="rounded border px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--farabi-surface-subtle)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text-muted)",
                }}
              >
                <strong style={{ color: "var(--farabi-text)" }}>
                  KVKK Koruması:
                </strong>{" "}
                Parola özetleri, oturum belirteçleri ve ham öğrenci kart kodları
                dışa aktarıma dahil edilmez.
              </div>
            )}
          </div>

          {isSchoolAdmin && (
            <div>
              <button
                type="button"
                data-testid="backup-download-btn"
                disabled={downloadingBackup}
                onClick={() => void handleDownloadBackup()}
                className="rounded px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }}
              >
                {downloadingBackup
                  ? "Yedek Hazırlanıyor..."
                  : "Okul Yedeği İndir (.json)"}
              </button>
            </div>
          )}
        </section>
      </div>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Son Denetim Kayıtları</h3>
          <span
            className="text-xs font-semibold tabular-nums"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            {auditItems.length} kayıt
          </span>
        </div>
        <div
          className="overflow-x-auto rounded border"
          data-testid="audit-feed-table"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <table className="w-full text-sm text-left border-collapse">
            <thead style={{ backgroundColor: "var(--farabi-surface-subtle)" }}>
              <tr
                className="border-b text-xs uppercase tracking-wider"
                style={{
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text-muted)",
                }}
              >
                <th className="px-3 py-2.5 font-bold">Tarih</th>
                <th className="px-3 py-2.5 font-bold">İşlem</th>
                <th className="px-3 py-2.5 font-bold">Kullanıcı</th>
                <th className="px-3 py-2.5 font-bold">Özet</th>
              </tr>
            </thead>
            <tbody>
              {loading && auditItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-3 py-5 text-center text-sm"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Denetim kayıtları yükleniyor...
                  </td>
                </tr>
              ) : auditItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-3 py-5 text-center text-sm"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Henüz kaydedilmiş bir denetim olayı bulunmuyor.
                  </td>
                </tr>
              ) : (
                auditItems.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b last:border-b-0"
                    style={{ borderColor: "var(--farabi-border)" }}
                  >
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-xs tabular-nums">
                      {formatDateTimeTr(item.createdAt)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className="inline-block rounded px-2 py-0.5 text-xs font-semibold"
                        style={{
                          backgroundColor: "var(--farabi-surface-subtle)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        {AUDIT_ACTION_LABELS_TR[item.action] ?? item.action}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-medium">
                        {item.actorName ?? "Sistem"}
                      </span>
                      {item.actorRole ? (
                        <span
                          className="block text-xs"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          {USER_ROLE_LABELS_TR[item.actorRole]}
                        </span>
                      ) : null}
                    </td>
                    <td
                      className="px-3 py-2 text-xs"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {item.safeSummary}
                    </td>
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
