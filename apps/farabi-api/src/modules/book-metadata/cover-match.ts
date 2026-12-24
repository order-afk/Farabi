import type { CoverSource } from "@farabi/shared";

/**
 * Decides whether a book found by title and author is the school's book. A missing cover does no
 * harm and a wrong one does, so everything doubtful is refused: titles must have the same words,
 * and only spelling that Excel files commonly lose (capitals, Turkish letters, signs) is forgiven.
 */

export interface CoverRef {
  source: CoverSource;
  /** The id of the image or volume at the source. */
  id: string;
}

export interface CoverCandidate {
  cover: CoverRef;
  title: string;
  subtitle: string | null;
  authors: Array<{ name: string; alsoKnownAs: string[] }>;
  publishers: string[];
  /** ISO 639 codes, of two or three letters. */
  languages: string[];
}

export interface WantedBook {
  title: string;
  author: string;
  publisher: string | null;
  /** ISO 639-1 */
  language: string;
}

export const COVER_MATCH_THRESHOLD = 0.9;

// Below 1, so that a full match wins, but still enough.
const SUBTITLE_ONLY_THERE = 0.95;
const NAME_SHORTENED = 0.96;
const SURNAME_ONLY = 0.92;
/** Shorter ones, such as "Ali" or "Kaya", are first names as well. */
const MIN_LONE_SURNAME = 5;

const words = (list: string) => new Set(list.split(" "));

/** Describe the edition, not the book. */
const EDITION_WORDS = words(
  "cep boy ciltli karton kapak roman romani ozel yeni baski basim tam metin",
);
/** In a subtitle, these make it a different book with a different cover. */
const ADAPTATION_WORDS = words(
  "gencler gencleri cocuk cocuklar cocuklara ozet ozeti kisaltilmis sadelestirilmis cizgi resimli inceleme incelemesi analiz analizi rehberi test sorular sorulari calisma tiyatro cizgiroman grafik manga graphic comic english ingilizce translation reader readers abridged",
);
const NAME_PARTICLES = words("de da di do du van von der den la le el al bin ibn dr prof doc");

const ROMAN_NUMERALS = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];

