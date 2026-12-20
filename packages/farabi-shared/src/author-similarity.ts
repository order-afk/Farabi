/**
 * Pure offline Turkish & world literary author affinity engine.
 * Zero network calls, zero backtracking regexes, linear O(n) normalization.
 */

export interface AuthorAffinityCluster {
  readonly id: string;
  readonly label: string;
  readonly authors: ReadonlyArray<string>;
}

export interface SimilarAuthorMatch {
  readonly matchedLikedAuthor: string;
  readonly clusterLabel: string;
}

const CHAR_FOLD_MAP: Record<string, string> = {
  İ: "i",
  I: "i",
  ı: "i",
  Ş: "s",
  ş: "s",
  Ğ: "g",
  ğ: "g",
  Ü: "u",
  ü: "u",
  Ö: "o",
  ö: "o",
  Ç: "c",
  ç: "c",
  Â: "a",
  â: "a",
  Î: "i",
  î: "i",
  Û: "u",
  û: "u",
  É: "e",
  é: "e",
  È: "e",
  è: "e",
  Ê: "e",
  ê: "e",
  À: "a",
  à: "a",
  Ô: "o",
  ô: "o",
};

/**
 * Linear O(n) Turkish-diacritic-aware ASCII lowercase normalizer for author names.
 */
export function normalizeAuthorKey(raw: string | null | undefined): string {
  if (!raw) {
    return "";
  }
  const out: string[] = [];
  let prevSpace = true;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    const mapped = CHAR_FOLD_MAP[ch] ?? ch.toLowerCase();
    for (let j = 0; j < mapped.length; j += 1) {
      const c = mapped[j]!;
      const isAlphaNum = (c >= "a" && c <= "z") || (c >= "0" && c <= "9");
      if (isAlphaNum) {
        out.push(c);
        prevSpace = false;
      } else if (!prevSpace) {
        out.push(" ");
        prevSpace = true;
      }
    }
  }
  if (out.length > 0 && out[out.length - 1] === " ") {
    out.pop();
  }
  return out.join("");
}

