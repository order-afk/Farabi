import { describe, expect, it } from "vitest";
import {
  computeReadingProgressPercent,
  createReadingEntryInputSchema,
  createReadingJournalInputSchema,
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
        shelf: "currently_reading",
        currentPage: 10,
        totalPages: 232,
      });
      expect(parsed.customTitle).toBe("Muhteşem Gatsby");
      expect(parsed.shelf).toBe("currently_reading");
      expect(parsed.currentPage).toBe(10);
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
});
