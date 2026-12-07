import "server-only";
import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";

import {
  DEVICE_ID_HEADER,
  READER_COOKIE_MAX_AGE,
  READER_DEVICE_COOKIE,
  READER_PROFILE_COOKIE,
  READER_VISIT_COOKIE,
  VISIT_HEADER,
  parseReaderProfile,
  type ReaderProfile,
} from "@/lib/reader/profile";

export function hashDeviceId(rawDeviceId: string): string {
  return createHash("sha256").update(`citymood-device:${rawDeviceId}`).digest("hex");
}

export function isValidUuid(value: string | undefined | null): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function readerCookieOptions(httpOnly = true) {
  return {
    httpOnly,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: READER_COOKIE_MAX_AGE,
  };
}

/** Reads the current request's anonymous reader profile (read history, affinity, visit count). */
export async function getReaderProfile(): Promise<ReaderProfile> {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const rawDeviceId = headerStore.get(DEVICE_ID_HEADER) ?? cookieStore.get(READER_DEVICE_COOKIE)?.value ?? null;
  const rawVisit = headerStore.get(VISIT_HEADER) ?? cookieStore.get(READER_VISIT_COOKIE)?.value ?? "0";
  const visit = Number.parseInt(rawVisit, 10) || 0;
  const rawProfile = cookieStore.get(READER_PROFILE_COOKIE)?.value;
  return parseReaderProfile(rawProfile, visit, rawDeviceId);
}
