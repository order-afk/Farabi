import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  createReadingEntryInputSchema,
  createReadingJournalInputSchema,
  isbnLookupRequestSchema,
  readingShelfSchema,
  socialFeedScopeSchema,
  socialOptInInputSchema,
  updateReadingEntryInputSchema,
  upsertReadingGoalInputSchema,
} from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import { AppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import type { BookMetadataClient } from "../book-metadata/client";
import { parseUuidParam } from "../inventory-helpers";
import {
  followPeer,
  getReadingDiscover,
  getSocialFeed,
  getSocialStatus,
  listSocialPeers,
  unfollowPeer,
  updateSocialOptIn,
} from "./discover-social-service";
import { lookupIsbn } from "./isbn-lookup-service";
import {
  createOrUpsertReadingEntry,
  createReadingJournal,
  deleteReadingEntry,
  deleteReadingJournal,
  getReadingDashboard,
  listReadingEntries,
  listReadingJournals,
  updateReadingEntry,
  upsertReadingGoal,
} from "./service";

interface RegisterReadingRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
  bookMetadata: BookMetadataClient;
}

/** Enough for adding a whole shelf by barcode, and too few to copy a book database through us. */
export const ISBN_LOOKUPS_PER_MINUTE = 20;

const yearSchema = z.coerce
  .number({ error: "Geçersiz yıl değeri." })
  .int("Yıl tam sayı olmalıdır.")
  .min(2020, "Yıl 2020 veya sonrasında olmalıdır.")
  .max(2100, "Yıl 2100 veya öncesinde olmalıdır.");

const shelfQuerySchema = z.object({
  shelf: z
    .union([z.literal("all"), readingShelfSchema])
    .default("all"),
});

const socialPeersQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  grade: z.string().trim().max(16).optional(),
  section: z.string().trim().max(16).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const socialFeedQuerySchema = z.object({
  scope: socialFeedScopeSchema.default("following"),
});

