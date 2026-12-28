import { request } from "../../http/request";

import type { Profile } from "@event-management/contracts/profile";

export type {
  Profile,
  OrganizerMembership,
  OrganizerSummary,
} from "@event-management/contracts/profile";

export const syncSession = (idToken: string) =>
  request<Profile>("/auth/sync", {}, idToken);

export const getMe = () => request<Profile>("/me");

const signedOutKey = "clemora-signed-out";

export async function endSession() {
  await request<void>("/auth/logout", {});

  try {
    window.localStorage.setItem(signedOutKey, String(Date.now()));
  } catch {
    /* Other tabs still notice at their next session check. */
  }
}

// Storage events reach only the other tabs, which share the ended session.
export function subscribeSignedOutElsewhere(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === signedOutKey && event.newValue) listener();
  };

  window.addEventListener("storage", onStorage);

  return () => window.removeEventListener("storage", onStorage);
}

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
