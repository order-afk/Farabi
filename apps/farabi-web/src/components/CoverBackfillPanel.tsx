import { useCallback, useEffect, useRef, useState } from "react";
import type { CoverBackfillJobDto, CoverBackfillResponse } from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTimeTr } from "../lib/date-format";
import {
  changeCoverBackfill,
  fetchCoverBackfill,
  startCoverBackfill,
} from "../lib/inventory-client";

const POLL_MS = 3000;

const COUNTERS = [
  ["processed", "İşlenen"],
  ["matched", "Kapak bulunan"],
  ["skipped", "Atlanan"],
  ["failed", "Alınamayan"],
] as const;

function jobText(job: CoverBackfillJobDto, online: boolean): string {
  switch (job.status) {
    case "running":
      return online
        ? "Kapaklar aranıyor. Bu sayfayı kapatabilirsiniz; işlem sunucuda devam eder."
        : "İşlem bekliyor: bu sunucuda internetten kitap bilgisi alma kapalı.";
    case "paused":
      return {
        user: "İşlem duraklatıldı.",
        offline:
          "İnternete ulaşılamadığı için işlem duraklatıldı. Bağlantı gelince kaldığı yerden devam ettirebilirsiniz.",
        rate_limited:
          "Kapak kaynakları şu anda yeni istek kabul etmiyor; işlem duraklatıldı. Bir süre sonra kaldığı yerden devam ettirebilirsiniz.",
      }[job.pauseReason ?? "user"];
    case "completed":
      return `Son arama ${formatDateTimeTr(job.finishedAt ?? job.startedAt)} tarihinde bitti.`;
    case "cancelled":
      return "Son arama iptal edildi. Bulunan kapaklar duruyor.";
  }
}

