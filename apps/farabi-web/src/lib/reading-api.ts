import {
  readingDashboardDtoSchema,
  readingEntriesListResponseSchema,
  readingEntryDtoSchema,
  readingGoalDtoSchema,
  readingJournalDtoSchema,
  readingJournalsListResponseSchema,
  type CreateReadingEntryInput,
  type CreateReadingJournalInput,
  type ReadingDashboardDto,
  type ReadingEntriesListResponse,
  type ReadingEntryDto,
  type ReadingGoalDto,
  type ReadingJournalDto,
  type ReadingJournalsListResponse,
  type ReadingShelf,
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
