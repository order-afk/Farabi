import { describe, expect, it } from "vitest";
import {
  COVER_MATCH_THRESHOLD,
  pickCoverMatches,
  scoreBookMatch,
  type CoverCandidate,
} from "./cover-match";

function candidate(
  title: string,
  author: string | string[],
  extra: Partial<CoverCandidate> = {},
): CoverCandidate {
  return {
    cover: { source: "open_library", id: "1" },
    title,
    subtitle: null,
    authors: [author].flat().map((name) => ({ name, alsoKnownAs: [] })),
    publishers: [],
    languages: [],
    ...extra,
  };
}
const accepts = (
  [title, author]: [string, string],
  other: CoverCandidate,
) => scoreBookMatch({ title, author, language: "tr" }, other) >= COVER_MATCH_THRESHOLD;

describe("scoreBookMatch", () => {
  it.each<[[string, string], CoverCandidate]>([
    // Capitals, and letters that a Turkish keyboard or an old Excel file left out.
    [["ŞEKER PORTAKALI", "JOSE MAURO DE VASCONCELOS"], candidate("Şeker portakalı", "José Mauro Vasconcelos")],
    [["INCE MEMED 1", "Yasar Kemal"], candidate("İnce Memed I.", "Yaşar Kemal")],
    [["Kürk Mantolu Madonna", "Ali, Sabahattin"], candidate("Kürk mantolu Madonna", "Sabahattin Ali")],
    [["Kürk Mantolu Madonna", "S. Ali"], candidate("Kürk Mantolu Madonna", "Sabahattin Ali")],
    [["Suç ve Ceza", "DOSTOYEVSKİ"], candidate("Suç ve Ceza", "Fyodor Mihayloviç Dostoyevski")],
    [["Sefiller", "Victor Hugo (Çev. Sentetik Çevirmen)"], candidate("Sefiller", "Victor Marie Hugo")],
    [["Don Kişot", "Cervantes"], candidate("Donkişot", "Miguel de Cervantes")],
    [["Sineklerin Tanrısı (Ciltli)", "William Golding"], candidate("Sineklerin Tanrısı", ["William Golding", "Sentetik Çevirmen"])],
    [["Nutuk", "Mustafa Kemal Atatürk"], candidate("Nutuk", "Mustafa Kemal Atatürk", { subtitle: "Tam Metin" })],
    [["Türk'ün Ateşle İmtihanı", "Halide Edib Adıvar"], candidate("Türkün Ateşle İmtihanı", "Halide Edib Adıvar")],
  ])("accepts %j", (book, other) => {
    expect(accepts(book, other)).toBe(true);
  });

  it("knows an author by the other spellings that the source lists", () => {
    const other = candidate("Suç ve Ceza", []);
    other.authors = [
      { name: "Фёдор Достоевский", alsoKnownAs: ["Fyodor Dostoyevski", "F. Dostoevsky"] },
    ];
    expect(accepts(["Suç ve Ceza", "Fyodor Dostoyevski"], other)).toBe(true);
    expect(accepts(["Suç ve Ceza", "Lev Tolstoy"], other)).toBe(false);
  });

  it.each<[string, [string, string], CoverCandidate]>([
    ["a misspelled title", ["Sefiler", "Victor Hugo"], candidate("Sefiller", "Victor Hugo")],
    ["a misspelled long title", ["Sineklerin Tanrsı", "William Golding"], candidate("Sineklerin Tanrısı", "William Golding")],
    ["a misspelled author", ["Suç ve Ceza", "Dostoyeski"], candidate("Suç ve Ceza", "Fyodor Dostoyevski")],
    ["another volume", ["İnce Memed 2", "Yaşar Kemal"], candidate("İnce Memed 1", "Yaşar Kemal")],
    ["a volume when none was named", ["İnce Memed", "Yaşar Kemal"], candidate("İnce Memed III", "Yaşar Kemal")],
    ["a volume in the subtitle", ["Nutuk", "Mustafa Kemal Atatürk"], candidate("Nutuk", "Mustafa Kemal Atatürk", { subtitle: "Cilt 2" })],
    ["another book of a series", ["Harry Potter ve Sırlar Odası", "J. K. Rowling"], candidate("Harry Potter ve Ateş Kadehi", "J. K. Rowling")],
    ["a namesake with the same surname", ["Murtaza", "Yaşar Kemal"], candidate("Murtaza", "Orhan Kemal")],
    ["only a first name in common", ["Murtaza", "Orhan"], candidate("Murtaza", "Orhan Kemal")],
    ["a short surname alone", ["Kuyucaklı Yusuf", "Ali"], candidate("Kuyucaklı Yusuf", "Sabahattin Ali")],
    ["a summary", ["Simyacı", "Paulo Coelho"], candidate("Simyacı Özeti", "Paulo Coelho")],
    ["an adaptation", ["Nutuk", "Mustafa Kemal Atatürk"], candidate("Nutuk", "Mustafa Kemal Atatürk", { subtitle: "Gençler İçin" })],
    ["an edition in another language", ["1984", "George Orwell"], candidate("1984", "George Orwell", { languages: ["eng"] })],
    ["a translation", ["Çalıkuşu", "Reşat Nuri Güntekin"], candidate("Çalikuşu", "Reşat Nuri Güntekin", { subtitle: "The Complete English Translation" })],
    ["a version by someone else", ["1984", "George Orwell"], candidate("1984", ["Sentetik Çizer", "George Orwell"])],
    ["the original in another language", ["Hayvan Çiftliği", "George Orwell"], candidate("Animal Farm", "George Orwell")],
    ["a book without an author", ["Nutuk", "Mustafa Kemal Atatürk"], candidate("Nutuk", [])],
    ["a title that is only signs", ["???", "George Orwell"], candidate("!!!", "George Orwell")],
  ])("rejects %s", (_name, book, other) => {
    expect(accepts(book, other)).toBe(false);
  });
});

