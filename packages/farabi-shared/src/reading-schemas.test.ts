import { describe, expect, it } from "vitest";
import {
  computeReadingProgressPercent,
  createReadingEntryInputSchema,
  createReadingJournalInputSchema,
  isbn13ToIsbn10,
  isbnLookupRequestSchema,
  isValidIsbnChecksum,
  normalizeStudentIsbn,
  socialFeedEventDtoSchema,
  socialOptInInputSchema,
  socialPeerDtoSchema,
  toIsbn13,
  updateReadingEntryInputSchema,
  upsertReadingGoalInputSchema,
} from "./reading-schemas";

describe("reading-schemas", () => {
  describe("computeReadingProgressPercent", () => {
    it("computes rounded percentages clamped to 0..100", () => {
      expect(computeReadingProgressPercent(190, 232)).toBe(82);
      expect(computeReadingProgressPercent(0, 232)).toBe(0);
      expect(computeReadingProgressPercent(232, 232)).toBe(100);
      expect(computeReadingProgressPercent(300, 232)).toBe(100);
      expect(computeReadingProgressPercent(-10, 200)).toBe(0);
    });

    it("returns null for missing or non-positive totalPages without NaN", () => {
      expect(computeReadingProgressPercent(50, null)).toBeNull();
      expect(computeReadingProgressPercent(50, undefined)).toBeNull();
      expect(computeReadingProgressPercent(50, 0)).toBeNull();
      expect(computeReadingProgressPercent(50, -5)).toBeNull();
      expect(computeReadingProgressPercent(Number.NaN, 100)).toBe(0);
    });
  });

  describe("createReadingEntryInputSchema", () => {
    it("accepts a valid custom book entry", () => {
      const parsed = createReadingEntryInputSchema.parse({
        customTitle: "  Muhteşem Gatsby  ",
        customAuthor: "F. Scott Fitzgerald",
        customIsbn: "9780743273565",
        shelf: "currently_reading",
        currentPage: 10,
        totalPages: 232,
      });
      expect(parsed.customTitle).toBe("Muhteşem Gatsby");
      expect(parsed.shelf).toBe("currently_reading");
      expect(parsed.currentPage).toBe(10);
    });

    it("stores the ISBN of a personal book as ISBN-13", () => {
      for (const customIsbn of ["0-306-40615-2", "0306406152", "978 0 306 40615 7"]) {
        expect(
          createReadingEntryInputSchema.parse({ customTitle: "Deneme", customIsbn })
            .customIsbn,
        ).toBe("9780306406157");
      }
    });

    it("requires an ISBN for a personal book, but not for a book of the library", () => {
      for (const customIsbn of [undefined, null, "", "   "]) {
        const res = createReadingEntryInputSchema.safeParse({
          customTitle: "Deneme Kitabı",
          customIsbn,
        });
        expect(res.error?.issues).toMatchObject([
          { path: ["customIsbn"], message: expect.stringContaining("ISBN zorunludur") },
        ]);
      }
      expect(
        createReadingEntryInputSchema.safeParse({
          schoolMaterialId: "11111111-1111-4111-8111-111111111111",
        }).success,
      ).toBe(true);
    });

    it("rejects entry with invalid customIsbn checksum", () => {
      const res = createReadingEntryInputSchema.safeParse({
        customTitle: "Deneme Kitabı",
        customIsbn: "1234567890",
      });
      expect(res.success).toBe(false);
    });

    it("rejects entry missing both schoolMaterialId and customTitle", () => {
      const res = createReadingEntryInputSchema.safeParse({
        shelf: "want_to_read",
      });
      expect(res.success).toBe(false);
    });

    it("rejects currentPage greater than totalPages", () => {
      const res = createReadingEntryInputSchema.safeParse({
        customTitle: "Deneme Kitabı",
        customIsbn: "9780743273565",
        currentPage: 250,
        totalPages: 200,
      });
      expect(res.success).toBe(false);
    });
  });

  describe("updateReadingEntryInputSchema", () => {
    it("requires at least one updatable field", () => {
      expect(updateReadingEntryInputSchema.safeParse({}).success).toBe(false);
      expect(
        updateReadingEntryInputSchema.safeParse({ rating: 5 }).success,
      ).toBe(true);
      expect(
        updateReadingEntryInputSchema.safeParse({
          customTitle: "Yeni Başlık",
          customAuthor: "Yeni Yazar",
          customIsbn: "9780743273565",
        }).success,
      ).toBe(true);
    });

    it("normalizes the ISBN and leaves it alone when it is not sent", () => {
      expect(
        updateReadingEntryInputSchema.parse({ customIsbn: "0-306-40615-2" }),
      ).toEqual({ customIsbn: "9780306406157" });
      expect(updateReadingEntryInputSchema.parse({ customIsbn: " " })).toEqual({
        customIsbn: null,
      });
      expect(updateReadingEntryInputSchema.parse({ customTitle: "Yeni" })).toEqual({
        customTitle: "Yeni",
      });
    });

    it("rejects invalid customIsbn checksum on update", () => {
      expect(
        updateReadingEntryInputSchema.safeParse({ customIsbn: "9780743273560" })
          .success,
      ).toBe(false);
    });

    it("enforces rating 1..5 bounds", () => {
      expect(
        updateReadingEntryInputSchema.safeParse({ rating: 0 }).success,
      ).toBe(false);
      expect(
        updateReadingEntryInputSchema.safeParse({ rating: 6 }).success,
      ).toBe(false);
    });
  });

  describe("createReadingJournalInputSchema", () => {
    it("trims content and rejects blank or oversized entries", () => {
      const parsed = createReadingJournalInputSchema.parse({
        entryType: "quote",
        pageNumber: 190,
        content: "  Çok güzel bir cümle.  ",
      });
      expect(parsed.content).toBe("Çok güzel bir cümle.");
      expect(
        createReadingJournalInputSchema.safeParse({ content: "   " }).success,
      ).toBe(false);
      expect(
        createReadingJournalInputSchema.safeParse({
          content: "a".repeat(1501),
        }).success,
      ).toBe(false);
    });
  });

  describe("upsertReadingGoalInputSchema", () => {
    it("enforces 1..500 targetBooks range", () => {
      expect(
        upsertReadingGoalInputSchema.safeParse({ targetBooks: 25 }).success,
      ).toBe(true);
      expect(
        upsertReadingGoalInputSchema.safeParse({ targetBooks: 0 }).success,
      ).toBe(false);
      expect(
        upsertReadingGoalInputSchema.safeParse({ targetBooks: 501 }).success,
      ).toBe(false);
    });
  });

  describe("normalizeStudentIsbn", () => {
    it("normalizes valid ISBN-13 and ISBN-10 strings including trailing X", () => {
      expect(normalizeStudentIsbn("978-975-08-0001-6")).toBe("9789750800016");
      expect(normalizeStudentIsbn(" 0 306 40615 2 ")).toBe("0306406152");
      expect(normalizeStudentIsbn("0-8044-2957-x")).toBe("080442957X");
    });

    it("rejects invalid lengths, non-numeric characters, or misplaced X", () => {
      expect(normalizeStudentIsbn("")).toBe("");
      expect(normalizeStudentIsbn("12345")).toBe("");
      expect(normalizeStudentIsbn("978975080001X")).toBe("");
      expect(normalizeStudentIsbn("080X429572")).toBe("");
      expect(normalizeStudentIsbn("978975080001A")).toBe("");
    });
  });

  describe("toIsbn13 and isbn13ToIsbn10", () => {
    it("converts both ways", () => {
      expect(toIsbn13("0-8044-2957-X")).toBe("9780804429573");
      expect(toIsbn13("978-975-08-0001-6")).toBe("9789750800016");
      expect(isbn13ToIsbn10("9780804429573")).toBe("080442957X");
      expect(isbn13ToIsbn10("9780306406157")).toBe("0306406152");
    });

    it("answers null for anything that is not an ISBN", () => {
      // The last one is a grocery barcode: a correct EAN-13, but not a book.
      for (const raw of ["", "abc", "9780743273560", "0306406153", "8690504000006"]) {
        expect(toIsbn13(raw), raw).toBeNull();
      }
      // 979 numbers have no ISBN-10 form.
      expect(isbn13ToIsbn10("9791032305690")).toBeNull();
    });
  });

  describe("isbnLookupRequestSchema", () => {
    it("accepts a valid ISBN and explains what is wrong with others", () => {
      expect(isbnLookupRequestSchema.parse({ isbn: "0306406152" })).toEqual({
        isbn: "9780306406157",
      });
      const messageFor = (body: unknown) =>
        isbnLookupRequestSchema.safeParse(body).error?.issues[0]?.message;
      expect(messageFor({})).toContain("ISBN zorunludur");
      expect(messageFor({ isbn: "  " })).toContain("ISBN zorunludur");
      expect(messageFor({ isbn: "9780743273560" })).toContain("Geçersiz ISBN");
    });
  });

  describe("isValidIsbnChecksum", () => {
    it("accepts valid ISBN-10 (including trailing X) and ISBN-13 checksums", () => {
      expect(isValidIsbnChecksum("0-306-40615-2")).toBe(true);
      expect(isValidIsbnChecksum("0-8044-2957-X")).toBe(true);
      expect(isValidIsbnChecksum("080442957x")).toBe(true);
      expect(isValidIsbnChecksum("978-0-7432-7356-5")).toBe(true);
      expect(isValidIsbnChecksum("9780743273565")).toBe(true);
    });

    it("rejects invalid ISBN-10 and ISBN-13 checksums", () => {
      expect(isValidIsbnChecksum("1234567890")).toBe(false);
      expect(isValidIsbnChecksum("0-306-40615-3")).toBe(false);
      expect(isValidIsbnChecksum("9780743273560")).toBe(false);
      expect(isValidIsbnChecksum("978975080001")).toBe(false);
      expect(isValidIsbnChecksum("")).toBe(false);
    });
  });

  describe("social schemas", () => {
    it("validates socialOptInInputSchema boolean field", () => {
      expect(socialOptInInputSchema.safeParse({ socialOptIn: true }).success).toBe(true);
      expect(socialOptInInputSchema.safeParse({ socialOptIn: false }).success).toBe(true);
      expect(socialOptInInputSchema.safeParse({ socialOptIn: "yes" }).success).toBe(false);
    });

    it("validates socialPeerDtoSchema and socialFeedEventDtoSchema payloads", () => {
      const peerId = "11111111-1111-4111-8111-111111111111";
      const materialId = "22222222-2222-4222-8222-222222222222";
      expect(
        socialPeerDtoSchema.parse({
          userId: peerId,
          displayName: "Sentetik Öğrenci",
          grade: "10",
          section: "B",
          booksReadThisYear: 4,
          isFollowing: false,
        }).booksReadThisYear,
      ).toBe(4);

      expect(
        socialFeedEventDtoSchema.parse({
          id: "finished:abc",
          eventType: "FINISHED_BOOK",
          actorUserId: peerId,
          actorDisplayName: "Sentetik Öğrenci",
          actorGrade: "10",
          actorSection: "B",
          materialId,
          bookTitle: "Örnek Kitap",
          bookAuthor: "Örnek Yazar",
          deweyCode: "811",
          rating: 5,
          goalYear: null,
          goalTarget: null,
          occurredAt: "2026-12-20T10:00:00.000Z",
        }).eventType,
      ).toBe("FINISHED_BOOK");
    });
  });
});

