import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { getDailyLiteraryQuote } from "../lib/literary-quotes";
import { FarabiMarkIcon } from "./Icons";

interface BookSpread {
  id: string;
  tabLabel: string;
  chapterCode: string;
  kicker: string;
  title: string;
  lead: string;
  quote: string;
  quoteSource: string;
  highlightsTitle: string;
  highlights: { label: string; detail: string }[];
  footnote: string;
}

const WELCOME_SPREADS: readonly BookSpread[] = [
  {
    id: "why-farabi",
    tabLabel: "1. Neden Fârâbî?",
    chapterCode: "BÖLÜM I",
    kicker: "FİKİR VE İLHAM",
    title: "Bilgiyi düzenli, sıcak ve herkes için erişilebilir kılmak.",
    lead: "Platformumuz adını iki güçlü mirastan alır: bilimleri herkesin ulaşabileceği biçimde sınıflandıran \"Muallim-i Sânî\" Fârâbî'den ve pilot uygulamamızın ev sahibi Farabi Anadolu Lisesi'nin \"Bilgiyle Geleceğe\" vizyonundan.",
    quote:
      "Bir kitaplık yalnızca raflardaki ciltlerin toplamı değil; merakın düzenli bir yuvaya kavuştuğu sessiz bir okuma odasıdır.",
    quoteSource: "FARABİ Editoryal Notu • Düzce",
    highlightsTitle: "Bu Sayfada Ne Var?",
    highlights: [
      {
        label: "İki İlham Kaynağı",
        detail: "Fârâbî'nin sınıflandırma geleneği ve modern okul kütüphaneciliği.",
      },
      {
        label: "Sakin Okuma Estetiği",
        detail: "Yorucu efektler olmadan Kağıt, Gece ve AMOLED yüzey seçenekleri.",
      },
      {
        label: "Yerel ve Kalıcı",
        detail: "Okulun kendi sunucusunda çalışan, internet kesilse de durmayan yapı.",
      },
    ],
    footnote: "Pilot Uygulama: Farabi Anadolu Lisesi, Düzce",
  },
  {
    id: "for-students",
    tabLabel: "2. Öğrenciler",
    chapterCode: "BÖLÜM II",
    kicker: "OKUYUCU DENEYİMİ",
    title: "Teslim tarihlerinden fazlası: kendi okuma dünyanı keşfet.",
    lead: "Öğrenciler için kütüphane sadece borç-iade takibi değildir. Dewey konularına göre kitapları inceleyebilir, ödünçlerini tek bakışta görebilir ve telefonundaki dijital kartla sırayı bekletmeden işlem yapabilirsin.",
    quote:
      "Rafta seni bekleyen bir kitap var — bugün birkaç sayfa başlamak ister misin?",
    quoteSource: "Okuyucu Rehberi",
    highlightsTitle: "Öğrenciler İçin Öne Çıkanlar",
    highlights: [
      {
        label: "Konu Tabanlı Keşif",
        detail: "Dewey rengine ve tipografik cildine göre kitapları hızla tanı.",
      },
      {
        label: "Dijital Kütüphane Kartı",
        detail: "Sadece rastgele bir token içeren, okutmaya hazır güvenli barkod.",
      },
      {
        label: "Kolay Takip & Rezervasyon",
        detail: "Son teslim günlerini gör, uygun kitapların süresini uzat, sıraya gir.",
      },
    ],
    footnote: "Öğrenci arayüzü telefon ekranlarında tek elle kullanım için tasarlandı.",
  },
  {
    id: "for-school",
    tabLabel: "3. Kütüphane",
    chapterCode: "BÖLÜM III",
    kicker: "OPERASYONEL HIZ",
    title: "Yoğun teneffüslerde bile hızlı, eski bilgisayarda bile akıcı.",
    lead: "Kütüphaneci ve okul yönetimi için tasarlanan yoğun çalışma ekranları; USB barkod okuyucuyla iki okutmada ödünç/iade, MEB 6 sütunlu Excel aktarımı ve çevrimdışı PDF etiket üretimini bir araya getirir.",
    quote:
      "Okul donanımını yenilemek zorunda kalmadan, eldeki 3 GB RAM'li Pardus bilgisayarda bile sıfır takılma.",
    quoteSource: "Mimari İlke",
    highlightsTitle: "Okul Yönetimi İçin Araçlar",
    highlights: [
      {
        label: "2 Okutmada Dolaşım",
        detail: "Öğrenci kartı + demirbaş barkodu ile saniyeler içinde ödünç ve iade.",
      },
      {
        label: "MEB Uyumlu Aktarım",
        detail: "6 sütunlu Excel içe/dışa aktarım ve dönem sonu ilişik kesme raporu.",
      },
      {
        label: "Çevrimdışı Baskı",
        detail: "Harici servise ihtiyaç duymadan Code 128 sırt etiketi ve kart PDF'i.",
      },
    ],
    footnote: "Materyal ≠ Nüsha modeli ile her fiziksel kopya ayrı takip edilir.",
  },
  {
    id: "open-source",
    tabLabel: "4. Açık Kaynak",
    chapterCode: "BÖLÜM IV",
    kicker: "GÜVEN VE ŞEFFAFLIK",
    title: "Okula ait, lisans ücreti olmayan, KVKK odaklı açık yazılım.",
    lead: "FARABİ tamamen açık kaynaklıdır ve hiçbir ticari kilit içermez. Öğrencilerin T.C. Kimlik numarası, telefonu veya adresi sistemde tutulmaz; tüm veriler okulun kendi yerel sunucusunda saklanır.",
    quote:
      "Kütüphanenin verisi okula aittir; hiçbir abonelik bitince kaybolmaz.",
    quoteSource: "Açık Kaynak & Veri İlkeleri",
    highlightsTitle: "Güvenlik ve Pilota Hazırlık",
    highlights: [
      {
        label: "Minimum Veri (KVKK)",
        detail: "Hassas kimlik verisi yok; iptal edilebilir rastgele kart belirteci.",
      },
      {
        label: "Sıfır Lisans Ücreti",
        detail: "Bir okuldan ulusal ağa kadar ölçeklenebilir modüler monolit yapı.",
      },
      {
        label: "Çevrimdışı Kurulum",
        detail: "Docker Compose ile yerel Linux sunucuya dakikalar içinde kurulur.",
      },
    ],
    footnote: "Fârâbî'nin izinde, Türkiye'deki okullar için geliştirilmektedir.",
  },
];

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Interactive closed-to-open welcome book for the login screen.
 * Uses only lightweight CSS transitions (perspective + rotateY / opacity, zero @keyframes,
 * zero backdrop-filter) to stay smooth on legacy school PCs.
 */