export async function registerReadingRoutes(
  app: FastifyInstance,
  deps: RegisterReadingRoutesDeps,
): Promise<void> {
  const { db, guards, bookMetadata } = deps;

  app.get(
    "/api/v1/reading/dashboard",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const currentYear = new Date().getUTCFullYear();
      const rawYear = (req.query as Record<string, unknown> | undefined)?.year;
      const year =
        rawYear === undefined || rawYear === ""
          ? currentYear
          : yearSchema.parse(rawYear);

      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const dashboard = await getReadingDashboard(db, actor, year);
      return reply.code(200).send(dashboard);
    },
  );

  app.get(
    "/api/v1/reading/entries",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const query = shelfQuerySchema.parse(req.query ?? {});
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const result = await listReadingEntries(db, actor, query.shelf);
      return reply.code(200).send(result);
    },
  );

  app.post(
    "/api/v1/reading/entries",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const body = createReadingEntryInputSchema.parse(req.body);
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const created = await createOrUpsertReadingEntry(db, actor, body);
      return reply.code(201).send(created);
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/reading/entries/:id",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const entryId = parseUuidParam(req.params.id, "okuma kaydı");
      const body = updateReadingEntryInputSchema.parse(req.body);
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const updated = await updateReadingEntry(db, actor, entryId, body);
      return reply.code(200).send(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/reading/entries/:id",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const entryId = parseUuidParam(req.params.id, "okuma kaydı");
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      await deleteReadingEntry(db, actor, entryId);
      return reply.code(200).send({ deleted: true, id: entryId });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/reading/entries/:id/journals",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const entryId = parseUuidParam(req.params.id, "okuma kaydı");
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const items = await listReadingJournals(db, actor, entryId);
      return reply.code(200).send({ items });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/reading/entries/:id/journals",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const entryId = parseUuidParam(req.params.id, "okuma kaydı");
      const body = createReadingJournalInputSchema.parse(req.body);
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      // KVKK: Never log journal content or student personal notes
      const created = await createReadingJournal(db, actor, entryId, body);
      return reply.code(201).send(created);
    },
  );

  app.delete<{ Params: { journalId: string } }>(
    "/api/v1/reading/journals/:journalId",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const journalId = parseUuidParam(req.params.journalId, "günlük notu");
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      await deleteReadingJournal(db, actor, journalId);
      return reply.code(200).send({ deleted: true, id: journalId });
    },
  );

  app.put<{ Params: { year: string } }>(
    "/api/v1/reading/goals/:year",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const parsedYear = yearSchema.safeParse(req.params.year);
      if (!parsedYear.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Geçersiz yıl parametresi.");
      }
      const body = upsertReadingGoalInputSchema.parse(req.body);
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const goal = await upsertReadingGoal(
        db,
        actor,
        parsedYear.data,
        body.targetBooks,
      );
      return reply.code(200).send(goal);
    },
  );

  // Offline Dewey/author recommendations & school shelves
  app.get(
    "/api/v1/reading/discover",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const result = await getReadingDiscover(db, actor);
      return reply.code(200).send(result);
    },
  );

  // Title, author and so on for the ISBN of a book at home. POST, so that no log or proxy sees
  // in the URL what a student reads.
  app.post(
    "/api/v1/reading/isbn-lookup",
    {
      preHandler: [guards.requireAuth],
      config: {
        rateLimit: {
          max: ISBN_LOOKUPS_PER_MINUTE,
          timeWindow: "1 minute",
          // Runs after requireAuth: a whole class may share one IP address.
          hook: "preHandler",
          keyGenerator: (req) => req.auth!.userId,
        },
      },
    },
    async (req, reply) => {
      const { isbn } = isbnLookupRequestSchema.parse(req.body);
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      return reply.code(200).send(await lookupIsbn(db, bookMetadata, actor, isbn));
    },
  );

  // Opt-in peer reading social endpoints (student role only, school kill-switch enforced)
  app.get(
    "/api/v1/reading/social/status",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["student"])],
    },
    async (req, reply) => {
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const status = await getSocialStatus(db, actor);
      return reply.code(200).send(status);
    },
  );

  app.patch(
    "/api/v1/reading/social/opt-in",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["student"])],
    },
    async (req, reply) => {
      const body = socialOptInInputSchema.parse(req.body);
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const status = await updateSocialOptIn(db, actor, body.socialOptIn);
      return reply.code(200).send(status);
    },
  );

  app.get(
    "/api/v1/reading/social/peers",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["student"])],
    },
    async (req, reply) => {
      const query = socialPeersQuerySchema.parse(req.query ?? {});
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const result = await listSocialPeers(db, actor, query);
      return reply.code(200).send(result);
    },
  );

  app.post<{ Params: { targetUserId: string } }>(
    "/api/v1/reading/social/follow/:targetUserId",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["student"])],
    },
    async (req, reply) => {
      const targetUserId = parseUuidParam(
        req.params.targetUserId,
        "öğrenci kimliği",
      );
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const result = await followPeer(db, actor, targetUserId);
      return reply.code(200).send(result);
    },
  );

  app.delete<{ Params: { targetUserId: string } }>(
    "/api/v1/reading/social/follow/:targetUserId",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["student"])],
    },
    async (req, reply) => {
      const targetUserId = parseUuidParam(
        req.params.targetUserId,
        "öğrenci kimliği",
      );
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const result = await unfollowPeer(db, actor, targetUserId);
      return reply.code(200).send(result);
    },
  );

  app.get(
    "/api/v1/reading/social/feed",
    {
      preHandler: [guards.requireAuth, guards.requireRole(["student"])],
    },
    async (req, reply) => {
      const query = socialFeedQuerySchema.parse(req.query ?? {});
      const actor = {
        schoolId: req.auth!.schoolId,
        userId: req.auth!.userId,
      };
      const result = await getSocialFeed(db, actor, query.scope);
      return reply.code(200).send(result);
    },
  );
}
