import {
  isbnLookupResponseSchema,
  readingDashboardDtoSchema,
  readingDiscoverDtoSchema,
  readingEntriesListResponseSchema,
  readingEntryDtoSchema,
  readingGoalDtoSchema,
  readingJournalDtoSchema,
  readingJournalsListResponseSchema,
  socialFeedResponseSchema,
  socialPeersResponseSchema,
  socialStatusDtoSchema,
  type CreateReadingEntryInput,
  type IsbnLookupResponse,
  type CreateReadingJournalInput,
  type ReadingDashboardDto,
  type ReadingDiscoverDto,
  type ReadingEntriesListResponse,
  type ReadingEntryDto,
  type ReadingGoalDto,
  type ReadingJournalDto,
  type ReadingJournalsListResponse,
  type ReadingShelf,
  type SocialFeedResponse,
  type SocialFeedScope,
  type SocialPeersResponse,
  type SocialStatusDto,
  type UpdateReadingEntryInput,
} from "@farabi/shared";
import {
  authorizedFetch,
  extractError,
  requestJson,
  toQueryString,
} from "./api-client";

export function fetchReadingDashboard(
  year?: number,
): Promise<ReadingDashboardDto> {
  const qs = toQueryString({ year });
  return requestJson(
    `/api/v1/reading/dashboard${qs}`,
    readingDashboardDtoSchema,
    "Okuma alanı bilgileri yüklenemedi.",
  );
}

export function fetchReadingEntries(
  shelf: "all" | ReadingShelf = "all",
): Promise<ReadingEntriesListResponse> {
  const qs = toQueryString({ shelf });
  return requestJson(
    `/api/v1/reading/entries${qs}`,
    readingEntriesListResponseSchema,
    "Kitaplık rafları yüklenemedi.",
  );
}

export function createReadingEntry(
  input: CreateReadingEntryInput,
): Promise<ReadingEntryDto> {
  return requestJson(
    "/api/v1/reading/entries",
    readingEntryDtoSchema,
    "Kitap rafa eklenemedi.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function updateReadingEntry(
  entryId: string,
  input: UpdateReadingEntryInput,
): Promise<ReadingEntryDto> {
  return requestJson(
    `/api/v1/reading/entries/${encodeURIComponent(entryId)}`,
    readingEntryDtoSchema,
    "Okuma kaydı güncellenemedi.",
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export async function deleteReadingEntry(entryId: string): Promise<void> {
  const res = await authorizedFetch(
    `/api/v1/reading/entries/${encodeURIComponent(entryId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    throw await extractError(res, "Okuma kaydı silinemedi.");
  }
}

export function fetchReadingJournals(
  entryId: string,
): Promise<ReadingJournalsListResponse> {
  return requestJson(
    `/api/v1/reading/entries/${encodeURIComponent(entryId)}/journals`,
    readingJournalsListResponseSchema,
    "Günlük notları yüklenemedi.",
  );
}

export function createReadingJournal(
  entryId: string,
  input: CreateReadingJournalInput,
): Promise<ReadingJournalDto> {
  return requestJson(
    `/api/v1/reading/entries/${encodeURIComponent(entryId)}/journals`,
    readingJournalDtoSchema,
    "Günlük notu kaydedilemedi.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function deleteReadingJournal(journalId: string): Promise<void> {
  const res = await authorizedFetch(
    `/api/v1/reading/journals/${encodeURIComponent(journalId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    throw await extractError(res, "Günlük notu silinemedi.");
  }
}

export function upsertReadingGoal(
  year: number,
  targetBooks: number,
): Promise<ReadingGoalDto> {
  return requestJson(
    `/api/v1/reading/goals/${encodeURIComponent(String(year))}`,
    readingGoalDtoSchema,
    "Okuma hedefi kaydedilemedi.",
    {
      method: "PUT",
      body: JSON.stringify({ targetBooks }),
    },
  );
}

export function fetchReadingDiscover(): Promise<ReadingDiscoverDto> {
  return requestJson(
    "/api/v1/reading/discover",
    readingDiscoverDtoSchema,
    "Önerilen kitaplar yüklenemedi.",
  );
}

/** Title, author and so on for an ISBN, from the school's catalog or, through our server, online. */
export function lookupIsbn(isbn: string): Promise<IsbnLookupResponse> {
  return requestJson(
    "/api/v1/reading/isbn-lookup",
    isbnLookupResponseSchema,
    "ISBN sorgusu yapılamadı.",
    {
      method: "POST",
      body: JSON.stringify({ isbn }),
    },
  );
}

export function fetchSocialStatus(): Promise<SocialStatusDto> {
  return requestJson(
    "/api/v1/reading/social/status",
    socialStatusDtoSchema,
    "Okuma akışı durumu yüklenemedi.",
  );
}

export function updateSocialOptIn(
  socialOptIn: boolean,
): Promise<SocialStatusDto> {
  return requestJson(
    "/api/v1/reading/social/opt-in",
    socialStatusDtoSchema,
    "Katılım tercihi güncellenemedi.",
    {
      method: "PATCH",
      body: JSON.stringify({ socialOptIn }),
    },
  );
}

export function fetchSocialPeers(params?: {
  q?: string;
  grade?: string;
  section?: string;
  limit?: number;
}): Promise<SocialPeersResponse> {
  const qs = toQueryString(params ?? {});
  return requestJson(
    `/api/v1/reading/social/peers${qs}`,
    socialPeersResponseSchema,
    "Arkadaş listesi yüklenemedi.",
  );
}

export async function followSocialPeer(targetUserId: string): Promise<void> {
  const res = await authorizedFetch(
    `/api/v1/reading/social/follow/${encodeURIComponent(targetUserId)}`,
    { method: "POST" },
  );
  if (!res.ok) {
    throw await extractError(res, "Öğrenci takip edilemedi.");
  }
}

export async function unfollowSocialPeer(targetUserId: string): Promise<void> {
  const res = await authorizedFetch(
    `/api/v1/reading/social/follow/${encodeURIComponent(targetUserId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    throw await extractError(res, "Takip bırakılamadı.");
  }
}

export function fetchSocialFeed(
  scope: SocialFeedScope = "following",
): Promise<SocialFeedResponse> {
  const qs = toQueryString({ scope });
  return requestJson(
    `/api/v1/reading/social/feed${qs}`,
    socialFeedResponseSchema,
    "Okuma akışı yüklenemedi.",
  );
}
