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

const ROMAN_NUMERALS = ["I", "II", "III", "IV"] as const;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Minimal inline SVG woven spine headband (şiraze) — zero filters/blur. */
function SpineHeadbandSvg({ position }: { position: "top" | "bottom" }) {
  return (
    <svg
      width="28"
      height="7"
      viewBox="0 0 28 7"
      fill="none"
      aria-hidden="true"
      data-testid={`welcome-book-headband-${position}`}
      className={`hidden md:block absolute left-1/2 -translate-x-1/2 pointer-events-none z-20 ${
        position === "top" ? "top-0" : "bottom-0"
      }`}
    >
      <rect x="0.5" y="0.5" width="27" height="6" rx="1.5" fill="var(--farabi-primary)" />
      <path
        d="M3 1.5L6 5.5M8 1.5L11 5.5M13 1.5L16 5.5M18 1.5L21 5.5M23 1.5L25 5.5"
        stroke="var(--farabi-gold)"
        strokeWidth="1.25"
        strokeLinecap="square"
      />
      <path
        d="M5.5 1.5L8.5 5.5M10.5 1.5L13.5 5.5M15.5 1.5L18.5 5.5M20.5 1.5L23.5 5.5"
        stroke="rgba(255, 255, 255, 0.55)"
        strokeWidth="1"
        strokeLinecap="square"
      />
      <rect
        x="0.5"
        y="0.5"
        width="27"
        height="6"
        rx="1.5"
        stroke="rgba(0, 0, 0, 0.28)"
        strokeWidth="1"
      />
    </svg>
  );
}

/** Dynamic vector page-edge stack (1–4 thin edge lines shifting across pages 1→4). */
function PageEdgeStack({
  side,
  count,
}: {
  side: "left" | "right";
  count: number;
}) {
  const slots = [0, 1, 2, 3];
  return (
    <div
      aria-hidden="true"
      data-testid={`welcome-book-stack-${side}`}
      data-stack-count={count}
      className={`hidden md:flex shrink-0 w-2 py-0.5 ${
        side === "left" ? "flex-row justify-end" : "flex-row justify-start"
      }`}
    >
      {slots.map((slot) => {
        const isVisible =
          side === "left" ? slot >= 4 - count : slot < count;
        return (
          <span
            key={slot}
            className="block h-full w-[2px] border-r"
            style={
              isVisible
                ? {
                    backgroundColor: "var(--farabi-surface-subtle)",
                    borderColor: "var(--farabi-border-strong)",
                  }
                : {
                    backgroundColor: "transparent",
                    borderColor: "transparent",
                  }
            }
          />
        );
      })}
    </div>
  );
}

/**
 * Interactive 3D left-spine hardcover welcome book for the login screen.
 * Uses only lightweight CSS transitions (perspective + translateX / rotateY / opacity,
 * zero @keyframes, zero backdrop-filter, zero multi-layer box-shadow) for legacy school PCs.
 */
