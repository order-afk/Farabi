import {
  cancelReservationResponseSchema,
  checkoutResponseSchema,
  closeLoanAsLostResponseSchema,
  createReservationResponseSchema,
  paginatedLoansResponseSchema,
  paginatedReservationsResponseSchema,
  paginatedTeachersResponseSchema,
  renewLoanResponseSchema,
  returnResponseSchema,
  type CancelReservationResponse,
  type CheckoutRequestInput,
  type CheckoutResponse,
  type CloseLoanAsLostRequestInput,
  type CloseLoanAsLostResponse,
  type CreateReservationInput,
  type CreateReservationResponse,
  type LoanListStatus,
  type PaginatedLoansResponse,
  type PaginatedReservationsResponse,
  type PaginatedTeachersResponse,
  type RenewLoanRequestInput,
  type RenewLoanResponse,
  type ReservationStatus,
  type ReturnRequestInput,
  type ReturnResponse,
} from "@farabi/shared";
import { requestJson, toQueryString } from "./api-client";

export function checkoutCopy(
  payload: CheckoutRequestInput,
): Promise<CheckoutResponse> {
  return requestJson(
    "/api/v1/circulation/checkout",
    checkoutResponseSchema,
    "Ödünç verme işlemi gerçekleştirilemedi.",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function returnCopy(
  payload: ReturnRequestInput,
): Promise<ReturnResponse> {
  return requestJson(
    "/api/v1/circulation/return",
    returnResponseSchema,
    "İade alma işlemi gerçekleştirilemedi.",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function renewLoan(
  loanId: string,
  payload?: RenewLoanRequestInput,
): Promise<RenewLoanResponse> {
  return requestJson(
    `/api/v1/circulation/loans/${encodeURIComponent(loanId)}/renew`,
    renewLoanResponseSchema,
    "Süre uzatma işlemi gerçekleştirilemedi.",
    {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    },
  );
}

export function closeLoanAsLost(
  loanId: string,
  payload: CloseLoanAsLostRequestInput,
): Promise<CloseLoanAsLostResponse> {
  return requestJson(
    `/api/v1/circulation/loans/${encodeURIComponent(loanId)}/lost`,
    closeLoanAsLostResponseSchema,
    "Ödünç kaydı kapatılamadı.",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function listLoans(query: {
  page?: number;
  limit?: number;
  status?: LoanListStatus;
  studentId?: string;
  teacherUserId?: string;
  q?: string;
} = {}): Promise<PaginatedLoansResponse> {
  const qs = toQueryString(query);
  return requestJson(
    `/api/v1/circulation/loans${qs}`,
    paginatedLoansResponseSchema,
    "Ödünç kayıtları yüklenemedi.",
  );
}

export function listTeachers(query: {
  limit?: number;
  q?: string;
} = {}): Promise<PaginatedTeachersResponse> {
  const qs = toQueryString(query);
  return requestJson(
    `/api/v1/circulation/teachers${qs}`,
    paginatedTeachersResponseSchema,
    "Öğretmen listesi yüklenemedi.",
  );
}

export function listReservations(query: {
  page?: number;
  limit?: number;
  status?: ReservationStatus;
  schoolMaterialId?: string;
  studentId?: string;
} = {}): Promise<PaginatedReservationsResponse> {
  const qs = toQueryString(query);
  return requestJson(
    `/api/v1/reservations${qs}`,
    paginatedReservationsResponseSchema,
    "Rezervasyon listesi yüklenemedi.",
  );
}

export function createReservation(
  payload: CreateReservationInput,
): Promise<CreateReservationResponse> {
  return requestJson(
    "/api/v1/reservations",
    createReservationResponseSchema,
    "Rezervasyon oluşturulamadı.",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function cancelReservation(
  reservationId: string,
): Promise<CancelReservationResponse> {
  return requestJson(
    `/api/v1/reservations/${encodeURIComponent(reservationId)}`,
    cancelReservationResponseSchema,
    "Rezervasyon iptal edilemedi.",
    {
      method: "DELETE",
    },
  );
}
