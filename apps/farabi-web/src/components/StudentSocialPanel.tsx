import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  SocialFeedEventDto,
  SocialPeerDto,
  SocialStatusDto,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTr } from "../lib/date-format";
import {
  fetchSocialFeed,
  fetchSocialPeers,
  fetchSocialStatus,
  followSocialPeer,
  unfollowSocialPeer,
  updateSocialOptIn,
} from "../lib/reading-api";
import { BookCover } from "./BookCover";
import { SearchIcon, StudentsIcon } from "./Icons";

type SocialTab = "following" | "class" | "peers";

function renderStars(rating: number | null): string {
  if (!rating || rating < 1) return "";
  const filled = Math.min(5, Math.max(0, rating));
  return "★".repeat(filled) + "☆".repeat(5 - filled);
}

function renderEventBadge(event: SocialFeedEventDto): string {
  if (event.eventType === "FINISHED_BOOK") {
    return event.rating
      ? `Bitirdi · ${renderStars(event.rating)}`
      : "Bitirdi";
  }
  if (event.eventType === "STARTED_BOOK") {
    return "Okumaya başladı";
  }
  return `${event.goalYear ?? ""} Hedefine Ulaştı (${event.goalTarget ?? 0} kitap)`.trim();
}

export default function StudentSocialPanel() {
  const [status, setStatus] = useState<SocialStatusDto | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [togglingOptIn, setTogglingOptIn] = useState(false);
  const [activeTab, setActiveTab] = useState<SocialTab>("following");

  const [feedItems, setFeedItems] = useState<SocialFeedEventDto[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);

  const [peers, setPeers] = useState<SocialPeerDto[]>([]);
  const [peerQuery, setPeerQuery] = useState("");
  const [appliedPeerQuery, setAppliedPeerQuery] = useState("");
  const [loadingPeers, setLoadingPeers] = useState(false);
  const [busyPeerId, setBusyPeerId] = useState<string | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const s = await fetchSocialStatus();
      setStatus(s);
    } catch {
      setStatus(null);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const loadFeed = useCallback(async (scope: "following" | "class") => {
    setLoadingFeed(true);
    setErrorMessage(null);
    try {
      const res = await fetchSocialFeed(scope);
      setFeedItems(res.items);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Okuma akışı yüklenemedi."));
    } finally {
      setLoadingFeed(false);
    }
  }, []);

  const loadPeers = useCallback(async (q: string) => {
    setLoadingPeers(true);
    setErrorMessage(null);
    try {
      const res = await fetchSocialPeers({ q: q || undefined, limit: 20 });
      setPeers(res.items);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Arkadaş listesi yüklenemedi."));
    } finally {
      setLoadingPeers(false);
    }
  }, []);

  useEffect(() => {
    if (!status?.schoolSocialEnabled || !status.socialOptIn) {
      return;
    }
    if (activeTab === "peers") {
      void loadPeers(appliedPeerQuery);
    } else {
      void loadFeed(activeTab);
    }
  }, [status?.schoolSocialEnabled, status?.socialOptIn, activeTab, appliedPeerQuery, loadFeed, loadPeers]);

  const handleToggleOptIn = async (nextOptIn: boolean) => {
    setTogglingOptIn(true);
    setErrorMessage(null);
    try {
      const updated = await updateSocialOptIn(nextOptIn);
      setStatus(updated);
      if (!nextOptIn) {
        setFeedItems([]);
        setPeers([]);
        setActiveTab("following");
      }
    } catch (err) {
      setErrorMessage(formatApiError(err, "Katılım tercihi güncellenemedi."));
    } finally {
      setTogglingOptIn(false);
    }
  };

  const handleFollowToggle = async (peer: SocialPeerDto) => {
    setBusyPeerId(peer.userId);
    setErrorMessage(null);
    try {
      if (peer.isFollowing) {
        await unfollowSocialPeer(peer.userId);
      } else {
        await followSocialPeer(peer.userId);
      }
      await Promise.all([loadPeers(appliedPeerQuery), loadStatus()]);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Takip durumu güncellenemedi."));
    } finally {
      setBusyPeerId(null);
    }
  };

  const handlePeerSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAppliedPeerQuery(peerQuery.trim());
  };

  if (loadingStatus || !status) {
    return null;
  }

  if (!status.schoolSocialEnabled) {
    // The feed is off, but a consent given earlier must stay withdrawable.
    if (!status.socialOptIn) return null;
    return (
      <section
        aria-label="Arkadaş Okuma Akışı"
        data-testid="social-disabled-consent"
        className="rounded-lg border p-4 space-y-3 min-w-0"
        style={{
          backgroundColor: "var(--farabi-surface-subtle)",
          borderColor: "var(--farabi-border)",
        }}
      >
        <h2 className="font-editorial text-base font-bold">
          Arkadaş Okuma Akışı kapalı
        </h2>
        <p
          className="text-xs sm:text-sm leading-relaxed"
          style={{ color: "var(--farabi-text-muted)" }}
        >
          Okulun bu özelliği kapattı; okumalarını şu anda arkadaşların göremiyor.
          Katılım onayın ise kayıtlı: özellik yeniden açılırsa paylaşım devam
          eder. İstersen onayını şimdi geri çekebilirsin.
        </p>
        {errorMessage && (
          <p
            role="alert"
            className="text-xs"
            style={{ color: "var(--farabi-danger-text)" }}
          >
            {errorMessage}
          </p>
        )}
        <button
          type="button"
          disabled={togglingOptIn}
          onClick={() => void handleToggleOptIn(false)}
          data-testid="social-optout-btn"
          className="rounded border px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer min-h-[44px] sm:min-h-0 disabled:opacity-60"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border-strong)",
            color: "var(--farabi-text)",
          }}
        >
          {togglingOptIn ? "Geri çekiliyor..." : "Onayımı Geri Çek"}
        </button>
      </section>
    );
  }

  if (!status.socialOptIn) {
    return (
      <section
        aria-label="Arkadaş Okuma Akışı"
        data-testid="social-optin-card"
        className="rounded-lg border p-4 space-y-3 min-w-0"
        style={{
          backgroundColor: "var(--farabi-surface-subtle)",
          borderColor: "var(--farabi-border)",
        }}
      >
        <div className="flex items-start gap-2.5">
          <StudentsIcon
            width={20}
            height={20}
            className="shrink-0 mt-0.5"
            style={{ color: "var(--farabi-teal-text)" }}
          />
          <div className="space-y-1 min-w-0">
            <h2 className="font-editorial text-base font-bold">
              Arkadaş Okuma Akışı (İsteğe Bağlı)
            </h2>
            <p
              className="text-xs sm:text-sm leading-relaxed"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Katıldığında aynı okuldaki arkadaşların bitirdiğin kitapları ve
              yıllık hedef ilerlemeni görebilir. Okuma günlüğü notların her
              zaman yalnızca sana özel kalır. Yorum ve mesajlaşma yoktur.
            </p>
          </div>
        </div>
        {errorMessage && (
          <div
            role="alert"
            className="rounded border p-2.5 text-xs"
            style={{
              backgroundColor: "var(--farabi-danger-soft)",
              borderColor: "var(--farabi-danger)",
              color: "var(--farabi-danger-text)",
            }}
          >
            {errorMessage}
          </div>
        )}
        <div>
          <button
            type="button"
            disabled={togglingOptIn}
            onClick={() => void handleToggleOptIn(true)}
            data-testid="social-optin-btn"
            className="rounded px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer min-h-[44px] sm:min-h-0 disabled:opacity-60"
            style={{
              backgroundColor: "var(--farabi-primary)",
              color: "var(--farabi-on-primary)",
            }}
          >
            {togglingOptIn ? "Katılınıyor..." : "Akışa Katıl"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Arkadaş Okuma Akışı"
      data-testid="student-social-panel"
      className="rounded-lg border p-4 space-y-3.5 min-w-0"
      style={{
        backgroundColor: "var(--farabi-surface)",
        borderColor: "var(--farabi-border)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <StudentsIcon
            width={18}
            height={18}
            className="shrink-0"
            style={{ color: "var(--farabi-teal-text)" }}
          />
          <h2 className="font-editorial text-base font-bold truncate">
            Arkadaş Okuma Akışı
          </h2>
          <span
            className="text-xs tabular-nums shrink-0"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            {status.followingCount} takip
          </span>
        </div>
        <button
          type="button"
          disabled={togglingOptIn}
          onClick={() => void handleToggleOptIn(false)}
          data-testid="social-optout-btn"
          className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-60"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-text-muted)",
          }}
        >
          {togglingOptIn ? "Ayrılınıyor..." : "Akıştan Ayrıl"}
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Akış sekmeleri"
        className="flex flex-wrap gap-1.5"
      >
        {(
          [
            { id: "following", label: "Takip Ettiklerim" },
            { id: "class", label: "Sınıfım" },
            { id: "peers", label: "Arkadaş Bul" },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              data-testid={`social-tab-${tab.id}`}
              className="rounded-full border px-3 py-1.5 text-xs font-semibold cursor-pointer min-h-[36px] whitespace-nowrap"
              style={
                active
                  ? {
                      backgroundColor: "var(--farabi-primary-soft)",
                      borderColor: "var(--farabi-primary)",
                      color: "var(--farabi-primary-text)",
                    }
                  : {
                      backgroundColor: "var(--farabi-surface-subtle)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text-muted)",
                    }
              }
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded border p-2.5 text-xs"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            borderColor: "var(--farabi-danger)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {activeTab === "peers" ? (
        <div className="space-y-3 min-w-0">
          <form
            onSubmit={handlePeerSearchSubmit}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative flex-1 min-w-[180px]">
              <span
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                <SearchIcon width={14} height={14} />
              </span>
              <input
                type="search"
                value={peerQuery}
                onChange={(e) => setPeerQuery(e.target.value)}
                placeholder="Arkadaş adı ara..."
                aria-label="Arkadaş adı ara"
                data-testid="social-peer-search-input"
                className="w-full rounded border pl-8 pr-2.5 py-1.5 text-xs min-h-[40px] sm:min-h-0"
                style={{
                  backgroundColor: "var(--farabi-bg)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              />
            </div>
            <button
              type="submit"
              className="rounded px-3 py-1.5 text-xs font-semibold cursor-pointer min-h-[40px] sm:min-h-0"
              style={{
                backgroundColor: "var(--farabi-primary)",
                color: "var(--farabi-on-primary)",
              }}
            >
              Ara
            </button>
          </form>

          {loadingPeers ? (
            <p className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
              Öğrenciler yükleniyor...
            </p>
          ) : peers.length === 0 ? (
            <p
              className="text-xs rounded border p-3"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text-muted)",
              }}
            >
              Akışa katılmış eşleşen arkadaş bulunamadı.
            </p>
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--farabi-border)" }}>
              {peers.map((peer) => (
                <li
                  key={peer.userId}
                  className="py-2.5 flex items-center justify-between gap-2 min-w-0"
                  style={{ borderColor: "var(--farabi-border)" }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">
                      {peer.displayName}
                    </p>
                    <p
                      className="text-[11px] tabular-nums"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {peer.grade && peer.section
                        ? `${peer.grade}-${peer.section} · `
                        : ""}
                      Bu yıl {peer.booksReadThisYear} kitap
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyPeerId === peer.userId}
                    onClick={() => void handleFollowToggle(peer)}
                    data-testid={`follow-btn-${peer.userId}`}
                    className="shrink-0 rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer min-h-[36px] disabled:opacity-60"
                    style={
                      peer.isFollowing
                        ? {
                            backgroundColor: "var(--farabi-surface-subtle)",
                            borderColor: "var(--farabi-border)",
                            color: "var(--farabi-text)",
                          }
                        : {
                            backgroundColor: "var(--farabi-primary)",
                            borderColor: "var(--farabi-primary)",
                            color: "var(--farabi-on-primary)",
                          }
                    }
                  >
                    {peer.isFollowing ? "Takiptesin" : "Takip Et"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : loadingFeed ? (
        <p className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
          Akış yükleniyor...
        </p>
      ) : feedItems.length === 0 ? (
        <p
          className="text-xs rounded border p-3"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-text-muted)",
          }}
        >
          {activeTab === "following"
            ? "Takip ettiğin arkadaşlarından henüz okuma hareketi yok. 'Arkadaş Bul' sekmesinden katılmış sınıf arkadaşlarını ekleyebilirsin."
            : "Sınıfından akışa katılmış arkadaşlarının henüz okuma hareketi yok."}
        </p>
      ) : (
        <ul className="space-y-2.5 min-w-0">
          {feedItems.map((ev) => (
            <li
              key={ev.id}
              data-testid={`social-feed-event-${ev.eventType}`}
              className="rounded border p-3 flex gap-3 items-start min-w-0"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
              }}
            >
              {ev.bookTitle && (
                <BookCover
                  title={ev.bookTitle}
                  author={ev.bookAuthor}
                  deweyCode={ev.deweyCode}
                  size="sm"
                />
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <span className="font-bold truncate">
                    {ev.actorDisplayName}
                  </span>
                  {ev.actorGrade && ev.actorSection && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor: "var(--farabi-surface)",
                        color: "var(--farabi-text-muted)",
                      }}
                    >
                      {ev.actorGrade}-{ev.actorSection}
                    </span>
                  )}
                  <span
                    className="tabular-nums text-[11px]"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {formatDateTr(ev.occurredAt)}
                  </span>
                </div>
                <p
                  className="inline-block rounded px-2 py-0.5 text-[11px] font-bold"
                  style={
                    ev.eventType === "REACHED_GOAL"
                      ? {
                          backgroundColor: "var(--farabi-gold-soft)",
                          color: "var(--farabi-gold-text)",
                        }
                      : {
                          backgroundColor: "var(--farabi-teal-soft)",
                          color: "var(--farabi-teal-text)",
                        }
                  }
                >
                  {renderEventBadge(ev)}
                </p>
                {ev.bookTitle && (
                  <p className="font-editorial text-sm font-bold leading-snug break-words">
                    {ev.bookTitle}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
