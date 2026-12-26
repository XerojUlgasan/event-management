import { request } from "../../http/request";

export type OrganizerSummary = {
  id: string;
  slug: string;
  name: string;
};

export type OrganizerMembership = OrganizerSummary & {
  role: "admin" | "owner" | "customer";
  isPublic?: boolean;
  setupRequired?: boolean;
  subscriptionExpired?: boolean;
};

export type Profile = {
  id: string;
  firebaseUid: string | null;
  hasPassword: boolean;
  email: string;
  displayName: string | null;
  role: "admin" | "customer" | "super_admin";
  organizerMemberships: OrganizerMembership[];
  organizerInquiryMemberships?: OrganizerMembership[];
  createdAt: string;
  updatedAt: string;
};

export const syncSession = (idToken: string) =>
  request<Profile>("/auth/sync", {}, idToken);

export const getMe = () => request<Profile>("/me");

export const endSession = () => request<void>("/auth/logout", {});

export const login = (email: string, password: string) =>
  request<Profile>("/auth/login", { email, password });

export const register = (
  displayName: string,
  email: string,
  password: string,
) => request<Profile>("/auth/register", { displayName, email, password });

export const linkFirebase = (idToken: string, currentPassword: string) =>
  request<Profile>("/auth/link/firebase", { currentPassword }, idToken);

export const addPassword = (idToken: string, password: string) =>
  request<Profile>("/auth/password", { password }, idToken);

export const updatePassword = (currentPassword: string, password: string) =>
  request<Profile>("/auth/password/change", { currentPassword, password });
