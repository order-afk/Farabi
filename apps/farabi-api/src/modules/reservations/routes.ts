import {
  createReservationSchema,
  reservationsListQuerySchema,
} from "@farabi/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { FarabiDatabase } from "../../db/index";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  cancelReservation,
  createReservation,
  listReservations,
} from "../circulation/service";

const reservationIdParamSchema = z.object({
  id: z.string().uuid("Geçersiz rezervasyon kimliği."),
});

export async function registerReservationRoutes(
  app: FastifyInstance,
  deps: {
    db: FarabiDatabase;
    guards: ReturnType<typeof createAuthGuards>;
  },
): Promise<void> {
  app.get(
    "/api/v1/reservations",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole([
          "school_admin",
          "librarian",
          "student_assistant",
          "student",
        ]),
      ],
    },
    async (req, reply) => {
      const auth = req.auth!;
      const query = reservationsListQuerySchema.parse(req.query);
      const result = await listReservations(deps.db, auth, query);
      return reply.code(200).send(result);
    },
  );

  app.post(
    "/api/v1/reservations",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole([
          "school_admin",
          "librarian",
          "student_assistant",
          "student",
        ]),
      ],
    },
    async (req, reply) => {
      const auth = req.auth!;
      const body = createReservationSchema.parse(req.body);
      const result = await createReservation(deps.db, auth, body);
      return reply.code(201).send(result);
    },
  );

  app.delete(
    "/api/v1/reservations/:id",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole([
          "school_admin",
          "librarian",
          "student_assistant",
          "student",
        ]),
      ],
    },
    async (req, reply) => {
      const auth = req.auth!;
      const params = reservationIdParamSchema.parse(req.params);
      const result = await cancelReservation(deps.db, auth, params.id);
      return reply.code(200).send(result);
    },
  );
}
