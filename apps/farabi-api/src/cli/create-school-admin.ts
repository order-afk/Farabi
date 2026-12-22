/**
 * One-time production bootstrap: creates the first school and its administrator.
 * Runs inside the farabi-api container (see docs/lan-deployment.md).
 *
 * Prompts for its input so the password never appears in process arguments,
 * environment variables or shell history. Piped stdin (one answer per line) also works.
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { strongPasswordSchema } from "@farabi/shared";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  auditLogs,
  createDbClient,
  memberships,
  schools,
  users,
  type FarabiDatabase,
} from "../db/index";
import { hashPassword } from "../modules/auth/crypto";

/** An expected failure whose Turkish message is safe to show the operator. */
class BootstrapError extends Error {}

const ADMIN_EXISTS_MESSAGE =
  "Bu veritabanında zaten bir okul yöneticisi var. Komut yalnızca ilk kurulumda çalışır; hiçbir değişiklik yapılmadı.";

/** Serializes concurrent bootstrap runs ("FRBA"). */
const BOOTSTRAP_LOCK_KEY = 0x46524241;

const requiredText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} boş bırakılamaz.`)
    .max(max, `${label} en fazla ${max} karakter olabilir.`);

const schoolCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z0-9][A-Z0-9-]{1,63}$/,
    "Okul kodu 2-64 karakter olmalı; yalnızca İngilizce harf, rakam ve tire içerebilir.",
  );

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9._-]{2,63}$/,
    "Kullanıcı adı 3-64 karakter olmalı; yalnızca İngilizce harf, rakam, nokta, tire ve alt çizgi içerebilir.",
  );

interface BootstrapInput {
  readonly schoolCode: string;
  readonly schoolName: string;
  readonly city: string;
  readonly district: string;
  readonly username: string;
  readonly fullName: string;
  readonly password: string;
}

async function assertNoAdminExists(
  executor: Pick<FarabiDatabase, "select">,
): Promise<void> {
  const [admin] = await executor
    .select({ id: memberships.id })
    .from(memberships)
    .where(eq(memberships.role, "school_admin"))
    .limit(1);
  if (admin) {
    throw new BootstrapError(ADMIN_EXISTS_MESSAGE);
  }
}

async function createFirstSchoolAdmin(
  db: FarabiDatabase,
  input: BootstrapInput,
): Promise<void> {
  const passwordHash = await hashPassword(input.password);

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${BOOTSTRAP_LOCK_KEY})`);
    await assertNoAdminExists(tx);

    const [school] = await tx
      .insert(schools)
      .values({
        code: input.schoolCode,
        name: input.schoolName,
        city: input.city,
        district: input.district,
      })
      .onConflictDoNothing({ target: schools.code })
      .returning({ id: schools.id });
    if (!school) {
      throw new BootstrapError("Bu okul kodu zaten kayıtlı.");
    }

    const [user] = await tx
      .insert(users)
      .values({
        username: input.username,
        passwordHash,
        fullName: input.fullName,
      })
      .onConflictDoNothing({ target: users.username })
      .returning({ id: users.id });
    if (!user) {
      throw new BootstrapError("Bu kullanıcı adı zaten kayıtlı.");
    }

    await tx.insert(memberships).values({
      schoolId: school.id,
      userId: user.id,
      role: "school_admin",
    });
    await tx.insert(auditLogs).values({
      schoolId: school.id,
      actorUserId: user.id,
      action: "SCHOOL_ADMIN_BOOTSTRAPPED",
      entityType: "user",
      entityId: user.id,
    });
  });
}

function createPrompter() {
  const interactive = Boolean(process.stdin.isTTY);
  let muted = false;
  // readline echoes typed characters here; dropping them hides the password.
  const echo = new Writable({
    write(chunk, _encoding, done) {
      if (interactive && !muted) {
        process.stdout.write(chunk);
      }
      done();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output: echo,
    terminal: interactive,
  });
  const lines = rl[Symbol.asyncIterator]();

  async function readAnswer(label: string, hidden: boolean): Promise<string> {
    if (interactive) {
      rl.setPrompt(`${label}: `);
      rl.prompt();
    } else {
      process.stdout.write(`${label}: `);
    }
    muted = hidden;
    const next = await lines.next();
    muted = false;
    if (hidden || !interactive) {
      process.stdout.write("\n");
    }
    if (next.done) {
      throw new BootstrapError("Giriş tamamlanmadı; hiçbir kayıt oluşturulmadı.");
    }
    return next.value;
  }

  return {
    /** Asks again after an invalid answer at a terminal; fails for piped input. */
    async ask(
      label: string,
      schema: z.ZodType<string>,
      options: { hidden?: boolean } = {},
    ): Promise<string> {
      for (;;) {
        const parsed = schema.safeParse(
          await readAnswer(label, options.hidden ?? false),
        );
        if (parsed.success) {
          return parsed.data;
        }
        const message = parsed.error.issues[0]?.message ?? "Geçersiz değer.";
        if (!interactive) {
          throw new BootstrapError(message);
        }
        process.stdout.write(`  ${message}\n`);
      }
    },
    close: () => rl.close(),
  };
}

async function promptForInput(): Promise<BootstrapInput> {
  const prompter = createPrompter();
  try {
    const schoolCode = await prompter.ask("Okul kodu", schoolCodeSchema);
    const schoolName = await prompter.ask("Okul adı", requiredText("Okul adı", 200));
    const city = await prompter.ask("İl", requiredText("İl", 100));
    const district = await prompter.ask("İlçe", requiredText("İlçe", 100));
    const username = await prompter.ask("Yönetici kullanıcı adı", usernameSchema);
    const fullName = await prompter.ask(
      "Yönetici adı soyadı",
      requiredText("Ad soyad", 200),
    );
    const password = await prompter.ask(
      "Parola (ekranda görünmez)",
      strongPasswordSchema,
      { hidden: true },
    );
    await prompter.ask(
      "Parola (tekrar)",
      z.string().refine((v) => v === password, "Parolalar eşleşmiyor."),
      { hidden: true },
    );
    return { schoolCode, schoolName, city, district, username, fullName, password };
  } finally {
    prompter.close();
  }
}

/** Never prints raw driver errors: they can contain query parameters. */
function describeFailure(err: unknown): string {
  if (err instanceof BootstrapError) {
    return err.message;
  }
  const source = err instanceof Error && err.cause ? err.cause : err;
  const code =
    typeof source === "object" && source !== null && "code" in source
      ? String(source.code)
      : "bilinmiyor";
  return code === "42P01"
    ? "Veritabanı tabloları bulunamadı. Önce scripts/ops/setup-pardus.sh betiğini çalıştırın."
    : `Veritabanı işlemi tamamlanamadı (hata kodu: ${code}).`;
}

async function main(): Promise<void> {
  const { db, pool } = createDbClient();
  try {
    await assertNoAdminExists(db);
    const input = await promptForInput();
    await createFirstSchoolAdmin(db, input);
    console.log(
      `Okul (${input.schoolCode}) ve yönetici hesabı (${input.username}) oluşturuldu. Artık giriş yapabilirsiniz.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(`HATA: ${describeFailure(err)}`);
  process.exitCode = 1;
});