export function FarabiWelcomeBook() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [turnDir, setTurnDir] = useState<"next" | "prev" | null>(null);
  const [turnActive, setTurnActive] = useState(false);
  const [outgoingIndex, setOutgoingIndex] = useState<number | null>(null);
  const turnTimerRef = useRef<number | null>(null);
  const turnRafRef = useRef<number | null>(null);
  const openBtnRef = useRef<HTMLButtonElement | null>(null);
  const spreadRef = useRef<HTMLDivElement | null>(null);
  const dailyQuote = useMemo(() => getDailyLiteraryQuote(), []);

  const spread = WELCOME_SPREADS[activeIndex]!;
  const outgoingSpread =
    outgoingIndex !== null ? WELCOME_SPREADS[outgoingIndex] ?? null : null;
  const totalPages = WELCOME_SPREADS.length;
  const leftStackCount = activeIndex + 1;
  const rightStackCount = totalPages - activeIndex;

  useEffect(() => {
    return () => {
      if (turnTimerRef.current !== null) {
        window.clearTimeout(turnTimerRef.current);
      }
      if (turnRafRef.current !== null) {
        window.cancelAnimationFrame(turnRafRef.current);
      }
    };
  }, []);

  const handleOpenBook = () => {
    setIsOpen(true);
    window.requestAnimationFrame(() => {
      spreadRef.current?.focus({ preventScroll: true });
    });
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
    window.requestAnimationFrame(() => {
      openBtnRef.current?.focus({ preventScroll: true });
    });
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

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[data-testid="appearance-popover"]')) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        navigateToSpread(activeIndex - 1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        navigateToSpread(activeIndex + 1);
      } else if (event.key === "Escape") {
        event.preventDefault();
        handleCloseBook();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  });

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
    } else if (event.key === "Escape") {
      event.preventDefault();
      handleCloseBook();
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

  const interactiveTabIndex = isOpen ? 0 : -1;

  return (
    <section
      aria-label="FARABİ Tanıtım Kitapçığı"
      data-testid="welcome-book"
      data-state={isOpen ? "open" : "closed"}
      onKeyDown={handleKeyDown}
      className="farabi-book-viewport"
    >
      <div
        data-testid="welcome-book-stage"
        data-open={isOpen ? "true" : "false"}
        className="farabi-book-stage"
      >
        {/* Front cloth-bound cover leaf — hinges around left spine (0deg -> -180deg) */}
        <div
          data-testid="welcome-book-cover"
          aria-hidden={isOpen}
          className="farabi-book-cover-leaf farabi-book-cover rounded-r-xl rounded-l-sm p-6 sm:p-7 lg:p-8 pl-9 sm:pl-10 flex flex-col justify-between min-h-[430px] sm:min-h-[480px]"
        >
          {/* Left binding spine groove & subtle shade */}
          <span
            aria-hidden="true"
            className="farabi-book-cover-spine-shade pointer-events-none absolute inset-y-0 left-0 w-6 rounded-l-sm"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3.5 w-px"
            style={{ backgroundColor: "rgba(255, 255, 255, 0.22)" }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-4.5 w-px"
            style={{ backgroundColor: "rgba(0, 0, 0, 0.24)" }}
          />

          {/* Subtle 1px inset cover frame */}
          <div
            className="relative flex-1 rounded border p-5 sm:p-6 flex flex-col justify-between gap-6"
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
                ref={openBtnRef}
                type="button"
                tabIndex={isOpen ? -1 : 0}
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

        {/* Open 2-page spread inside vector hardcover board */}
        <div
          ref={spreadRef}
          tabIndex={isOpen ? -1 : undefined}
          aria-hidden={!isOpen}
          data-testid="welcome-book-spread"
          className="farabi-book-spread-wrap outline-none"
        >
          {/* Outer hardcover board overhang (7px all 4 sides, active cover accent) */}
          <div
            data-testid="welcome-book-board"
            className="farabi-book-board"
          >
            {/* Top & bottom woven spine headbands (şiraze) */}
            <SpineHeadbandSvg position="top" />
            <SpineHeadbandSvg position="bottom" />

            {/* Bookmark ribbon anchored cleanly below top headband */}
            <svg
              width="14"
              height="22"
              viewBox="0 0 14 22"
              fill="none"
              aria-hidden="true"
              data-testid="welcome-book-ribbon"
              className="hidden md:block absolute top-[7px] left-1/2 -translate-x-1/2 pointer-events-none z-20"
            >
              <path d="M0 0h14v22l-7-4.5L0 22V0z" fill="var(--farabi-gold)" />
            </svg>

            <div className="flex items-stretch min-w-0">
              {/* Dynamic left page-edge stack (grows 1→4) */}
              <PageEdgeStack side="left" count={leftStackCount} />

              {/* Bound inner page block */}
              <div
                id={`welcome-panel-${spread.id}`}
                className="farabi-book-frame flex-1 min-w-0 overflow-hidden flex flex-col justify-between min-h-[430px] sm:min-h-[480px]"
              >
                {/* Running folio header — echoes cover's 1px editorial border rule */}
                <div
                  className="relative px-4 sm:px-5 py-2 border-b flex items-center justify-between gap-2 text-[11px]"
                  style={{
                    backgroundColor: "var(--farabi-surface-subtle)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text-muted)",
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-4 bottom-0 h-px"
                    style={{ backgroundColor: "var(--farabi-gold)", opacity: 0.45 }}
                  />
                  <span className="inline-flex items-center gap-1.5 font-semibold tracking-wider uppercase truncate min-w-0">
                    <FarabiMarkIcon width={14} height={14} />
                    <span className="truncate">
                      {spread.chapterCode} • {spread.kicker}
                    </span>
                  </span>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      data-testid="welcome-book-page-indicator"
                      className="font-mono font-bold tabular-nums whitespace-nowrap"
                      style={{ color: "var(--farabi-text)" }}
                    >
                      Sayfa {activeIndex + 1} / {totalPages}
                    </span>
                    <button
                      type="button"
                      tabIndex={interactiveTabIndex}
                      data-testid="welcome-book-close-btn"
                      aria-label="Kitabı Kapat"
                      title="Kitabı Kapat"
                      onClick={handleCloseBook}
                      className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer min-h-[30px] whitespace-nowrap"
                      style={{
                        backgroundColor: "var(--farabi-surface)",
                        borderColor: "var(--farabi-border-strong)",
                        color: "var(--farabi-text)",
                      }}
                    >
                      <span>Kapat</span>
                      <span aria-hidden="true" className="text-xs leading-none">
                        ×
                      </span>
                    </button>
                  </div>
                </div>

                {/* Two-page academic spread (stacks cleanly to single page on mobile) */}
                <div
                  className={`relative flex-1 grid grid-cols-1 md:grid-cols-2 min-w-0 ${mobileSlideClass}`}
                  style={{ perspective: "1400px" }}
                >
                  {/* Center 3-stop spine gutter + 1px crease + low-contrast AMOLED hairline */}
                  <div
                    aria-hidden="true"
                    data-testid="welcome-book-gutter"
                    className="farabi-book-gutter hidden md:block pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-8 z-10"
                  >
                    <span
                      className="absolute inset-y-0 left-1/2 -translate-x-px w-px"
                      style={{ backgroundColor: "var(--farabi-gutter-crease)" }}
                    />
                    <span
                      className="absolute inset-y-0 left-1/2 w-px"
                      style={{ backgroundColor: "var(--farabi-gutter-hairline)" }}
                    />
                  </div>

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
                    className="p-4 sm:p-5 md:pr-7 flex flex-col justify-between gap-4 border-b md:border-b-0 min-w-0"
                    style={{ borderColor: "var(--farabi-border)" }}
                  >
                    <div className="space-y-3 min-w-0">
                      <h2
                        className="font-editorial text-lg sm:text-[21px] font-bold leading-snug break-words"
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
                  <div className="p-4 sm:p-5 md:pl-7 flex flex-col justify-between gap-4 min-w-0">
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
                          <li
                            key={item.label}
                            className="flex items-start gap-2.5 min-w-0"
                          >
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

                {/* Page turn footer controls — echoes cover's 1px editorial rule */}
                <div
                  className="relative px-3.5 sm:px-5 py-2 border-t flex items-center justify-between gap-2 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center"
                  style={{
                    backgroundColor: "var(--farabi-surface-subtle)",
                    borderColor: "var(--farabi-border-strong)",
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-4 top-0 h-px"
                    style={{ backgroundColor: "var(--farabi-gold)", opacity: 0.45 }}
                  />
                  <button
                    type="button"
                    tabIndex={interactiveTabIndex}
                    onClick={activeIndex === 0 ? handleCloseBook : goPrev}
                    aria-label={activeIndex === 0 ? "Kapağı Kapat" : "Önceki sayfa"}
                    data-testid="welcome-book-prev"
                    className="sm:justify-self-start rounded border px-2.5 sm:px-3 py-1.5 text-xs font-semibold cursor-pointer min-h-[36px] whitespace-nowrap"
                    style={{
                      backgroundColor: "var(--farabi-surface)",
                      borderColor: "var(--farabi-border-strong)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    {activeIndex === 0 ? "← Kapağı Kapat" : "← Önceki"}
                  </button>

                  <nav
                    aria-label="Kitap bölümleri"
                    className="sm:justify-self-center flex items-center gap-0.5 sm:gap-1"
                  >
                    {WELCOME_SPREADS.map((item, idx) => {
                      const isSelected = idx === activeIndex;
                      return (
                        <span key={item.id} className="inline-flex items-center">
                          {idx > 0 && (
                            <span
                              aria-hidden="true"
                              className="px-0.5 text-xs select-none"
                              style={{ color: "var(--farabi-text-muted)" }}
                            >
                              ·
                            </span>
                          )}
                          <button
                            type="button"
                            tabIndex={interactiveTabIndex}
                            data-testid={`welcome-book-roman-${idx + 1}`}
                            aria-label={item.title}
                            title={item.title}
                            aria-current={isSelected ? "page" : undefined}
                            onClick={() => navigateToSpread(idx)}
                            className="font-editorial rounded px-2 py-1 text-xs font-bold cursor-pointer min-w-[28px] min-h-[30px] border"
                            style={
                              isSelected
                                ? {
                                    backgroundColor: "var(--farabi-primary)",
                                    borderColor: "var(--farabi-primary)",
                                    color: "var(--farabi-on-primary)",
                                  }
                                : {
                                    backgroundColor: "transparent",
                                    borderColor: "transparent",
                                    color: "var(--farabi-text-muted)",
                                  }
                            }
                          >
                            {ROMAN_NUMERALS[idx]}
                          </button>
                        </span>
                      );
                    })}
                  </nav>

                  <button
                    type="button"
                    tabIndex={interactiveTabIndex}
                    onClick={goNext}
                    disabled={activeIndex === totalPages - 1}
                    aria-label="Sonraki sayfa"
                    data-testid="welcome-book-next"
                    className="sm:justify-self-end rounded border px-2.5 sm:px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed min-h-[36px] whitespace-nowrap"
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

              {/* Dynamic right page-edge stack (shrinks 4→1) */}
              <PageEdgeStack side="right" count={rightStackCount} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
