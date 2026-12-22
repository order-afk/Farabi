import { and, eq, isNull } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { schoolMaterials, type FarabiDatabase } from "../../db/index";
import { AppError } from "../../errors";

/** The URL names the exact image, so the browser never has to ask for it again. */
const CACHE_FOR_GOOD = "private, max-age=31536000, immutable";
/** The browser may keep the image, but must check that it is still the current one. */
const CACHE_AND_REVALIDATE = "private, no-cache";

function coverNotFound(): AppError {
  return new AppError(404, "COVER_NOT_FOUND", "Bu materyalin kapağı bulunamadı.");
}

/**
 * Answers with a title's cover image, or 304 if the browser already has it. The caller decides who may ask
 * and for which school. Another school's title and a title without a cover get the same 404.
 */
export async function sendCover(
  db: FarabiDatabase,
  req: FastifyRequest<{ Querystring: { v?: string } }>,
  reply: FastifyReply,
  target: {
    schoolId: string;
    materialId: string;
    includeRemovedTitles: boolean;
  },
): Promise<FastifyReply> {
  const inSchool = and(
    eq(schoolMaterials.schoolId, target.schoolId),
    eq(schoolMaterials.id, target.materialId),
    target.includeRemovedTitles ? undefined : isNull(schoolMaterials.deletedAt),
  );

  // Looks at the version first, so a 304 does not read the image.
  const [current] = await db
    .select({ version: schoolMaterials.coverVersion })
    .from(schoolMaterials)
    .where(inSchool);
  if (!current?.version) {
    throw coverNotFound();
  }

  const describe = (version: string) =>
    reply
      .header("etag", `"${version}"`)
      .header(
        "cache-control",
        req.query.v === version ? CACHE_FOR_GOOD : CACHE_AND_REVALIDATE,
      );

  if (req.headers["if-none-match"]?.includes(`"${current.version}"`)) {
    return describe(current.version).code(304).send();
  }

  // Read together, in case the cover was replaced since the query above.
  const [cover] = await db
    .select({
      version: schoolMaterials.coverVersion,
      dataUrl: schoolMaterials.coverDataUrl,
    })
    .from(schoolMaterials)
    .where(inSchool);
  if (!cover?.version || !cover.dataUrl) {
    throw coverNotFound();
  }

  // Covers are stored only after validateAndCanonicalizeRasterDataUrl: PNG, JPEG or WebP as base64.
  const comma = cover.dataUrl.indexOf(",");
  const mime = cover.dataUrl.slice("data:".length, cover.dataUrl.indexOf(";"));
  return describe(cover.version)
    .code(200)
    .type(mime)
    .send(Buffer.from(cover.dataUrl.slice(comma + 1), "base64"));
}