/** Words in small letters without accents, dots and signs: "İnce-Memed'i" is "ince memedi". */
function toWords(text: string): string[] {
  return text
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/['’‘`´ʹ]/g, "")
    .replace(/&/g, " ve ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function withoutEditionNotes(title: string): string {
  return title.replace(/[([]([^()[\]]*)[)\]]/g, (whole, note: string) =>
    toWords(note).every((word) => EDITION_WORDS.has(word)) ? " " : whole,
  );
}

function titleWords(title: string): string[] {
  const found = toWords(withoutEditionNotes(title));
  return found.map((word, i) => {
    // "Cilt II", "İnce Memed I": a number at the end, but not the "I" of a title that starts so.
    const numeral = i > 0 ? ROMAN_NUMERALS.indexOf(word) : -1;
    return numeral >= 0 ? String(numeral + 1) : word;
  });
}

const numbersIn = (list: string[]) =>
  list
    .filter((word) => /^\p{N}+$/u.test(word))
    .map(Number)
    .sort((a, b) => a - b)
    .join(" ");

/** The share of words that both lists have; 1 if they are the same. */
function sharedWords(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  if (a.join("") === b.join("")) return 1;
  const left = [...b];
  let shared = 0;
  for (const word of a) {
    const at = left.indexOf(word);
    if (at >= 0) {
      left.splice(at, 1);
      shared += 1;
    }
  }
  // In another order they are other words: at most as good as one word missing.
  const score = (2 * shared) / (a.length + b.length);
  return score === 1 ? 0.8 : score;
}

function scoreTitle(wantedTitle: string, candidate: CoverCandidate): number {
  const wanted = titleWords(wantedTitle);
  const title = titleWords(candidate.title);
  const subtitle = titleWords(candidate.subtitle ?? "");
  const full = [...title, ...subtitle];
  // The volumes of a series differ in nothing else.
  if (numbersIn(wanted) !== numbersIn(full)) return 0;
  const withSubtitle = sharedWords(wanted, full);
  if (withSubtitle === 1 || subtitle.some((word) => ADAPTATION_WORDS.has(word))) {
    return withSubtitle;
  }
  return Math.max(
    withSubtitle,
    sharedWords(wanted, title) *
      (subtitle.every((word) => EDITION_WORDS.has(word)) ? 1 : SUBTITLE_ONLY_THERE),
  );
}

const nameWords = (name: string) =>
  toWords(name).filter((word) => !NAME_PARTICLES.has(word));

/** Whether two names can be the same person: "S. Ali" and "Sabahattin Ali" can. */
function scoreName(a: string[], b: string[]): number {
  const restA = [...a];
  const restB = [...b];
  let equal = 0;
  const pair = (matches: (x: string, y: string) => boolean) => {
    for (const word of [...restA]) {
      const at = restB.findIndex((other) => matches(word, other));
      if (at >= 0) {
        restA.splice(restA.indexOf(word), 1);
        restB.splice(at, 1);
        equal += 1;
      }
    }
  };
  pair((x, y) => x === y);
  if (equal === 0) return 0;
  if (restA.length === 0 && restB.length === 0) return 1;
  const whole = equal;
  pair((x, y) => (x.length === 1 || y.length === 1) && x[0] === y[0]);
  // Something contradicts on both sides: Orhan Kemal is not Yaşar Kemal.
  if (restA.length > 0 && restB.length > 0) return 0;
  if (equal >= 2 && whole >= 1) return NAME_SHORTENED;
  const [surname] = a.length === 1 ? a : b;
  const longer = a.length === 1 ? b : a;
  return surname!.length >= MIN_LONE_SURNAME && longer.at(-1) === surname
    ? SURNAME_ONLY
    : 0;
}

/** The names in an author cell: "Ali, Sabahattin", "A. Yazar ve B. Yazar", "Hugo (Çev. …)". */
function wantedNames(author: string): string[][] {
  const text = author.replace(/[([][^()[\]]*[)\]]/g, " ");
  const parts = text
    .split(/[;,/&]|\s+ve\s+/iu)
    .map(nameWords)
    // "Kemal, Orhan" must not become any Kemal.
    .filter((name) => name.length >= 2);
  return [nameWords(text), ...parts].filter((name) => name.length > 0);
}

function scoreAuthor(wantedAuthor: string, candidate: CoverCandidate): number {
  const wanted = wantedNames(wantedAuthor);
  // Whoever adapted or drew the book for a different edition is often listed before its author.
  const known = candidate.authors
    .slice(0, 1)
    .flatMap(({ name, alsoKnownAs }) => [name, ...alsoKnownAs])
    .map(nameWords);
  return Math.max(
    0,
    ...wanted.flatMap((name) => known.map((other) => scoreName(name, other))),
  );
}

const LANGUAGE_CODES: Record<string, string> = { tr: "tur", en: "eng", de: "ger", fr: "fre" };

const isIn = (language: string, { languages }: CoverCandidate) =>
  languages.some((code) => code === language || code === LANGUAGE_CODES[language]);

/** From 0 to 1; a cover may be used from COVER_MATCH_THRESHOLD on. */
export function scoreBookMatch(
  wanted: Pick<WantedBook, "title" | "author" | "language">,
  candidate: CoverCandidate,
): number {
  // "1984" and "Momo" have the same title in every language, but not the same cover.
  if (candidate.languages.length > 0 && !isIn(wanted.language, candidate)) return 0;
  const title = scoreTitle(wanted.title, candidate);
  return title < COVER_MATCH_THRESHOLD
    ? 0
    : Math.min(title, scoreAuthor(wanted.author, candidate));
}

function hasPublisher(wanted: string | null, publishers: string[]): boolean {
  const generic = words("yayinlari yayinevi yayincilik yayin kitabevi kitap as ltd sti");
  const name = toWords(wanted ?? "").filter((word) => !generic.has(word));
  return (
    name.length > 0 &&
    publishers.some((publisher) => {
      const other = toWords(publisher);
      return name.every((word) => other.includes(word));
    })
  );
}

/** The covers that may be used, best first. Empty if the book is not certain. */
export function pickCoverMatches(
  wanted: WantedBook,
  candidates: CoverCandidate[],
): CoverRef[] {
  const matches = candidates
    .map((candidate) => ({ candidate, score: scoreBookMatch(wanted, candidate) }))
    .filter(({ score }) => score >= COVER_MATCH_THRESHOLD);

  // "Kemalettin" or "O. Kemalettin" may be several authors who used the same title.
  const wantedAuthors = wantedNames(wanted.author);
  const names = matches.flatMap(({ candidate }) =>
    candidate.authors
      .map(({ name }) => nameWords(name))
      .filter((name) => wantedAuthors.some((author) => scoreName(author, name) > 0)),
  );
  if (names.some((a) => names.some((b) => scoreName(a, b) === 0))) {
    return [];
  }

  const rank = ({ candidate, score }: (typeof matches)[number]) =>
    (hasPublisher(wanted.publisher, candidate.publishers) ? 4 : 0) +
    (isIn(wanted.language, candidate) ? 2 : 0) +
    score;
  return matches
    .sort((a, b) => rank(b) - rank(a))
    .map(({ candidate }) => candidate.cover);
}
