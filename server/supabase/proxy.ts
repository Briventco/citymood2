import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import {
  DEVICE_ID_HEADER,
  READER_COOKIE_MAX_AGE,
  READER_DEVICE_COOKIE,
  READER_VISIT_COOKIE,
  VISIT_HEADER,
} from "@/lib/reader/profile";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPrefetchRequest(request: NextRequest): boolean {
  return (
    request.headers.get("next-router-prefetch") === "1" ||
    request.headers.get("purpose") === "prefetch" ||
    request.headers.get("sec-purpose") === "prefetch"
  );
}

function attachReaderCookies(
  response: NextResponse,
  options: { deviceId: string; shouldSetDevice: boolean; nextVisit: number | null },
) {
  const baseCookie = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: READER_COOKIE_MAX_AGE,
  };
  if (options.shouldSetDevice) {
    response.cookies.set(READER_DEVICE_COOKIE, options.deviceId, baseCookie);
  }
  if (options.nextVisit !== null) {
    response.cookies.set(READER_VISIT_COOKIE, String(options.nextVisit), baseCookie);
    response.headers.set("Cache-Control", "private, no-store, max-age=0");
  }
}

export async function updateSession(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);

  const existingDeviceId = request.cookies.get(READER_DEVICE_COOKIE)?.value;
  const hasValidDevice = Boolean(existingDeviceId && UUID_RE.test(existingDeviceId));
  const deviceId = hasValidDevice ? existingDeviceId! : crypto.randomUUID();
  requestHeaders.set(DEVICE_ID_HEADER, deviceId);

  const isHomepageGet =
    request.method === "GET" && request.nextUrl.pathname === "/" && !isPrefetchRequest(request);
  const currentVisit = Number.parseInt(request.cookies.get(READER_VISIT_COOKIE)?.value ?? "0", 10) || 0;
  const nextVisit = isHomepageGet ? currentVisit + 1 : null;
  if (nextVisit !== null) {
    requestHeaders.set(VISIT_HEADER, String(nextVisit));
  }

  const readerCookieState = { deviceId, shouldSetDevice: !hasValidDevice, nextVisit };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !publishableKey) {
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    attachReaderCookies(response, readerCookieState);
    return response;
  }

  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request: { headers: requestHeaders } });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // Verify and refresh the cookie-backed session. Authorization decisions still
  // happen in protected services and RLS policies; this only keeps SSR cookies fresh.
  await supabase.auth.getClaims();
  attachReaderCookies(response, readerCookieState);
  return response;
}