describe("pickCoverMatches", () => {
  const cover = (id: string) => ({ source: "open_library" as const, id });

  it("prefers the publisher, then the language, of the school's book", () => {
    const others = [
      candidate("1984", "George Orwell", { cover: cover("unknown") }),
      candidate("1984", "George Orwell", { cover: cover("en"), languages: ["eng"] }),
      candidate("1984", "George Orwell", { cover: cover("tr"), languages: ["tur"] }),
      candidate("1984", "George Orwell", { cover: cover("can"), publishers: ["Can Yayınları"] }),
      candidate("1985", "George Orwell", { cover: cover("wrong") }),
    ];
    const book = { title: "1984", author: "George Orwell", language: "tr" };
    const ids = (publisher: string | null) =>
      pickCoverMatches({ ...book, publisher }, others).map(({ id }) => id);
    expect(ids("CAN")).toEqual(["can", "tr", "unknown"]);
    expect(ids(null)).toEqual(["tr", "unknown", "can"]);
  });

  it("refuses a shortened name that fits two different authors", () => {
    const orhan = candidate("Bereket", "Orhan Kemalettin");
    const yasar = candidate("Bereket", "Yaşar Kemalettin");
    const pick = (author: string) =>
      pickCoverMatches({ title: "Bereket", author, publisher: null, language: "tr" }, [
        orhan,
        yasar,
        candidate("Bereket", "O. Kemalettin"),
      ]);
    const osman = candidate("Bereket", "Osman Kemalettin");
    expect(pick("Kemalettin")).toEqual([]);
    expect(pick("O. Kemalettin")).toHaveLength(2);
    expect(
      pickCoverMatches(
        { title: "Bereket", author: "O. Kemalettin", publisher: null, language: "tr" },
        [orhan, osman],
      ),
    ).toEqual([]);
    expect(pick("Orhan Kemalettin")).toHaveLength(2);
  });
});
