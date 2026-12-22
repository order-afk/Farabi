import {
  checkoutRequestSchema,
  closeLoanAsLostRequestSchema,
  loansListQuerySchema,
  renewLoanRequestSchema,
  returnRequestSchema,
  teachersListQuerySchema,
} from "@farabi/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { FarabiDatabase } from "../../db/index";
import { AppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  toAssistantCheckoutView,
  toAssistantReturnView,
} from "../student-assistant-view";
import {
  checkoutCopy,
  closeLoanAsLost,
  listLoans,
  listTeachers,
  renewLoan,
  returnCopy,
} from "./service";

const loanIdParamSchema = z.object({
  id: z.string().uuid("Geçersiz ödünç kaydı kimliği."),
});

export async function registerCirculationRoutes(
  app: FastifyInstance,
  deps: {
    db: FarabiDatabase;
    guards: ReturnType<typeof createAuthGuards>;
  },
): Promise<void> {
  app.post(
    "/api/v1/circulation/checkout",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole([
          "school_admin",
          "librarian",
          "student_assistant",
        ]),
      ],
    },
    async (req, reply) => {
      const auth = req.auth!;
      const body = checkoutRequestSchema.parse(req.body);
      if (body.teacherUserId !== undefined && auth.role === "student_assistant") {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Öğretmenlere ödünç verme işlemini yalnızca kütüphaneci veya yönetici yapabilir.",
        );
      }
      const result = await checkoutCopy(deps.db, auth, body);
      return reply
        .code(201)
        .send(
          auth.role === "student_assistant"
            ? toAssistantCheckoutView(result)
            : result,
        );
    },
  );

  app.post(
    "/api/v1/circulation/return",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole([
          "school_admin",
          "librarian",
          "student_assistant",
        ]),
      ],
    },
    async (req, reply) => {
      const auth = req.auth!;
      const body = returnRequestSchema.parse(req.body);
      const result = await returnCopy(deps.db, auth, body);
      return reply
        .code(200)
        .send(
          auth.role === "student_assistant"
            ? toAssistantReturnView(result)
            : result,
        );
    },
  );

  app.post(
    "/api/v1/circulation/loans/:id/renew",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole([
          "school_admin",
          "librarian",
          "student",
        ]),
      ],
    },
    async (req, reply) => {
      const auth = req.auth!;
      const params = loanIdParamSchema.parse(req.params);
      const body = renewLoanRequestSchema.parse(req.body);
      const result = await renewLoan(deps.db, auth, params.id, body);
      return reply.code(200).send(result);
    },
  );

  app.post(
    "/api/v1/circulation/loans/:id/lost",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const params = loanIdParamSchema.parse(req.params);
      const body = closeLoanAsLostRequestSchema.parse(req.body);
      const result = await closeLoanAsLost(deps.db, req.auth!, params.id, body);
      return reply.code(200).send(result);
    },
  );

  app.get(
    "/api/v1/circulation/teachers",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = teachersListQuerySchema.parse(req.query);
      const result = await listTeachers(deps.db, req.auth!.schoolId, query);
      return reply.code(200).send(result);
    },
  );

  app.get(
    "/api/v1/circulation/loans",
    {
      preHandler: [
        deps.guards.requireAuth,
        deps.guards.requireRole([
          "school_admin",
          "librarian",
          "teacher",
          "student",
        ]),
      ],
    },
    async (req, reply) => {
      const auth = req.auth!;
      const query = loansListQuerySchema.parse(req.query);
      const result = await listLoans(deps.db, auth, query);
      return reply.code(200).send(result);
    },
  );
}
