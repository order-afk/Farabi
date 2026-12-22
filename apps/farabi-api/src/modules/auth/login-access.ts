import { and, eq, isNull } from "drizzle-orm";
import { memberships, refreshTokens, users } from "../../db/index";
import type { DbOrTx } from "../inventory-helpers";

/** Ends every session a person has at one school. */
export async function revokeSessionsInTx(
  tx: DbOrTx,
  params: { schoolId: string; userId: string; now: Date },
): Promise<void> {
  await tx
    .update(refreshTokens)
    .set({ revokedAt: params.now })
    .where(
      and(
        eq(refreshTokens.schoolId, params.schoolId),
        eq(refreshTokens.userId, params.userId),
        isNull(refreshTokens.revokedAt),
      ),
    );
}

/**
 * Opens or closes a person's login at one school and ends the sessions they have there; opening
 * ends them too, in case a login slipped in while the account was being closed. The global user
 * account is switched off only when the person has no active membership at another school.
 * The caller must hold a FOR UPDATE lock on the `memberships` row.
 */
export async function setLoginActiveInTx(
  tx: DbOrTx,
  params: { schoolId: string; userId: string; isActive: boolean; now: Date },
): Promise<void> {
  await tx
    .update(memberships)
    .set({ isActive: params.isActive })
    .where(
      and(
        eq(memberships.schoolId, params.schoolId),
        eq(memberships.userId, params.userId),
      ),
    );

  await revokeSessionsInTx(tx, params);

  if (!params.isActive) {
    const [otherMembership] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, params.userId),
          eq(memberships.isActive, true),
        ),
      )
      .limit(1);
    if (otherMembership) {
      return;
    }
  }

  await tx
    .update(users)
    .set({ isActive: params.isActive, updatedAt: params.now })
    .where(eq(users.id, params.userId));
}