/** Looks for missing covers online. Administrators control it, librarians see how far it is. */
export function CoverBackfillPanel({ canControl }: { canControl: boolean }) {
  const [state, setState] = useState<CoverBackfillResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** An answer that was asked for before the last click no longer counts. */
  const latestRequest = useRef(0);

  const load = useCallback(async (showError: boolean) => {
    const request = ++latestRequest.current;
    try {
      const next = await fetchCoverBackfill();
      if (request === latestRequest.current) setState(next);
    } catch (err) {
      if (showError && request === latestRequest.current) {
        setError(formatApiError(err, "Eksik kapakların durumu yüklenemedi."));
      }
    }
  }, []);

  useEffect(() => {
    void load(true);
    return () => {
      latestRequest.current += 1;
    };
  }, [load]);

  const running = state?.online === true && state.job?.status === "running";
  useEffect(() => {
    if (!running) return;
    // A poll that fails says nothing about the job, and the next one follows soon.
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, load]);

  const run = async (change: () => Promise<CoverBackfillResponse>) => {
    setBusy(true);
    setError(null);
    const request = ++latestRequest.current;
    try {
      const next = await change();
      if (request === latestRequest.current) setState(next);
    } catch (err) {
      setError(formatApiError(err, "İşlem yapılamadı."));
      await load(false);
    } finally {
      setBusy(false);
    }
  };

  const job = state?.job ?? null;
  const isOpen = job?.status === "running" || job?.status === "paused";
  const percent =
    job && job.total > 0 ? Math.floor((job.processed / job.total) * 100) : 0;

  const button = (
    testId: string,
    label: string,
    change: () => Promise<CoverBackfillResponse>,
    options: { primary?: boolean; disabled?: boolean } = {},
  ) => (
    <button
      type="button"
      disabled={busy || options.disabled}
      onClick={() => void run(change)}
      data-testid={testId}
      className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      style={
        options.primary
          ? {
              backgroundColor: "var(--farabi-primary)",
              borderColor: "var(--farabi-primary)",
              color: "var(--farabi-on-primary)",
            }
          : {
              backgroundColor: "var(--farabi-surface-subtle)",
              borderColor: "var(--farabi-border-strong)",
              color: "var(--farabi-text)",
            }
      }
    >
      {label}
    </button>
  );

  return (
    <section
      data-testid="cover-backfill-panel"
      data-status={job?.status ?? "none"}
      aria-labelledby="cover-backfill-heading"
      className="rounded border p-4 space-y-3"
      style={{
        backgroundColor: "var(--farabi-surface)",
        borderColor: "var(--farabi-border)",
      }}
    >
      <div className="space-y-1">
        <h3 id="cover-backfill-heading" className="text-sm font-bold">
          Eksik Kapakları İnternetten Tamamla
        </h3>
        <p className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
          Kapağı olmayan kitaplar Open Library ve Google Books&apos;ta ISBN ile, ISBN
          yoksa kitap ve yazar adıyla aranır. Yalnızca bu bilgiler gönderilir. Emin
          olunamayan kitaplar atlanır; sizin yüklediğiniz veya kaldırdığınız kapaklar
          değişmez.
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded border px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {error}
        </p>
      )}

      {state && (
        <>
          <p className="text-xs" data-testid="cover-backfill-missing">
            Kapağı olmayan kitap: <strong>{state.missingCovers}</strong>
            {!isOpen && (
              <>
                {" "}
                · Aranacak: <strong>{state.eligible}</strong>
              </>
            )}
          </p>

          {job && (
            <div className="space-y-2">
              <p role="status" className="text-xs" data-testid="cover-backfill-status">
                {jobText(job, state.online)}
              </p>
              {isOpen && (
                <div className="flex items-center gap-2">
                  <div
                    role="progressbar"
                    aria-label="Kapak tamamlama ilerlemesi"
                    aria-valuemin={0}
                    aria-valuemax={job.total}
                    aria-valuenow={job.processed}
                    aria-valuetext={`${job.total} kitaptan ${job.processed} tanesi işlendi`}
                    className="h-2 flex-1 rounded-full overflow-hidden"
                    style={{ backgroundColor: "var(--farabi-border)" }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${percent}%`,
                        backgroundColor: "var(--farabi-primary)",
                      }}
                    />
                  </div>
                  <span className="text-xs font-semibold tabular-nums">%{percent}</span>
                </div>
              )}
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                {COUNTERS.map(([key, label]) => (
                  <div
                    key={key}
                    className="rounded border px-3 py-2"
                    style={{
                      backgroundColor: "var(--farabi-surface-subtle)",
                      borderColor: "var(--farabi-border)",
                    }}
                  >
                    <dt style={{ color: "var(--farabi-text-muted)" }}>{label}</dt>
                    <dd
                      className="text-base font-bold tabular-nums"
                      data-testid={`cover-backfill-${key}`}
                    >
                      {job[key]}
                      {key === "processed" && ` / ${job.total}`}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {!state.online && !isOpen && (
            <p className="text-xs" data-testid="cover-backfill-disabled">
              Bu sunucuda internetten kitap bilgisi alma kapalı.
            </p>
          )}

          {canControl ? (
            <div className="flex flex-wrap gap-2">
              {!isOpen &&
                button("cover-backfill-start", "Eksik Kapakları Ara", startCoverBackfill, {
                  primary: true,
                  disabled: !state.online || state.eligible === 0,
                })}
              {job?.status === "running" &&
                button("cover-backfill-pause", "Duraklat", () =>
                  changeCoverBackfill("pause"),
                )}
              {job?.status === "paused" &&
                button(
                  "cover-backfill-resume",
                  "Devam Et",
                  () => changeCoverBackfill("resume"),
                  { primary: true, disabled: !state.online },
                )}
              {isOpen &&
                button("cover-backfill-cancel", "İptal Et", () =>
                  changeCoverBackfill("cancel"),
                )}
            </div>
          ) : (
            <p className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
              Bu işlemi okul yöneticisi başlatabilir.
            </p>
          )}
        </>
      )}
    </section>
  );
}