export const AUTHOR_AFFINITY_CLUSTERS: ReadonlyArray<AuthorAffinityCluster> = [
  {
    id: "divan-tasavvuf",
    label: "Divan ve Tasavvuf Edebiyatı",
    authors: [
      "Fuzûlî",
      "Bâkî",
      "Yunus Emre",
      "Mevlânâ",
      "Şeyh Galip",
      "Nef'î",
      "Nedim",
      "Karacaoğlan",
    ],
  },
  {
    id: "turk-hikayeciligi",
    label: "Türk Hikâyeciliği",
    authors: [
      "Sait Faik Abasıyanık",
      "Ömer Seyfettin",
      "Refik Halit Karay",
      "Memduh Şevket Esendal",
      "Haldun Taner",
      "Tarık Buğra",
      "Mustafa Kutlu",
      "Bilge Karasu",
    ],
  },
  {
    id: "toplumcu-gercekcilik",
    label: "Toplumcu Gerçekçilik",
    authors: [
      "Sabahattin Ali",
      "Yaşar Kemal",
      "Orhan Kemal",
      "Kemal Tahir",
      "Aziz Nesin",
      "Fakir Baykurt",
      "Sadri Ertem",
      "Rıfat Ilgaz",
    ],
  },
  {
    id: "modernist-turk-romani",
    label: "Modernist Türk Romanı",
    authors: [
      "Ahmet Hamdi Tanpınar",
      "Oğuz Atay",
      "Yusuf Atılgan",
      "Peyami Safa",
      "Adalet Ağaoğlu",
      "Hasan Ali Toptaş",
      "Latife Tekin",
      "Orhan Pamuk",
    ],
  },
  {
    id: "milli-edebiyat",
    label: "Millî Edebiyat",
    authors: [
      "Halide Edib Adıvar",
      "Yakup Kadri Karaosmanoğlu",
      "Reşat Nuri Güntekin",
      "Mehmet Akif Ersoy",
      "Yahya Kemal Beyatlı",
      "Ziya Gökalp",
      "Falih Rıfkı Atay",
    ],
  },
  {
    id: "rus-klasikleri",
    label: "Rus Klasikleri",
    authors: [
      "Fyodor Dostoyevski",
      "Lev Tolstoy",
      "Anton Çehov",
      "Nikolay Gogol",
      "İvan Turgenyev",
      "Maksim Gorki",
      "Aleksandr Puşkin",
      "İvan Gonçarov",
    ],
  },
  {
    id: "fransiz-klasikleri",
    label: "Fransız Klasikleri",
    authors: [
      "Victor Hugo",
      "Honoré de Balzac",
      "Alexandre Dumas",
      "Albert Camus",
      "Gustave Flaubert",
      "Émile Zola",
      "Antoine de Saint-Exupéry",
      "Jules Verne",
      "Stendhal",
    ],
  },
  {
    id: "ingiliz-amerikan-klasikleri",
    label: "İngiliz ve Amerikan Klasikleri",
    authors: [
      "Charles Dickens",
      "Jane Austen",
      "Jack London",
      "John Steinbeck",
      "Ernest Hemingway",
      "F. Scott Fitzgerald",
      "Mark Twain",
      "William Shakespeare",
      "Charlotte Brontë",
      "Emily Brontë",
      "Oscar Wilde",
    ],
  },
  {
    id: "distopya-bilim-kurgu",
    label: "Distopya ve Bilim Kurgu",
    authors: [
      "George Orwell",
      "Aldous Huxley",
      "Ray Bradbury",
      "Isaac Asimov",
      "Frank Herbert",
      "Ursula K. Le Guin",
      "Jules Verne",
      "H. G. Wells",
    ],
  },
  {
    id: "polisiye",
    label: "Polisiye ve Gizem",
    authors: [
      "Arthur Conan Doyle",
      "Agatha Christie",
      "Ahmet Ümit",
      "Edgar Allan Poe",
      "Georges Simenon",
    ],
  },
  {
    id: "felsefe-dusunce",
    label: "Felsefe ve Düşünce",
    authors: [
      "Fârâbî",
      "İbn Sînâ",
      "Platon",
      "Aristoteles",
      "Descartes",
      "Immanuel Kant",
      "Nurettin Topçu",
      "Cemil Meriç",
    ],
  },
];

interface NormalizedCluster {
  readonly label: string;
  readonly keys: ReadonlySet<string>;
}

const NORMALIZED_CLUSTERS: ReadonlyArray<NormalizedCluster> =
  AUTHOR_AFFINITY_CLUSTERS.map((cluster) => ({
    label: cluster.label,
    keys: new Set(cluster.authors.map((name) => normalizeAuthorKey(name))),
  }));

/**
 * Checks whether candidateAuthor shares a literary affinity cluster with any author in likedAuthors.
 * Exact same-author matches are skipped (handled at a higher priority tier).
 */
export function findSimilarAuthorMatch(
  candidateAuthor: string | null | undefined,
  likedAuthors: ReadonlyArray<string>,
): SimilarAuthorMatch | null {
  const candidateKey = normalizeAuthorKey(candidateAuthor);
  if (!candidateKey || likedAuthors.length === 0) {
    return null;
  }

  // First determine which clusters contain the candidate author
  const candidateClusters: NormalizedCluster[] = [];
  for (const cluster of NORMALIZED_CLUSTERS) {
    if (cluster.keys.has(candidateKey)) {
      candidateClusters.push(cluster);
    }
  }
  if (candidateClusters.length === 0) {
    return null;
  }

  for (const liked of likedAuthors) {
    const likedKey = normalizeAuthorKey(liked);
    if (!likedKey || likedKey === candidateKey) {
      continue;
    }
    for (const cluster of candidateClusters) {
      if (cluster.keys.has(likedKey)) {
        return {
          matchedLikedAuthor: liked.trim(),
          clusterLabel: cluster.label,
        };
      }
    }
  }

  return null;
}
