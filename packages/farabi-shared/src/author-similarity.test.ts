import { describe, expect, it } from "vitest";
import {
  findSimilarAuthorMatch,
  normalizeAuthorKey,
} from "./author-similarity";

describe("author-similarity", () => {
  it("folds Turkish diacritics and circumflex characters deterministically", () => {
    expect(normalizeAuthorKey("Fârâbî")).toBe("farabi");
    expect(normalizeAuthorKey("İvan Turgenyev")).toBe("ivan turgenyev");
    expect(normalizeAuthorKey("Sait Faik Abasıyanık")).toBe(
      "sait faik abasiyanik",
    );
    expect(normalizeAuthorKey("  Şeyh   Galip  ")).toBe("seyh galip");
    expect(normalizeAuthorKey("")).toBe("");
    expect(normalizeAuthorKey(null)).toBe("");
  });

  it("matches similar Turkish and world literature authors offline", () => {
    const russian = findSimilarAuthorMatch("Lev Tolstoy", [
      "Fyodor Dostoyevski",
    ]);
    expect(russian).toEqual({
      matchedLikedAuthor: "Fyodor Dostoyevski",
      clusterLabel: "Rus Klasikleri",
    });

    const turkish = findSimilarAuthorMatch("Yaşar Kemal", [
      "Sabahattin Ali",
    ]);
    expect(turkish).toEqual({
      matchedLikedAuthor: "Sabahattin Ali",
      clusterLabel: "Toplumcu Gerçekçilik",
    });

    const scifi = findSimilarAuthorMatch("Ray Bradbury", ["George Orwell"]);
    expect(scifi).toEqual({
      matchedLikedAuthor: "George Orwell",
      clusterLabel: "Distopya ve Bilim Kurgu",
    });
  });

  it("ignores exact same author matches and returns null for unrelated authors", () => {
    expect(
      findSimilarAuthorMatch("Fyodor Dostoyevski", ["Fyodor Dostoyevski"]),
    ).toBeNull();
    expect(
      findSimilarAuthorMatch("Agatha Christie", ["Yunus Emre"]),
    ).toBeNull();
    expect(findSimilarAuthorMatch(null, ["George Orwell"])).toBeNull();
  });
});
