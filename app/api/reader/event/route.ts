import { randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";

import {
  READER_DEVICE_COOKIE,
  READER_PROFILE_COOKIE,
  detectDeviceType,
  parseReaderProfile,
  recordArticleEngageInProfile,
  recordArticleOpenInProfile,
  recordCategoryVisitInProfile,
  serializeReaderProfile,
} from "@/lib/reader/profile";
import { hashDeviceId, isValidUuid, readerCookieOptions } from "@/server/reader/session";
import { allowRequest } from "@/server/security/rate-limit";
import { createClient } from "@/server/supabase/server";

type EventType = "article_open" | "article_engage" | "category_visit" | "search" | "homepage_visit";

const VALID_EVENT_TYPES = new Set<EventType>([
  "article_open",
  "article_engage",
  "category_visit",
  "search",
  "homepage_visit",
]);

type IncomingPayload = {
  eventType?: unknown;
  articleId?: unknown;
  categorySlug?: unknown;
  tags?: unknown;
  searchQuery?: unknown;
  engagedSeconds?: unknown;
  maxScrollPct?: unknown;
  referrerHost?: unknown;
};

function cleanString(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function cleanNumber(value: unknown, min: number, max: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().toLowerCase().slice(0, 48))
    .filter(Boolean)
    .slice(0, 8);
}

export async function POST(request: Request) {
  const headerStore = await headers();
  const forwarded = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const address = forwarded || headerStore.get("x-real-ip") || "unknown";
  if (!allowRequest(`reader-event:${address}`, 120, 60_000)) {
    return NextResponse.json({ recorded: false }, { status: 429 });
  }

  let body: IncomingPayload;
  try {
    body = (await request.json()) as IncomingPayload;
  } catch {
    return NextResponse.json({ recorded: false }, { status: 400 });
  }

  const eventType = typeof body.eventType === "string" ? (body.eventType as EventType) : null;
  if (!eventType || !VALID_EVENT_TYPES.has(eventType)) {
    return NextResponse.json({ recorded: false }, { status: 400 });
  }

  const articleId = cleanString(body.articleId, 64);
  if ((eventType === "article_open" || eventType === "article_engage") && !articleId) {
    return NextResponse.json({ recorded: false }, { status: 400 });
  }

  const categorySlug = cleanString(body.categorySlug, 80);
  const tags = cleanTags(body.tags);
  const searchQuery = cleanString(body.searchQuery, 120);
  const engagedSeconds = cleanNumber(body.engagedSeconds, 0, 7200);
  const maxScrollPct = cleanNumber(body.maxScrollPct, 0, 100);
  const referrerHost = cleanString(body.referrerHost, 120);
  const deviceType = detectDeviceType(headerStore.get("user-agent") ?? "");

  const cookieStore = await cookies();
  const existingDeviceId = cookieStore.get(READER_DEVICE_COOKIE)?.value;
  const deviceId = isValidUuid(existingDeviceId) ? existingDeviceId : randomUUID();
  const deviceHash = hashDeviceId(deviceId);

  // Update the compact first-party reader profile cookie immediately so the next
  // homepage load knows this device read this story and prefers these topics.
  let profile = parseReaderProfile(cookieStore.get(READER_PROFILE_COOKIE)?.value, 0, deviceId);
  let profileChanged = false;

  if (eventType === "article_open" && articleId) {
    profile = recordArticleOpenInProfile(profile, { articleId, categorySlug, tags });
    profileChanged = true;
  } else if (eventType === "article_engage" && articleId) {
    profile = recordArticleEngageInProfile(profile, {
      articleId,
      categorySlug,
      tags,
      engagedSeconds,
      maxScrollPct,
    });
    profileChanged = true;
  } else if (eventType === "category_visit" && categorySlug) {
    profile = recordCategoryVisitInProfile(profile, categorySlug);
    profileChanged = true;
  }

  // Persist to Supabase when configured (gracefully ignoring if DB is offline or
  // if the analytics migration hasn't been applied yet).
  let persisted = false;
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    try {
      const supabase = await createClient();
      const dbArticleId = isValidUuid(articleId) ? articleId : null;

      if (eventType === "article_open" && dbArticleId) {
        await supabase.rpc("record_article_view", {
          p_article_id: dbArticleId,
          p_visitor_hash: deviceHash,
        });
      }

      if (dbArticleId || (eventType !== "article_open" && eventType !== "article_engage")) {
        const { error } = await supabase.rpc("record_reader_event", {
          p_device_id: deviceHash,
          p_event_type: eventType,
          p_article_id: dbArticleId,
          p_category_slug: categorySlug,
          p_search_query: searchQuery,
          p_engaged_seconds: engagedSeconds,
          p_max_scroll_pct: maxScrollPct,
          p_device_type: deviceType,
          p_referrer_host: referrerHost,
        });
        persisted = !error;
      }
    } catch {
      persisted = false;
    }
  }

  const response = NextResponse.json({ recorded: true, persisted }, { status: 202 });
  if (!isValidUuid(existingDeviceId)) {
    response.cookies.set(READER_DEVICE_COOKIE, deviceId, readerCookieOptions(true));
  }
  if (profileChanged) {
    response.cookies.set(READER_PROFILE_COOKIE, serializeReaderProfile(profile), readerCookieOptions(true));
  }
  return response;
}
