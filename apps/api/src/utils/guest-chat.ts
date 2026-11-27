import { randomBytes } from "node:crypto";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { HonoEnv } from "../types/hono.js";
import { config } from "../env.js";

export const GUEST_COOKIE = "em_guest";

export function createGuestToken() {
  return randomBytes(32).toString("base64url");
}

function guestCookieName(c: Context<HonoEnv>) {
  const slug = c.get("organizer")?.slug;

  return slug ? `${GUEST_COOKIE}_${slug}` : GUEST_COOKIE;
}

export function getGuestToken(c: Context<HonoEnv>) {
  return getCookie(c, guestCookieName(c));
}

export function setGuestCookie(c: Context<HonoEnv>, token: string) {
  setCookie(c, guestCookieName(c), token, {
    httpOnly: true,
    secure: config.NODE_ENV === "production",
    sameSite: "Lax",
    path: "/",
    // Browser identity survives a conversation's inactivity timeout.
    maxAge: 30 * 24 * 60 * 60,
  });
}
