export interface LiteraryQuote {
  readonly text: string;
  readonly author: string;
  readonly work?: string;
}

export const LITERARY_QUOTES: ReadonlyArray<LiteraryQuote> = [
  {
    text: "Gerçek mutluluk, bilgiyi aramak ve erdemle yaşamaktır.",
    author: "Fârâbî",
    work: "Tahsilü's-Saâde",
  },
  {
    text: "İlim ilim bilmektir, ilim kendin bilmektir.",
    author: "Yunus Emre",
  },
  {
    text: "İyi bir kitap, insan ruhuna açılan sessiz bir penceredir.",
    author: "Sabahattin Ali",
  },
  {
    text: "Kitaplar, düşüncenin zaman içindeki gemileridir.",
    author: "Francis Bacon",
  },
  {
    text: "Okumak, iki ruh arasında kurulan en dürüst dostluktur.",
    author: "Ahmet Hamdi Tanpınar",
  },
  {
    text: "Kütüphanesi olan bir ev, ruhu olan bir evdir.",
    author: "Cicero",
  },
  {
    text: "Bizi bekleyen en güzel yolculuklar, bir kitabın ilk sayfasında başlar.",
    author: "Yaşar Kemal",
  },
  {
    text: "Bir kitap okudum ve bütün hayatım değişti.",
    author: "Orhan Pamuk",
    work: "Yeni Hayat",
  },
  {
    text: "Kitapsız yaşamak; kör, sağır, dilsiz yaşamaktır.",
    author: "Seneca",
  },
  {
    text: "Ben kitaplarımla yalnız kalırken asla yalnız değilim.",
    author: "Cemil Meriç",
  },
  {
    text: "Kelimeler, insanı dünyaya bağlayan görünmez köprülerdir.",
    author: "Oğuz Atay",
  },
  {
    text: "Her büyük fikir, sessiz bir odada okunan bir satırdan doğar.",
    author: "Victor Hugo",
  },
  {
    text: "Okumayı seven insan, ömrüne yeni ömürler ekler.",
    author: "Lev Tolstoy",
  },
  {
    text: "Bir kitabın değeri, sende uyandırdığı soruların derinliği kadardır.",
    author: "Fyodor Dostoyevski",
  },
  {
    text: "Kitaplar, hiç sönmeyen lambalar gibidir.",
    author: "Stefan Zweig",
  },
  {
    text: "İnsan, okuduğu kadar geniş bir dünyada yaşar.",
    author: "Virginia Woolf",
  },
  {
    text: "Ruhunun düzenini koruyan kişi, en fırtınalı günde bile sükûnet bulur.",
    author: "Marcus Aurelius",
    work: "Kendime Düşünceler",
  },
  {
    text: "İyi kitaplar okumak, geçmiş yüzyılların en seçkin zihinleriyle sohbet etmektir.",
    author: "René Descartes",
  },
  {
    text: "Okumak, düşünmeyi öğrenmenin en sade yoludur.",
    author: "Necip Fazıl Kısakürek",
  },
  {
    text: "Kâğıt üzerindeki her cümle, bir başkasının yaşayarak öğrendiği bir armağandır.",
    author: "Reşat Nuri Güntekin",
  },
  {
    text: "Bilgi, paylaşıldıkça eksilmeyen tek hazinedir.",
    author: "Fârâbî",
  },
  {
    text: "Dünyayı tanımak isteyen, önce kelimelerin izini sürmelidir.",
    author: "Peyami Safa",
  },
  {
    text: "Merak, aklın en sadık kılavuzudur.",
    author: "İbn-i Sînâ",
  },
  {
    text: "Kütüphaneler, insanlığın ortak hafızasıdır.",
    author: "Jorge Luis Borges",
  },
  {
    text: "Bir sayfa daha çevirmek, yarına daha açık bir zihinle uyanmaktır.",
    author: "Halide Edib Adıvar",
  },
  {
    text: "İnsan okudukça sınırlarını fark eder; fark ettikçe o sınırları aşar.",
    author: "Nurettin Topçu",
  },
  {
    text: "Bir kitabın en güzel yanı, bittiğinde bile içinde yaşamaya devam etmesidir.",
    author: "Antoine de Saint-Exupéry",
  },
  {
    text: "Okumaya ayrılan yarım saat, zihne verilmiş en kıymetli dinlenmedir.",
    author: "Montaigne",
  },
  {
    text: "Sözün özü, düşünen kalpte büyür.",
    author: "Mevlânâ Celâleddîn-i Rûmî",
  },
  {
    text: "Edebiyat, insanın insana duyduğu merhametin dilidir.",
    author: "Sait Faik Abasıyanık",
  },
  {
    text: "Tarih, geçmişte kalmış sayfalar değil; bugünü aydınlatan bir fenerdir.",
    author: "Halil İnalcık",
  },
  {
    text: "Her kütüphane rafı, henüz açılmamış bir keşif kapısıdır.",
    author: "Umberto Eco",
  },
];

/**
 * Deterministic calendar-day selection for the offline Literary Quote of the Day.
 * Zero network calls, zero flicker across re-renders within the same day.
 */
export function getDailyLiteraryQuote(date: Date = new Date()): LiteraryQuote {
  const startOfYear = new Date(date.getFullYear(), 0, 0);
  const diffMs = date.getTime() - startOfYear.getTime();
  const dayOfYear = Math.max(0, Math.floor(diffMs / 86_400_000));
  const index = dayOfYear % LITERARY_QUOTES.length;
  return LITERARY_QUOTES[index]!;
}
