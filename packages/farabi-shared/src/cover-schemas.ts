import { z } from "zod";

/**
 * Describes a title's cover without the image. The image is at `…/materials/:id/cover?v=<coverVersion>`;
 * the version changes with the image, so browsers may keep each URL for good.
 */
export const materialCoverResponseSchema = z.object({
  hasCover: z.boolean(),
  coverVersion: z.string().nullable(),
});

export type MaterialCoverResponse = z.infer<typeof materialCoverResponseSchema>;
