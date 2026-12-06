import type {
  CatalogPackage,
  PackageContent,
  PackageAddonService,
} from "@event-management/contracts/catalog";
import type { BookingRequest } from "./requests";
import { request } from "../../http/request";
import { organizerInquiryRequest } from "./organizer-operations";

export type BookingPackageResult = {
  package: CatalogPackage | null;
  bookingUpdatedAt: string;
};

export const getBookingPackage = (
  id: string,
  admin: boolean,
  organizerId?: string,
) =>
  organizerId
    ? organizerInquiryRequest<BookingPackageResult>(organizerId, id, "/package")
    : request<BookingPackageResult>(
        `${admin ? "/admin" : ""}/booking-requests/${encodeURIComponent(id)}/package`,
      );

export const saveBookingPackage = (
  id: string,
  content: PackageContent,
  revisions: {
    expectedBookingUpdatedAt: string;
    expectedUpdatedAt?: string;
    sourcePackageId?: string;
  },
  exists: boolean,
  thumbnailMediaId?: string | null,
) =>
  request<{ package: CatalogPackage; bookingRequest: BookingRequest }>(
    `/admin/booking-requests/${encodeURIComponent(id)}/custom-package`,
    {
      ...content,
      ...revisions,
      ...(thumbnailMediaId !== undefined ? { thumbnailMediaId } : {}),
    },
    undefined,
    exists ? "PATCH" : "POST",
  );

export const createInquiryProposal = (
  organizerId: string,
  id: string,
  content: Pick<PackageContent, "name" | "maxGuests" | "price"> & {
    expectedBookingUpdatedAt: string;
  },
) =>
  organizerInquiryRequest<{
    package: CatalogPackage;
    bookingRequest: BookingRequest;
  }>(organizerId, id, "/custom-package", content);

export type PackageHistoryEntry = {
  id: string;
  actorId: string | null;
  actorName?: string | null;
  action: string;
  before: (CatalogPackage & { addonServices?: PackageAddonService[] }) | null;
  after: CatalogPackage & { addonServices?: PackageAddonService[] };
  createdAt: string;
};

export const getBookingPackageHistory = (id: string, cursor?: string) =>
  request<{ history: PackageHistoryEntry[]; nextCursor: string | null }>(
    `/admin/booking-requests/${encodeURIComponent(id)}/package-history${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  );

export const assignBookingPackage = (
  id: string,
  body: {
    packageId: string;
    expectedBookingUpdatedAt: string;
    packageUpdatedAt?: string;
  },
) =>
  request<{ bookingRequest: BookingRequest }>(
    `/admin/booking-requests/${encodeURIComponent(id)}/package`,
    body,
  );