export function FarabiWelcomeBook() {
  const [isOpen, setIsOpen] = useState(false);
  const [coverOpening, setCoverOpening] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [turnDir, setTurnDir] = useState<"next" | "prev" | null>(null);
  const [turnActive, setTurnActive] = useState(false);
  const [outgoingIndex, setOutgoingIndex] = useState<number | null>(null);
  const turnTimerRef = useRef<number | null>(null);
  const turnRafRef = useRef<number | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const dailyQuote = useMemo(() => getDailyLiteraryQuote(), []);

  const spread = WELCOME_SPREADS[activeIndex]!;
  const outgoingSpread =
    outgoingIndex !== null ? WELCOME_SPREADS[outgoingIndex] ?? null : null;
  const totalPages = WELCOME_SPREADS.length;

  useEffect(() => {
    return () => {
      if (turnTimerRef.current !== null) {
        window.clearTimeout(turnTimerRef.current);
      }
      if (turnRafRef.current !== null) {
        window.cancelAnimationFrame(turnRafRef.current);
      }
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
      }
    };
  }, []);

  const handleOpenBook = () => {
    if (prefersReducedMotion()) {
      setIsOpen(true);
      setCoverOpening(false);
      return;
    }
    setCoverOpening(true);
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
    }
    openTimerRef.current = window.setTimeout(() => {
      setIsOpen(true);
      setCoverOpening(false);
      openTimerRef.current = null;
    }, 340);
  };

  const handleCloseBook = () => {
    if (turnTimerRef.current !== null) {
      window.clearTimeout(turnTimerRef.current);
      turnTimerRef.current = null;
    }
    if (turnRafRef.current !== null) {
      window.cancelAnimationFrame(turnRafRef.current);
      turnRafRef.current = null;
    }
    setTurnDir(null);
    setTurnActive(false);
    setOutgoingIndex(null);
    setIsOpen(false);
    setCoverOpening(false);
  };

  const navigateToSpread = (nextIndex: number) => {
    if (
      nextIndex === activeIndex ||
      nextIndex < 0 ||
      nextIndex >= totalPages
    ) {
      return;
    }
    const direction: "next" | "prev" = nextIndex > activeIndex ? "next" : "prev";
    if (prefersReducedMotion()) {
      setActiveIndex(nextIndex);
      return;
    }
    if (turnTimerRef.current !== null) {
      window.clearTimeout(turnTimerRef.current);
    }
    if (turnRafRef.current !== null) {
      window.cancelAnimationFrame(turnRafRef.current);
    }
    setOutgoingIndex(activeIndex);
    setTurnDir(direction);
    setTurnActive(false);
    setActiveIndex(nextIndex);

    turnRafRef.current = window.requestAnimationFrame(() => {
      turnRafRef.current = null;
      setTurnActive(true);
    });

    turnTimerRef.current = window.setTimeout(() => {
      setTurnDir(null);
      setTurnActive(false);
      setOutgoingIndex(null);
      turnTimerRef.current = null;
    }, 360);
  };

  const goPrev = () => {
    navigateToSpread(activeIndex - 1);
  };

  const goNext = () => {
    navigateToSpread(activeIndex + 1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!isOpen) {
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goPrev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goNext();
    }
  };

  const mobileSlideClass =
    turnDir === "next"
      ? turnActive
        ? "farabi-book-mobile-slide farabi-book-mobile-slide-active"
        : "farabi-book-mobile-slide farabi-book-mobile-slide-next-start"
      : turnDir === "prev"
        ? turnActive
          ? "farabi-book-mobile-slide farabi-book-mobile-slide-active"
          : "farabi-book-mobile-slide farabi-book-mobile-slide-prev-start"
        : "";

  return (
    <section
      aria-label="FARABİ Tanıtım Kitapçığı"
      data-testid="welcome-book"
      onKeyDown={handleKeyDown}
      className="farabi-book-stage w-full min-w-0"
    >
      {!isOpen ? (
        /* Closed cloth-bound book cover with left-spine 3D hinge */
        <div
          data-testid="welcome-book-cover"
          className={`farabi-book-hinge farabi-book-cover rounded-r-xl rounded-l-sm max-w-md mx-auto lg:max-w-[480px] p-6 sm:p-8 lg:p-9 pl-9 sm:pl-11 flex flex-col justify-between min-h-[430px] sm:min-h-[480px] ${
            coverOpening ? "farabi-book-hinge-opening" : ""
          }`}
        >
          {/* Left binding spine crease */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3.5 w-px"
            style={{ backgroundColor: "rgba(255, 255, 255, 0.22)" }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-4.5 w-px"
            style={{ backgroundColor: "rgba(0, 0, 0, 0.2)" }}
          />

          {/* Subtle gold inset frame */}
          <div
            className="flex-1 rounded border p-5 sm:p-6 flex flex-col justify-between gap-6"
            style={{ borderColor: "rgba(255, 255, 255, 0.28)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-[10px] font-bold uppercase tracking-[0.2em]"
                style={{ color: "rgba(255, 255, 255, 0.85)" }}
              >
                Tanıtım Kitapçığı
              </span>
              <span
                className="h-px w-10"
                style={{ backgroundColor: "var(--farabi-gold)" }}
                aria-hidden="true"
              />
            </div>

            <div className="space-y-4 my-auto text-center">
              <div className="flex justify-center">
                <span
                  className="inline-flex h-14 w-14 items-center justify-center rounded-full border"
                  style={{
                    borderColor: "rgba(255, 255, 255, 0.35)",
                    backgroundColor: "rgba(255, 255, 255, 0.1)",
                    color: "#ffffff",
                  }}
                >
                  <FarabiMarkIcon width={30} height={30} />
                </span>
              </div>

              <div className="space-y-1.5">
                <h2 className="font-editorial text-3xl sm:text-4xl font-bold tracking-wide text-white">
                  FARABİ
                </h2>
                <p
                  className="text-xs sm:text-sm font-medium tracking-wide"
                  style={{ color: "rgba(255, 255, 255, 0.9)" }}
                >
                  Bilgiyle Geleceğe
                </p>
              </div>

              <div
                className="mx-auto h-px w-20"
                style={{ backgroundColor: "var(--farabi-gold)" }}
                aria-hidden="true"
              />

              <p
                className="text-xs leading-relaxed max-w-xs mx-auto"
                style={{ color: "rgba(255, 255, 255, 0.88)" }}
              >
                Okul Kütüphanesi Yönetim ve Öğrenci Okuma Platformu
              </p>

              <p
                className="font-editorial italic text-xs leading-relaxed pt-2 max-w-xs mx-auto"
                style={{ color: "rgba(255, 255, 255, 0.82)" }}
              >
                “{dailyQuote.text}” — {dailyQuote.author}
              </p>
            </div>

            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                data-testid="welcome-book-open-btn"
                onClick={handleOpenBook}
                className="w-full sm:w-auto rounded-md px-6 py-2.5 text-sm font-bold cursor-pointer min-h-[42px] border"
                style={{
                  backgroundColor: "#fffdf8",
                  borderColor: "#fffdf8",
                  color: "#1f1c18",
                }}
              >
                Kitabı Aç →
              </button>
              <span
                className="text-[11px]"
                style={{ color: "rgba(255, 255, 255, 0.78)" }}
              >
                4 bölüm · Farabi Anadolu Lisesi, Düzce
              </span>
            </div>
          </div>
        </div>
      ) : (
        /* Open 2-page book spread */
        <div
          data-testid="welcome-book-spread"
          className="farabi-book-transition space-y-3"
        >
          {/* Chapter tabs + close control */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Kitap bölümleri"
              className="flex flex-wrap gap-1.5"
            >
              {WELCOME_SPREADS.map((item, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    id={`welcome-tab-${item.id}`}
                    aria-selected={isSelected}
                    aria-controls={`welcome-panel-${item.id}`}
                    data-testid={`welcome-book-tab-${idx + 1}`}
                    onClick={() => navigateToSpread(idx)}
                    className="rounded border px-2.5 py-1.5 text-xs font-semibold cursor-pointer min-h-[36px] whitespace-nowrap"
                    style={
                      isSelected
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
                    {item.tabLabel}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              data-testid="welcome-book-close-btn"
              onClick={handleCloseBook}
              className="rounded border px-2.5 py-1.5 text-xs font-semibold cursor-pointer min-h-[36px] whitespace-nowrap"
              style={{
                backgroundColor: "var(--farabi-surface)",
                borderColor: "var(--farabi-border-strong)",
                color: "var(--farabi-text)",
              }}
            >
              Kitabı Kapat
            </button>
          </div>

          {/* Tactile open-book spread frame */}
          <div
            role="tabpanel"
            id={`welcome-panel-${spread.id}`}
            aria-labelledby={`welcome-tab-${spread.id}`}
            className="farabi-book-frame rounded-lg overflow-hidden"
          >
            {/* Bookmark ribbon anchored cleanly to top-center spine edge (never overlaps page text) */}
            <svg
              width="14"
              height="24"
              viewBox="0 0 14 24"
              fill="none"
              aria-hidden="true"
              className="hidden md:block absolute top-0 left-1/2 -translate-x-1/2 pointer-events-none z-10"
            >
              <path d="M0 0h14v24l-7-5-7 5V0z" fill="var(--farabi-gold)" />
            </svg>

            {/* Running folio header */}
            <div
              className="px-4 sm:px-6 py-2.5 border-b flex items-center justify-between gap-3 text-[11px]"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text-muted)",
              }}
            >
              <span className="inline-flex items-center gap-1.5 font-semibold tracking-wider uppercase truncate">
                <FarabiMarkIcon width={14} height={14} />
                <span>
                  {spread.chapterCode} • {spread.kicker}
                </span>
              </span>
              <span
                data-testid="welcome-book-page-indicator"
                className="font-mono font-bold tabular-nums shrink-0 whitespace-nowrap"
                style={{ color: "var(--farabi-text)" }}
              >
                Sayfa {activeIndex + 1} / {totalPages}
              </span>
            </div>

            {/* Two-page academic spread */}
            <div
              className={`relative grid grid-cols-1 md:grid-cols-2 min-w-0 ${mobileSlideClass}`}
              style={{ perspective: "1400px" }}
            >
              {/* Center gutter crease on md+ */}
              <div
                aria-hidden="true"
                className="farabi-book-gutter hidden md:block pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-8"
              />

              {/* Bidirectional transient 3D turning leaf overlay (md+ only, zero @keyframes) */}
              {turnDir !== null && outgoingSpread !== null && (
                <div
                  aria-hidden="true"
                  data-testid={`welcome-book-turn-leaf-${turnDir}`}
                  className={`hidden md:block farabi-book-turn-leaf ${
                    turnDir === "next"
                      ? "farabi-book-turn-leaf-next"
                      : "farabi-book-turn-leaf-prev"
                  } ${turnActive ? "is-turning" : ""}`}
                >
                  {/* Front face: outgoing page */}
                  <div className="farabi-book-turn-face border-x p-5 sm:p-6 flex flex-col justify-between">
                    <p
                      className="text-[11px] font-bold uppercase tracking-wider"
                      style={{ color: "var(--farabi-primary-text)" }}
                    >
                      {outgoingSpread.chapterCode} •{" "}
                      {turnDir === "next"
                        ? outgoingSpread.highlightsTitle
                        : outgoingSpread.kicker}
                    </p>
                    <p
                      className="font-editorial text-sm italic opacity-75"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {turnDir === "next"
                        ? outgoingSpread.footnote
                        : `“${outgoingSpread.quote}”`}
                    </p>
                  </div>
                  {/* Back face: incoming page */}
                  <div className="farabi-book-turn-face farabi-book-turn-face-back border-x p-5 sm:p-6 flex flex-col justify-between">
                    <p
                      className="text-[11px] font-bold uppercase tracking-wider"
                      style={{ color: "var(--farabi-primary-text)" }}
                    >
                      {spread.chapterCode} •{" "}
                      {turnDir === "next" ? spread.kicker : spread.highlightsTitle}
                    </p>
                    <p
                      className="font-editorial text-sm font-bold leading-snug"
                      style={{ color: "var(--farabi-text)" }}
                    >
                      {spread.title}
                    </p>
                  </div>
                </div>
              )}

              {/* Left page — Editorial narrative & pull-quote */}
              <div
                className="p-5 sm:p-6 md:pr-8 flex flex-col justify-between gap-4 border-b md:border-b-0 min-w-0"
                style={{ borderColor: "var(--farabi-border)" }}
              >
                <div className="space-y-3 min-w-0">
                  <h2
                    className="font-editorial text-xl sm:text-[22px] font-bold leading-snug break-words"
                    style={{ color: "var(--farabi-text)" }}
                  >
                    {spread.title}
                  </h2>
                  <p
                    className="text-sm leading-relaxed break-words"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {spread.lead}
                  </p>
                </div>

                <blockquote
                  className="rounded border-l-2 px-3.5 py-2.5 text-sm"
                  style={{
                    backgroundColor: "var(--farabi-surface-subtle)",
                    borderLeftColor: "var(--farabi-gold)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <p className="font-editorial italic leading-relaxed">
                    “{spread.quote}”
                  </p>
                  <footer
                    className="mt-1.5 text-[11px] font-semibold tracking-wide"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    — {spread.quoteSource}
                  </footer>
                </blockquote>
              </div>

              {/* Right page — Structured highlights */}
              <div className="p-5 sm:p-6 md:pl-8 flex flex-col justify-between gap-4 min-w-0">
                <div className="space-y-3 min-w-0">
                  <h3
                    className="text-xs font-bold uppercase tracking-wider pb-2 border-b"
                    style={{
                      color: "var(--farabi-primary-text)",
                      borderColor: "var(--farabi-border)",
                    }}
                  >
                    {spread.highlightsTitle}
                  </h3>

                  <ul className="space-y-3">
                    {spread.highlights.map((item, idx) => (
                      <li key={item.label} className="flex items-start gap-2.5 min-w-0">
                        <span
                          aria-hidden="true"
                          className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-[11px] font-bold tabular-nums"
                          style={{
                            backgroundColor: "var(--farabi-gold-soft)",
                            color: "var(--farabi-gold-text)",
                          }}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p
                            className="text-xs font-bold leading-snug"
                            style={{ color: "var(--farabi-text)" }}
                          >
                            {item.label}
                          </p>
                          <p
                            className="text-xs leading-relaxed mt-0.5 break-words"
                            style={{ color: "var(--farabi-text-muted)" }}
                          >
                            {item.detail}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                <p
                  className="text-[11px] pt-2.5 border-t font-medium"
                  style={{
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text-muted)",
                  }}
                >
                  {spread.footnote}
                </p>
              </div>
            </div>

            {/* Page turn footer controls */}
            <div
              className="px-4 sm:px-6 py-2.5 border-t flex items-center justify-between gap-3"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
              }}
            >
              <button
                type="button"
                onClick={goPrev}
                disabled={activeIndex === 0}
                aria-label="Önceki sayfa"
                data-testid="welcome-book-prev"
                className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed min-h-[38px]"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border-strong)",
                  color: "var(--farabi-text)",
                }}
              >
                ← Önceki
              </button>

              <span aria-hidden="true" className="flex items-center gap-1.5">
                {WELCOME_SPREADS.map((item, idx) => (
                  <span
                    key={item.id}
                    className="inline-block h-1.5 rounded-full"
                    style={{
                      width: idx === activeIndex ? "18px" : "6px",
                      backgroundColor:
                        idx === activeIndex
                          ? "var(--farabi-gold)"
                          : "var(--farabi-border-strong)",
                    }}
                  />
                ))}
              </span>

              <button
                type="button"
                onClick={goNext}
                disabled={activeIndex === totalPages - 1}
                aria-label="Sonraki sayfa"
                data-testid="welcome-book-next"
                className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed min-h-[38px]"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border-strong)",
                  color: "var(--farabi-text)",
                }}
              >
                Sonraki →
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
