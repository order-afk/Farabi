import { type KeyboardEvent, useState } from "react";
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
        detail: "Yorucu efektler olmadan kâğıt sıcaklığında açık ve koyu tema.",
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

/**
 * Interactive 4-page tactile welcome book for the landing/login screen.
 * Built with zero @keyframes, zero backdrop-filter, and zero 3D GPU transforms
 * to stay smooth on legacy 2.96 GB RAM / 64 MB VRAM school PCs.
 */
export function FarabiWelcomeBook() {
  const [activeIndex, setActiveIndex] = useState(0);
  const spread = WELCOME_SPREADS[activeIndex]!;
  const totalPages = WELCOME_SPREADS.length;

  const goPrev = () => {
    setActiveIndex((prev) => (prev > 0 ? prev - 1 : prev));
  };

  const goNext = () => {
    setActiveIndex((prev) => (prev < totalPages - 1 ? prev + 1 : prev));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goPrev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goNext();
    }
  };

  return (
    <section
      aria-label="FARABİ Tanıtım Kitapçığı"
      data-testid="welcome-book"
      onKeyDown={handleKeyDown}
      className="w-full min-w-0"
    >
      {/* Chapter tabs */}
      <div
        role="tablist"
        aria-label="Kitap bölümleri"
        className="flex flex-wrap gap-1.5 mb-3"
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
              onClick={() => setActiveIndex(idx)}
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

      {/* Tactile open-book spread frame */}
      <div
        role="tabpanel"
        id={`welcome-panel-${spread.id}`}
        aria-labelledby={`welcome-tab-${spread.id}`}
        className="farabi-book-frame rounded-lg overflow-hidden"
      >
        {/* Decorative Muted Gold bookmark ribbon */}
        <svg
          width="18"
          height="30"
          viewBox="0 0 18 30"
          fill="none"
          aria-hidden="true"
          className="absolute top-0 right-5 pointer-events-none"
        >
          <path d="M0 0h18v30l-9-6-9 6V0z" fill="var(--farabi-gold)" />
        </svg>

        {/* Running folio header */}
        <div
          className="px-4 sm:px-6 py-2.5 pr-12 border-b flex items-center justify-between gap-2 text-[11px]"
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
        <div className="relative grid grid-cols-1 md:grid-cols-2 min-w-0">
          {/* Center gutter crease on md+ */}
          <div
            aria-hidden="true"
            className="farabi-book-gutter hidden md:block pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-8"
          />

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

          <span
            aria-hidden="true"
            className="flex items-center gap-1.5"
          >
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
    </section>
  );
}
