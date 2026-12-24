import multipart from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import {
  MEB_IMPORT_MAX_FILE_BYTES,
  mebImportCommitRequestSchema,
} from "@farabi/shared";
import type { FarabiDatabase } from "../../db/index";
import { AppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import type { CoverWorker } from "../covers/worker";
import {
  commitMebImport,
  exportMebWorkbook,
  previewMebWorkbook,
} from "./service";

interface RegisterMebTransferRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
  coverWorker: CoverWorker;
}

const XLSX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const ALLOWED_UPLOAD_MIMES = new Set([
  XLSX_MIME_TYPE,
  "application/octet-stream",
]);

export async function registerMebTransferRoutes(
  app: FastifyInstance,
  deps: RegisterMebTransferRoutesDeps,
): Promise<void> {
  const { db, guards, coverWorker } = deps;

  await app.register(async (scoped) => {
    await scoped.register(multipart, {
      limits: {
        fileSize: MEB_IMPORT_MAX_FILE_BYTES,
        files: 1,
        fields: 5,
      },
    });

    scoped.post(
      "/api/v1/meb/import/preview",
      {
        preHandler: [
          guards.requireAuth,
          guards.requireRole(["school_admin", "librarian"]),
        ],
      },
      async (req, reply) => {
        const file = await req.file().catch((err: unknown) => {
          if (
            typeof err === "object" &&
            err !== null &&
            "code" in err &&
            err.code === "FST_REQ_FILE_TOO_LARGE"
          ) {
            throw new AppError(
              413,
              "FILE_TOO_LARGE",
              "Excel dosyası en fazla 5 MB olabilir.",
            );
          }
          throw new AppError(
            400,
            "INVALID_UPLOAD",
            "Dosya yükleme isteği işlenemedi. Lütfen tek bir .xlsx dosyası gönderin.",
          );
        });

        if (!file) {
          throw new AppError(
            400,
            "FILE_REQUIRED",
            "Önizleme için bir .xlsx dosyası seçilmelidir.",
          );
        }

        const lowerName = file.filename.trim().toLowerCase();
        const lowerMime = file.mimetype.trim().toLowerCase();
        if (!lowerName.endsWith(".xlsx") || !ALLOWED_UPLOAD_MIMES.has(lowerMime)) {
          // Consume stream before throwing to avoid hanging connections.
          file.file.resume();
          throw new AppError(
            400,
            "INVALID_FILE_TYPE",
            "Yalnızca .xlsx biçimindeki Excel dosyaları kabul edilir.",
          );
        }

        let buffer: Buffer;
        try {
          buffer = await file.toBuffer();
        } catch {
          throw new AppError(
            413,
            "FILE_TOO_LARGE",
            "Excel dosyası en fazla 5 MB olabilir.",
          );
        }

        if (file.file.truncated) {
          throw new AppError(
            413,
            "FILE_TOO_LARGE",
            "Excel dosyası en fazla 5 MB olabilir.",
          );
        }

        if (buffer.length === 0) {
          throw new AppError(
            400,
            "EMPTY_FILE",
            "Yüklenen Excel dosyası boş.",
          );
        }

        const preview = await previewMebWorkbook(
          db,
          req.auth!.schoolId,
          buffer,
        );
        return reply.code(200).send(preview);
      },
    );

    scoped.post(
      "/api/v1/meb/import/commit",
      {
        preHandler: [
          guards.requireAuth,
          guards.requireRole(["school_admin", "librarian"]),
        ],
      },
      async (req, reply) => {
        const body = mebImportCommitRequestSchema.parse(req.body);
        const result = await commitMebImport(db, req.auth!, body);
        coverWorker.wake();
        return reply.code(201).send(result);
      },
    );

    scoped.get(
      "/api/v1/meb/export",
      {
        preHandler: [
          guards.requireAuth,
          guards.requireRole(["school_admin", "librarian"]),
        ],
      },
      async (req, reply) => {
        const { buffer, filename } = await exportMebWorkbook(db, req.auth!);
        return reply
          .code(200)
          .header("Content-Type", XLSX_MIME_TYPE)
          .header(
            "Content-Disposition",
            `attachment; filename="${filename}"`,
          )
          .header("X-Content-Type-Options", "nosniff")
          .header("Cache-Control", "no-store")
          .send(buffer);
      },
    );
  });
}
